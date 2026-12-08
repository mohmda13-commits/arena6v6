// Dune Village props: palms (instanced geometry), jars, well, market stalls, carts, crates.
import * as THREE from 'three';
import type { Box } from '../../../shared/maps/types';
import type { StallSpec } from '../../../shared/maps/desert';
import { beam, block, box, lathe, xform } from './desert-geo';

export type Put = (mat: 'adobe' | 'wood' | 'cloth' | 'plain', geo: THREE.BufferGeometry, color: number, o?: { uv?: number; keepUV?: boolean; noise?: number }) => void;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// ---------------------------------------------------------------- palms
export const PALM_H = 6.2, PALM_LEAN = 0.9;
export function palmTrunk(seg = 14, radial = 7) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg, y = t * PALM_H, cx = PALM_LEAN * t * t;
    let r = 0.25 * (1 - t * 0.4) * (i % 2 ? 1.06 : 1) + (t > 0.88 ? (t - 0.88) * 1.6 : 0) + (t < 0.06 ? (0.06 - t) * 2.5 : 0);
    if (i === seg) r *= 0.55;
    for (let j = 0; j <= radial; j++) { const a = (j / radial) * Math.PI * 2; pos.push(cx + Math.cos(a) * r, y, Math.sin(a) * r); uv.push(j / radial, y / 0.8); }
  }
  for (let i = 0; i < seg; i++) for (let j = 0; j < radial; j++) {
    const a = i * (radial + 1) + j, b = a + radial + 1; idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals(); return g;
}
/** crown of drooping, V-folded frond cards (uv in the left half of the foliage atlas) */
export function palmCrown(rnd: () => number, n = 14) {
  const pos: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
  const top = V(PALM_LEAN, PALM_H, 0), S = 5;
  for (let k = 0; k < n; k++) {
    const dead = k >= n - 2, az = (k / n) * Math.PI * 2 + (rnd() - 0.5) * 0.5;
    const e0 = dead ? -0.9 : 0.15 + rnd() * 0.75, L = (dead ? 1.9 : 2.4) + rnd() * 0.8, grav = dead ? 0.05 : 0.18 + rnd() * 0.12, W = dead ? 0.35 : 0.6;
    const dir = V(Math.cos(az), 0, Math.sin(az)), side = V(-Math.sin(az), 0, Math.cos(az));
    const c = dead ? [0.62, 0.48, 0.3] : [0.9 + rnd() * 0.15, 0.95 + rnd() * 0.1, 0.8];
    const base = pos.length / 3;
    for (let s = 0; s <= S; s++) {
      const u = s / S, d = L * u, p = top.clone().addScaledVector(dir, d * Math.cos(e0)).add(V(0, d * Math.sin(e0) - grav * d * d, 0));
      const w = W * Math.sin(Math.PI * Math.min(1, 0.12 + u * 0.95)), fold = w * 0.45;
      for (const [o, tu] of [[-1, 0.0], [0, 0.25], [1, 0.5]] as const) {
        const q = p.clone().addScaledVector(side, o * w).add(V(0, o ? -fold : 0, 0));
        pos.push(q.x, q.y, q.z); uv.push(tu, 0.02 + u * 0.96); col.push(c[0] * (o ? 1 : 0.85), c[1] * (o ? 1 : 0.85), c[2] * (o ? 1 : 0.85));
      }
    }
    for (let s = 0; s < S; s++) for (let j = 0; j < 2; j++) { const a = base + s * 3 + j, b = a + 3; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  }
  // date clusters
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}

// ---------------------------------------------------------------- jars
const JAR: [number, number][] = [[0, 0], [0.2, 0.03], [0.29, 0.22], [0.27, 0.42], [0.15, 0.58], [0.1, 0.66], [0.135, 0.7], [0.08, 0.68]];
const JAR2: [number, number][] = [[0, 0], [0.24, 0.03], [0.3, 0.16], [0.26, 0.3], [0.22, 0.36], [0.17, 0.33]];
const CLAY = [0xd8875a, 0xc97a4c, 0xe09a68, 0xc88060, 0xe8c09a];
export function jar(put: Put, x: number, y: number, z: number, s: number, rnd: () => number) {
  const g = lathe(rnd() < 0.7 ? JAR : JAR2, 8); xform(g, x, y, z, rnd() * 6, s * (0.9 + rnd() * 0.2), s, s * (0.9 + rnd() * 0.2));
  put('adobe', g, CLAY[Math.floor(rnd() * CLAY.length)], { uv: 0.8, noise: 0.12 });
}

// ---------------------------------------------------------------- crates, carts, stalls, well
export function crate(put: Put, b: Box, rnd: () => number) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, tint = [0xe8c8a0, 0xdcb890, 0xf0d6b0, 0xd0ac84][Math.floor(rnd() * 4)];
  const g = box(x0 + 0.02, y0, z0 + 0.02, x1 - 0.02, y1 - 0.01, z1 - 0.02); put('wood', g, tint, { keepUV: true, noise: 0.05 });
  const e = 0.075, o = 0.012, dark = 0xb08a60;
  const ex = (a: number, lo: boolean) => lo ? [a - o, a - o + e] : [a + o - e, a + o];
  for (const [ax, lx] of [[x0, true], [x1, false]] as const) for (const [az, lz] of [[z0, true], [z1, false]] as const) {
    const [xa, xb] = ex(ax, lx), [za, zb] = ex(az, lz); put('wood', box(xa, y0, za, xb, y1, zb), dark, { keepUV: true });
  }
  for (const yy of [y1 - e]) {
    put('wood', box(x0 - o, yy, z0 - o, x1 + o, yy + e, z0 + e), dark, { keepUV: true }); put('wood', box(x0 - o, yy, z1 - e, x1 + o, yy + e, z1 + o), dark, { keepUV: true });
    put('wood', box(x0 - o, yy, z0, x0 + e, yy + e, z1), dark, { keepUV: true }); put('wood', box(x1 - e, yy, z0, x1 + o, yy + e, z1), dark, { keepUV: true });
  }
}

