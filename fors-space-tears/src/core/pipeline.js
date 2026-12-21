// FORS film pipeline: deterministic, offline, frame-by-frame.
//
// One output frame = K sub-frames accumulated in linear HDR. Every sub-frame re-evaluates the whole scene at its own
// time inside the shutter interval (true motion blur of camera AND deformation), with its own sub-pixel offset
// (anti-aliasing) and its own point on the lens aperture (physical depth of field with correct occlusion).
// Per sub-frame:  G-buffer (4 MRT) -> linear depth -> screen-space SSS -> GTAO -> SSR -> volumetric light
//                 -> composite -> refractive layers (water, lenses; they read a copy of the scene behind them)
// Per frame:      DoF fill gather -> bloom -> lens / AgX tone map / grade / grain / overlay -> 8-bit sRGB canvas.
import * as THREE from 'three';
import { installGBuffer } from './gbuffer.js';
import * as PS from './passes.js';

export const DEFAULTS = {
  K: 8, shutter: 0.5,                 // sub-frames, shutter fraction of the frame interval (0.5 = 180 degrees)
  lensRadius: 0, focus: 1, anamorphic: 1,
  exposure: 1,
  sss: 1, sssWidth: 0.0045,
  ao: 1, aoRadius: 0.22,
  ssr: 1, ssrDist: 3, ssrThickness: 0.12,
  vol: null,                          // { light, density, aniso, maxDist, color, ambient, fogColor }
  layers: [1],                        // refractive layers rendered after the opaque composite, in order
  bloom: 0.05, bloomKnee: 1.2, ca: 0.004, vignette: 0.22, grain: 0.016,
  saturation: 1, contrast: 1, lift: [0, 0, 0], gamma: [1, 1, 1], gain: [1, 1, 1], tint: [1, 1, 1],
  shadowTint: [0, 0, 0], highlightTint: [0, 0, 0], flash: 0,
};

function halton(i, b) { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; }
function hash01(n) { let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16; return (x >>> 0) / 4294967296; }

