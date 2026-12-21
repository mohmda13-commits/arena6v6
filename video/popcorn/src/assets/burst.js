// Hero burst: kernel hull fracture (thick Voronoi shell fragments) + popcorn foam morph growing out of it.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { kernelDeform, getKernelAssets, radiusAt, KERNEL_GLSL } from './kernel.js';
import { buildPopcornGeometry, makePopcornMaterial, POPCORN_GLSL } from './popcorn.js';
import { Simplex3, mulberry32, clamp, smoothstep } from '../engine/noise.js';

export const RUPTURE_DIR = new THREE.Vector3(0.25, 0.75, 0.6).normalize(); // crown / germ side
const NF = 18;

// ---------------------------------------------------------------- hull fragments
export function buildHullFragments(seed = 4) {
  const r = mulberry32(seed); const sn = new Simplex3(seed + 9);
  let g = new THREE.IcosahedronGeometry(1, 72);
  g.deleteAttribute('normal'); g.deleteAttribute('uv');
  g = mergeVertices(g, 1e-6);
  const pos = g.attributes.position, idx = g.index.array;
  const sph = new Float32Array(pos.array);
  const q = [0, 0, 0];
  for (let i = 0; i < pos.count; i++) { kernelDeform(pos.getX(i), pos.getY(i), pos.getZ(i), q); pos.setXYZ(i, q[0], q[1], q[2]); }
  g.computeVertexNormals();
  const nrm = g.attributes.normal;
  // seeds: denser near the rupture direction (more, smaller pieces there)
  const seeds = [];
  seeds.push(RUPTURE_DIR.clone());
  while (seeds.length < NF) {
    const v = new THREE.Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1); if (v.lengthSq() > 1 || v.lengthSq() < 0.01) continue; v.normalize();
    const near = v.dot(RUPTURE_DIR);
    if (r() > 0.35 + 0.65 * (near * 0.5 + 0.5)) continue;
    if (seeds.every((s) => s.angleTo(v) > 0.38)) seeds.push(v);
  }
  // tip-cap seed so the tip stays a single piece
  seeds[NF - 1] = new THREE.Vector3(0, -1, 0);
  const fragOf = (x, y, z) => {
    const w = 0.22;
    const vx = x + sn.noise(x * 3, y * 3, z * 3) * w, vy = y + sn.noise(x * 3 + 5, y * 3, z * 3) * w, vz = z + sn.noise(x * 3, y * 3 + 9, z * 3) * w;
    let best = 0, bd = -2;
    for (let s = 0; s < NF; s++) { const d = vx * seeds[s].x + vy * seeds[s].y + vz * seeds[s].z; if (d > bd) { bd = d; best = s; } }
    return best;
  };
  const triFrag = new Int16Array(idx.length / 3);
  for (let t = 0; t < triFrag.length; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    triFrag[t] = fragOf((sph[a * 3] + sph[b * 3] + sph[c * 3]) / 3, (sph[a * 3 + 1] + sph[b * 3 + 1] + sph[c * 3 + 1]) / 3, (sph[a * 3 + 2] + sph[b * 3 + 2] + sph[c * 3 + 2]) / 3);
  }
  const TH = 0.022;
  const P = [], N = [], F = [], S = [], O = [];
  const push = (px, py, pz, nx, ny, nz, f, side, ox, oy, oz) => { P.push(px, py, pz); N.push(nx, ny, nz); F.push(f); S.push(side); O.push(ox, oy, oz); };
  const vtx = (i) => [pos.getX(i), pos.getY(i), pos.getZ(i), nrm.getX(i), nrm.getY(i), nrm.getZ(i)];
  const edgeOwner = new Map();
  for (let t = 0; t < triFrag.length; t++) {
    const f = triFrag[t]; const ids = [idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]];
    const V = ids.map(vtx);
    for (const v of V) push(v[0], v[1], v[2], v[3], v[4], v[5], f, 0, v[0], v[1], v[2]);
    for (const v of [V[0], V[2], V[1]]) push(v[0] - v[3] * TH, v[1] - v[4] * TH, v[2] - v[5] * TH, -v[3], -v[4], -v[5], f, 1, v[0], v[1], v[2]);
    for (let e = 0; e < 3; e++) {
      const a = ids[e], b = ids[(e + 1) % 3]; const key = a < b ? a + '_' + b : b + '_' + a;
      const prev = edgeOwner.get(key);
      if (prev === undefined) edgeOwner.set(key, { f, a, b }); else if (prev.f !== f) { prev.wall = true; prev.f2 = f; }
    }
  }
  // side walls at fragment boundaries (for both fragments sharing the edge)
  for (const e of edgeOwner.values()) {
    if (!e.wall) continue;
    for (const [f, a, b] of [[e.f, e.a, e.b], [e.f2, e.b, e.a]]) {
      const A = vtx(a), B = vtx(b);
      const Ai = [A[0] - A[3] * TH, A[1] - A[4] * TH, A[2] - A[5] * TH], Bi = [B[0] - B[3] * TH, B[1] - B[4] * TH, B[2] - B[5] * TH];
      const ex = B[0] - A[0], ey = B[1] - A[1], ez = B[2] - A[2];
      let wx = ey * A[5] - ez * A[4], wy = ez * A[3] - ex * A[5], wz = ex * A[4] - ey * A[3]; const wl = Math.hypot(wx, wy, wz) || 1; wx /= wl; wy /= wl; wz /= wl;
      const quad = [[A[0], A[1], A[2]], [B[0], B[1], B[2]], Bi, [A[0], A[1], A[2]], Bi, Ai];
      for (const p of quad) push(p[0], p[1], p[2], wx, wy, wz, f, 2, p[0], p[1], p[2]);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  geo.setAttribute('aFrag', new THREE.Float32BufferAttribute(F, 1));
  geo.setAttribute('aSide', new THREE.Float32BufferAttribute(S, 1));
  geo.setAttribute('aObj', new THREE.Float32BufferAttribute(O, 3));
  geo.computeBoundingSphere(); geo.boundingSphere.radius *= 6;
  // per-fragment centroid + area-weighted normal
  const info = [];
  for (let f = 0; f < NF; f++) info.push({ c: new THREE.Vector3(), n: new THREE.Vector3(), cnt: 0 });
  for (let i = 0; i < F.length; i++) if (S[i] === 0) { const I = info[F[i]]; I.c.x += P[i * 3]; I.c.y += P[i * 3 + 1]; I.c.z += P[i * 3 + 2]; I.n.x += N[i * 3]; I.n.y += N[i * 3 + 1]; I.n.z += N[i * 3 + 2]; I.cnt++; }
  info.forEach((I, f) => {
    if (I.cnt) { I.c.multiplyScalar(1 / I.cnt); I.n.normalize(); }
    I.dir = I.c.clone().normalize();
    I.ang = I.dir.angleTo(RUPTURE_DIR); // 0 = at rupture
    I.rnd = [r(), r(), r(), r(), r()];
    I.axis = new THREE.Vector3().crossVectors(I.n, RUPTURE_DIR).normalize();
    if (I.axis.lengthSq() < 0.5) I.axis.set(1, 0, 0);
  });
  return { geometry: geo, info, seeds };
}

const FRAG_VERT_HEAD = /* glsl */`
attribute float aFrag; attribute float aSide; attribute vec3 aObj;
uniform mat4 uFragM[${NF}];
varying float vSide; varying vec3 vObj2;
`;
const FRAG_VERT_BODY = /* glsl */`
mat4 FM = uFragM[int(aFrag+0.5)];
transformed = (FM*vec4(transformed,1.0)).xyz;
vSide = aSide; vObj2 = aObj;
`;

export function makeHullMaterial(radiusMap) {
  const m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.06, side: THREE.FrontSide });
  const mats = []; for (let i = 0; i < NF; i++) mats.push(new THREE.Matrix4());
  const U = { uFragM: { value: mats }, uRadiusMap: { value: radiusMap }, uL0Dir: { value: new THREE.Vector3(0, 1, 0) }, uL0Col: { value: new THREE.Color(1, 1, 1) }, uL1Dir: { value: new THREE.Vector3(0, 0, -1) }, uL1Col: { value: new THREE.Color(1, 0.6, 0.3) }, uHeat: { value: 0 } };
  m.userData.uniforms = U;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + FRAG_VERT_HEAD)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n objectNormal = mat3(uFragM[int(aFrag+0.5)])*objectNormal;`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + FRAG_VERT_BODY);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vSide; varying vec3 vObj2; uniform vec3 uL0Dir, uL1Dir, uL0Col, uL1Col; uniform float uHeat;\n${KERNEL_GLSL}\nfloat gR = 0.3, gCC = 1.0;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (vSide < 0.5) diffuseColor.rgb = kAlbedo(vObj2, gR, gCC);
        else if (vSide < 1.5) { diffuseColor.rgb = mix(vec3(0.98,0.78,0.42), vec3(1.0,0.88,0.6), snoise(vObj2*30.0)*0.5+0.5); gR = 0.45; gCC = 0.0; }
        else { diffuseColor.rgb = vec3(0.92, 0.55, 0.12)*(0.85+0.15*snoise(vObj2*80.0)); gR = 0.5; gCC = 0.0; }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = gR;')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n material.clearcoat *= gCC;')
      .replace('#include <opaque_fragment>', `{
          vec3 V = normalize(-vViewPosition); vec3 Nn = normal;
          vec3 L0 = normalize((viewMatrix*vec4(uL0Dir,0.0)).xyz), L1 = normalize((viewMatrix*vec4(uL1Dir,0.0)).xyz);
          vec3 sss = uL0Col*pow(saturate(dot(V,-normalize(L0+Nn*0.4))),2.5) + uL1Col*pow(saturate(dot(V,-normalize(L1+Nn*0.4))),1.6)*2.2;
          outgoingLight += sss*vec3(1.0,0.45,0.06)*0.9 + diffuseColor.rgb*(uL0Col+uL1Col)*0.02;
        }
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'hullFrag';
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = (sh) => {
    sh.uniforms.uFragM = U.uFragM;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + FRAG_VERT_HEAD).replace('#include <begin_vertex>', '#include <begin_vertex>\n' + FRAG_VERT_BODY);
  };
  depth.customProgramCacheKey = () => 'hullFragDepth';
  return { material: m, depth };
}