const SACK = [0xc8ab7e, 0xb89a6c, 0xd6be94, 0xa98d63];
function sack(put: Put, c: THREE.Vector3, ry: number, rnd: () => number, s = 1) {
  const g = new THREE.SphereGeometry(0.3, 7, 5); g.scale(1.25 * s, 0.62 * s, 0.85 * s); g.rotateY(ry); g.translate(c.x, c.y, c.z);
  put('adobe', g, SACK[Math.floor(rnd() * SACK.length)], { uv: 0.6, noise: 0.1 });
}

export function cart(put: Put, b: Box, rnd: () => number) {
  const [x0, , z0] = b.min, [x1, y1, z1] = b.max, alongX = x1 - x0 > z1 - z0;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, L = alongX ? x1 - x0 : z1 - z0, W = alongX ? z1 - z0 : x1 - x0;
  // local -> world helper (l along the long axis, w across)
  const P = (l: number, y: number, w: number) => alongX ? V(cx + l, y, cz + w) : V(cx + w, y, cz + l);
  const B = (l0: number, y0: number, w0: number, l1: number, yy1: number, w1: number) => { const a = P(l0, y0, w0), c = P(l1, yy1, w1); return box(Math.min(a.x, c.x), y0, Math.min(a.z, c.z), Math.max(a.x, c.x), yy1, Math.max(a.z, c.z)); };
  const hl = L / 2 - 0.03, hw = W / 2 - 0.14, tint = 0x9c7a55;
  put('wood', B(-hl, 0.55, -hw, hl, 0.66, hw), tint, { uv: 1.2 });
  for (const s of [-1, 1]) { put('wood', B(-hl, 0.66, s * hw - 0.04, hl, 1.05, s * hw + 0.04), tint, { uv: 1.2 }); put('wood', B(s * hl - 0.04, 0.66, -hw, s * hl + 0.04, 1.05, hw), tint, { uv: 1.2 }); }
  for (const s of [-1, 1]) {
    const c = P(0, 0.5, s * (W / 2 - 0.08)), g = new THREE.CylinderGeometry(0.5, 0.5, 0.09, 14); g.rotateX(Math.PI / 2); if (alongX) { /* axis z */ } else g.rotateY(Math.PI / 2);
    g.translate(c.x, c.y, c.z); put('wood', g, 0x6e5236, { uv: 0.8 });
    const hub = new THREE.CylinderGeometry(0.1, 0.1, 0.16, 8); hub.rotateX(Math.PI / 2); if (!alongX) hub.rotateY(Math.PI / 2); hub.translate(c.x, c.y, c.z); put('plain', hub, 0x3a3430);
  }
  for (const s of [-0.35, 0.35]) put('wood', beam(P(hl, 0.62, s), P(hl + 0.85, 0.3, s * 0.9), 0.04, 5), 0x7d5f40, { uv: 1 });
  // load of sacks up to the collision top
  const top = y1;
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) sack(put, P(-hl + 0.32 + i * (2 * hl - 0.64) / 3, 0.9, s * hw * 0.45), alongX ? 0 : Math.PI / 2, rnd);
  for (let i = 0; i < 3; i++) sack(put, P(-hl + 0.55 + i * (2 * hl - 1.1) / 2, 1.22, (rnd() - 0.5) * 0.2), (alongX ? 0 : Math.PI / 2) + (rnd() - 0.5) * 0.4, rnd);
  sack(put, P((rnd() - 0.5) * 0.4, top - 0.2, 0), alongX ? 0.3 : Math.PI / 2 + 0.3, rnd, 0.95);
}