export class Film {
  constructor({ canvas, width = 1080, height = 1920 } = {}) {
    installGBuffer();
    this.width = width; this.height = height;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    r.setPixelRatio(1); r.setSize(width, height, false);
    r.outputColorSpace = THREE.LinearSRGBColorSpace; r.toneMapping = THREE.NoToneMapping;
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.shadowMap.autoUpdate = false;
    r.autoClear = false; r.setClearColor(0x000000, 0);
    r.info.autoReset = false;
    const HF = THREE.HalfFloatType, FL = THREE.FloatType;
    const rt = (w, h, o = {}) => {
      const t = new THREE.WebGLRenderTarget(w, h, { type: HF, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, ...o });
      for (const tx of t.textures) { tx.generateMipmaps = false; tx.minFilter = o.minFilter || THREE.LinearFilter; tx.magFilter = o.magFilter || THREE.LinearFilter; tx.wrapS = tx.wrapT = THREE.ClampToEdgeWrapping; }
      return t;
    };
    const N = THREE.NearestFilter;
    const w = width, h = height, hw = width >> 1, hh = height >> 1;
    this.gb = rt(w, h, { count: 4, depthBuffer: true, depthTexture: new THREE.DepthTexture(w, h, FL), minFilter: N, magFilter: N });
    this.gb.textures[0].minFilter = this.gb.textures[0].magFilter = THREE.LinearFilter;
    this.viewZ = rt(w, h, { type: FL, format: THREE.RedFormat, minFilter: N, magFilter: N });
    this.sssA = rt(w, h); this.sssB = rt(w, h);
    this.aoA = rt(hw, hh); this.aoB = rt(hw, hh);
    this.ssr = rt(w, h);
    this.vol = rt(hw, hh); this.volB = rt(hw, hh);
    this.comp = rt(w, h, { count: 2, depthBuffer: true });
    this.sceneCopy = rt(w, h);
    this.accum = rt(w, h, { type: FL, minFilter: N, magFilter: N });
    this.accumZ = rt(w, h, { type: FL, format: THREE.RedFormat, minFilter: N, magFilter: N });
    this.hdrA = rt(w, h); this.hdrB = rt(w, h); this.hdrZ = rt(w, h, { type: FL, format: THREE.RedFormat, minFilter: N, magFilter: N });
    this.bloomDown = []; this.bloomUp = [];
    for (let i = 0, bw = hw, bh = hh; i < 7 && bw > 8; i++, bw >>= 1, bh >>= 1) { this.bloomDown.push(rt(bw, bh)); this.bloomUp.push(rt(bw, bh)); }
    this.shadowDepth = new THREE.WebGLRenderTarget(1536, 1536, { depthBuffer: true, depthTexture: new THREE.DepthTexture(1536, 1536, FL) });
    this.shadowDepth.texture.minFilter = this.shadowDepth.texture.magFilter = N;
    this.depthMat = new THREE.MeshBasicMaterial({ colorWrite: false });

    this.p = {
      lin: PS.makeLinearDepthPass(), sss: PS.makeSSSPass(), ao: PS.makeAOPass(), bil: PS.makeBilateralPass(), ssr: PS.makeSSRPass(), vol: PS.makeVolumetricPass(),
      comp: PS.makeOpaqueCompositePass(), copy: PS.makeCopyPass(), accum: PS.makeAccumPass(), min: PS.makeMinPass(), dof: PS.makeDofPass(),
      bdown: PS.makeBloomDown(), bup: PS.makeBloomUp(), fin: PS.makeFinalPass(),
    };
    // uniforms shared with refractive materials (reference these objects in ShaderMaterial.uniforms)
    this.shared = {
      tScene: { value: this.sceneCopy.texture }, tSceneZ: { value: this.viewZ.texture }, uSceneRes: { value: new THREE.Vector2(w, h) },
      uNearFar: { value: new THREE.Vector2(0.01, 100) }, uTime: { value: 0 }, uSubSeed: { value: 0 },
    };
    this.stats = {};
    this._v = new THREE.Vector3(); this._m = new THREE.Matrix4();
  }

  static prepareScene(scene) { scene.traverse((o) => { if (o.isLight) o.layers.enableAll(); }); scene.matrixWorldAutoUpdate = true; }

  _camUniforms(pass, cam) {
    const u = pass.u;
    if (u.uNearFar) u.uNearFar.value.set(cam.near, cam.far);
    if (u.uProj) u.uProj.value.copy(cam.projectionMatrix);
    if (u.uProjInv) u.uProjInv.value.copy(cam.projectionMatrixInverse);
  }

