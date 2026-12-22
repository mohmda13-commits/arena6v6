// Shared world data: real heights, imagery, sun/sky state, and the shader chunks every material uses.
// World axes: x = east, z = south, y = elevation - 600 m. The origin is the centre of the 16.4 km detailed square.
import * as THREE from 'three';

export const HALF = 8192, FAR_HALF = 32768, Y0 = 600, LIMIT = 7850;
export const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));
export function rng(seed) { let s = seed >>> 0; return () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
export const hash2 = (x, z, k = 0) => (Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263) + Math.imul(k, 1442695041)) >>> 0;

const u = v => ({ value: v });
export const G = {
  uSun: u(new THREE.Vector3(0, 1, 0)), uSunCol: u(new THREE.Color()), uZenith: u(new THREE.Color()), uHaze: u(new THREE.Color()), uGlow: u(new THREE.Color()),
  uFog: u(new THREE.Vector4(3e-5, 900, 0, 0)), uTime: u(0), uTSh: u(null), uTShO: u(null), uNoise: u(null), uCloud: u(new THREE.Vector4(.5, .3, 0, 0)),
};

const SKY = /* glsl */`
uniform vec3 uSun,uSunCol,uZenith,uHaze,uGlow; uniform vec4 uFog,uCloud; uniform float uTime; uniform sampler2D uTSh,uTShO,uNoise;
vec3 skyBase(vec3 d){
  float h=max(d.y,0.0), s=max(dot(d,uSun),0.0);
  vec3 c=mix(uZenith,uHaze,exp(-h*4.6));
  return c+uGlow*(pow(s,5.0)*0.22+pow(s,40.0)*0.45)*(0.35+0.65*exp(-h*2.5));
}
vec3 aerial(vec3 col,vec3 rel,vec3 cam){
  float dist=length(rel); vec3 d=rel/max(dist,1e-4); float b=1.0/uFog.y, k=uFog.x*exp(-max(cam.y-uFog.z,-200.0)*b), q=d.y*b*dist;
  float od=k*dist*(abs(q)>1e-3?(1.0-exp(-q))/q:1.0);
  vec3 T=exp(-od*vec3(0.74,1.0,1.36));
  return col*T+skyBase(normalize(vec3(d.x,max(d.y,0.015),d.z)))*(1.0-T);
}
float cloudAmt(vec2 p){ vec2 w=uTime*vec2(9.0,4.0); float n=texture2D(uNoise,(p+w)/11000.0).r*0.62+texture2D(uNoise,(p+w*1.3)/3700.0).g*0.28+texture2D(uNoise,(p+w)/1300.0).r*0.1; return smoothstep(1.0-uCloud.x,1.0-uCloud.x+0.22,n); }
float tSun(vec3 w){
  vec2 u=w.xz/16384.0+0.5; float o=step(0.492,max(abs(u.x-0.5),abs(u.y-0.5))); vec2 s=o<0.5?texture2D(uTSh,u).rg:texture2D(uTShO,w.xz/65536.0+0.5).rg;
#ifdef TERRAIN
  float up=-s.g;      // height above the shadow edge, stored per ground cell so coarse far triangles stay correct
#else
  float up=w.y-s.r;
#endif
  float l=smoothstep(mix(-4.0,-22.0,o),mix(3.0,14.0,o),up), t=(2600.0-w.y)/max(uSun.y,0.2);
  return l*(1.0-uCloud.y*cloudAmt(w.xz+uSun.xz*t));
}`;
const C = THREE.ShaderChunk;
C.fog_pars_vertex = '#ifdef USE_FOG\nvarying vec3 vFogRel;\n#endif';
C.fog_vertex = '#ifdef USE_FOG\nvFogRel=(vec4(mvPosition.xyz,0.0)*viewMatrix).xyz;\n#endif';
C.fog_pars_fragment = '#ifdef USE_FOG\nvarying vec3 vFogRel;\n' + SKY + '\n#endif';
C.fog_fragment = '';
C.tonemapping_fragment = '#ifdef USE_FOG\ngl_FragColor.rgb=aerial(gl_FragColor.rgb,vFogRel,cameraPosition);\n#endif\n' + C.tonemapping_fragment;
C.lights_fragment_begin = C.lights_fragment_begin.replace('getDirectionalLightInfo( directionalLight, directLight );',
  'getDirectionalLightInfo( directionalLight, directLight );\n#ifdef USE_FOG\ndirectLight.color*=tSun(vFogRel+cameraPosition);\n#endif');