// ---------------------------------------------------------------- foam morph
export const POP_SCALE = 1.22;
export const POP_OFFSET = new THREE.Vector3(0, 0.12, 0.0);
export function buildFoamMorph(seed = 2, N = 150) {
  const base = buildPopcornGeometry(seed, N, { type: 'butterfly' });
  const g = base.clone();
  const pos = g.attributes.position; const vc = pos.count;
  // transform popcorn into kernel space: scale + offset so the base stub sits at the kernel tip
  for (let i = 0; i < vc; i++) pos.setXYZ(i, pos.getX(i) * POP_SCALE + POP_OFFSET.x, pos.getY(i) * POP_SCALE + POP_OFFSET.y, pos.getZ(i) * POP_SCALE + POP_OFFSET.z);
  // directional max-radius table of the popcorn around the kernel centre
  const c = new THREE.Vector3(0, 0.0, 0);
  const TW = 64, THh = 32; const rmax = new Float32Array(TW * THh);
  const dirIdx = (x, y, z) => { const l = Math.hypot(x, y, z) || 1; const th = Math.acos(clamp(y / l, -1, 1)); let ph = Math.atan2(z, x); if (ph < 0) ph += Math.PI * 2; return [Math.min(TW - 1, Math.floor(ph / (Math.PI * 2) * TW)), Math.min(THh - 1, Math.floor(th / Math.PI * THh))]; };
  for (let i = 0; i < vc; i++) { const x = pos.getX(i) - c.x, y = pos.getY(i) - c.y, z = pos.getZ(i) - c.z; const [a, b] = dirIdx(x, y, z); rmax[b * TW + a] = Math.max(rmax[b * TW + a], Math.hypot(x, y, z)); }
  // dilate + blur (max filter then box)
  const tmp = new Float32Array(rmax.length);
  for (let it = 0; it < 3; it++) {
    for (let b = 0; b < THh; b++) for (let a = 0; a < TW; a++) { let m = 0; for (let db = -1; db <= 1; db++) for (let da = -1; da <= 1; da++) { const bb = clamp(b + db, 0, THh - 1), aa = (a + da + TW) % TW; m = Math.max(m, rmax[bb * TW + aa]); } tmp[b * TW + a] = m; }
    rmax.set(tmp);
  }
  const { radiusMap } = getKernelAssets();
  const start = new Float32Array(vc * 3), delay = new Float32Array(vc);
  for (let i = 0; i < vc; i++) {
    const x = pos.getX(i) - c.x, y = pos.getY(i) - c.y, z = pos.getZ(i) - c.z;
    const l = Math.hypot(x, y, z) || 1e-6;
    const [a, b] = dirIdx(x, y, z); const rp = Math.max(rmax[b * TW + a], 0.05);
    const rk = radiusAt(radiusMap, x, y, z);
    const k = 0.86 * rk / rp;
    start[i * 3] = c.x + x * k; start[i * 3 + 1] = c.y + y * k; start[i * 3 + 2] = c.z + z * k;
    const ang = Math.acos(clamp((x * RUPTURE_DIR.x + y * RUPTURE_DIR.y + z * RUPTURE_DIR.z) / l, -1, 1));
    delay[i] = Math.pow(ang / Math.PI, 1.15);
  }
  g.setAttribute('aStart', new THREE.BufferAttribute(start, 3));
  g.setAttribute('aDelay', new THREE.BufferAttribute(delay, 1));
  g.computeBoundingSphere(); g.boundingSphere.radius *= 1.2;
  return g;
}