  // Render one shot at film time t into an HDR target (K accumulated sub-frames + DoF fill). Returns the settings used.
  renderHDR(shot, t, out, { fps = 60, frame = 0, K: Kover } = {}) {
    const r = this.renderer, p = this.p, W = this.width, H = this.height;
    const S0 = { ...DEFAULTS, ...(shot.settings ? shot.settings(t) : {}) };
    const K = Math.max(1, Math.round(Kover || S0.K));
    const rot = hash01(frame * 7919 + 13), jx0 = hash01(frame * 31 + 5), jy0 = hash01(frame * 131 + 71);
    const cam = shot.camera, scene = shot.scene;
    let S = S0;
    for (let k = 0; k < K; k++) {
      // --- sub-frame sample: time, pixel offset (gaussian filter), lens position ---
      const order = (k * 5 + 3) % K;                       // decorrelate time from the lens spiral
      const tk = t + ((order + 0.5) / K - 0.5) * S0.shutter / fps;
      const u1 = (halton(k + 1, 2) + jx0) % 1, u2 = (halton(k + 1, 3) + jy0) % 1;
      const g = Math.sqrt(-2 * Math.log(Math.max(u1, 1e-4))) * 0.42; let px = g * Math.cos(6.2831853 * u2), py = g * Math.sin(6.2831853 * u2);
      px = Math.max(-1.2, Math.min(1.2, px)); py = Math.max(-1.2, Math.min(1.2, py));
      if (K === 1) { px = 0; py = 0; }
      this.shared.uTime.value = tk; this.shared.uSubSeed.value = frame * 64 + k;
      shot.update(tk, { film: this, sub: k, K, frame });
      S = { ...DEFAULTS, ...(shot.settings ? shot.settings(tk) : {}) };
      cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
      const pm = cam.projectionMatrix.elements;
      pm[8] += 2 * px / W; pm[9] += 2 * py / H;
      if (S.lensRadius > 0 && K > 1) {
        const lr = Math.sqrt((k + 0.5) / K) * S.lensRadius, la = k * 2.39996323 + rot * 6.2831853;
        const ox = Math.cos(la) * lr * S.anamorphic, oy = Math.sin(la) * lr;
        pm[8] -= pm[0] * ox / S.focus; pm[9] -= pm[5] * oy / S.focus;
        const e = cam.matrixWorld.elements;
        e[12] += e[0] * ox + e[4] * oy; e[13] += e[1] * ox + e[5] * oy; e[14] += e[2] * ox + e[6] * oy;
        cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
      }
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
      const autoMW = cam.matrixWorldAutoUpdate, autoM = cam.matrixAutoUpdate; cam.matrixWorldAutoUpdate = false; cam.matrixAutoUpdate = false;
      this.shared.uNearFar.value.set(cam.near, cam.far);
      const pxPerM = 0.5 * H * pm[5];

      // --- opaque G-buffer ---
      cam.layers.set(0); r.shadowMap.needsUpdate = true;
      r.setRenderTarget(this.gb); r.setClearColor(0x000000, 0); r.clear(true, true, true);
      r.render(scene, cam);
      const [tColor, tAux, tNormal, tMisc] = this.gb.textures;
      p.lin.u.tDepth.value = this.gb.depthTexture; this._camUniforms(p.lin, cam); p.lin.render(r, this.viewZ);
      const tZ = this.viewZ.texture;
      // --- SSS ---
      const useSSS = S.sss > 0 && shot.hasSkin !== false;
      if (useSSS) {
        p.sss.u.tViewZ.value = tZ; p.sss.u.uTexel.value.set(1 / W, 1 / H); p.sss.u.uPxPerMetreAt1.value = pxPerM; p.sss.u.uWidth.value = S.sssWidth;
        p.sss.u.tSkin.value = tAux; p.sss.u.uDir.value.set(1, 0); p.sss.render(r, this.sssA);
        p.sss.u.tSkin.value = this.sssA.texture; p.sss.u.uDir.value.set(0, 1); p.sss.render(r, this.sssB);
      }
      // --- AO (half res, bilateral) ---
      if (S.ao > 0) {
        const hw = this.aoA.width, hh = this.aoA.height;
        p.ao.u.tViewZ.value = tZ; p.ao.u.tNormal.value = tNormal; p.ao.u.uTexel.value.set(1 / W, 1 / H); p.ao.u.uRadius.value = S.aoRadius; p.ao.u.uSeed.value = frame * 64 + k; p.ao.u.uPxPerMetreAt1.value = pxPerM;
        this._camUniforms(p.ao, cam); p.ao.render(r, this.aoA);
        p.bil.u.tViewZ.value = tZ; p.bil.u.uSharp.value = 0.02;
        p.bil.u.tIn.value = this.aoA.texture; p.bil.u.uDir.value.set(1 / hw, 0); p.bil.render(r, this.aoB);
        p.bil.u.tIn.value = this.aoB.texture; p.bil.u.uDir.value.set(0, 1 / hh); p.bil.render(r, this.aoA);
      }
      // --- SSR ---
      if (S.ssr > 0) {
        const u = p.ssr.u; u.tColor.value = tColor; u.tViewZ.value = tZ; u.tNormal.value = tNormal; u.tMisc.value = tMisc; u.uTexel.value.set(1 / W, 1 / H);
        u.uSeed.value = frame * 64 + k; u.uMaxDist.value = S.ssrDist; u.uThickness.value = S.ssrThickness; this._camUniforms(p.ssr, cam); p.ssr.render(r, this.ssr);
      }
      // --- volumetric light shafts ---
      const V = S.vol && S.vol.light ? S.vol : null;
      if (V) {
        const L = V.light, sc = L.shadow.camera;
        const om = scene.overrideMaterial; scene.overrideMaterial = this.depthMat;
        sc.layers.set(0); r.setRenderTarget(this.shadowDepth); r.clear(true, true, true); r.render(scene, sc); scene.overrideMaterial = om;
        const u = p.vol.u; u.tViewZ.value = tZ; u.tShadow.value = this.shadowDepth.depthTexture;
        u.uViewToLight.value.multiplyMatrices(sc.projectionMatrix, sc.matrixWorldInverse).multiply(cam.matrixWorld);
        const ld = this._v.setFromMatrixPosition(L.matrixWorld).sub(new THREE.Vector3().setFromMatrixPosition(L.target.matrixWorld)).normalize().transformDirection(cam.matrixWorldInverse);
        u.uLightDirView.value.copy(ld); u.uLightColor.value.copy(V.color || L.color).multiplyScalar(V.intensity ?? 1);
        u.uDensity.value = V.density ?? 0.03; u.uAniso.value = V.aniso ?? 0.55; u.uMaxDist.value = V.maxDist ?? 8; u.uSeed.value = frame * 64 + k; u.uBias.value = V.bias ?? 0.003;
        u.uAmbientFog.value = V.ambient ?? 0; if (V.fogColor) u.uFogColor.value.copy(V.fogColor);
        this._camUniforms(p.vol, cam); p.vol.render(r, this.vol);
        const hw = this.vol.width, hh = this.vol.height; p.bil.u.tViewZ.value = tZ; p.bil.u.uSharp.value = 0.05;
        p.bil.u.tIn.value = this.vol.texture; p.bil.u.uDir.value.set(1 / hw, 0); p.bil.render(r, this.volB);
        p.bil.u.tIn.value = this.volB.texture; p.bil.u.uDir.value.set(0, 1 / hh); p.bil.render(r, this.vol);
      }
      // --- composite ---
      { const u = p.comp.u; u.tColor.value = tColor; u.tSkin.value = tAux; u.tSkinBlur.value = this.sssB.texture; u.tAO.value = this.aoA.texture; u.tSSR.value = this.ssr.texture; u.tVol.value = this.vol.texture; u.tMisc.value = tMisc; u.tViewZ.value = tZ;
        u.uSSS.value = useSSS ? S.sss : 0; u.uAO.value = S.ao; u.uSSR.value = S.ssr; u.uVol.value = V ? 1 : 0; p.comp.render(r, this.comp); }
      // --- refractive layers ---
      for (const layer of S.layers || []) {
        if (shot.layerEmpty && shot.layerEmpty(layer, tk)) continue;
        p.copy.u.tIn.value = this.comp.textures[0]; p.copy.u.uScale.value = 1; p.copy.render(r, this.sceneCopy);
        cam.layers.set(layer); r.setRenderTarget(this.comp); r.clear(false, true, false); r.render(scene, cam);
      }
      cam.layers.set(0);
      // --- accumulate ---
      const first = k === 0;
      p.accum.material.blending = first ? THREE.NoBlending : THREE.CustomBlending; p.accum.u.tIn.value = this.comp.textures[0]; p.accum.u.uW.value = 1 / K; p.accum.render(r, this.accum);
      p.min.material.blending = first ? THREE.NoBlending : THREE.CustomBlending; p.min.u.tIn.value = this.comp.textures[1]; p.min.render(r, this.accumZ);
      cam.matrixWorldAutoUpdate = autoMW; cam.matrixAutoUpdate = autoM;
    }
    // restore the un-jittered camera state for whoever reads it next
    cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
    // --- DoF fill ---
    if (S.lensRadius > 0) {
      const u = p.dof.u; u.tColor.value = this.accum.texture; u.tViewZ.value = this.accumZ.texture; u.uTexel.value.set(1 / W, 1 / H);
      u.uFocus.value = S.focus; u.uCocScale.value = 0.5 * W * cam.projectionMatrix.elements[0] * S.lensRadius; u.uMaxCoc.value = 90;
      u.uFill.value = K > 1 ? 1.15 / Math.sqrt(K) : 1; u.uAnamorphic.value = S.anamorphic; p.dof.render(r, out);
    } else { p.copy.u.tIn.value = this.accum.texture; p.copy.u.uScale.value = 1; p.copy.render(r, out); }
    return S;
  }

