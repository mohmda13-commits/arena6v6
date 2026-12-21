// Runtime of the hero head: cage blendshapes -> CPU skinning (root/neck/head) -> exact Catmull-Clark subdivision
// (pre-baked sparse stencils) -> welded normals. Everything is a pure function of (expression weights, joint pose).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const BASE = '/assets/character/';

function csrMul(S, x, y) {
  const { indptr, indices, data, rows } = S;
  for (let i = 0, o = 0; i < rows; i++, o += 3) {
    let sx = 0, sy = 0, sz = 0;
    for (let j = indptr[i], e = indptr[i + 1]; j < e; j++) { const c = indices[j] * 3, w = data[j]; sx += w * x[c]; sy += w * x[c + 1]; sz += w * x[c + 2]; }
    y[o] = sx; y[o + 1] = sy; y[o + 2] = sz;
  }
}

class Part {
  constructor(name, mesh, toc, bin) {
    this.name = name;
    const g = mesh.geometry, pidAttr = g.getAttribute('_pid').array, pos = g.getAttribute('position').array;
    const nV = pidAttr.length; let nP = 0; for (let i = 0; i < nV; i++) nP = Math.max(nP, pidAttr[i] + 1);
    this.nCage = nP;
    const rest = this.cageRest = new Float32Array(nP * 3), first = new Int32Array(nP).fill(-1);
    for (let i = 0; i < nV; i++) { const p = pidAttr[i]; if (first[p] < 0) { first[p] = i; rest[p * 3] = pos[i * 3]; rest[p * 3 + 1] = pos[i * 3 + 1]; rest[p * 3 + 2] = pos[i * 3 + 2]; } }
    // skin weights per cage point
    const si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
    this.skinI = new Uint8Array(nP * 4); this.skinW = new Float32Array(nP * 4);
    for (let p = 0; p < nP; p++) { const i = first[p]; for (let k = 0; k < 4; k++) { this.skinI[p * 4 + k] = si.array[i * 4 + k]; this.skinW[p * 4 + k] = sw.array[i * 4 + k]; } }
    // sparse morphs on cage points
    this.morphs = new Map();
    const names = Object.keys(mesh.morphTargetDictionary || {}); const mt = g.morphAttributes.position || [];
    for (const nm of names) {
      const a = mt[mesh.morphTargetDictionary[nm]].array; const idx = [], d = [];
      for (let p = 0; p < nP; p++) { const i = first[p] * 3; const x = a[i], y = a[i + 1], z = a[i + 2]; if (x * x + y * y + z * z > 1e-14) { idx.push(p); d.push(x, y, z); } }
      this.morphs.set(nm, { idx: Uint32Array.from(idx), d: Float32Array.from(d) });
    }
    // subdivision tables
    const arr = (k) => { const e = toc[k]; const C = e.dtype === 'float32' ? Float32Array : Uint32Array; return new C(bin, e.offset, e.count); };
    this.levels = toc.__levels; this.S = [];
    for (let l = 1; l <= this.levels; l++) this.S.push({ indptr: arr(`S${l}_indptr`), indices: arr(`S${l}_indices`), data: arr(`S${l}_data`), rows: toc[`S${l}_shape`][0] });
    const L = this.levels;
    this.pid = arr(`L${L}_pid`); this.uv = arr(`L${L}_uv`); this.tris = arr(`L${L}_tris`); this.nPoints = toc[`L${L}_points`];
    this.triP = new Uint32Array(this.tris.length); for (let i = 0; i < this.tris.length; i++) this.triP[i] = this.pid[this.tris[i]];
    this.cage = new Float32Array(nP * 3); this.cageS = new Float32Array(nP * 3);
    this.tmp = this.S.slice(0, -1).map((s) => new Float32Array(s.rows * 3));
    this.pos = new Float32Array(this.nPoints * 3); this.nrm = new Float32Array(this.nPoints * 3);
    const nR = this.pid.length;
    const geo = this.geometry = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nR * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nR * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('uv', new THREE.BufferAttribute(this.uv, 2));
    geo.setIndex(new THREE.BufferAttribute(this.tris, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 0.6); geo.boundingBox = new THREE.Box3(new THREE.Vector3(-.6, -.6, -.6), new THREE.Vector3(.6, .6, .6));
  }
  evaluate(weights, jm /* array of 5 column-major 4x4 (Float32Array 16) or null */) {
    const c = this.cage; c.set(this.cageRest);
    for (const [nm, w] of weights) { if (!w) continue; const m = this.morphs.get(nm); if (!m) continue; const { idx, d } = m; for (let k = 0; k < idx.length; k++) { const p = idx[k] * 3, q = k * 3; c[p] += w * d[q]; c[p + 1] += w * d[q + 1]; c[p + 2] += w * d[q + 2]; } }
    let src = c;
    if (jm) {
      const o = this.cageS, I = this.skinI, Wt = this.skinW;
      for (let p = 0; p < this.nCage; p++) {
        const x = c[p * 3], y = c[p * 3 + 1], z = c[p * 3 + 2]; let sx = 0, sy = 0, sz = 0;
        for (let k = 0; k < 4; k++) { const w = Wt[p * 4 + k]; if (w === 0) continue; const m = jm[I[p * 4 + k]]; sx += w * (m[0] * x + m[4] * y + m[8] * z + m[12]); sy += w * (m[1] * x + m[5] * y + m[9] * z + m[13]); sz += w * (m[2] * x + m[6] * y + m[10] * z + m[14]); }
        o[p * 3] = sx; o[p * 3 + 1] = sy; o[p * 3 + 2] = sz;
      }
      src = o;
    }
    if (this.levels === 0) this.pos.set(src);
    for (let l = 0; l < this.levels; l++) { const dst = l === this.levels - 1 ? this.pos : this.tmp[l]; csrMul(this.S[l], src, dst); src = dst; }
    // welded area-weighted normals
    const P = this.pos, Nn = this.nrm, T = this.triP; Nn.fill(0);
    for (let i = 0; i < T.length; i += 3) {
      const a = T[i] * 3, b = T[i + 1] * 3, cc = T[i + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[cc] - P[a], vy = P[cc + 1] - P[a + 1], vz = P[cc + 2] - P[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      Nn[a] += nx; Nn[a + 1] += ny; Nn[a + 2] += nz; Nn[b] += nx; Nn[b + 1] += ny; Nn[b + 2] += nz; Nn[cc] += nx; Nn[cc + 1] += ny; Nn[cc + 2] += nz;
    }
    for (let i = 0; i < Nn.length; i += 3) { const l = 1 / (Math.hypot(Nn[i], Nn[i + 1], Nn[i + 2]) || 1); Nn[i] *= l; Nn[i + 1] *= l; Nn[i + 2] *= l; }
    const gp = this.geometry.attributes.position, gn = this.geometry.attributes.normal, pid = this.pid, A = gp.array, B = gn.array;
    for (let i = 0, o = 0; i < pid.length; i++, o += 3) { const p = pid[i] * 3; A[o] = P[p]; A[o + 1] = P[p + 1]; A[o + 2] = P[p + 2]; B[o] = Nn[p]; B[o + 1] = Nn[p + 1]; B[o + 2] = Nn[p + 2]; }
    gp.needsUpdate = true; gn.needsUpdate = true;
  }
}

export class Head {
  constructor(meta, parts) {
    this.meta = meta; this.parts = parts; this.group = new THREE.Group(); this.group.name = 'Head';
    this.weights = new Map(meta.expressions.map((n) => [n, 0]));
    this.neck = new THREE.Quaternion(); this.headRot = new THREE.Quaternion();
    this.gazeL = new THREE.Quaternion(); this.gazeR = new THREE.Quaternion();
    this.J = Object.fromEntries(Object.entries(meta.joints).map(([k, v]) => [k, new THREE.Vector3().fromArray(v)]));
    this.jm = [0, 1, 2, 3, 4].map(() => new THREE.Matrix4());
    this.jmArr = this.jm.map((m) => m.elements);
    this.eyeMatL = new THREE.Matrix4(); this.eyeMatR = new THREE.Matrix4(); this.headMat = this.jm[2];
    this._t = new THREE.Matrix4(); this._q = new THREE.Matrix4();
    this.listeners = [];
  }
  set(name, w) { if (this.weights.has(name)) this.weights.set(name, w); else if (this.weights.has(name + '_L')) { this.weights.set(name + '_L', w); this.weights.set(name + '_R', w); } }
  reset() { for (const k of this.weights.keys()) this.weights.set(k, 0); }
  _about(q, pivot, out) { out.makeRotationFromQuaternion(q); const e = out.elements, p = pivot; const x = p.x - (e[0] * p.x + e[4] * p.y + e[8] * p.z), y = p.y - (e[1] * p.x + e[5] * p.y + e[9] * p.z), z = p.z - (e[2] * p.x + e[6] * p.y + e[10] * p.z); e[12] = x; e[13] = y; e[14] = z; return out; }
  update() {
    const J = this.J;
    this.jm[0].identity(); this._about(this.neck, J.neck, this.jm[1]); this._about(this.headRot, J.head, this._t); this.jm[2].multiplyMatrices(this.jm[1], this._t);
    this.eyeMatL.copy(this.jm[2]).multiply(this._t.makeTranslation(J.eyeL.x, J.eyeL.y, J.eyeL.z)).multiply(this._q.makeRotationFromQuaternion(this.gazeL));
    this.eyeMatR.copy(this.jm[2]).multiply(this._t.makeTranslation(J.eyeR.x, J.eyeR.y, J.eyeR.z)).multiply(this._q.makeRotationFromQuaternion(this.gazeR));
    this.jm[3].copy(this.jm[2]); this.jm[4].copy(this.jm[2]);
    for (const p of Object.values(this.parts)) p.evaluate(this.weights, this.jmArr);
    for (const f of this.listeners) f(this);
  }
  // position of a cage point (they keep their index through subdivision) in head-rig space
  point(pid, out = new THREE.Vector3()) { const P = this.parts.skin.pos; return out.set(P[pid * 3], P[pid * 3 + 1], P[pid * 3 + 2]); }
}

export async function loadHead({ parts = ['skin', 'mouth', 'lacrimal', 'eyeOcclusion', 'eyeBlend'] } = {}) {
  const [gltf, meta] = await Promise.all([new GLTFLoader().loadAsync(BASE + 'head.glb'), fetch(BASE + 'head_meta.json').then((r) => r.json())]);
  const meshes = {}; gltf.scene.traverse((o) => { if (o.isMesh) meshes[o.name] = o; });
  const out = {};
  await Promise.all(parts.map(async (name) => {
    const [tocJ, bin] = await Promise.all([fetch(`${BASE}head_${name}_subdiv.json`).then((r) => r.json()), fetch(`${BASE}head_${name}_subdiv.bin`).then((r) => r.arrayBuffer())]);
    const toc = tocJ.toc; toc.__levels = tocJ.levels;
    const mesh = meshes[name] || Object.values(meshes).find((m) => m.name.startsWith(name));
    if (!mesh) throw new Error('head part missing in GLB: ' + name + ' have ' + Object.keys(meshes));
    out[name] = new Part(name, mesh, toc, bin);
  }));
  const head = new Head(meta, out); head.update();
  return head;
}
