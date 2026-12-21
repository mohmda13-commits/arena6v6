// HDR post-processing chain for offline rendering.
// scene (MSAA HDR) -> [shutter accumulation] -> heat haze -> bokeh DOF -> bloom -> god rays
// -> final: whip blur, chromatic aberration, AgX tonemap, grade, vignette, grain, flash.
import * as THREE from 'three';
import { NOISE, FS_VERT } from './glsl.js';

const TRI = new THREE.BufferGeometry();
TRI.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
const ORTHO = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

function pass(frag, uniforms = {}, opts = {}) {
  const m = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: FS_VERT, fragmentShader: frag, uniforms,
    depthTest: false, depthWrite: false, ...opts
  });
  const mesh = new THREE.Mesh(TRI, m); mesh.frustumCulled = false;
  return { m, mesh, u: m.uniforms };
}

const rt = (w, h, o = {}) => new THREE.WebGLRenderTarget(w, h, {
  type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
  depthBuffer: false, generateMipmaps: false, colorSpace: THREE.LinearSRGBColorSpace, ...o
});

const DEPTH_FN = /* glsl */`
uniform float uNear, uFar;
float linDepth(float d){ return (uNear*uFar)/((uFar-uNear)*d - uFar) * -1.0; }
`;

export const DEFAULT_POST = {
  exposure: 1.0,
  focus: 3.0, aperture: 0.0, maxCoc: 28.0, // aperture: CoC in px (full res) at infinity
  bloom: 0.08, bloomThreshold: 1.2, bloomKnee: 0.6, bloomRadius: 0.85,
  godray: 0.0, godrayPos: [0.5, 0.5], godrayDecay: 0.955, godrayDensity: 0.9, godrayThreshold: 1.0, godrayTint: [1, 0.85, 0.6],
  heat: 0.0, heatRect: [0, 0, 1, 0.5], heatScale: 18.0, heatSpeed: 1.0,
  whip: [0, 0], // directional blur in uv units
  zoomBlur: 0.0, zoomCenter: [0.5, 0.5],
  ca: 0.0015, vignette: 0.28, grain: 0.035, sharpen: 0.15,
  contrast: 1.05, saturation: 1.08, lift: [0, 0, 0], gamma: [1, 1, 1], gain: [1, 1, 1],
  temperature: 0.0, tint: 0.0, flash: 0.0, flashColor: [1, 1, 1], fade: 0.0, fadeColor: [1, 1, 1],
  rewind: 0.0
};

export class Post {
  constructor(renderer, W, H) {
    this.r = renderer; this.W = W; this.H = H;
    const hw = Math.ceil(W / 2), hh = Math.ceil(H / 2);
    this.depthTex = new THREE.DepthTexture(W, H, THREE.FloatType);
    this.sceneRT = rt(W, H, { samples: 4, depthBuffer: true, depthTexture: this.depthTex });
    this.accRT = rt(W, H, { type: THREE.FloatType });
    this.a = rt(W, H); this.b = rt(W, H);
    this.halfA = rt(hw, hh); this.halfB = rt(hw, hh);
    this.bloomMips = [];
    let w = hw, h = hh;
    for (let i = 0; i < 7; i++) { this.bloomMips.push(rt(Math.max(1, w), Math.max(1, h))); w = Math.ceil(w / 2); h = Math.ceil(h / 2); }
    this.rayA = rt(Math.ceil(W / 3), Math.ceil(H / 3)); this.rayB = rt(Math.ceil(W / 3), Math.ceil(H / 3));
    this._buildPasses();
  }