const FOAM_VERT_HEAD = /* glsl */`
attribute vec3 aStart; attribute float aDelay;
uniform float uGrow, uSpread, uWobble, uGT;
varying float vGrowV;
float foamEase(float g){ g = clamp(g,0.0,1.0); return 1.0 - exp(-5.0*g)*cos(7.5*g)*(1.0-g*0.15); }
`;
const FOAM_VERT_BODY = /* glsl */`
float gl0 = clamp((uGrow - aDelay*uSpread)/max(1.0-uSpread, 0.05), 0.0, 1.0);
float ge = foamEase(gl0) * smoothstep(0.0, 0.08, gl0) + (uGrow >= 1.0 ? 0.0 : 0.0);
ge = mix(ge, 1.0, smoothstep(0.98, 1.0, uGrow));
vec3 P = mix(aStart, transformed, ge);
P += objectNormal*sin(uGT*14.0 - aDelay*9.0)*0.018*uWobble*ge*(1.0-ge*0.6);
transformed = P; vGrowV = ge;
`;

export function makeFoamMaterial() {
  const m = makePopcornMaterial({ key: 'foam' });
  const U = m.userData.uniforms;
  Object.assign(U, { uGrow: { value: 0 }, uSpread: { value: 0.7 }, uWobble: { value: 1 }, uGT: { value: 0 } });
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh) => {
    prev(sh);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + FOAM_VERT_HEAD).replace('vAO = aAO;', 'vAO = aAO;').replace('#include <project_vertex>', FOAM_VERT_BODY + '\n#include <project_vertex>');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGrowV;')
      .replace('diffuseColor.rgb = c * (0.55 + 0.45*vAO);', 'c = mix(vec3(1.0,0.9,0.66), c, smoothstep(0.15, 0.85, vGrowV)); diffuseColor.rgb = c * (0.55 + 0.45*vAO);')
      .replace('roughnessFactor = mix(mix(0.62, 0.42, uButter), 0.22, max(gHull, uMolten*0.8));', 'roughnessFactor = mix(0.2, mix(0.62, 0.42, uButter), smoothstep(0.2, 0.9, vGrowV)); roughnessFactor = mix(roughnessFactor, 0.22, gHull);');
  };
  m.customProgramCacheKey = () => 'foamMorph';
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uGrow: U.uGrow, uSpread: U.uSpread, uWobble: U.uWobble, uGT: U.uGT });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + FOAM_VERT_HEAD).replace('#include <project_vertex>', 'vec3 objectNormal = normal;\n' + FOAM_VERT_BODY + '\n#include <project_vertex>');
  };
  depth.customProgramCacheKey = () => 'foamDepth';
  return { material: m, depth };
}

