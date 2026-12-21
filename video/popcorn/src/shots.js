// Director: shot list synced to the voice-over (src/timeline.json). Every shot is a pure function of time.
import * as THREE from 'three';
import { gsap } from 'gsap';
import TL from './timeline.json' with { type: 'json' };
import { PanSet } from './scenes/panSet.js';
import { makeKernelMesh, getKernelAssets, radiusAt } from './assets/kernel.js';
import { BurstRig, RUPTURE_DIR } from './assets/burst.js';
import { makeTrappedSteam, makeVapor, makeBurstSpray, makeOilBubbles, makeGhostKernel } from './assets/fx.js';
import { buildStarchWorld } from './assets/micro.js';
import { buildGauge } from './assets/gauge.js';
import { makeStudioEnv, ENV_PRESETS } from './engine/env.js';
import { Simplex3, mulberry32, smoothstep, clamp, lerp } from './engine/noise.js';

export const SN = new Simplex3(3);
export const shotT = (id) => TL.shots.find((s) => s.id === id);
const D2R = THREE.MathUtils.degToRad;
export const easeInOut = (x) => x * x * (3 - 2 * x);
export const easeIn = (x) => x * x * x;
export const easeOut = (x) => 1 - Math.pow(1 - x, 3);

// orbit camera rig helper
export function applyRig(cam, r) {
  if (window.__rigOverride) r = { ...r, ...window.__rigOverride };
  const az = D2R(r.az), el = D2R(r.el);
  cam.position.set(r.tx + r.dist * Math.cos(el) * Math.sin(az), r.ty + r.dist * Math.sin(el), r.tz + r.dist * Math.cos(el) * Math.cos(az));
  cam.up.set(0, 1, 0);
  cam.lookAt(r.tx, r.ty, r.tz);
  if (r.roll) cam.rotateZ(D2R(r.roll));
  if (cam.fov !== r.fov) { cam.fov = r.fov; cam.updateProjectionMatrix(); }
  cam.updateMatrixWorld();
}
// deterministic handheld shake
export function shake(cam, t, amp, freq = 9) {
  if (amp <= 0) return;
  cam.rotateX(SN.noise(t * freq, 1.3, 0) * amp);
  cam.rotateY(SN.noise(t * freq, 7.1, 0) * amp);
  cam.rotateZ(SN.noise(t * freq * 0.7, 3.7, 0) * amp * 0.6);
  cam.updateMatrixWorld();
}
// GSAP-driven keyframe rig, sampled by seeking a paused timeline
export function rigTimeline(init, keys) {
  const rig = { ...init };
  const tl = gsap.timeline({ paused: true });
  for (const k of keys) { const { at, dur, ease, ...vals } = k; tl.to(rig, { ...vals, duration: dur, ease: ease || 'power2.inOut' }, at); }
  tl.seek(0);
  return { rig, tl, seek: (lt) => { tl.seek(Math.max(0, lt), false); return rig; } };
}

// analytic bounce (ballistic arcs with restitution)
export function ballistic(lt, h0, v0, G, E, n = 5) {
  let t0 = 0, v = v0, h = h0; const impacts = [];
  for (let b = 0; b < n; b++) {
    const T = (v + Math.sqrt(v * v + 2 * G * h)) / G;
    if (lt < t0 + T) { const x = lt - t0; return { y: h + v * x - 0.5 * G * x * x, impacts, bounce: b, since: x }; }
    t0 += T; impacts.push(t0); v = Math.sqrt(v * v + 2 * G * h) * E; h = 0;
  }
  return { y: 0, impacts, bounce: n, since: lt - t0 };
}