  // Bloom + lens + tone map + grade + overlay -> canvas (or a render target).
  present(hdr, S, { frame = 0, hdrB = null, mix = 0, overlay = null, target = null } = {}) {
    const r = this.renderer, p = this.p;
    let src = hdr.texture;
    if (hdrB && mix > 0) { // bloom of the blended picture: cheap approximation, use A when mix < .5
      src = mix < 0.5 ? hdr.texture : hdrB.texture;
    }
    const n = this.bloomDown.length;
    for (let i = 0; i < n; i++) {
      const u = p.bdown.u; const inT = i === 0 ? src : this.bloomDown[i - 1].texture; const inRT = i === 0 ? hdr : this.bloomDown[i - 1];
      u.tIn.value = inT; u.uTexel.value.set(1 / inRT.width, 1 / inRT.height); u.uKnee.value = S.bloomKnee; u.uFirst.value = i === 0 ? 1 : 0; p.bdown.render(r, this.bloomDown[i]);
    }
    let prev = this.bloomDown[n - 1];
    for (let i = n - 2; i >= 0; i--) {
      const u = p.bup.u; u.tIn.value = prev.texture; u.tPrev.value = this.bloomDown[i].texture; u.uTexel.value.set(1 / prev.width, 1 / prev.height); u.uRadius.value = 1; u.uMix.value = 0.62;
      p.bup.render(r, this.bloomUp[i]); prev = this.bloomUp[i];
    }
    const u = p.fin.u; u.tColor.value = hdr.texture; u.tBloom.value = prev.texture; u.tB.value = hdrB ? hdrB.texture : hdr.texture; u.uMixB.value = hdrB ? mix : 0;
    u.uRes.value.set(this.width, this.height); u.uExposure.value = S.exposure; u.uBloom.value = S.bloom; u.uCA.value = S.ca; u.uVignette.value = S.vignette; u.uGrain.value = S.grain; u.uFrame.value = frame % 1024;
    u.uLift.value.fromArray(S.lift); u.uGamma.value.fromArray(S.gamma); u.uGain.value.fromArray(S.gain); u.uTint.value.fromArray(S.tint); u.uSaturation.value = S.saturation; u.uContrast.value = S.contrast;
    u.uShadowTint.value.fromArray(S.shadowTint); u.uHighlightTint.value.fromArray(S.highlightTint); u.uFlash.value = S.flash;
    u.tOverlay.value = overlay; u.uOverlay.value = overlay ? 1 : 0;
    p.fin.render(r, target);
    r.setRenderTarget(null);
  }

  // Convenience: one shot, one frame, straight to the canvas.
  renderFrame(shot, t, opts = {}) {
    const S = this.renderHDR(shot, t, this.hdrA, opts);
    this.present(this.hdrA, S, opts);
    return S;
  }
}

// A dummy shot wrapper for look-dev pages: { scene, camera, update, settings }.
export function simpleShot(scene, camera, settings = {}, update = () => {}) {
  Film.prepareScene(scene);
  return { scene, camera, update, settings: typeof settings === 'function' ? settings : () => settings };
}
