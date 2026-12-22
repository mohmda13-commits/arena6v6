// Small mesh builder with per-vertex colour, plus canvas-drawn foliage textures.
import * as THREE from 'three';
import { rng } from './core.js';

export class Mesh {
  constructor() { this.p = []; this.n = []; this.c = []; this.u = []; this.i = []; this.m = null; }
  v(p, n, c, u = 0, w = 0) { const a = this.m; if (a) { p = p.clone().applyMatrix4(a); n = n.clone().transformDirection(a); } this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.c.push(c[0], c[1], c[2]); this.u.push(u, w); return this.p.length / 3 - 1; }
  quad(a, b, c, d, col, uv, n) { n = n || new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(d, a)).normalize(); uv = uv || [0, 0, 1, 0, 1, 1, 0, 1]; const k = [a, b, c, d].map((q, i) => this.v(q, n, col, uv[i * 2], uv[i * 2 + 1])); this.i.push(k[0], k[1], k[2], k[0], k[2], k[3]); }
  box(x0, y0, z0, x1, y1, z1, col, skip = '') {
    const V = (x, y, z) => new THREE.Vector3(x, y, z), f = (k, a, b, c, d) => { if (!skip.includes(k)) this.quad(a, b, c, d, col); };
    f('f', V(x0, y0, z1), V(x1, y0, z1), V(x1, y1, z1), V(x0, y1, z1)); f('b', V(x1, y0, z0), V(x0, y0, z0), V(x0, y1, z0), V(x1, y1, z0));
    f('r', V(x1, y0, z1), V(x1, y0, z0), V(x1, y1, z0), V(x1, y1, z1)); f('l', V(x0, y0, z0), V(x0, y0, z1), V(x0, y1, z1), V(x0, y1, z0));
    f('t', V(x0, y1, z1), V(x1, y1, z1), V(x1, y1, z0), V(x0, y1, z0)); f('d', V(x0, y0, z0), V(x1, y0, z0), V(x1, y0, z1), V(x0, y0, z1));
  }
  // surface of revolution around an axis from a to b; prof = [[t, radius], ...]
  tube(a, b, prof, seg, col, cap = true) {
    const ax = new THREE.Vector3().subVectors(b, a), L = ax.length(); ax.normalize(); const s = Math.abs(ax.y) > .9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0), u = new THREE.Vector3().crossVectors(s, ax).normalize(), w = new THREE.Vector3().crossVectors(ax, u), rows = [];
    prof.forEach(([t, r], k) => { const q = prof[Math.min(k + 1, prof.length - 1)], o = prof[Math.max(k - 1, 0)], dr = (q[1] - o[1]), dl = (q[0] - o[0]) * L || 1e-6, row = []; for (let j = 0; j <= seg; j++) { const an = j / seg * Math.PI * 2, d = u.clone().multiplyScalar(Math.cos(an)).addScaledVector(w, Math.sin(an)); row.push(this.v(a.clone().addScaledVector(ax, t * L).addScaledVector(d, r), d.clone().addScaledVector(ax, -dr / dl).normalize(), col, j / seg, t)); } rows.push(row); });
    for (let k = 0; k + 1 < rows.length; k++) for (let j = 0; j < seg; j++) { const a0 = rows[k][j], b0 = rows[k][j + 1], c0 = rows[k + 1][j + 1], d0 = rows[k + 1][j]; this.i.push(a0, b0, c0, a0, c0, d0); }
    if (cap) for (const [k, sg] of [[0, -1], [prof.length - 1, 1]]) { const r = prof[k][1]; if (r < 1e-4) continue; const o = a.clone().addScaledVector(ax, prof[k][0] * L), nn = ax.clone().multiplyScalar(sg), c0 = this.v(o, nn, col), ring = []; for (let j = 0; j <= seg; j++) { const an = j / seg * Math.PI * 2; ring.push(this.v(o.clone().addScaledVector(u, Math.cos(an) * r).addScaledVector(w, Math.sin(an) * r), nn, col)); } for (let j = 0; j < seg; j++) sg > 0 ? this.i.push(c0, ring[j], ring[j + 1]) : this.i.push(c0, ring[j + 1], ring[j]); }
  }
  geo() { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); g.setIndex(this.p.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1)); return g; }
}
export const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

export function canvasTex(w, h, draw, bg) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d', { willReadFrequently: true }); draw(x, w, h);
  if (bg) { const d = x.getImageData(0, 0, w, h), a = d.data; for (let i = 0; i < a.length; i += 4) if (a[i + 3] < 8) { a[i] = bg[0]; a[i + 1] = bg[1]; a[i + 2] = bg[2]; } const t = new THREE.DataTexture(new Uint8Array(a.buffer), w, h, THREE.RGBAFormat); t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; t.needsUpdate = true; return t; }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
export const frondTex = () => canvasTex(512, 128, (x, w, h) => {        // date-palm frond, stem at the left
  const r = rng(5); x.lineCap = 'round';
  for (let i = 0; i < 150; i++) { const t = .06 + i / 150 * .92, X = t * w, L = 54 * Math.sin(Math.min(1, t * 2.2 + .12) * Math.PI / 2) * (1 - Math.max(0, t - .72) * 2.2), sl = 26 + 16 * r(); for (const s of [-1, 1]) { const g = 78 + r() * 34; x.strokeStyle = `rgb(${g * .84 | 0},${g | 0},${g * .62 | 0})`; x.lineWidth = 3.4; x.beginPath(); x.moveTo(X, h / 2); x.lineTo(Math.min(w - 2, X + sl), h / 2 + s * L * (.85 + r() * .2)); x.stroke(); } }
  x.strokeStyle = 'rgb(140,128,84)'; x.lineWidth = 5; x.beginPath(); x.moveTo(0, h / 2); x.lineTo(w * .95, h / 2); x.stroke();
}, [88, 104, 64]);
export const grassTex = () => canvasTex(256, 256, (x, w, h) => {         // dry desert tussock, root at the bottom (v = 1)
  const r = rng(9); x.lineCap = 'round';
  for (let i = 0; i < 210; i++) { const X = w / 2 + (r() - .5) * 60, a = (r() - .5) * 1.9, L = (90 + r() * 140) * (1 - Math.abs(a) * .3), k = r(), g = r() < .3; x.strokeStyle = g ? `rgb(${118 + 36 * k | 0},${122 + 30 * k | 0},${78 + 20 * k | 0})` : `rgb(${168 + 48 * k | 0},${148 + 44 * k | 0},${108 + 40 * k | 0})`; x.lineWidth = 1.6 + r() * 1.8; x.beginPath(); x.moveTo(X, h - 2); x.quadraticCurveTo(X + Math.sin(a) * L * .35, h - L * .7, X + Math.sin(a) * L, h - Math.cos(a) * L); x.stroke(); }
}, [178, 156, 104]);
