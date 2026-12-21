// FORS «دموع الفضاء» — deterministic offline compositor.
// WebGL (three.js) renders the photographic shots with camera moves, refractive water drops,
// transitions and grading; a DOM layer on top carries the kinetic Arabic captions, call-outs and logos.
// window.renderFrame(f) draws frame f (60 fps) — the renderer screenshots the page after each call.
import * as THREE from 'three';
import { SHOTS, CAPTIONS, CALLOUTS, END } from './timeline.js';

const W = 1080, H = 1920, FPS = 60;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const ss = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
const EASE = {
  lin: (t) => t,
  in: (t) => t * t * t,
  out: (t) => 1 - Math.pow(1 - t, 3),
  inout: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
};
const backOut = (t, s = 1.9) => { const u = t - 1; return 1 + (s + 1) * u * u * u + s * u * u; };
// smooth deterministic noise
const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const vnoise = (x, seed) => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return lerp(hash(i + seed * 57), hash(i + 1 + seed * 57), u) * 2 - 1; };
const fbm1 = (x, seed) => vnoise(x, seed) * 0.65 + vnoise(x * 2.3, seed + 3) * 0.35;

let words = [];

// ---------------------------------------------------------------- GL
const canvas = document.getElementById('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, alpha: false });
renderer.setPixelRatio(1);
renderer.setSize(W, H, false);
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const quadGeo = new THREE.PlaneGeometry(2, 2);
const mkRT = () => new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
const rtA = mkRT(), rtB = mkRT(), rtT = mkRT();
const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const NDROP = 16;

const shotMat = new THREE.ShaderMaterial({
  vertexShader: VERT,
  uniforms: {
    uTex: { value: null }, uTexSize: { value: new THREE.Vector2(1, 1) }, uRes: { value: new THREE.Vector2(W, H) },
    uCam: { value: new THREE.Vector4(1, 0, 0, 0) }, uTime: { value: 0 },
    uNDrop: { value: 0 },
    uDrop: { value: Array.from({ length: NDROP }, () => new THREE.Vector4()) },
    uDropB: { value: Array.from({ length: NDROP }, () => new THREE.Vector4()) },
    uHL: { value: new THREE.Vector2(-0.35, 0.42) },
    uJig: { value: new THREE.Vector4(0, 0, 0, 0) },
    uDefocus: { value: 0 },
  },
  fragmentShader: /* glsl */`
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D uTex; uniform vec2 uTexSize, uRes; uniform vec4 uCam; uniform float uTime;
    uniform int uNDrop; uniform vec4 uDrop[${NDROP}]; uniform vec4 uDropB[${NDROP}];
    uniform vec2 uHL; uniform vec4 uJig; uniform float uDefocus;

    float ia;
    vec2 frameToImg(vec2 uv){
      float fa = uRes.x / uRes.y; ia = uTexSize.x / uTexSize.y;
      vec2 p = uv - 0.5; p.x *= fa;
      float c = cos(uCam.w), s = sin(uCam.w);
      p = mat2(c, s, -s, c) * p;
      p /= uCam.x; p += uCam.yz;
      float Hi = max(1.0, fa / ia);
      return vec2(p.x / (ia * Hi), p.y / Hi) + 0.5;
    }
    vec3 img(vec2 q){
      q = clamp(q, vec2(0.0005), vec2(0.9995));
      if (uDefocus > 0.0) {
        vec3 a = vec3(0.0); float r = uDefocus;
        for (int i = 0; i < 12; i++) { float an = float(i) * 2.39996; float rr = r * sqrt((float(i) + 0.5) / 12.0);
          a += texture2D(uTex, clamp(q + vec2(cos(an) / ia, sin(an)) * rr, 0.0005, 0.9995)).rgb; }
        return a / 12.0;
      }
      return texture2D(uTex, q).rgb;
    }
    void main(){
      vec2 q = frameToImg(vUv);
      // local wobble of a water ball that is baked into the photo
      if (uJig.z > 0.0) {
        vec2 d = (q - uJig.xy) * vec2(ia, 1.0) / uJig.z; float l = length(d);
        if (l < 1.25) {
          float th = atan(d.y, d.x);
          float w = uJig.w * (sin(uTime * 7.3) * 0.6 + sin(uTime * 11.1 + 1.3) * 0.4);
          float wav = 1.0 + w * (0.55 * cos(2.0 * th - uTime * 5.0) + 0.45 * cos(3.0 * th + uTime * 6.1));
          float fall = (1.0 - smoothstep(0.75, 1.25, l));
          q = uJig.xy + (q - uJig.xy) / mix(1.0, wav, fall);
        }
      }
      vec3 col = img(q);
      for (int i = 0; i < ${NDROP}; i++) {
        if (i >= uNDrop) break;
        vec4 D = uDrop[i], E = uDropB[i];
        if (E.w <= 0.001) continue;
        vec2 d = (q - D.xy) * vec2(ia, 1.0) / D.z;
        d.y /= E.z;                                     // vertical stretch (running tear)
        d.x *= 1.0 + max(0.0, d.y) * (E.z - 1.0) * 0.5;  // teardrop: narrower top when stretched
        float th = atan(d.y, d.x);
        float rr = 1.0 + E.x * (0.060 * sin(2.0 * th + E.y) + 0.035 * sin(3.0 * th - 1.7 * E.y + 1.0) + 0.018 * sin(5.0 * th + 2.3 * E.y));
        float dd = length(d) / rr;
        if (dd < 1.0) {
          vec2 n = d / rr; float z = sqrt(max(0.0, 1.0 - dd * dd));
          bool lens = D.w < 0.5;  // 0 = drop sitting on a surface (magnifies), 1 = free-floating ball (inverts)
          float k = lens ? (0.58 + 0.42 * dd * dd + 0.9 * smoothstep(0.84, 1.0, dd)) : -(1.75 - 0.95 * dd * dd);
          vec2 dir = n * D.z * vec2(1.0 / ia, E.z);
          vec3 c;
          c.r = img(D.xy + dir * k * 1.025).r; c.g = img(D.xy + dir * k).g; c.b = img(D.xy + dir * k * 0.975).b;
          float fres = pow(1.0 - z, 3.0);
          c *= 1.0 - (lens ? 0.42 : 0.6) * smoothstep(0.80, 1.0, dd);
          c = mix(c, vec3(0.92, 0.96, 1.0), fres * (lens ? 0.30 : 0.45));
          vec2 h1 = (n - uHL) / vec2(0.21, 0.13); float hl = exp(-dot(h1, h1) * 1.4);
          vec2 h2 = (n - uHL * 0.82) / 0.055; hl += 1.6 * exp(-dot(h2, h2));
          vec2 h3 = (n + uHL * 1.15) / vec2(0.26, 0.15); float caus = exp(-dot(h3, h3) * 2.0);
          c += vec3(1.0) * hl * 0.85 + vec3(0.88, 0.95, 1.0) * caus * 0.28;
          float edge = smoothstep(1.0, 0.965, dd);       // anti-aliased rim
          col = mix(col, c, E.w * edge);
        } else if (D.w < 0.5 && dd < 1.22) {
          col *= 1.0 - E.w * 0.20 * (1.0 - smoothstep(1.0, 1.22, dd)); // contact shadow on skin
        }
      }
      gl_FragColor = vec4(col, 1.0);
    }`,
});

const transMat = new THREE.ShaderMaterial({
  vertexShader: VERT,
  uniforms: {
    uA: { value: null }, uB: { value: null }, uP: { value: 0 }, uType: { value: 0 }, uDir: { value: new THREE.Vector2(1, 0) },
    uZoom: { value: 0 }, uZoomC: { value: new THREE.Vector2(0.5, 0.5) }, uRes: { value: new THREE.Vector2(W, H) },
    uShake: { value: new THREE.Vector2(0, 0) },
  },
  fragmentShader: /* glsl */`
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D uA, uB; uniform float uP, uZoom; uniform int uType; uniform vec2 uDir, uZoomC, uRes, uShake;
    vec3 sA(vec2 uv){ return texture2D(uA, clamp(uv, 0.0005, 0.9995)).rgb; }
    vec3 sB(vec2 uv){ return texture2D(uB, clamp(uv, 0.0005, 0.9995)).rgb; }
    vec3 strip(vec2 uv, float off){   // whip: A then B laid along uDir
      vec2 u = uv + uDir * off;
      float along = dot(u, uDir) - dot(vec2(0.5), uDir) + 0.5;
      return along < 1.0 ? sA(u) : sB(u - uDir);
    }
    void main(){
      vec2 uv = vUv + uShake;
      vec3 col;
      if (uType == 0) {
        col = sA(uv);
      } else if (uType == 1) {             // whip pan
        float e = uP < 0.5 ? 4.0*uP*uP*uP : 1.0 - pow(-2.0*uP + 2.0, 3.0) / 2.0;
        float L = sin(3.14159 * uP) * 0.32;
        col = vec3(0.0);
        for (int i = 0; i < 24; i++) { float f = (float(i) / 23.0 - 0.5) * L; col += strip(uv, e + f); }
        col /= 24.0;
      } else if (uType == 2) {             // zoom punch-through
        vec2 c = vec2(0.5);
        float pa = uP, pb = uP - 1.0;
        vec3 a = vec3(0.0), b = vec3(0.0);
        float sa = 1.0 + pa * pa * 0.9, sb = 1.0 + pb * pb * 0.35;
        float ba = pa * 0.18, bb = -pb * 0.10;
        for (int i = 0; i < 16; i++) { float f = float(i) / 15.0;
          a += sA(c + (uv - c) / (sa * (1.0 + ba * f)));
          b += sB(c + (uv - c) / (sb * (1.0 - bb * f))); }
        a /= 16.0; b /= 16.0;
        float m = smoothstep(0.35, 0.65, uP);
        col = mix(a, b, m) + vec3(1.0) * 0.18 * sin(3.14159 * uP);
      } else if (uType == 3) {             // water ripple wipe
        vec2 p = (uv - uZoomC) * vec2(uRes.x / uRes.y, 1.0);
        float R = uP * 1.35, l = length(p);
        float ring = exp(-pow((l - R) / 0.06, 2.0));
        vec2 nrm = l > 0.0 ? p / l : vec2(0.0);
        vec2 off = nrm * ring * 0.035 * sin(l * 90.0 - uP * 20.0) * vec2(uRes.y / uRes.x, 1.0);
        vec3 a = sA(uv + off), b = sB(uv - off * 0.7);
        col = mix(a, b, smoothstep(R + 0.02, R - 0.02, l)) + vec3(0.85, 0.93, 1.0) * ring * 0.25;
      } else {                             // flash
        float m = smoothstep(0.42, 0.58, uP);
        col = mix(sA(uv), sB(uv), m) + vec3(1.0) * pow(sin(3.14159 * uP), 2.0) * 1.1;
      }
      if (uZoom > 0.0) {                   // radial zoom blur pulse
        vec3 acc = col; vec2 c = uZoomC;
        for (int i = 1; i < 14; i++) { float f = float(i) / 13.0; acc += sA(c + (uv - c) * (1.0 - uZoom * f)); }
        col = mix(col, acc / 14.0, uType == 0 ? 1.0 : 0.0);
      }
      gl_FragColor = vec4(col, 1.0);
    }`,
});

const postMat = new THREE.ShaderMaterial({
  vertexShader: VERT,
  uniforms: {
    uT: { value: null }, uRes: { value: new THREE.Vector2(W, H) }, uTime: { value: 0 },
    uExp: { value: 0 }, uTemp: { value: 0 }, uSat: { value: 1 }, uCon: { value: 1 }, uVig: { value: 0.35 }, uGrain: { value: 0.035 },
    uCA: { value: 0.0015 }, uFlash: { value: 0 }, uBloom: { value: 0.25 }, uFade: { value: 0 },
  },
  fragmentShader: /* glsl */`
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D uT; uniform vec2 uRes; uniform float uTime, uExp, uTemp, uSat, uCon, uVig, uGrain, uCA, uFlash, uBloom, uFade;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main(){
      vec2 uv = vUv; vec2 cdir = uv - 0.5;
      vec3 col;
      col.r = texture2D(uT, uv - cdir * uCA).r; col.g = texture2D(uT, uv).g; col.b = texture2D(uT, uv + cdir * uCA).b;
      // bloom-lite: soft glow of highlights
      vec3 g = vec3(0.0);
      for (int i = 0; i < 16; i++) { float a = float(i) * 2.39996; float r = 0.006 + 0.03 * sqrt((float(i) + 0.5) / 16.0);
        vec3 s = texture2D(uT, uv + vec2(cos(a) * uRes.y / uRes.x, sin(a)) * r).rgb; g += max(s - 0.72, 0.0); }
      col += g / 16.0 * uBloom * 2.2;
      col *= exp2(uExp);
      col *= vec3(1.0 + uTemp * 0.12, 1.0 + uTemp * 0.02, 1.0 - uTemp * 0.12);
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, uSat);
      col = (col - 0.5) * uCon + 0.5;
      // gentle highlight roll-off
      col = col / (1.0 + max(col - 0.9, 0.0) * 0.8);
      float v = smoothstep(1.15, 0.35, length(cdir * vec2(0.85, 1.0)));
      col *= mix(1.0, v, uVig);
      col += (h(uv * uRes + fract(uTime * 13.7) * 100.0) - 0.5) * uGrain;
      col = mix(col, vec3(1.0), uFlash);
      col = mix(col, vec3(0.0), uFade);
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }`,
});

const quad = new THREE.Mesh(quadGeo, shotMat);
const scene = new THREE.Scene(); scene.add(quad);
function pass(mat, target) { quad.material = mat; renderer.setRenderTarget(target); renderer.render(scene, quadCam); }

// ---------------------------------------------------------------- assets
const textures = {};
async function loadTex(name) {
  if (textures[name]) return textures[name];
  const img = new Image(); img.src = `../assets/images/${name}`;
  await img.decode();
  const t = new THREE.Texture(img);
  t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.anisotropy = 8; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
  t.userData.size = new THREE.Vector2(img.naturalWidth, img.naturalHeight);
  textures[name] = t; return t;
}

// ---------------------------------------------------------------- shot evaluation
function camAt(sh, t) {
  const c = sh.cam; const u = clamp((t - sh.t0) / (sh.t1 - sh.t0)); const e = EASE[c.ease || 'inout'](u);
  let s = lerp(c.s[0], c.s[1], e), x = lerp(c.x[0], c.x[1], e), y = lerp(c.y[0], c.y[1], e), r = lerp(c.r[0], c.r[1], e);
  const fl = sh.float || 0;
  if (fl) { x += fbm1(t * 0.35, 1 + sh.t0) * fl; y += fbm1(t * 0.3, 7 + sh.t0) * fl; r += fbm1(t * 0.25, 13 + sh.t0) * fl * 1.5; }
  let zoom = 0;
  for (const [tp, amt] of sh.punch || []) {
    const d = t - tp; if (d < -0.05) continue;
    const k = d < 0 ? ss(-0.05, 0, d) : Math.exp(-d * 6.5);
    s *= 1 + amt * k; zoom = Math.max(zoom, amt * 1.6 * (d < 0 ? ss(-0.05, 0, d) : Math.exp(-d * 14)));
  }
  return { s, x, y, r, zoom };
}

function setDrops(sh, t) {
  const U = shotMat.uniforms; const drops = (sh.drops || []).map((d) => (typeof d === 'function' ? d(t, words) : d)).filter(Boolean);
  U.uNDrop.value = Math.min(NDROP, drops.length);
  for (let i = 0; i < U.uNDrop.value; i++) {
    const d = drops[i];
    U.uDrop.value[i].set(d.x, d.y, d.r, d.mode || 0);
    U.uDropB.value[i].set(d.wob ?? 0.6, d.phase ?? t * 6.0, d.stretch ?? 1, d.a ?? 1);
  }
  const j = typeof sh.jiggle === 'function' ? sh.jiggle(t) : sh.jiggle;
  U.uJig.value.set(j ? j.x : 0, j ? j.y : 0, j ? j.r : 0, j ? j.amp : 0);
  U.uHL.value.set(...(sh.hl || [-0.35, 0.42]));
  U.uDefocus.value = typeof sh.defocus === 'function' ? sh.defocus(t) : (sh.defocus || 0);
}

function renderShot(sh, t, target) {
  const tex = textures[sh.img];
  const U = shotMat.uniforms;
  U.uTex.value = tex; U.uTexSize.value.copy(tex.userData.size); U.uTime.value = t;
  const c = camAt(sh, t);
  U.uCam.value.set(c.s, c.x, c.y, c.r);
  setDrops(sh, t);
  pass(shotMat, target);
  return c;
}

// ---------------------------------------------------------------- DOM overlay
const ui = document.getElementById('ui');
ui.innerHTML = `
  <img class="logo-fors" src="../assets/brand/fors-logo.png">
  <img class="logo-saudi" src="../assets/brand/saudi-brand.png">
  <svg class="fx" id="fx" viewBox="0 0 1080 1920"></svg>
  <div id="chips"></div>
  <div id="cap"></div>
  <div id="cta" style="display:none">
    <svg viewBox="0 0 24 24"><path fill="#fff" d="M12 22a2.4 2.4 0 0 0 2.4-2.4H9.6A2.4 2.4 0 0 0 12 22Zm7-5.6-1.6-1.6V10a5.4 5.4 0 0 0-4.2-5.3V4a1.2 1.2 0 1 0-2.4 0v.7A5.4 5.4 0 0 0 6.6 10v4.8L5 16.4v1.2h14Z"/></svg>
    <span>اشترك</span>
  </div>`;
const capEl = document.getElementById('cap');
const fxEl = document.getElementById('fx');
const chipsEl = document.getElementById('chips');
const ctaEl = document.getElementById('cta');
let capBuilt = -1;

function chunkTimes(c) {
  const a = words[c.a], b = words[c.b];
  return { t0: a.start - 0.08, t1: b.end };
}
function updateCaptions(t) {
  // active chunk = last chunk whose start <= t, hidden when the next starts or 0.55 s after its end
  let idx = -1;
  for (let i = 0; i < CAPTIONS.length; i++) { const { t0 } = chunkTimes(CAPTIONS[i]); if (t >= t0) idx = i; }
  if (idx >= 0) {
    const { t1 } = chunkTimes(CAPTIONS[idx]);
    const next = CAPTIONS[idx + 1] ? chunkTimes(CAPTIONS[idx + 1]).t0 : Infinity;
    if (t > Math.min(next, t1 + 0.55)) idx = -1;
  }
  if (idx !== capBuilt) {
    capBuilt = idx;
    capEl.innerHTML = idx < 0 ? '' : CAPTIONS[idx].words.map((w, k) => {
      const wi = CAPTIONS[idx].a + k; const cl = CAPTIONS[idx].hl[wi] || '';
      return `<span class="w ${cl}" data-wi="${wi}">${w}</span>`;
    }).join(' ');
  }
  if (idx < 0) return;
  const c = CAPTIONS[idx]; const size = c.size || 1;
  const { t0 } = chunkTimes(c);
  const inP = clamp((t - t0) / 0.16);
  capEl.style.transform = `scale(${(0.72 + 0.28 * backOut(inP)) * 1})`;
  capEl.style.opacity = String(ss(0, 0.5, inP));
  for (const span of capEl.children) {
    const wi = +span.dataset.wi; const w = words[wi];
    const on = t >= w.start - 0.05;
    const pop = on ? clamp((t - (w.start - 0.05)) / 0.14) : 0;
    const sc = on ? 0.55 + 0.45 * backOut(pop, 2.4) : 0.55;
    span.style.fontSize = `${92 * size}px`;
    span.style.transform = `scale(${sc.toFixed(3)}) translateY(${on ? ((1 - pop) * 18).toFixed(1) : 18}px)`;
    span.style.opacity = on ? String(clamp(pop * 3)) : '0';
  }
}

function arrowPath(x, y, len, w) {
  return `M${x - w * 0.32},${y} L${x + w * 0.32},${y} L${x + w * 0.32},${y + len - w} L${x + w * 0.75},${y + len - w} L${x},${y + len} L${x - w * 0.75},${y + len - w} L${x - w * 0.32},${y + len - w} Z`;
}
function updateCallouts(t) {
  let svg = '', chips = '';
  ctaEl.style.display = 'none';
  for (const c of CALLOUTS) {
    if (t < c.t0 || t > c.t1) continue;
    const lt = t - c.t0, dur = c.t1 - c.t0;
    const inP = backOut(clamp(lt / 0.22)), outP = 1 - ss(dur - 0.15, dur, lt);
    const a = clamp(lt / 0.12) * outP;
    if (c.type === 'gravity') {
      // three stacked chevron-arrows streaming downward + chip
      for (let k = 0; k < 3; k++) {
        const ph = ((lt * 1.6 + k / 3) % 1);
        const y = c.y + ph * 380, op = Math.sin(Math.PI * ph) * a;
        svg += `<path d="${arrowPath(c.x, y, 150, 120)}" fill="#FFD21F" stroke="#13294B" stroke-width="8" opacity="${op.toFixed(3)}"/>`;
      }
      chips += `<div class="chip yellow" style="left:${c.x - 175}px;top:${c.y - 150}px;transform:scale(${inP.toFixed(3)});opacity:${a}">الجاذبية ↓</div>`;
    } else if (c.type === 'tension') {
      const n = 10; const R = c.r * (0.92 + 0.08 * inP);
      svg += `<circle cx="${c.x}" cy="${c.y}" r="${R}" fill="none" stroke="#3FA2F6" stroke-width="7" stroke-dasharray="26 18" opacity="${(0.9 * a).toFixed(3)}" transform="rotate(${(lt * 25).toFixed(2)} ${c.x} ${c.y})"/>`;
      for (let k = 0; k < n; k++) {
        const an = (k / n) * Math.PI * 2 + lt * 0.4; const pull = 22 * Math.sin(lt * 9 + k);
        const x0 = c.x + Math.cos(an) * (R + 95 - pull), y0 = c.y + Math.sin(an) * (R + 95 - pull);
        const x1 = c.x + Math.cos(an) * (R + 18), y1 = c.y + Math.sin(an) * (R + 18);
        svg += `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="#fff" stroke-width="12" stroke-linecap="round" opacity="${a}" marker-end="url(#ah)"/>`;
      }
      chips += `<div class="chip" style="left:${c.x - 230}px;top:${c.y - c.r - 230}px;transform:scale(${inP.toFixed(3)});opacity:${a}">التوتر السطحي</div>`;
    } else if (c.type === 'cta') {
      ctaEl.style.display = 'flex';
      const tap = lt > 0.55 && lt < 0.75 ? 0.92 : 1;
      ctaEl.style.transform = `translateX(-50%) scale(${(inP * tap).toFixed(3)})`;
      ctaEl.style.opacity = String(a);
    }
  }
  fxEl.innerHTML = `<defs><marker id="ah" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="3" markerHeight="3" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#fff"/></marker></defs>` + svg;
  chipsEl.innerHTML = chips;
}

// ---------------------------------------------------------------- frame
function shotIndexAt(t) { for (let i = SHOTS.length - 1; i >= 0; i--) if (t >= SHOTS[i].t0) return i; return 0; }

window.renderFrame = async (f) => {
  const t = f / FPS;
  let i = shotIndexAt(t);
  const TU = transMat.uniforms;
  // transition window straddles the cut: [t1 - dur/2, t1 + dur/2]
  let A = SHOTS[i], B = null, p = 0, type = 0;
  const prev = SHOTS[i - 1];
  if (prev && prev.out && prev.out.dur > 0 && t < prev.t1 + prev.out.dur / 2) { A = prev; B = SHOTS[i]; }
  else if (A.out && A.out.dur > 0 && SHOTS[i + 1] && t > A.t1 - A.out.dur / 2) { B = SHOTS[i + 1]; }
  const ca = renderShot(A, t, rtA);
  let zoom = ca.zoom;
  if (B) {
    renderShot(B, t, rtB);
    p = clamp((t - (A.t1 - A.out.dur / 2)) / A.out.dur);
    type = { cut: 0, whip: 1, zoom: 2, ripple: 3, flash: 4 }[A.out.type] || 0;
    TU.uDir.value.set(...(A.out.dir || [1, 0]));
    TU.uZoomC.value.set(...(A.out.c || [0.5, 0.5]));
  }
  TU.uA.value = rtA.texture; TU.uB.value = rtB.texture; TU.uP.value = p; TU.uType.value = type;
  TU.uZoom.value = zoom; if (!B) TU.uZoomC.value.set(0.5, 0.5);
  TU.uShake.value.set(0, 0);
  pass(transMat, rtT);
  // grade: blend A→B across the transition
  const ga = A.grade || {}, gb = (B && B.grade) || ga; const gm = B ? ss(0.3, 0.7, p) : 0;
  const PU = postMat.uniforms;
  PU.uT.value = rtT.texture; PU.uTime.value = t;
  PU.uExp.value = lerp(ga.exp || 0, gb.exp || 0, gm); PU.uTemp.value = lerp(ga.temp || 0, gb.temp || 0, gm);
  PU.uSat.value = lerp(ga.sat || 1, gb.sat || 1, gm); PU.uCon.value = lerp(ga.con || 1, gb.con || 1, gm);
  PU.uFlash.value = 0; PU.uFade.value = 0;
  pass(postMat, null);
  updateCaptions(t);
  updateCallouts(t);
  await new Promise((r) => requestAnimationFrame(() => r()));
  return t;
};

// ---------------------------------------------------------------- boot
(async () => {
  try {
    words = await (await fetch('./words.json')).json();
    await Promise.all([document.fonts.load('800 92px Cairo', 'تدري'), document.fonts.load('900 92px Cairo', 'تدري'), document.fonts.load('800 40px Inter', '30')]);
    await Promise.all(SHOTS.map((s) => loadTex(s.img)));
    for (const im of document.querySelectorAll('img')) await im.decode().catch(() => {});
    window.__END = END; window.__FPS = FPS;
    window.__engineReady = true;
  } catch (e) { console.error(e); window.__engineError = String(e && e.stack || e); }
})();