export { SKY };

// wrap a material so it shares sun/fog/shadow uniforms; `edit(shader)` may patch it further
let matId = 0;
export function world(m, edit) {
  const id = 'w' + (++matId); m.fog = true;
  m.onBeforeCompile = s => { Object.assign(s.uniforms, G); edit && edit(s); m.userData.shader = s; };
  m.customProgramCacheKey = () => edit ? id : 'w0';
  return m;
}

// ------------------------------------------------------------------ data
export const W = { H: (x, z) => H(x, z), meta: null, hc: null, ho: null, nrm: null, albedoCPU: null, trees: null };
const base = new URL('../data/', import.meta.url).href;

async function bytes(name, onp) {
  const r = await fetch(base + name); if (!r.ok) throw new Error(name + ' ' + r.status);
  if (!r.body || !r.body.getReader) { const b = await r.arrayBuffer(); onp(b.byteLength); return b; }
  const rd = r.body.getReader(), parts = []; let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; onp(value.length); }
  const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out.buffer;
}
const bitmap = (buf, type) => createImageBitmap(new Blob([buf], { type }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }).catch(() => createImageBitmap(new Blob([buf], { type })));
function pixels(bm) { const c = document.createElement('canvas'); c.width = bm.width; c.height = bm.height; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bm, 0, 0); return x.getImageData(0, 0, c.width, c.height).data; }
export function tex(bm, srgb, wrap) {
  const t = new THREE.Texture(bm); t.flipY = false; t.premultiplyAlpha = false; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping; t.anisotropy = 8; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true; return t;
}
function unpack(px, m) {       // undo 2-D delta + zigzag, planes stacked vertically
  const n = m.n, h = new Float32Array(n * n), row = new Int32Array(n), off = n * n * 4;
  for (let y = 0, i = 0; y < n; y++) {
    let run = 0;
    for (let x = 0; x < n; x++, i++) { const z = px[i * 4] << 8 | px[off + i * 4]; run += z & 1 ? -(z + 1 >> 1) : z >> 1; row[x] += run; h[i] = m.min + row[x] * m.step - Y0; }
  }
  return h;
}
const FILES = { 'world.json': 241e3, 'h_core.png': 1919e3, 'h_outer.png': 831e3, 'albedo.webp': 2917e3, 'far.webp': 381e3, 'masks.webp': 432e3, 'map.webp': 119e3, 'gravel.webp': 550e3, 'rock.webp': 650e3, 'leaf.png': 300e3, 'crag.png': 190e3, 'trees.json': 378e3 };
export async function load(progress) {
  const total = Object.values(FILES).reduce((a, b) => a + b); let got = 0; const f = {};
  await Promise.all(Object.keys(FILES).map(async k => { f[k] = await bytes(k, n => { got += n; progress(Math.min(.8, got / total * .8), 'تحميل صور وتضاريس خلص'); }); }));
  progress(.82, 'بناء الجبال');
  W.meta = JSON.parse(new TextDecoder().decode(f['world.json']));
  const [hc, ho, alb, far, msk, map, gra, roc, leaf, crag] = await Promise.all([bitmap(f['h_core.png'], 'image/png'), bitmap(f['h_outer.png'], 'image/png'), ...['albedo.webp', 'far.webp', 'masks.webp', 'map.webp', 'gravel.webp', 'rock.webp'].map(k => bitmap(f[k], 'image/webp')), bitmap(f['leaf.png'], 'image/png'), bitmap(f['crag.png'], 'image/png')]);
  W.hc = unpack(pixels(hc), W.meta.core); W.ho = unpack(pixels(ho), W.meta.outer); hc.close(); ho.close();
  W.map = map; W.albedoCPU = pixels(map); W.trees = new Uint16Array(JSON.parse(new TextDecoder().decode(f['trees.json'])).flat());
  const mk = pixels(msk); W.mask = mk; W.maskN = 2048;
  W.tAlb = tex(alb, true); W.tFar = tex(far, true); W.tGravel = tex(gra, false, true); W.tRock = tex(roc, false, true); W.tLeaf = tex(leaf, true);
  progress(.88, 'بناء الجبال'); await 0;
  const cp = pixels(crag), CN = 512, cr = W.crag = new Float32Array(CN * CN), cg = new Uint8Array(CN * CN * 4); for (let i = 0; i < CN * CN; i++) cr[i] = (cp[i * 4] / 255 - .5) * 5;
  for (let y = 0; y < CN; y++) for (let x = 0; x < CN; x++) { const i = y * CN + x, a = cr[y * CN + (x + 1 & 511)] - cr[y * CN + (x - 1 & 511)], b = cr[(y + 1 & 511) * CN + x] - cr[(y - 1 & 511) * CN + x]; cg[i * 4] = clamp(a * .25 + .5) * 255; cg[i * 4 + 1] = clamp(b * .25 + .5) * 255; cg[i * 4 + 2] = cp[i * 4]; cg[i * 4 + 3] = 255; }
  W.tCragN = new THREE.DataTexture(cg, CN, CN, THREE.RGBAFormat); W.tCragN.wrapS = W.tCragN.wrapT = THREE.RepeatWrapping; W.tCragN.generateMipmaps = true; W.tCragN.minFilter = THREE.LinearMipmapLinearFilter; W.tCragN.magFilter = THREE.LinearFilter; W.tCragN.anisotropy = 4; W.tCragN.needsUpdate = true;
  roads();
  W.ac = amps(W.hc, 2048, 8, true); W.ao = amps(W.ho, 1024, 64, false);
  // normal (signed-sqrt), sky visibility, vegetation
  const n = 2048, N = new Uint8Array(n * n * 4), h = W.hc, e = v => 127.5 + 127.5 * Math.sign(v) * Math.sqrt(Math.abs(v));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, gx = (h[i + (x < n - 1 ? 1 : 0)] - h[i - (x ? 1 : 0)]) / 16, gz = (h[i + (y < n - 1 ? n : 0)] - h[i - (y ? n : 0)]) / 16, l = 1 / Math.sqrt(1 + gx * gx + gz * gz);
    N[i * 4] = e(-gx * l); N[i * 4 + 1] = e(-gz * l); N[i * 4 + 2] = mk[i * 4]; N[i * 4 + 3] = Math.max(1, mk[i * 4 + 1]);
  }
  W.tNrm = new THREE.DataTexture(N, n, n, THREE.RGBAFormat); W.tNrm.generateMipmaps = true; W.tNrm.minFilter = THREE.LinearMipmapLinearFilter; W.tNrm.magFilter = THREE.LinearFilter; W.tNrm.anisotropy = 4; W.tNrm.needsUpdate = true;
  const F32 = (a, k, b) => { let d = a; if (b) { d = new Float32Array(k * k * 2); for (let i = 0; i < k * k; i++) { d[i * 2] = a[i]; d[i * 2 + 1] = b[i]; } } const t = new THREE.DataTexture(d, k, k, b ? THREE.RGFormat : THREE.RedFormat, THREE.FloatType); t.needsUpdate = true; return t; };
  W.tHc = F32(W.hc, 2048, W.ac); W.tHo = F32(W.ho, 1024, W.ao); W.tCrag = F32(W.crag, CN);
  // soft tiling noise for clouds and colour breakup
  const m = 256, q = new Uint8Array(m * m * 4), oct = (seed) => { const a = new Float32Array(m * m), r = rng(seed); let amp = 1, tot = 0; for (let f = 4; f <= 64; f *= 2) { const g = Float32Array.from({ length: f * f }, r); for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) { const X = x / m * f, Y = y / m * f, i = X | 0, j = Y | 0, s = t => t * t * (3 - 2 * t), a0 = s(X - i), b0 = s(Y - j), i1 = (i + 1) % f, j1 = (j + 1) % f; a[y * m + x] += amp * lerp(lerp(g[j * f + i], g[j * f + i1], a0), lerp(g[j1 * f + i], g[j1 * f + i1], a0), b0); } tot += amp; amp *= .55; } return a.map(v => v / tot); };
  const A = oct(4), B = oct(9); for (let i = 0; i < m * m; i++) { q[i * 4] = clamp((A[i] - .5) * 1.9 + .5) * 255; q[i * 4 + 1] = clamp((B[i] - .5) * 1.9 + .5) * 255; q[i * 4 + 3] = 255; }
  const tn = new THREE.DataTexture(q, m, m, THREE.RGBAFormat); tn.wrapS = tn.wrapT = THREE.RepeatWrapping; tn.minFilter = THREE.LinearMipmapLinearFilter; tn.magFilter = THREE.LinearFilter; tn.generateMipmaps = true; tn.needsUpdate = true; G.uNoise.value = tn;
}