export async function buildShots(renderer, ctx) {
  if (window.__lab) { const { buildLab } = await import('./lab.js'); return buildLab(renderer, ctx, window.__lab); }
  const W = ctx.W, H = ctx.H;
  const aspect = W / H;
  const shots = [];
  const cam = new THREE.PerspectiveCamera(28, aspect, 0.01, 900);

  // =========================================================== PAN WORLD (scenes 1-4)
  const pan = new PanSet(renderer, { W, H });
  const S = pan.scene;
  const KPOS = new THREE.Vector3(0, 0.262, 0);
  const kf = new THREE.Group(); // kernel frame (local: +Y crown, +Z germ face which lies facing up)
  kf.position.copy(KPOS);
  const REST = new THREE.Euler(-Math.PI / 2 + 0.05, -1.95, 0.12, 'YXZ');
  const qRest = new THREE.Quaternion().setFromEuler(REST);
  kf.rotation.copy(REST);
  S.add(kf);
  const kernel = makeKernelMesh(); kf.add(kernel);
  const kMat = kernel.material; const kU = kMat.userData.uniforms;
  kMat.clipShadows = true;
  {
    const { radiusMap } = getKernelAssets();
    const rr = radiusAt(radiusMap, RUPTURE_DIR.x, RUPTURE_DIR.y, RUPTURE_DIR.z);
    kU.uCrackOrigin.value.copy(RUPTURE_DIR).multiplyScalar(rr);
  }
  const ghost = makeGhostKernel(); ghost.visible = false; kf.add(ghost);
  const steam = makeTrappedSteam(800); steam.visible = false; steam.renderOrder = 2; kf.add(steam);
  steam.material.uniforms.uViewH.value = H;
  const burst = new BurstRig(); burst.group.visible = false; kf.add(burst.group);
  burst.fU.uDetail.value = 0.45;
  const spray = makeBurstSpray(1100); spray.visible = false; S.add(spray);
  spray.material.uniforms.uViewH.value = H;
  const bubbles = makeOilBubbles(110); S.add(bubbles);
  // droplets exposed on the cut face (S3b) + their vapour
  const cutDropMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0, transmission: 1, thickness: 0.03, ior: 1.33, clearcoat: 1, attenuationColor: new THREE.Color(0.6, 0.85, 1.0), attenuationDistance: 0.2, envMapIntensity: 2.2, emissive: new THREE.Color(0.05, 0.16, 0.42) });
  const cutDropLocal = [];
  { const r = mulberry32(77); while (cutDropLocal.length < 46) { const x = (r() - 0.5) * 0.6, y = (r() - 0.5) * 0.8; if ((x / 0.3) ** 2 + ((y - 0.02) / 0.4) ** 2 > 0.75) continue; cutDropLocal.push({ x, y, s: 0.01 + Math.pow(r(), 2) * 0.026, ph: r() }); } }
  const cutDrops = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 24, 16), cutDropMat, cutDropLocal.length); cutDrops.visible = false; cutDrops.frustumCulled = false; S.add(cutDrops);
  const vapor = makeVapor(cutDropLocal.map(() => new THREE.Vector3()), 14); vapor.visible = false; S.add(vapor);
  vapor.material.uniforms.uViewH.value = H;
  const gauge = buildGauge(); gauge.visible = false; S.add(gauge);
  // soft backlight disc (bullet-time silhouettes + god-ray source)
  const backDisc = new THREE.Mesh(new THREE.CircleGeometry(1, 64), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uI: { value: 0 } },
    vertexShader: 'varying vec2 vU; void main(){ vU = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: 'uniform float uI; varying vec2 vU; void main(){ float d = length(vU-0.5)*2.0; float a = exp(-d*d*3.0); gl_FragColor = vec4(vec3(1.0,0.86,0.62)*a*uI, a); }'
  }));
  backDisc.visible = false; S.add(backDisc);

  // popcorn extent (for keeping the growing popcorn above the pan and for resting contact)
  const foamPos = burst.foam.geometry.attributes.position;
  const foamSample = []; for (let i = 0; i < foamPos.count; i += 5) foamSample.push(new THREE.Vector3(foamPos.getX(i), foamPos.getY(i), foamPos.getZ(i)));
  const lowestFor = (q) => { let m = 1e9; const v = new THREE.Vector3(); for (const p of foamSample) { v.copy(p).applyQuaternion(q); if (v.y < m) m = v.y; } return m; };
  const popBottom = -lowestFor(qRest);
  const liftFor = (bt) => Math.max(0, popBottom - KPOS.y + 0.05) * smoothstep(0.03, 0.55, bt);

  const defaultRim = new THREE.Vector3(2, 2.2, -5);
  let lastSide = null;
  function setLightsToMaterials() {
    const l0 = pan.key.position.clone().normalize(), l1 = pan.rim.position.clone().normalize();
    const c0 = pan.key.color.clone().multiplyScalar(pan.key.intensity * 0.35), c1 = pan.rim.color.clone().multiplyScalar(pan.rim.intensity * 0.35);
    kU.uL0Dir.value.copy(l0); kU.uL0Col.value.copy(c0); kU.uL1Dir.value.copy(l1); kU.uL1Col.value.copy(c1);
    burst.setLights(l0, c0, l1, c1);
  }
  // reset the whole set to defaults; each shot overrides what it needs
  function world(t, o = {}) {
    pan.setTime(t);
    const j = o.tremble ?? 0;
    const q = o.quat || qRest;
    kf.quaternion.copy(q);
    if (j > 0) kf.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(SN.noise(t * 31, 0.1, 0) * 0.05 * j, SN.noise(t * 27, 4.1, 0) * 0.06 * j, SN.noise(t * 35, 8.1, 0) * 0.07 * j)));
    const base = o.pos || KPOS;
    kf.position.set(base.x + SN.noise(t * 23, 2.2, 0) * 0.012 * j, base.y + Math.max(0, SN.noise(t * 40, 5.5, 0)) * 0.022 * j * j, base.z + SN.noise(t * 25, 9.9, 0) * 0.012 * j);
    kf.scale.set(1, 1, 1);
    kf.updateMatrixWorld(true);
    kernel.visible = o.solid ?? true;
    kU.uTremble.value = j * 0.6; kU.uTime.value = t; kU.uBulge.value = o.bulge ?? 0; kU.uCrack.value = o.crack ?? 0; kU.uThermal.value = o.thermal ?? 0; kU.uInnerGlow.value = o.innerGlow ?? 0;
    const cap = o.cap || null;
    kU.uCap.value = cap ? 1 : 0;
    kMat.clippingPlanes = cap ? [cap] : null;
    const side = cap ? THREE.DoubleSide : THREE.FrontSide;
    if (side !== lastSide) { kMat.side = side; kMat.needsUpdate = true; lastSide = side; }
    if (cap) kU.uCapPlane.value.set(cap.normal.x, cap.normal.y, cap.normal.z, cap.constant);
    ghost.visible = !!o.ghost; steam.visible = !!o.steam; burst.group.visible = !!o.burst; spray.visible = !!o.spray;
    cutDrops.visible = !!o.cutDrops; vapor.visible = !!o.vapor; gauge.visible = !!o.gauge; backDisc.visible = !!o.backDisc;
    if (o.ghost) ghost.userData.set({ uTime: t, uBulge: o.bulge ?? 0, uTremble: j * 0.6, uGlow: o.innerGlow ?? 0, uOpacity: o.ghostOpacity ?? 1 });
    if (o.spray) { const su = spray.material.uniforms; su.uOrigin.value.copy(kf.position); su.uBias.value.copy(RUPTURE_DIR).applyQuaternion(kf.quaternion).setY(0.6).normalize(); su.uAlpha.value = o.sprayAlpha ?? 1; }
    pan.key.intensity = o.keyI ?? 2.6; pan.rim.intensity = o.rimI ?? 4.0;
    pan.rim.position.copy(o.rimPos || defaultRim);
    const hg = o.heatGlow ?? 0;
    pan.panMat.userData.uniforms.uHeatGlow.value = hg;
    pan.panMat.userData.uniforms.uHeatCenter.value.set(kf.position.x, 0, kf.position.z);
    pan.heatLight.intensity = 0; pan.fill.groundColor.setRGB(0.5 + 0.9 * hg, 0.35 + 0.1 * hg, 0.22 - 0.12 * hg); pan.fill.intensity = 0.25 + 0.5 * hg;
    const contact = clamp(1 - (kf.position.y - KPOS.y) / 1.2, 0, 1);
    pan.panMat.userData.uniforms.uAo.value.set(kf.position.x, 0, kf.position.z, 0.42 * (o.aoScale ?? 1) * (0.6 + 0.4 * contact));
    const bi = o.bubbles ?? 1;
    bubbles.visible = bi > 0; if (bi > 0) bubbles.userData.update(t, kf.position.x, kf.position.z, Math.min(bi, 1.6));
    setLightsToMaterials();
  }
  const kernelWorld = (lx, ly, lz) => new THREE.Vector3(lx, ly, lz).applyMatrix4(kf.matrixWorld);
  const rupturePoint = () => kernelWorld(kU.uCrackOrigin.value.x, kU.uCrackOrigin.value.y, kU.uCrackOrigin.value.z);
  const camDist = () => cam.position.distanceTo(kf.position);

  // ---------------------------------------------------------------- S1a hook macro: tension push-in
  {
    const s = shotT('S1a_hook_macro');
    const R = rigTimeline({ dist: 5.2, az: 34, el: 22, tx: 0, ty: 0.26, tz: 0, fov: 24, roll: -4 }, [
      { at: 0, dur: 2.62, dist: 2.05, az: 18, el: 15, fov: 21, roll: 1.5, ease: 'power2.in' }
    ]);
    shots.push({ ...s, scene: S, camera: cam, samples: 2,
      pose(t) { const lt = t - s.start; const k = lt / 2.62; world(t, { tremble: 0.1 + 0.75 * Math.pow(k, 2.4) }); applyRig(cam, R.seek(lt)); shake(cam, t, 0.001 + 0.003 * k); },
      post(t) { return { exposure: 0.9, focus: camDist() - 0.12, aperture: 22, bloom: 0.07, vignette: 0.34, temperature: 0.12, contrast: 1.12, saturation: 1.26 }; }
    });
  }
  // ---------------------------------------------------------------- S1b "معصبة كذا": snap zoom + violent tremble
  {
    const s = shotT('S1b_angry');
    shots.push({ ...s, scene: S, camera: cam, samples: 3, shutter: 0.6,
      pose(t) { const lt = t - s.start; const k = easeOut(clamp(lt / 0.12, 0, 1));
        world(t, { tremble: 1.7, heatGlow: 0.1 });
        applyRig(cam, { dist: lerp(2.05, 1.85, k), az: 12, el: 16, tx: 0, ty: 0.27, tz: 0, fov: lerp(21, 18, k), roll: 3 });
        shake(cam, t, 0.01, 22); },
      post(t) { const lt = t - s.start; return { exposure: 0.95, focus: camDist() - 0.1, aperture: 22, bloom: 0.08, vignette: 0.42, zoomBlur: lt < 0.1 ? 0.08 * (1 - lt / 0.1) : 0, temperature: 0.2, contrast: 1.16, saturation: 1.3 }; }
    });
  }
  // ---------------------------------------------------------------- S1c flash-forward: a split-second glimpse of the burst
  {
    const s = shotT('S1c_flashforward');
    shots.push({ ...s, scene: S, camera: cam, samples: 3, shutter: 0.7,
      pose(t) { const lt = t - s.start; const bt = 0.1 + lt / 0.3 * 0.5;
        const camDir = new THREE.Vector3(Math.sin(D2R(40)), 0, Math.cos(D2R(40))).negate();
        world(t, { solid: false, burst: true, spray: true, backDisc: true, rimI: 9, rimPos: camDir.clone().multiplyScalar(6).setY(3), bubbles: 0.6, pos: new THREE.Vector3(0, KPOS.y + liftFor(bt), 0) });
        burst.set(bt, t); spray.material.uniforms.uBT.value = bt;
        applyRig(cam, { dist: 3.6, az: 40 + lt * 40, el: 8, tx: 0, ty: kf.position.y + 0.2, tz: 0, fov: 32, roll: -9 });
        backDisc.position.copy(kf.position).add(camDir.clone().multiplyScalar(8)).add(new THREE.Vector3(0, 1.5, 0)); backDisc.scale.setScalar(4.5); backDisc.lookAt(cam.position); backDisc.material.uniforms.uI.value = 5;
        shake(cam, t, 0.012, 18); },
      post(t) { const lt = t - s.start; const sp = backDisc.position.clone().project(cam);
        return { exposure: 1.0, focus: camDist(), aperture: 12, bloom: 0.15, flash: Math.max(0, 1 - lt / 0.07) * 0.9, godray: 0.35, godrayPos: [sp.x * 0.5 + 0.5, sp.y * 0.5 + 0.5], vignette: 0.35, saturation: 1.2, contrast: 1.1 }; }
    });
  }
  // ---------------------------------------------------------------- S1d tape-rewind back to the intact kernel
  {
    const s = shotT('S1d_rewind');
    shots.push({ ...s, scene: S, camera: cam, samples: 4, shutter: 0.9,
      pose(t) { const lt = clamp((t - s.start) / (s.end - s.start), 0, 1); const bt = Math.max(0, 0.6 * Math.pow(1 - lt / 0.8, 1.5) * (lt < 0.8 ? 1 : 0));
        const intact = bt <= 0.0001;
        world(t, { solid: intact, burst: !intact, spray: !intact, tremble: 0.2, bubbles: 1, pos: new THREE.Vector3(0, KPOS.y + liftFor(bt), 0) });
        burst.set(bt, t); spray.material.uniforms.uBT.value = bt;
        const e = easeInOut(lt);
        applyRig(cam, { dist: lerp(3.6, 1.5, e), az: lerp(52, 16, e), el: lerp(8, 17, e), tx: 0, ty: lerp(kf.position.y + 0.2, 0.25, e), tz: 0, fov: lerp(32, 24, e), roll: lerp(-9, 0, e) }); },
      post(t) { const lt = (t - s.start) / (s.end - s.start); return { exposure: 0.95, focus: camDist(), aperture: 16, bloom: 0.1, rewind: Math.sin(Math.PI * Math.min(1, lt * 1.05)) * 0.9, whip: [0, -0.02 * Math.sin(Math.PI * lt)], vignette: 0.38 }; }
    });
  }
  // ---------------------------------------------------------------- S2a "شوف": the kernel freezes, camera swings to the side
  {
    const s = shotT('S2a_look');
    const R = rigTimeline({ dist: 3.2, az: 16, el: 17, tx: 0, ty: 0.26, tz: 0, fov: 22, roll: 0 }, [
      { at: 0.0, dur: 0.75, dist: 3.5, az: -42, el: 28, ease: 'power3.out' }
    ]);
    shots.push({ ...s, scene: S, camera: cam, samples: 2,
      pose(t) { const lt = t - s.start; world(s.start + lt * 0.1, { tremble: 0 }); applyRig(cam, R.seek(lt)); },
      post(t) { const lt = t - s.start; return { exposure: 0.95, focus: camDist() - 0.06, aperture: 22, bloom: 0.07, vignette: 0.3, saturation: lerp(0.55, 1.22, easeOut(clamp(lt / 0.35, 0, 1))), contrast: 1.12, flash: Math.max(0, 1 - lt / 0.06) * 0.25 }; }
    });
  }
  // ---------------------------------------------------------------- S2b dive through the hull -> anatomical cutaway
  {
    const s = shotT('S2b_dive');
    const P = new THREE.Plane(); const fwd = new THREE.Vector3();
    const DIVE = 0.55;
    shots.push({ ...s, scene: S, camera: cam, samples: 2,
      pose(t) {
        const lt = t - s.start; const dur = s.end - s.start;
        if (lt < DIVE) {
          const k = clamp(lt / DIVE, 0, 1);
          world(t, {});
          applyRig(cam, { dist: lerp(3.5, 0.04, easeIn(k)), az: lerp(-42, -55, k), el: lerp(28, 48, k), tx: 0, ty: 0.26, tz: 0, fov: lerp(22, 40, k), roll: 0 });
          cam.getWorldDirection(fwd);
          P.setFromNormalAndCoplanarPoint(fwd, cam.position.clone().addScaledVector(fwd, 0.05));
          world(t, { cap: camDist() < 0.5 ? P : null, keyI: 3.0 });
        } else {
          const k2 = easeInOut(clamp((lt - DIVE) / (dur - DIVE), 0, 1));
          applyRig(cam, { dist: 1, az: -55, el: 48, tx: 0, ty: 0.26, tz: 0, fov: 40 });
          cam.getWorldDirection(fwd);
          world(t, {});
          P.setFromNormalAndCoplanarPoint(fwd, kf.position.clone().addScaledVector(fwd, -0.02));
          world(t, { cap: P, keyI: 3.0 });
          applyRig(cam, { dist: lerp(0.12, 3.1, easeOut(k2)), az: lerp(-55, -30, k2), el: lerp(48, 44, k2), tx: 0, ty: 0.26, tz: 0, fov: lerp(40, 24, k2), roll: lerp(0, -4, k2) });
        }
      },
      post(t) { const lt = t - s.start; return { exposure: 0.98, focus: Math.max(0.12, camDist() - 0.04), aperture: lt < DIVE ? 8 : 16, bloom: 0.07, vignette: 0.3, saturation: 1.18, contrast: 1.08, zoomBlur: lt > 0.35 && lt < 0.65 ? 0.07 * Math.sin((lt - 0.35) / 0.3 * Math.PI) : 0 }; },
      labels(t) { const lt = t - s.start; if (lt < 0.8) return [];
        return [{ id: 'hull', text: 'القشرة', world: kernelWorld(0.33, -0.12, 0.02), side: 'right', opacity: clamp((lt - 0.8) / 0.18, 0, 1) },
                { id: 'starch', text: 'النشا', world: kernelWorld(-0.04, 0.1, -0.02), side: 'left', opacity: clamp((lt - 1.0) / 0.18, 0, 1) }]; }
    });
  }

  // =========================================================== MICRO WORLD (S2c): flight through the starch
  const micro = new THREE.Scene();
  micro.environment = makeStudioEnv(renderer, ENV_PRESETS.interiorAmber); micro.environmentIntensity = 0.8;
  micro.background = new THREE.Color(1.35, 0.86, 0.42);
  micro.fog = new THREE.FogExp2(new THREE.Color(1.1, 0.68, 0.3), 0.075);
  const tunnel = (z) => new THREE.Vector3(0.25 * Math.sin(z * 0.45), 0.2 * Math.sin(z * 0.31 + 1.0), z);
  const SW = buildStarchWorld({ box: [9, 7, 16], carve: (p) => { const c = tunnel(p.z); return Math.hypot(p.x - c.x, p.y - c.y) < 1.15 && p.z < 0.5; } });
  micro.add(SW.granules, SW.droplets);
  const mKey = new THREE.DirectionalLight(new THREE.Color(1, 0.9, 0.75), 2.0); mKey.position.set(-2, 6, 3); micro.add(mKey);
  const mBack = new THREE.DirectionalLight(new THREE.Color(1, 0.6, 0.25), 2.6); mBack.position.set(1, 1, -8); micro.add(mBack);
  const mLamp = new THREE.PointLight(new THREE.Color(1, 0.88, 0.7), 6, 6, 1.6); micro.add(mLamp); // light carried by the camera (scientific scope light)
  micro.add(new THREE.HemisphereLight(0xffe0b0, 0x603010, 0.45));
  const mcam = new THREE.PerspectiveCamera(42, aspect, 0.01, 200);
  {
    const s = shotT('S2c_micro');
    const zA = 0.3, zB = -5.6;
    const endZ = zB;
    const hero = SW.droplets.userData.drops.filter((d) => d.wall && d.p.z < endZ - 1.2 && d.p.z > endZ - 3.2).sort((a, b) => b.r - a.r)[0] || SW.droplets.userData.drops[0];
    shots.push({ ...s, scene: micro, camera: mcam, samples: 2,
      pose(t) { const lt = t - s.start; const k = lt / (s.end - s.start);
        const z = lerp(zA, zB, 1 - Math.pow(1 - k, 1.8));
        const c = tunnel(z);
        mcam.position.copy(c);
        const ahead = tunnel(z - 2.5);
        const look = ahead.clone().lerp(hero.p, smoothstep(0.4, 0.9, k) * 0.6);
        mcam.up.set(0, 1, 0); mcam.lookAt(look); mcam.rotateZ(D2R(lerp(-8, 5, k))); mcam.updateMatrixWorld();
        mLamp.position.copy(c).add(new THREE.Vector3(0.3, 0.4, 0.2));
        SW.droplets.userData.update(t, smoothstep(0.55, 0.75, k)); },
      post(t) { const lt = t - s.start; const fd = mcam.position.distanceTo(hero.p);
        return { exposure: 0.95, focus: fd, aperture: 9, bloom: 0.1, bloomThreshold: 1.1, vignette: 0.38, saturation: 1.12, contrast: 1.06, flash: Math.max(0, 1 - lt / 0.12) * 0.4, flashColor: [1, 0.85, 0.6] }; },
      labels(t) { const lt = t - s.start; if (lt < 1.25) return []; return [{ id: 'water', text: 'الموية', world: hero.p.clone(), side: 'right', opacity: clamp((lt - 1.25) / 0.18, 0, 1), color: 'blue' }]; }
    });
  }

  // ---------------------------------------------------------------- S3a "ولما تسخنها": heat source below, glowing pan + haze
  {
    const s = shotT('S3a_heat');
    const R = rigTimeline({ dist: 3.6, az: 62, el: 3.5, tx: 0, ty: 0.22, tz: 0, fov: 30, roll: 0 }, [{ at: 0, dur: 1.04, dist: 3.0, az: 50, el: 6, ease: 'power1.inOut' }]);
    shots.push({ ...s, scene: S, camera: cam, samples: 2,
      pose(t) { const lt = t - s.start; const k = clamp(lt / 0.8, 0, 1); world(t, { tremble: 0.12, heatGlow: 0.15 + 0.85 * easeInOut(k), bubbles: 1 + 0.6 * k, keyI: 2.2 }); applyRig(cam, R.seek(lt)); },
      post(t) { const lt = t - s.start; return { exposure: 0.95, focus: camDist(), aperture: 16, bloom: 0.12, heat: 1.0 + lt, heatRect: [0, 0.0, 1, 0.7], heatScale: 14, vignette: 0.34, temperature: 0.35, saturation: 1.2, contrast: 1.1 }; }
    });
  }
  // ---------------------------------------------------------------- S3b cutaway from above: heat creeps inward, droplets boil into vapour
  const capFixed = new THREE.Plane();
  const nLocalZ = new THREE.Vector3();
  function cutawayPlane() { nLocalZ.set(0, 0, -1).applyQuaternion(kf.quaternion); return capFixed.setFromNormalAndCoplanarPoint(nLocalZ, kf.position); }
  const m4 = new THREE.Matrix4();
  function placeCutDrops(t, boil) {
    const srcs = vapor.geometry.attributes.aSrc;
    cutDropLocal.forEach((d, i) => {
      const life = clamp(1.25 - boil * (0.7 + d.ph * 0.9), 0, 1);
      const s = d.s * life * (1 + 0.18 * Math.sin(t * 45 + d.ph * 20) * boil);
      const p = kernelWorld(d.x, d.y, 0.0);
      m4.compose(p, kf.quaternion, new THREE.Vector3(s + 1e-5, s + 1e-5, s * 0.55 + 1e-5));
      cutDrops.setMatrixAt(i, m4);
    });
    cutDrops.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < srcs.count; i++) { const d = cutDropLocal[i % cutDropLocal.length]; const p = kernelWorld(d.x, d.y, 0.01); srcs.setXYZ(i, p.x, p.y, p.z); }
    srcs.needsUpdate = true;
  }
  {
    const s = shotT('S3b_steam');
    shots.push({ ...s, scene: S, camera: cam, samples: 2,
      pose(t) { const lt = t - s.start; const k = lt / (s.end - s.start);
        const o = { tremble: 0.08 + 0.15 * k, heatGlow: 1.0, thermal: 0.1 + k * 0.9, cutDrops: true, vapor: true, keyI: 2.8, bubbles: 1.4, innerGlow: 0.1 * k };
        world(t, o); world(t, { ...o, cap: cutawayPlane() });
        placeCutDrops(t, smoothstep(0.05, 0.9, k));
        const vu = vapor.material.uniforms; vu.uTime.value = t; vu.uEmit.value = smoothstep(0.08, 0.55, k); vu.uUp.value.set(0, 1, 0); vu.uRise.value = 0.6; vu.uSize.value = 0.075; vu.uAlpha.value = 0.4;
        // camera above the cut face, crown pointing up in frame
        const crown = new THREE.Vector3(0, 1, 0).applyQuaternion(kf.quaternion).setY(0).normalize();
        const side = new THREE.Vector3().crossVectors(crown, new THREE.Vector3(0, 1, 0));
        cam.position.copy(kf.position).addScaledVector(new THREE.Vector3(0, 1, 0), lerp(2.9, 2.6, k)).addScaledVector(crown, lerp(-1.3, -1.05, k)).addScaledVector(side, lerp(0.3, -0.25, k));
        cam.up.copy(crown); cam.lookAt(kf.position.x, kf.position.y + 0.02, kf.position.z);
        cam.rotateZ(D2R(lerp(2, -3, k)));
        if (cam.fov !== 30) { cam.fov = 30; cam.updateProjectionMatrix(); } cam.updateMatrixWorld(); },
      post(t) { return { exposure: 0.98, focus: camDist(), aperture: 12, bloom: 0.1, heat: 0.6, heatRect: [0, 0, 1, 0.5], vignette: 0.3, saturation: 1.15, contrast: 1.08 }; },
      labels(t) { const lt = t - s.start; return [{ id: 'steam', text: 'بخار', world: kernelWorld(0.02, 0.05, 0.22), side: 'left', opacity: clamp((lt - 0.55) / 0.2, 0, 1) }]; }
    });
  }
  // ---------------------------------------------------------------- S3c x-ray hull: the steam is trapped, bouncing faster and faster
  const steamSpeed = (t) => 0.25 + 1.5 * smoothstep(10.8, 15.6, t) + 2.6 * smoothstep(14.2, 15.6, t);
  const travelAt = (t) => { let sum = 0; const dt = 1 / 600; for (let x = 9.0; x < t; x += dt) sum += steamSpeed(x) * dt; return sum; };
  function ghostWorld(t, extra = {}) {
    const p = smoothstep(10.8, 15.6, t);
    world(t, { solid: false, ghost: true, steam: true, tremble: 0.12 + 0.9 * p, bulge: 0.2 + 0.8 * p, heatGlow: 1.0, innerGlow: 0.2 + 0.6 * p, bubbles: 1.4, ...extra });
    const u = steam.material.uniforms; u.uTravel.value = travelAt(t); u.uTime.value = t; u.uSize.value = 0.026 + 0.01 * p; u.uHot.value = p; u.uFill.value = 0.82 + 0.06 * p;
  }
  {
    const s = shotT('S3c_trapped');
    const R = rigTimeline({ dist: 4.4, az: 30, el: 24, tx: 0, ty: 0.26, tz: 0, fov: 26, roll: 0 }, [{ at: 0, dur: 2.38, dist: 3.7, az: -20, el: 32, roll: -3, ease: 'sine.inOut' }]);
    shots.push({ ...s, scene: S, camera: cam, samples: 3, shutter: 0.6,
      pose(t) { ghostWorld(t); applyRig(cam, R.seek(t - s.start)); },
      post(t) { return { exposure: 0.95, focus: camDist(), aperture: 10, bloom: 0.12, bloomThreshold: 1.0, heat: 0.5, heatRect: [0, 0, 1, 0.45], vignette: 0.34, saturation: 1.15, contrast: 1.1 }; },
      labels(t) { const lt = t - s.start; return [{ id: 'hull2', text: 'القشرة', world: kernelWorld(0.36, -0.05, 0.05), side: 'right', opacity: clamp((lt - 1.4) / 0.2, 0, 1) }]; }
    });
  }
  // ---------------------------------------------------------------- S4a "ويزيد الضغط": gauge slides in, needle climbs
  // gauge screwed into the top of the kernel (stem down into the hull, dial facing the camera)
  const GSTEM = new THREE.Vector3(0, -0.26, 1.42);
  function mountGauge(scale, camPos) {
    const Z = new THREE.Vector3(0, -1, 0);
    const Y = new THREE.Vector3().subVectors(camPos, kf.position).setY(0).normalize();
    const X = new THREE.Vector3().crossVectors(Y, Z).normalize();
    const M = new THREE.Matrix4().makeBasis(X, Y, Z);
    const tip = kernelWorld(0.02, 0.06, 0.2);
    const off = GSTEM.clone().multiplyScalar(scale).applyMatrix4(M);
    gauge.quaternion.setFromRotationMatrix(M); gauge.scale.setScalar(scale);
    gauge.position.copy(tip).sub(off); gauge.updateMatrixWorld(true);
  }
  const gaugeValue = (t) => clamp(0.1 + 0.42 * smoothstep(13.2, 14.1, t) + 0.25 * smoothstep(14.28, 14.95, t) + 0.21 * smoothstep(14.97, 15.55, t) + 0.012 * Math.sin(t * 70) * smoothstep(14.5, 15.5, t), 0, 1.0);
  {
    const s = shotT('S4a_gauge');
    shots.push({ ...s, scene: S, camera: cam, samples: 2,
      pose(t) { const lt = t - s.start; ghostWorld(t, { gauge: true });
        applyRig(cam, { dist: lerp(3.6, 3.2, lt / 1.08), az: 14, el: 12, tx: 0, ty: 0.62, tz: 0, fov: 28, roll: 2 });
        const drop = 1 - easeOut(clamp(lt / 0.22, 0, 1));
        mountGauge(0.3, cam.position); gauge.position.y += drop * 1.2;
        gauge.updateMatrixWorld(true);
        gauge.userData.setValue(gaugeValue(t)); },
      post(t) { return { exposure: 0.96, focus: cam.position.distanceTo(gauge.position), aperture: 10, bloom: 0.1, vignette: 0.32, saturation: 1.15, contrast: 1.1, heat: 0.4, heatRect: [0, 0, 1, 0.4] }; }
    });
  }
  // ---------------------------------------------------------------- S4b "ويزيد": outside, tremble + spreading micro-cracks
  {
    const s = shotT('S4b_out');
    shots.push({ ...s, scene: S, camera: cam, samples: 3, shutter: 0.6,
      pose(t) { const lt = t - s.start; const k = lt / (s.end - s.start);
        world(t, { tremble: 1.0 + 0.5 * k, bulge: 0.9, crack: 0.2 + 0.4 * k, heatGlow: 1.0, innerGlow: 0.35, bubbles: 1.6 });
        applyRig(cam, { dist: lerp(2.7, 2.0, easeIn(k)), az: lerp(-30, -16, k), el: 22, tx: 0, ty: 0.28, tz: 0, fov: 22, roll: -6 }); shake(cam, t, 0.006, 20); },
      post(t) { return { exposure: 0.96, focus: camDist() - 0.1, aperture: 22, bloom: 0.1, vignette: 0.38, heat: 0.8, heatRect: [0, 0, 1, 0.5], saturation: 1.25, contrast: 1.14 }; }
    });
  }
  // ---------------------------------------------------------------- S4c "ويزيد": rapid intercut inside -> gauge -> rupture point
  {
    const s = shotT('S4c_in');
    shots.push({ ...s, scene: S, camera: cam, samples: 3, shutter: 0.7,
      pose(t) { const lt = t - s.start;
        if (lt < 0.22) { ghostWorld(t); applyRig(cam, { dist: 3.6 - lt * 3, az: -60 + lt * 60, el: 35, tx: 0, ty: 0.26, tz: 0, fov: 26, roll: 8 }); shake(cam, t, 0.01, 25); }
        else if (lt < 0.44) { ghostWorld(t, { gauge: true }); applyRig(cam, { dist: 3, az: 14, el: 12, tx: 0, ty: 0.62, tz: 0, fov: 28 }); mountGauge(0.3, cam.position); const gc = gauge.position.clone(); applyRig(cam, { dist: 1.05, az: 14, el: 8, tx: gc.x, ty: gc.y, tz: gc.z, fov: 26, roll: -5 }); gauge.userData.setValue(gaugeValue(t)); shake(cam, t, 0.012, 30); }
        else { const k = (lt - 0.44) / 0.23; world(t, { tremble: 1.8, bulge: 1.0, crack: 0.6 + 0.35 * k, heatGlow: 1.0, innerGlow: 0.5, bubbles: 1.6 });
          const rp = rupturePoint();
          applyRig(cam, { dist: lerp(1.4, 1.1, k), az: -10, el: 40, tx: rp.x, ty: rp.y, tz: rp.z, fov: 22, roll: 4 }); shake(cam, t, 0.01, 28); } },
      post(t) { const lt = t - s.start; let focus = camDist(); if (lt >= 0.22 && lt < 0.44) focus = cam.position.distanceTo(gauge.position); if (lt >= 0.44) focus = cam.position.distanceTo(rupturePoint());
        return { exposure: 0.97, focus, aperture: 18, bloom: 0.12, vignette: 0.4, saturation: 1.25, contrast: 1.15, heat: 0.6, heatRect: [0, 0, 1, 0.5], flash: (lt < 0.03 || (lt > 0.22 && lt < 0.25) || (lt > 0.44 && lt < 0.47)) ? 0.12 : 0 }; }
    });
  }
  // ---------------------------------------------------------------- S4d the silence before: hold on the rupture point
  {
    const s = shotT('S4d_hold');
    shots.push({ ...s, scene: S, camera: cam, samples: 2,
      pose(t) { const lt = t - s.start; world(15.6 + lt * 0.05, { tremble: 0.06, bulge: 1.05, crack: 0.97, heatGlow: 0.9, innerGlow: 0.6, bubbles: 0.5 });
        const rp = rupturePoint();
        applyRig(cam, { dist: lerp(1.15, 1.0, lt / 0.3), az: -14, el: 38, tx: rp.x, ty: rp.y, tz: rp.z, fov: 22, roll: 2 }); },
      post(t) { return { exposure: 0.85, focus: cam.position.distanceTo(rupturePoint()), aperture: 20, bloom: 0.08, vignette: 0.52, saturation: 1.05, contrast: 1.18 }; }
    });
  }
  // ---------------------------------------------------------------- S4e BOOM: ultra slow-motion bullet time
  const s4e = shotT('S4e_boom'), s4f = shotT('S4f_land');
  const boomDur = s4e.end - s4e.start;
  const boomBT = (lt) => {
    if (lt < 0.16) return 0.085 * easeOut(lt / 0.16);
    if (lt < boomDur - 0.4) return 0.085 + 0.8 * (1 - Math.pow(1 - (lt - 0.16) / (boomDur - 0.56), 1.5));
    return 0.885 + 0.115 * easeOut(clamp((lt - (boomDur - 0.4)) / 0.4, 0, 1));
  };
  const APEX = 2.6; // popcorn hang height above the rest contact (units)
  const tumbleAxis = new THREE.Vector3(0.4, 0.2, 1).normalize();
  const boomQuat = (lt) => qRest.clone().premultiply(new THREE.Quaternion().setFromAxisAngle(tumbleAxis, 0.35 * lt / boomDur));
  const boomY = (lt) => { const k = lt / boomDur; const bt = boomBT(lt); return KPOS.y + Math.max(liftFor(bt), APEX * (1 - Math.pow(1 - k, 2))); };
  {
    const s = s4e;
    shots.push({ ...s, scene: S, camera: cam, samples: 2,
      pose(t) { const lt = t - s.start; const bt = boomBT(lt); const k = lt / boomDur;
        const az = lerp(-40, 150, easeInOut(k)), el = lerp(12, 20, k);
        const ky = boomY(lt);
        applyRig(cam, { dist: lerp(3.4, 7.4, easeOut(clamp(lt / 1.6, 0, 1))), az, el, tx: 0, ty: ky + 0.15, tz: 0, fov: 30, roll: lerp(-6, 4, k) });
        const camDir = new THREE.Vector3().subVectors(new THREE.Vector3(0, ky, 0), cam.position).setY(0).normalize();
        world(t, { solid: false, burst: true, spray: true, backDisc: true, rimI: 7, rimPos: camDir.clone().multiplyScalar(6).setY(3), keyI: 2.6, heatGlow: 0.6, bubbles: 1, quat: boomQuat(lt), pos: new THREE.Vector3(0, ky, 0) });
        burst.set(bt, s.start + lt * 0.25); spray.material.uniforms.uBT.value = bt;
        backDisc.position.copy(kf.position).addScaledVector(camDir, 8).add(new THREE.Vector3(0, 1.6, 0)); backDisc.scale.setScalar(5.5); backDisc.lookAt(cam.position); backDisc.material.uniforms.uI.value = 2.6;
        shake(cam, t, lt < 0.25 ? 0.02 * (1 - lt / 0.25) : 0.0012, 14); },
      post(t) { const lt = t - s.start; const sp = backDisc.position.clone().project(cam);
        return { exposure: 0.9, focus: camDist() - 0.3, aperture: 12, bloom: 0.1, bloomThreshold: 1.1, flash: Math.max(0, 1 - lt / 0.1), godray: 0.3, godrayPos: [sp.x * 0.5 + 0.5, sp.y * 0.5 + 0.5], godrayDecay: 0.965, vignette: 0.3, saturation: 1.18, contrast: 1.14, temperature: 0.1 }; }
    });
  }
  // ---------------------------------------------------------------- S4f speed ramp back to real time: the popcorn drops and bounces
  const G = 110, E = 0.42;
  const landImpacts = ballistic(10, APEX, 0, G, E).impacts;
  window.__bounceTimes = landImpacts.slice(0, 4).map((x) => +(s4f.start + x).toFixed(3));
  {
    const s = s4f;
    const q0 = boomQuat(boomDur);
    const spinAxis = new THREE.Vector3(0.2, 0.3, 1).normalize();
    const qEnd = q0.clone().premultiply(new THREE.Quaternion().setFromAxisAngle(spinAxis, 0.9));
    const drift = new THREE.Vector3(0.35, 0, -0.2);
    shots.push({ ...s, scene: S, camera: cam, samples: 3, shutter: 0.75,
      pose(t) { const lt = t - s.start;
        const b = ballistic(lt, APEX, 0, G, E);
        const settle = smoothstep(0.0, landImpacts[1] || 0.5, lt);
        const q = q0.clone().slerp(qEnd, settle);
        const restY = -lowestFor(q);
        const x = drift.clone().multiplyScalar(Math.min(lt, landImpacts[2] || 0.6) / (landImpacts[2] || 0.6));
        world(t, { solid: false, burst: true, spray: true, sprayAlpha: Math.max(0, 1 - lt * 2.5), keyI: 2.7, rimI: 5.5, heatGlow: 0.4, bubbles: 1, quat: q, pos: new THREE.Vector3(x.x, restY + Math.max(0, b.y), x.z), aoScale: 2.6 });
        burst.set(1.0, s.start); spray.material.uniforms.uBT.value = 1.0 + lt;
        // impact squash
        let sq = 0; landImpacts.forEach((ti, i) => { const d = lt - ti; if (d > -0.004) sq += Math.exp(-Math.pow(d / 0.03, 2)) * 0.1 * Math.pow(E, i); });
        kf.scale.set(1 + sq * 0.5, 1 - sq, 1 + sq * 0.5); kf.updateMatrixWorld(true);
        const k = clamp(lt / (s.end - s.start), 0, 1);
        applyRig(cam, { dist: lerp(7.4, 8.0, easeOut(k)), az: lerp(150, 162, k), el: lerp(20, 15, k), tx: kf.position.x * 0.7, ty: lerp(KPOS.y + APEX + 0.15, 1.25, easeInOut(clamp(lt / 0.45, 0, 1))), tz: kf.position.z * 0.7, fov: 30, roll: lerp(4, 0, k) });
        const firstHit = landImpacts[0]; if (lt > firstHit) shake(cam, t, 0.004 * Math.exp(-(lt - firstHit) * 12), 30); },
      post(t) { const lt = t - s.start; return { exposure: 0.95, focus: camDist(), aperture: 10, bloom: 0.08, vignette: 0.3, saturation: 1.18, contrast: 1.08 }; }
    });
  }

  // =========================================================== scenes 5 & 6
  try {
    const mod = await import('./shots56.js');
    await mod.addLaterShots({ renderer, W, H, aspect, shots, shotT, applyRig, shake, rigTimeline, ballistic });
  } catch (e) { if (!String(e).includes('Failed to fetch') && !String(e).includes('404')) throw e; }

  shots.sort((a, b) => a.start - b.start);
  const director = {
    shots,
    shotAt(t) { for (const s of shots) if (t >= s.start && t < s.end) return s; return shots[shots.length - 1]; },
    anchors(t, camera, w, h) {
      const s = this.shotAt(t); if (!s.labels) return { t, shot: s.id, labels: [] };
      return { t, shot: s.id, labels: s.labels(t).map((L) => { const p = L.world.clone().project(camera); return { id: L.id, text: L.text, side: L.side, color: L.color, opacity: L.opacity, x: (p.x * 0.5 + 0.5) * w, y: (1 - (p.y * 0.5 + 0.5)) * h, behind: p.z > 1 }; }) };
    }
  };
  return director;
}