// ---------------------------------------------------------------- burst rig (state as a function of burst time)
export class BurstRig {
  constructor() {
    const { radiusMap } = getKernelAssets();
    this.group = new THREE.Group();
    const H = buildHullFragments();
    this.info = H.info;
    const hm = makeHullMaterial(radiusMap);
    this.hull = new THREE.Mesh(H.geometry, hm.material); this.hull.customDepthMaterial = hm.depth;
    this.hull.castShadow = true; this.hull.receiveShadow = true; this.hull.frustumCulled = false;
    const fg = buildFoamMorph();
    const fm = makeFoamMaterial();
    this.foam = new THREE.Mesh(fg, fm.material); this.foam.customDepthMaterial = fm.depth;
    this.foam.castShadow = true; this.foam.receiveShadow = true; this.foam.frustumCulled = false;
    this.group.add(this.hull, this.foam);
    this.hU = hm.material.userData.uniforms; this.fU = fm.material.userData.uniforms;
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._v = new THREE.Vector3();
    this.spread = 0.55;
    // anchor every petal fragment to the foam vertex beneath it
    const st = fg.attributes.aStart, fp = fg.attributes.position, fn = fg.attributes.normal, dl = fg.attributes.aDelay;
    for (const I of this.info) {
      const target = I.c.clone().multiplyScalar(0.86);
      let best = 0, bd = 1e9;
      for (let i = 0; i < st.count; i += 3) { const dx = st.getX(i) - target.x, dy = st.getY(i) - target.y, dz = st.getZ(i) - target.z; const d = dx * dx + dy * dy + dz * dz; if (d < bd) { bd = d; best = i; } }
      I.sv = new THREE.Vector3(st.getX(best), st.getY(best), st.getZ(best));
      I.fv = new THREE.Vector3(fp.getX(best), fp.getY(best), fp.getZ(best));
      I.fn = new THREE.Vector3(fn.getX(best), fn.getY(best), fn.getZ(best)).normalize();
      I.delay = dl.getX(best);
    }
  }
  growAt(delay, grow) {
    const S = this.spread; const g = clamp((grow - delay * S) / Math.max(1 - S, 0.05), 0, 1);
    let e = 1 - Math.exp(-5 * g) * Math.cos(7.5 * g) * (1 - g * 0.15);
    e *= smoothstep(0, 0.08, g); if (grow >= 0.98) e = e + (1 - e) * smoothstep(0.98, 1.0, grow);
    return e;
  }
  setLights(l0dir, l0col, l1dir, l1col) {
    for (const U of [this.hU, this.fU]) { U.uL0Dir.value.copy(l0dir); U.uL0Col.value.copy(l0col); U.uL1Dir.value.copy(l1dir); U.uL1Col.value.copy(l1col); }
  }
  /** bt: burst time in "slow-mo units" 0..1 (0 = intact, 1 = fully popped) */
  set(bt, gt = 0) {
    const grow = smoothstep(0.04, 0.92, bt);
    this.fU.uGrow.value = grow; this.fU.uGT.value = gt; this.fU.uWobble.value = 1.0 - smoothstep(0.85, 1.0, bt) * 0.8;
    this.fU.uSpread.value = this.spread;
    const mats = this.hU.uFragM.value;
    for (let f = 0; f < this.info.length; f++) {
      const I = this.info[f];
      const a = I.ang / Math.PI; // 0 rupture .. 1 tip
      const release = 0.02 + a * 0.55;
      const lt = Math.max(0, bt - release);
      let M = this._m.identity();
      if (a < 0.38) {
        // cap fragments: blown outward, tumbling
        const sp = 2.4 + I.rnd[0] * 1.6;
        const d = I.dir.clone().multiplyScalar(lt * sp).add(new THREE.Vector3((I.rnd[1] - 0.5) * lt, lt * 0.5, (I.rnd[2] - 0.5) * lt));
        const ang = lt * (4 + I.rnd[3] * 6);
        const ax = new THREE.Vector3(I.rnd[1] - 0.5, I.rnd[2] - 0.5, I.rnd[4] - 0.5).normalize();
        M.makeTranslation(I.c.x, I.c.y, I.c.z).multiply(new THREE.Matrix4().makeRotationAxis(ax, ang)).multiply(new THREE.Matrix4().makeTranslation(-I.c.x, -I.c.y, -I.c.z));
        M.premultiply(new THREE.Matrix4().makeTranslation(d.x, d.y, d.z));
      } else if (a < 0.8) {
        // petals: ride the foam surface beneath them, rotating to lie on it
        const ge = this.growAt(I.delay, grow);
        const d = I.fv.clone().sub(I.sv).multiplyScalar(ge).add(I.fn.clone().multiplyScalar(0.012 * ge));
        const q = new THREE.Quaternion().setFromUnitVectors(I.n, I.fn);
        const qi = new THREE.Quaternion().slerp(q, smoothstep(0.0, 0.7, ge) * (0.85 + I.rnd[0] * 0.15));
        M.makeTranslation(I.c.x + d.x, I.c.y + d.y, I.c.z + d.z).multiply(new THREE.Matrix4().makeRotationFromQuaternion(qi)).multiply(new THREE.Matrix4().makeTranslation(-I.c.x, -I.c.y, -I.c.z));
      } else {
        // base: stays, slight outward splay
        const s = smoothstep(0, 0.5, lt) * 0.12;
        const d = I.dir.clone().multiplyScalar(s);
        M.makeTranslation(d.x, d.y, d.z);
      }
      mats[f].copy(M);
    }
  }
}