// distance (0.5 m units, 8 m cells) to the nearest road edge
function roads() {
  const n = 2048, D = W.road = new Uint8Array(n * n).fill(255), off = HALF;
  for (const r of W.meta.roads) for (let k = 0; k + 1 < r.pts.length; k++) {
    const [ax, az] = r.pts[k], [bx, bz] = r.pts[k + 1], L2 = (bx - ax) ** 2 + (bz - az) ** 2 || 1, R = 64;
    for (let j = Math.max(0, (Math.min(az, bz) - R) / 8 | 0); j <= Math.min(n - 1, (Math.max(az, bz) + R) / 8 | 0); j++) for (let i = Math.max(0, (Math.min(ax, bx) - R) / 8 | 0); i <= Math.min(n - 1, (Math.max(ax, bx) + R) / 8 | 0); i++) {
      const x = i * 8 + 4, z = j * 8 + 4, t = clamp(((x - ax) * (bx - ax) + (z - az) * (bz - az)) / L2), d = Math.hypot(ax + t * (bx - ax) - x, az + t * (bz - az) - z) - r.w / 2, q = Math.max(0, d * 2) | 0; if (q < D[j * n + i]) D[j * n + i] = q;
    }
  }
}
export const roadDist = (x, z) => { const U = clamp((x + HALF) / 8 - .5, 0, 2046.9), V = clamp((z + HALF) / 8 - .5, 0, 2046.9), i = U | 0, j = V | 0, f = U - i, g = V - j, k = j * 2048 + i, D = W.road; return .5 * lerp(lerp(D[k], D[k + 1], f), lerp(D[k + 2048], D[k + 2049], f), g); };
// crag amplitude in metres: zero on the valley floor, up to ~2 m of block relief on steep rock
function amps(A, n, cell, core) {
  let a = new Float32Array(n * n);
  for (let y = 1; y < n - 1; y++) for (let x = 1; x < n - 1; x++) { const i = y * n + x, s = Math.hypot(A[i + 1] - A[i - 1], A[i + n] - A[i - n]) / (2 * cell); a[i] = 2.0 * smooth(.13, .55, s) * (core ? smooth(3, 22, W.road[i] / 2) : 1); }
  return a;
}
// quadratic B-spline over the height grid: identical to the vertex shader, so wheels and feet meet the ground
let sH = 0, sA = 0;
function spline(A, B, n, cell, half, x, z) {
  const U = (x + half) / cell - .5, V = (z + half) / cell - .5, i = clamp(Math.floor(U + .5), 1, n - 2), j = clamp(Math.floor(V + .5), 1, n - 2), f = U - i, g = V - j;
  const a = .5 * (.5 - f) * (.5 - f), b = .75 - f * f, c = .5 * (.5 + f) * (.5 + f), p = .5 * (.5 - g) * (.5 - g), q = .75 - g * g, r = .5 * (.5 + g) * (.5 + g), k = j * n + i;
  const S = A => p * (a * A[k - n - 1] + b * A[k - n] + c * A[k - n + 1]) + q * (a * A[k - 1] + b * A[k] + c * A[k + 1]) + r * (a * A[k + n - 1] + b * A[k + n] + c * A[k + n + 1]);
  sH = S(A); sA = S(B);
}
function cr1(x, z) { const U = x * 2, V = z * 2, i = Math.floor(U), j = Math.floor(V), f = U - i, g = V - j, C = W.crag, a = i & 511, b = i + 1 & 511, c = (j & 511) * 512, d = (j + 1 & 511) * 512; return lerp(lerp(C[c + a], C[c + b], f), lerp(C[d + a], C[d + b], f), g); }
export const cragAt = (x, z) => cr1(x, z) + 3.4 * cr1((.8 * x + .6 * z) / 4.3, (-.6 * x + .8 * z) / 4.3);
export function H(x, z) {
  const e = Math.max(Math.abs(x), Math.abs(z)); let h, a;
  if (e < HALF - 20) { spline(W.hc, W.ac, 2048, 8, HALF, x, z); h = sH; a = sA; }
  if (e > HALF - 260) { spline(W.ho, W.ao, 1024, 64, FAR_HALF, x, z); if (e > HALF - 20) { h = sH; a = sA; } else { const t = smooth(HALF - 260, HALF - 20, e); h = lerp(h, sH, t); a = lerp(a, sA, t); } }
  return a > .01 ? h + a * cragAt(x, z) : h;
}
export function rockAmp(x, z) { spline(W.hc, W.ac, 2048, 8, HALF, x, z); return sA; }
export function normalAt(x, z, out, e = 1.5) { const a = H(x + e, z) - H(x - e, z), b = H(x, z + e) - H(x, z - e); return out.set(-a, 2 * e, -b).normalize(); }
export const HGLSL = /* glsl */`
uniform highp sampler2D uHc,uHo,uCrag;
vec2 spl(highp sampler2D t,int n,float cell,float hf,vec2 p){
  vec2 u=(p+hf)/cell-0.5; ivec2 i=clamp(ivec2(floor(u+0.5)),ivec2(1),ivec2(n-2)); vec2 f=u-vec2(i);
  vec3 a=vec3(0.5*(0.5-f.x)*(0.5-f.x),0.75-f.x*f.x,0.5*(0.5+f.x)*(0.5+f.x)), b=vec3(0.5*(0.5-f.y)*(0.5-f.y),0.75-f.y*f.y,0.5*(0.5+f.y)*(0.5+f.y)); vec2 s=vec2(0.0);
  for(int y=0;y<3;y++) s+=b[y]*(a.x*texelFetch(t,i+ivec2(-1,y-1),0).rg+a.y*texelFetch(t,i+ivec2(0,y-1),0).rg+a.z*texelFetch(t,i+ivec2(1,y-1),0).rg);
  return s;
}
float cr1(vec2 p){ vec2 u=p*2.0, f=floor(u); ivec2 i=ivec2(f); f=u-f; return mix(mix(texelFetch(uCrag,i&511,0).r,texelFetch(uCrag,(i+ivec2(1,0))&511,0).r,f.x),mix(texelFetch(uCrag,(i+ivec2(0,1))&511,0).r,texelFetch(uCrag,(i+1)&511,0).r,f.x),f.y); }
vec2 HA(vec2 p){ float e=max(abs(p.x),abs(p.y)); vec2 h;
  if(e<7932.0) h=spl(uHc,2048,8.0,8192.0,p); else { h=spl(uHo,1024,64.0,32768.0,p); if(e<8172.0) h=mix(spl(uHc,2048,8.0,8192.0,p),h,smoothstep(7932.0,8172.0,e)); }
  if(h.y>0.01) h.x+=h.y*(cr1(p)+3.4*cr1(vec2(0.8*p.x+0.6*p.y,-0.6*p.x+0.8*p.y)/4.3)); return h; }
float H(vec2 p){ return HA(p).x; }`;