const PAINT = [0x3f8f8a, 0x35609a, 0x5f7d3a, 0x9a4a35, 0xa07a52];
const SPICE = [0xd9a521, 0xb8361f, 0x7a4a22, 0x6f8a2a, 0xe0c060, 0x9b2f4a];
export function stall(put: Put, s: StallSpec, rnd: () => number, minor: boolean) {
  const f = s.face === 'n' ? V(0, 0, 1) : s.face === 's' ? V(0, 0, -1) : s.face === 'e' ? V(1, 0, 0) : V(-1, 0, 0);
  const l = V(-f.z, 0, f.x), D = f.x ? s.w : s.d, W = f.x ? s.d : s.w, c = V(s.x, 0, s.z);
  const P = (fd: number, y: number, ld: number) => c.clone().addScaledVector(f, fd).addScaledVector(l, ld).setY(y);
  const B = (f0: number, y0: number, l0: number, f1: number, y1: number, l1: number) => { const a = P(f0, y0, l0), b = P(f1, y1, l1); return box(Math.min(a.x, b.x), y0, Math.min(a.z, b.z), Math.max(a.x, b.x), y1, Math.max(a.z, b.z)); };
  const hd = D / 2, hw = W / 2, paintC = PAINT[Math.floor(rnd() * PAINT.length)];
  put('wood', B(-hd, 0, -hw, hd - 0.06, 0.98, hw), 0xa98a66, { uv: 1.2 });
  put('wood', B(hd - 0.06, 0.04, -hw + 0.03, hd, 0.95, hw - 0.03), paintC, { uv: 1.0 });
  put('wood', B(-hd - 0.04, 0.98, -hw - 0.05, hd + 0.05, 1.05, hw + 0.05), 0x8f6d4a, { uv: 1.2 });
  // posts and awning
  const yb = 2.62, yf = 2.2, over = 0.8;
  for (const sl of [-1, 1]) {
    put('wood', B(-hd, 1.05, sl * hw - 0.04 * sl - 0.035, -hd + 0.07, yb, sl * hw - 0.04 * sl + 0.035), 0x7d5f40, { uv: 1 });
    put('wood', B(hd - 0.07, 1.05, sl * hw - 0.04 * sl - 0.035, hd, yf + 0.08, sl * hw - 0.04 * sl + 0.035), 0x7d5f40, { uv: 1 });
  }
  const g = new THREE.PlaneGeometry(1, 1, 6, 4), p = g.attributes.position, uv = g.attributes.uv, band = s.cloth % 4;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + 0.5, v = p.getY(i) + 0.5; // u lateral, v back->front
    const fd = -hd - 0.05 + v * (D + over + 0.05), ld = (u - 0.5) * (W + 0.3), y = yb + (yf - yb) * v - Math.sin(Math.PI * u) * 0.06 - Math.sin(Math.PI * v) * 0.05;
    const q = P(fd, y, ld); p.setXYZ(i, q.x, q.y, q.z);
    uv.setXY(i, u * (W + 0.3) / 0.9, 1 - (band + 0.06 + v * 0.88) / 4);
  }
  g.computeVertexNormals(); put('cloth', g, 0xffffff, { keepUV: true });
  // valance
  const vg = new THREE.PlaneGeometry(1, 1, 6, 1), vp = vg.attributes.position, vu = vg.attributes.uv;
  for (let i = 0; i < vp.count; i++) {
    const u = vp.getX(i) + 0.5, v = vp.getY(i) + 0.5, q = P(hd + over, yf - 0.28 + v * 0.28 - Math.sin(Math.PI * u) * 0.06 + (i % 2 && v < 0.5 ? -0.04 : 0), (u - 0.5) * (W + 0.3));
    vp.setXYZ(i, q.x, q.y, q.z); vu.setXY(i, u * (W + 0.3) / 0.9, 1 - (band + 0.1 + v * 0.3) / 4);
  }
  vg.computeVertexNormals(); put('cloth', vg, 0xe8e0d0, { keepUV: true });
  if (minor) return;
  // goods: baskets of spice cones, fruit, jars
  const n = Math.max(2, Math.floor(W / 0.75));
  for (let i = 0; i < n; i++) {
    const ld = -hw + 0.4 + (i * (W - 0.8)) / Math.max(1, n - 1), fd = (rnd() - 0.5) * (D - 0.6) * 0.5;
    const bp = P(fd, 1.05, ld), bk = lathe([[0, 0], [0.2, 0], [0.26, 0.12], [0.24, 0.13], [0.18, 0.02]], 10); bk.translate(bp.x, bp.y, bp.z);
    put('wood', bk, 0xb89564, { uv: 0.4 });
    if (rnd() < 0.6) { const cn = new THREE.ConeGeometry(0.2, 0.26, 10); cn.translate(bp.x, bp.y + 0.2, bp.z); put('plain', cn, SPICE[Math.floor(rnd() * SPICE.length)], { noise: 0.15 }); }
    else for (let k = 0; k < 5; k++) { const sp = new THREE.SphereGeometry(0.075, 6, 5); sp.translate(bp.x + (rnd() - 0.5) * 0.22, bp.y + 0.12 + (k > 3 ? 0.08 : 0), bp.z + (rnd() - 0.5) * 0.22); put('plain', sp, [0xe07a1f, 0xb3242a, 0x8fae3a][i % 3], { noise: 0.1 }); }
  }
}