  _buildPasses() {
    const px = (w, h) => new THREE.Vector2(1 / w, 1 / h);
    this.pAcc = pass(/* glsl */`
      uniform sampler2D tSrc; uniform float uW; in vec2 vUv; out vec4 o;
      void main(){ vec3 c = texture(tSrc,vUv).rgb; if (any(isnan(c)) || any(isinf(c))) c = vec3(0.0); c = clamp(c, 0.0, 200.0); o = vec4(c*uW, uW); }`,
      { tSrc: { value: null }, uW: { value: 1 } },
      { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true });

    this.pHeat = pass(/* glsl */`
      ${NOISE}
      uniform sampler2D tSrc; uniform float uAmt, uScale, uTime; uniform vec4 uRect; uniform vec2 uAspect;
      in vec2 vUv; out vec4 o;
      void main(){
        vec2 p = vUv*uAspect;
        float m = smoothstep(uRect.x, uRect.x+0.08, vUv.x)*(1.0-smoothstep(uRect.z-0.08, uRect.z, vUv.x))
                * smoothstep(uRect.y, uRect.y+0.1, vUv.y)*(1.0-smoothstep(uRect.w-0.25, uRect.w, vUv.y));
        vec3 q = vec3(p*uScale, uTime*0.9); q.y -= uTime*2.2;
        vec2 off = vec2(snoise(q), snoise(q+vec3(17.1,3.3,5.0)))*0.5 + vec2(snoise(q*2.3+4.0), snoise(q*2.3+11.0))*0.25;
        o = texture(tSrc, vUv + off*uAmt*m*0.006);
      }`, { tSrc: { value: null }, uAmt: { value: 0 }, uScale: { value: 18 }, uTime: { value: 0 }, uRect: { value: new THREE.Vector4() }, uAspect: { value: new THREE.Vector2(1, 1) } });

    // CoC + downsample to half res (rgb premult-free color, a = signed coc in half-res px)
    this.pCoc = pass(/* glsl */`
      ${DEPTH_FN}
      uniform sampler2D tSrc, tDepth; uniform float uFocus, uAperture, uMaxCoc; uniform vec2 uPx;
      in vec2 vUv; out vec4 o;
      float coc(vec2 uv){ float z = linDepth(texture(tDepth,uv).r); float c = uAperture*(1.0 - uFocus/z); return clamp(c, -uMaxCoc, uMaxCoc); }
      void main(){
        vec2 d = uPx*0.5;
        vec3 c0=texture(tSrc,vUv+vec2(-d.x,-d.y)).rgb, c1=texture(tSrc,vUv+vec2(d.x,-d.y)).rgb, c2=texture(tSrc,vUv+vec2(-d.x,d.y)).rgb, c3=texture(tSrc,vUv+vec2(d.x,d.y)).rgb;
        float k0=coc(vUv+vec2(-d.x,-d.y)),k1=coc(vUv+vec2(d.x,-d.y)),k2=coc(vUv+vec2(-d.x,d.y)),k3=coc(vUv+vec2(d.x,d.y));
        // karis-ish weighting to tame fireflies but keep bokeh highlights
        float w0=1.0/(1.0+0.15*max(max(c0.r,c0.g),c0.b)), w1=1.0/(1.0+0.15*max(max(c1.r,c1.g),c1.b)), w2=1.0/(1.0+0.15*max(max(c2.r,c2.g),c2.b)), w3=1.0/(1.0+0.15*max(max(c3.r,c3.g),c3.b));
        vec3 c=(c0*w0+c1*w1+c2*w2+c3*w3)/(w0+w1+w2+w3);
        float nearMost = min(min(k0,k1),min(k2,k3));
        float k = nearMost < 0.0 ? nearMost : (k0+k1+k2+k3)*0.25;
        o = vec4(c, k*0.5);
      }`, { tSrc: { value: null }, tDepth: { value: null }, uNear: { value: 0.1 }, uFar: { value: 100 }, uFocus: { value: 3 }, uAperture: { value: 0 }, uMaxCoc: { value: 28 }, uPx: { value: new THREE.Vector2() } });

    // Scatter-as-gather bokeh (golden angle spiral), half res
    this.pBokeh = pass(/* glsl */`
      uniform sampler2D tSrc; uniform vec2 uPx; uniform float uMax; uniform float uRadScale;
      in vec2 vUv; out vec4 o;
      const float GA = 2.39996323;
      void main(){
        vec4 cs = texture(tSrc, vUv); float centerSize = abs(cs.a); float centerSigned = cs.a;
        vec3 col = cs.rgb; float tot = 1.0; float radius = uRadScale;
        float ang = 0.0;
        for (int i=0;i<320;i++){
          if (radius >= uMax) break;
          vec2 tc = vUv + vec2(cos(ang), sin(ang))*uPx*radius;
          vec4 s = texture(tSrc, tc);
          float ss = abs(s.a);
          // background samples cannot bleed over sharper foreground
          if (s.a > centerSigned) ss = clamp(ss, 0.0, centerSize*2.0);
          float m = smoothstep(radius-0.5, radius+0.5, ss);
          col += mix(col/tot, s.rgb, m);
          tot += 1.0; radius += uRadScale/radius; ang += GA;
        }
        o = vec4(col/tot, cs.a);
      }`, { tSrc: { value: null }, uPx: { value: new THREE.Vector2() }, uMax: { value: 14 }, uRadScale: { value: 0.6 } });

    // small tent filter to smooth bokeh
    this.pTent = pass(/* glsl */`
      uniform sampler2D tSrc; uniform vec2 uPx; in vec2 vUv; out vec4 o;
      void main(){ vec4 c = texture(tSrc,vUv)*4.0;
        c += texture(tSrc,vUv+vec2(uPx.x,0.))*2.0+texture(tSrc,vUv-vec2(uPx.x,0.))*2.0+texture(tSrc,vUv+vec2(0.,uPx.y))*2.0+texture(tSrc,vUv-vec2(0.,uPx.y))*2.0;
        c += texture(tSrc,vUv+uPx)+texture(tSrc,vUv-uPx)+texture(tSrc,vUv+vec2(uPx.x,-uPx.y))+texture(tSrc,vUv+vec2(-uPx.x,uPx.y));
        o = c/16.0; }`, { tSrc: { value: null }, uPx: { value: new THREE.Vector2() } });

    this.pDofComp = pass(/* glsl */`
      ${DEPTH_FN}
      uniform sampler2D tSharp, tBlur, tDepth; uniform float uFocus, uAperture, uMaxCoc;
      in vec2 vUv; out vec4 o;
      void main(){
        float z = linDepth(texture(tDepth,vUv).r); float c = clamp(uAperture*(1.0 - uFocus/z), -uMaxCoc, uMaxCoc);
        vec4 b = texture(tBlur, vUv);
        float k = max(abs(c), abs(b.a)*2.0*step(b.a,0.0)); // near field spreads over sharp
        float t = smoothstep(0.6, 2.2, k);
        o = vec4(mix(texture(tSharp,vUv).rgb, b.rgb, t), 1.0);
      }`, { tSharp: { value: null }, tBlur: { value: null }, tDepth: { value: null }, uNear: { value: 0.1 }, uFar: { value: 100 }, uFocus: { value: 3 }, uAperture: { value: 0 }, uMaxCoc: { value: 28 } });

    // Bloom
    this.pBright = pass(/* glsl */`
      uniform sampler2D tSrc; uniform vec2 uPx; uniform float uThr, uKnee; in vec2 vUv; out vec4 o;
      vec3 s(vec2 uv){ return texture(tSrc,uv).rgb; }
      void main(){
        vec3 c = (s(vUv+uPx*vec2(-1,-1))+s(vUv+uPx*vec2(1,-1))+s(vUv+uPx*vec2(-1,1))+s(vUv+uPx*vec2(1,1)))*0.25;
        float br = max(max(c.r,c.g),c.b);
        float rq = clamp(br - uThr + uKnee, 0.0, 2.0*uKnee); rq = rq*rq/(4.0*uKnee+1e-4);
        float w = max(rq, br - uThr)/max(br,1e-4);
        c *= w; c = c/(1.0+max(max(c.r,c.g),c.b)*0.02);
        o = vec4(c,1.0);
      }`, { tSrc: { value: null }, uPx: { value: new THREE.Vector2() }, uThr: { value: 1 }, uKnee: { value: 0.5 } });
    this.pDown = pass(/* glsl */`
      uniform sampler2D tSrc; uniform vec2 uPx; in vec2 vUv; out vec4 o;
      vec3 s(vec2 o2){ return texture(tSrc, vUv+o2*uPx).rgb; }
      void main(){
        vec3 a=s(vec2(-2,2)),b=s(vec2(0,2)),c=s(vec2(2,2)),d=s(vec2(-2,0)),e=s(vec2(0,0)),f=s(vec2(2,0)),g=s(vec2(-2,-2)),h=s(vec2(0,-2)),i=s(vec2(2,-2));
        vec3 j=s(vec2(-1,1)),k=s(vec2(1,1)),l=s(vec2(-1,-1)),m=s(vec2(1,-1));
        vec3 r = e*0.125 + (a+c+g+i)*0.03125 + (b+d+f+h)*0.0625 + (j+k+l+m)*0.125;
        o = vec4(r,1.0);
      }`, { tSrc: { value: null }, uPx: { value: new THREE.Vector2() } });
    this.pUp = pass(/* glsl */`
      uniform sampler2D tSrc, tBase; uniform vec2 uPx; uniform float uRadius; in vec2 vUv; out vec4 o;
      vec3 s(vec2 o2){ return texture(tSrc, vUv+o2*uPx).rgb; }
      void main(){
        vec3 r = s(vec2(0,0))*4.0 + (s(vec2(-1,0))+s(vec2(1,0))+s(vec2(0,1))+s(vec2(0,-1)))*2.0 + s(vec2(-1,-1))+s(vec2(1,-1))+s(vec2(-1,1))+s(vec2(1,1));
        o = vec4(texture(tBase,vUv).rgb + r/16.0*uRadius, 1.0);
      }`, { tSrc: { value: null }, tBase: { value: null }, uPx: { value: new THREE.Vector2() }, uRadius: { value: 1 } });

    // God rays (radial blur of bright pass)
    this.pRayMask = pass(/* glsl */`
      uniform sampler2D tSrc; uniform float uThr; in vec2 vUv; out vec4 o;
      void main(){ vec3 c = texture(tSrc,vUv).rgb; float l = dot(c, vec3(0.2126,0.7152,0.0722)); o = vec4(c*smoothstep(uThr, uThr*2.0+0.5, l), 1.0); }`,
      { tSrc: { value: null }, uThr: { value: 1 } });
    this.pRays = pass(/* glsl */`
      uniform sampler2D tSrc; uniform vec2 uPos; uniform float uDecay, uDensity, uSeed; in vec2 vUv; out vec4 o;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))+uSeed)*43758.5453); }
      void main(){
        vec2 d = (vUv - uPos)*uDensity/64.0; vec2 uv = vUv - d*h(vUv*1000.0);
        float w = 1.0; vec3 acc = vec3(0); float tw = 0.0;
        for(int i=0;i<64;i++){ uv -= d; acc += texture(tSrc, uv).rgb*w; tw += w; w *= uDecay; }
        o = vec4(acc/tw, 1.0);
      }`, { tSrc: { value: null }, uPos: { value: new THREE.Vector2(0.5, 0.5) }, uDecay: { value: 0.95 }, uDensity: { value: 0.9 }, uSeed: { value: 0 } });

    this.pFinal = pass(/* glsl */`
      uniform sampler2D tSrc, tBloom, tRays;
      uniform float uExposure, uBloom, uRays, uCa, uVig, uGrain, uContrast, uSat, uSeed, uTemp, uTint, uFlash, uFade, uZoom, uSharp, uRewind;
      uniform vec3 uLift, uGamma, uGain, uRayTint, uFlashColor, uFadeColor; uniform vec2 uWhip, uZoomC, uPx, uAspect;
      in vec2 vUv; out vec4 o;
      vec3 agxContrast(vec3 x){ vec3 x2=x*x; vec3 x4=x2*x2; return 15.5*x4*x2 - 40.14*x4*x + 31.96*x4 - 6.868*x2*x + 0.4298*x2 + 0.1191*x - 0.00232; }
      vec3 agx(vec3 v){
        const mat3 m = mat3(0.842479062253094,0.0423282422610123,0.0423756549057051, 0.0784335999999992,0.878468636469772,0.0784336, 0.0792237451477643,0.0791661274605434,0.879142973793104);
        const float mn=-12.47393, mx=4.026069;
        v = m*v; v = clamp(log2(max(v,1e-10)), mn, mx); v = (v-mn)/(mx-mn); return agxContrast(v);
      }
      vec3 agxEotf(vec3 v){
        const mat3 mi = mat3(1.19687900512017,-0.0528968517574562,-0.0529716355144438, -0.0980208811401368,1.15190312990417,-0.0980434501171241, -0.0990297440797205,-0.0989611768448433,1.15107367264116);
        return mi*v;
      }
      vec3 sampleHdr(vec2 uv){
        vec2 dir = uv - 0.5;
        vec3 c;
        c.r = texture(tSrc, uv - dir*uCa).r; c.g = texture(tSrc, uv).g; c.b = texture(tSrc, uv + dir*uCa).b;
        return c;
      }
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))+uSeed*17.13)*43758.5453); }
      void main(){
        vec3 c;
        float wl = length(uWhip);
        if (wl > 1e-5 || uZoom > 1e-5) {
          vec3 acc=vec3(0); float tw=0.0; float j = h(vUv*731.0);
          for(int i=0;i<24;i++){ float t=(float(i)+j)/24.0-0.5; vec2 uv = vUv + uWhip*t + (vUv-uZoomC)*uZoom*t; float w = 1.0-abs(t)*0.8; acc += sampleHdr(uv)*w; tw+=w; }
          c = acc/tw;
        } else {
          c = sampleHdr(vUv);
          if (uSharp > 0.0){ vec3 bl = (texture(tSrc,vUv+vec2(uPx.x,0)).rgb+texture(tSrc,vUv-vec2(uPx.x,0)).rgb+texture(tSrc,vUv+vec2(0,uPx.y)).rgb+texture(tSrc,vUv-vec2(0,uPx.y)).rgb)*0.25; c = max(c + (c-bl)*uSharp, 0.0); }
        }
        c += texture(tBloom, vUv).rgb*uBloom;
        c += texture(tRays, vUv).rgb*uRays*uRayTint;
        c *= uExposure;
        // white balance (simple temperature/tint in linear)
        c *= vec3(1.0+uTemp*0.10, 1.0+uTint*0.05, 1.0-uTemp*0.10);
        c = mix(c, uFlashColor*4.0, uFlash);
        vec3 d = agx(c);
        // look: contrast & saturation around mid grey in display space
        float lum = dot(d, vec3(0.2126,0.7152,0.0722));
        d = mix(vec3(lum), d, uSat);
        d = (d-0.5)*uContrast + 0.5 + 0.0*lum;
        d = agxEotf(clamp(d,0.0,1.0));
        // lift gamma gain
        d = pow(max(d*uGain + uLift*(1.0-d), 0.0), 1.0/uGamma);
        // rewind look: desaturate + cool + scanline jitter
        if (uRewind > 0.0){ float l2 = dot(d, vec3(0.3,0.59,0.11)); d = mix(d, vec3(l2)*vec3(0.85,0.95,1.12), uRewind*0.55); d += (h(vec2(floor(vUv.y*240.0), uSeed))-0.5)*0.05*uRewind; }
        // vignette
        vec2 vv = (vUv-0.5)*vec2(uAspect.x/uAspect.y,1.0)*1.15; float vig = 1.0 - uVig*smoothstep(0.25, 1.05, dot(vv,vv)*1.6);
        d *= vig;
        d = mix(d, uFadeColor, uFade);
        // grain (luma-weighted) + dither
        float g = (h(vUv*vec2(1.37,2.11)*1000.0) + h(vUv*vec2(2.93,1.71)*1000.0+3.0) - 1.0);
        d += g*uGrain*(0.35+0.65*(1.0-dot(d,vec3(0.33))));
        d += (h(vUv*997.0+uSeed)-0.5)/255.0;
        o = vec4(clamp(d,0.0,1.0), 1.0);
      }`, {
      tSrc: { value: null }, tBloom: { value: null }, tRays: { value: null },
      uExposure: { value: 1 }, uBloom: { value: 0.05 }, uRays: { value: 0 }, uCa: { value: 0.0015 }, uVig: { value: 0.3 }, uGrain: { value: 0.03 },
      uContrast: { value: 1 }, uSat: { value: 1 }, uSeed: { value: 0 }, uTemp: { value: 0 }, uTint: { value: 0 }, uFlash: { value: 0 }, uFade: { value: 0 },
      uZoom: { value: 0 }, uSharp: { value: 0 }, uRewind: { value: 0 },
      uLift: { value: new THREE.Vector3() }, uGamma: { value: new THREE.Vector3(1, 1, 1) }, uGain: { value: new THREE.Vector3(1, 1, 1) },
      uRayTint: { value: new THREE.Vector3(1, 1, 1) }, uFlashColor: { value: new THREE.Vector3(1, 1, 1) }, uFadeColor: { value: new THREE.Vector3(1, 1, 1) },
      uWhip: { value: new THREE.Vector2() }, uZoomC: { value: new THREE.Vector2(0.5, 0.5) }, uPx: { value: new THREE.Vector2(1 / this.W, 1 / this.H) }, uAspect: { value: new THREE.Vector2(this.W, this.H) }
    });
    this.black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); this.black.needsUpdate = true;
  }

  draw(p, target) { this.r.setRenderTarget(target); this.r.render(p.mesh, ORTHO); }

  // Render the scene `samples` times via callback(i, n) (which must pose the scene for sub-sample i)
  renderScene(scene, camera, n, poseFn) {
    const r = this.r;
    const pre = () => { if (scene.userData.preRender) { camera.updateMatrixWorld(); scene.userData.preRender(camera); } };
    if (n <= 1) { poseFn(0, 1); pre(); r.setRenderTarget(this.sceneRT); r.render(scene, camera); r.setRenderTarget(this.accRT); r.setClearColor(0x000000, 0); r.clear(true, false, false); this.pAcc.u.tSrc.value = this.sceneRT.texture; this.pAcc.u.uW.value = 1; this.draw(this.pAcc, this.accRT); return this.accRT.texture; }
    r.setRenderTarget(this.accRT); r.setClearColor(0x000000, 0); r.clear(true, false, false);
    // order so that the center sample is rendered last (its depth is kept for DOF)
    const order = []; const mid = Math.floor(n / 2);
    for (let i = 0; i < n; i++) if (i !== mid) order.push(i); order.push(mid);
    for (const i of order) {
      poseFn(i, n); pre();
      r.setRenderTarget(this.sceneRT); r.render(scene, camera);
      this.pAcc.u.tSrc.value = this.sceneRT.texture; this.pAcc.u.uW.value = 1 / n;
      this.draw(this.pAcc, this.accRT);
    }
    return this.accRT.texture;
  }

  process(srcTex, camera, P, time, frame) {
    const W = this.W, H = this.H;
    let cur = srcTex;
    // heat haze
    if (P.heat > 0) {
      const u = this.pHeat.u; u.tSrc.value = cur; u.uAmt.value = P.heat; u.uScale.value = P.heatScale; u.uTime.value = time * P.heatSpeed;
      u.uRect.value.set(...P.heatRect); u.uAspect.value.set(W / H, 1);
      this.draw(this.pHeat, this.a); cur = this.a.texture;
    }
    // DOF
    if (P.aperture > 0.05) {
      const hw = this.halfA.width, hh = this.halfA.height;
      let u = this.pCoc.u; u.tSrc.value = cur; u.tDepth.value = this.depthTex; u.uNear.value = camera.near; u.uFar.value = camera.far;
      u.uFocus.value = P.focus; u.uAperture.value = P.aperture; u.uMaxCoc.value = P.maxCoc; u.uPx.value.set(1 / W, 1 / H);
      this.draw(this.pCoc, this.halfA);
      u = this.pBokeh.u; u.tSrc.value = this.halfA.texture; u.uPx.value.set(1 / hw, 1 / hh); u.uMax.value = Math.min(P.maxCoc, Math.abs(P.aperture) * 3) * 0.5 + 1.0; u.uRadScale.value = P.radScale || 0.55;
      this.draw(this.pBokeh, this.halfB);
      u = this.pTent.u; u.tSrc.value = this.halfB.texture; u.uPx.value.set(1 / hw, 1 / hh);
      this.draw(this.pTent, this.halfA);
      u = this.pDofComp.u; u.tSharp.value = cur; u.tBlur.value = this.halfA.texture; u.tDepth.value = this.depthTex; u.uNear.value = camera.near; u.uFar.value = camera.far;
      u.uFocus.value = P.focus; u.uAperture.value = P.aperture; u.uMaxCoc.value = P.maxCoc;
      const dst = cur === this.a.texture ? this.b : this.a;
      this.draw(this.pDofComp, dst); cur = dst.texture;
    }
    // bloom
    let bloomTex = this.black;
    if (P.bloom > 0) {
      const m = this.bloomMips;
      let u = this.pBright.u; u.tSrc.value = cur; u.uPx.value.set(1 / W, 1 / H); u.uThr.value = P.bloomThreshold; u.uKnee.value = P.bloomKnee;
      this.draw(this.pBright, m[0]);
      for (let i = 1; i < m.length; i++) { u = this.pDown.u; u.tSrc.value = m[i - 1].texture; u.uPx.value.set(1 / m[i - 1].width, 1 / m[i - 1].height); this.draw(this.pDown, m[i]); }
      // upsample: accumulate into half-res chain using spare targets (reuse halfB as temp at level 0)
      let src = m[m.length - 1];
      for (let i = m.length - 2; i >= 0; i--) {
        u = this.pUp.u; u.tSrc.value = src.texture; u.tBase.value = m[i].texture; u.uPx.value.set(1 / src.width, 1 / src.height); u.uRadius.value = P.bloomRadius;
        // write into a temp of matching size: ping-pong using mip itself isn't allowed; use dedicated temps
        const tmp = this._tmpFor(i, m[i].width, m[i].height);
        this.draw(this.pUp, tmp); src = tmp;
      }
      bloomTex = src.texture;
    }
    // god rays
    let rayTex = this.black;
    if (P.godray > 0) {
      let u = this.pRayMask.u; u.tSrc.value = cur; u.uThr.value = P.godrayThreshold; this.draw(this.pRayMask, this.rayA);
      u = this.pRays.u; u.tSrc.value = this.rayA.texture; u.uPos.value.set(...P.godrayPos); u.uDecay.value = P.godrayDecay; u.uDensity.value = P.godrayDensity; u.uSeed.value = frame * 0.37;
      this.draw(this.pRays, this.rayB); rayTex = this.rayB.texture;
    }
    const u = this.pFinal.u;
    u.tSrc.value = cur; u.tBloom.value = bloomTex; u.tRays.value = rayTex;
    u.uExposure.value = P.exposure; u.uBloom.value = P.bloom; u.uRays.value = P.godray; u.uCa.value = P.ca; u.uVig.value = P.vignette; u.uGrain.value = P.grain;
    u.uContrast.value = P.contrast; u.uSat.value = P.saturation; u.uSeed.value = (frame % 997) * 1.618; u.uTemp.value = P.temperature; u.uTint.value = P.tint;
    u.uFlash.value = P.flash; u.uFade.value = P.fade; u.uZoom.value = P.zoomBlur; u.uSharp.value = P.sharpen; u.uRewind.value = P.rewind;
    u.uLift.value.set(...P.lift); u.uGamma.value.set(...P.gamma); u.uGain.value.set(...P.gain); u.uRayTint.value.set(...P.godrayTint);
    u.uFlashColor.value.set(...P.flashColor); u.uFadeColor.value.set(...P.fadeColor); u.uWhip.value.set(...P.whip); u.uZoomC.value.set(...P.zoomCenter);
    this.draw(this.pFinal, null);
  }

  _tmpFor(i, w, h) {
    this._tmps = this._tmps || [];
    if (!this._tmps[i]) this._tmps[i] = rt(w, h);
    return this._tmps[i];
  }
}