// linear albedo of the ground from the satellite mosaic (16 m)
export function groundColor(x, z, out) {
  const i = (clamp((z + HALF) / 16 | 0, 0, 1023) * 1024 + clamp((x + HALF) / 16 | 0, 0, 1023)) * 4, d = W.albedoCPU, L = v => Math.pow(v / 255, 2.2) / 1.8;
  return out.setRGB(L(d[i]), L(d[i + 1]), L(d[i + 2]));
}
export function maskAt(x, z, ch) { const i = (clamp((z + HALF) / 8 | 0, 0, 2047) * 2048 + clamp((x + HALF) / 8 | 0, 0, 2047)) * 4; return W.mask[i + ch] / 255; }

// ------------------------------------------------------------------ sun and mountain shadows
// For every ground cell: the height you must be above to see the sun (max over the ridge line, computed by doubling steps).
function sweep(A, n, cell, step, dir, tan, doubles) {
  let S = new Float32Array(A), first = true; const m = n - 1;
  const off = (src, d, add, prev) => { const dx = dir.x * d / cell, dz = dir.z * d / cell, ix = Math.floor(dx), iz = Math.floor(dz), fx = dx - ix, fz = dz - iz, a = (1 - fx) * (1 - fz), b = fx * (1 - fz), c = (1 - fx) * fz, e = fx * fz, o = new Float32Array(n * n);
    for (let y = 0; y < n; y++) { const y0 = clamp(y + iz, 0, m) * n, y1 = clamp(y + iz + 1, 0, m) * n; for (let x = 0; x < n; x++) { const x0 = clamp(x + ix, 0, m), x1 = clamp(x + ix + 1, 0, m), v = a * src[y0 + x0] + b * src[y0 + x1] + c * src[y1 + x0] + e * src[y1 + x1] - add, i = y * n + x; o[i] = prev ? Math.max(prev[i], v) : v; } } return o; };
  S = off(A, step, step * tan, null);
  for (let k = 0, d = step; k < doubles; k++, d *= 2) S = off(S, d, d * tan, S);
  return S;
}
let hc4 = null;
export function setSun(dir) {
  if (!hc4) { hc4 = new Float32Array(1024 * 1024); for (let y = 0; y < 1024; y++) for (let x = 0; x < 1024; x++) { const i = (y * 2) * 2048 + x * 2; hc4[y * 1024 + x] = (W.hc[i] + W.hc[i + 1] + W.hc[i + 2048] + W.hc[i + 2049]) / 4; } }
  const l = Math.hypot(dir.x, dir.z) || 1, d = { x: dir.x / l, z: dir.z / l }, tan = dir.y / l;
  const put = (key, S, A, n) => { G[key].value && G[key].value.dispose(); const d = new Uint16Array(n * n * 2), f = THREE.DataUtils.toHalfFloat; for (let i = 0; i < n * n; i++) { d[i * 2] = f(S[i]); d[i * 2 + 1] = f(clamp(S[i] - A[i], -900, 900)); } const t = new THREE.DataTexture(d, n, n, THREE.RGFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; G[key].value = t; };
  put('uTSh', sweep(hc4, 1024, 16, 22, d, tan, 8), hc4, 1024); put('uTShO', sweep(W.ho, 1024, 64, 90, d, tan, 7), W.ho, 1024);
}