export function well(put: Put, b: Box) {
  const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2, h = b.max[1], R = (b.max[0] - b.min[0]) / 2 - 0.03;
  const ring = lathe([[R - 0.32, 0], [R - 0.32, h - 0.08], [R - 0.27, h], [R - 0.03, h], [R, h - 0.08], [R + 0.04, 0.25], [R + 0.07, 0]], 28);
  ring.translate(cx, 0, cz); put('adobe', ring, 0xd8bf9a, { uv: 1.2 });
  const water = new THREE.CircleGeometry(R - 0.3, 20); water.rotateX(-Math.PI / 2); water.translate(cx, 0.45, cz); put('plain', water, 0x1b2a2c);
  for (const s of [-1, 1]) put('wood', box(cx + s * (R - 0.2) - 0.07, h - 0.1, cz - 0.07, cx + s * (R - 0.2) + 0.07, 2.45, cz + 0.07), 0x7a5a3a, { uv: 1 });
  put('wood', beam(V(cx - R + 0.05, 2.36, cz), V(cx + R - 0.05, 2.36, cz), 0.07, 6), 0x6c4f33, { uv: 1 });
  const wheel = new THREE.CylinderGeometry(0.2, 0.2, 0.08, 12); wheel.rotateX(Math.PI / 2); wheel.rotateZ(Math.PI / 2); wheel.translate(cx, 2.36, cz); put('wood', wheel, 0x5d432b, { uv: 0.5 });
  put('plain', beam(V(cx, 2.2, cz + 0.02), V(cx, 1.4, cz + 0.02), 0.012, 4), 0x6b5a40);
  const bucket = lathe([[0, 0], [0.13, 0], [0.16, 0.24], [0.15, 0.25], [0.12, 0.02]], 10); bucket.translate(cx + R - 0.15, h, cz + 0.2); put('wood', bucket, 0x7a5a3a, { uv: 0.4 });
  // stone paving ring at the base
  const pav = block(cx - R - 0.35, 0, cz - R - 0.35, cx + R + 0.35, 0.06, cz + R + 0.35, 0.5, 0.03, 1); put('adobe', pav, 0xc8b08c, { uv: 1.5 });
}
