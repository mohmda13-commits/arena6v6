// Visual-only details from the map deco list: floor finishes (clipped to slabs, AO near walls), signs
// from the text atlas with brackets/posts, roll-up door drums, striped awnings, the town hall clock,
// motel and price pylons, wall lamps, rooftop AC units, gable roofs, bridge girders and a tarp.
import * as THREE from 'three';
import type { Box, Deco, MapDef } from '../../../shared/maps/types';
import { type BuildCtx, dirOf, H } from './ctx';
import { Acc, at, mixc, mulc, rgb, type FO, type RGB, type V3 } from './geo';
import { AR, L, MISC, miscUV, S, type SignSpec, DEC, decUV, lineUV } from './tex';
import { INT_K } from './build-boxes';
import { decalQuadH } from './decals';

const WALLS = new Set(['plaster', 'iwall', 'iwall2', 'metal', 'wood', 'trim', 'stone']);

/** extra signs that are not in the deco list (pylons, street names) */
export const EXTRA_SIGNS: SignSpec[] = [
  { key: '#motel', text: 'MOTEL', ar: AR.MOTEL, w: 2.8, h: 1.2, color: 0x2f5f6f, style: 'motel' },
  { key: '#vacancy', text: 'NO VACANCY', w: 1.9, h: 0.36, color: 0x8a2a22 },
  { key: '#price', text: 'SARAB FUEL', ar: 'وقود', w: 1.3, h: 2.0, color: 0xe6e0d2, style: 'price' },
  { key: '#st1', text: 'MAIN ST', ar: 'الشارع الرئيسي', w: 1.1, h: 0.24, color: 0x2f6a4a, style: 'street' },
  { key: '#st2', text: 'SOUQ RD', ar: 'طريق السوق', w: 1.1, h: 0.24, color: 0x2f6a4a, style: 'street' },
];
export function collectSigns(def: MapDef): SignSpec[] {
  const out: SignSpec[] = [], kinds = new Set(def.deco.map((d) => d.k));
  for (const d of def.deco) if (d.k === 'sign' && d.t) out.push({ key: d.t, text: d.t, ar: AR[d.t], w: d.w ?? 3, h: d.h ?? 0.6, color: d.c ?? 0x30404d });
  // only the pylons / blades this map actually has
  const need = (k: string) => (k === '#motel' || k === '#vacancy' ? kinds.has('motelsign') : k === '#price' ? kinds.has('pricesign') : kinds.has('streetlamp'));
  return out.concat(EXTRA_SIGNS.filter((sp) => need(sp.key)));
}

const uvR = (r: [number, number, number, number]): [number, number][] => [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
/** distance behind a point (toward -front) to the first solid box or registered visual obstacle, -1 if none within max */
function backDist(c: BuildCtx, x: number, y: number, z: number, fx: number, fz: number, max = 0.7): number {
  for (let s = 0; s <= max; s += 0.02) {
    const px = x - fx * s, pz = z - fz * s;
    if (c.probe.solidAt(px, y, pz)) return s;
    for (const o of c.occ) if (o.y0 !== undefined && px > o.x0 && px < o.x1 && pz > o.z0 && pz < o.z1 && y > o.y0 && y < (o.y1 ?? 99)) return s;
  }
  return -1;
}

// ------------------------------------------------------------------ floors
const FLOOR: Record<string, { l: number; cols: number[] }> = {
  wood: { l: L.woodfloor, cols: [0xc49a6c, 0xa77d52, 0xd2b08a] }, tile: { l: L.tile, cols: [0xe8e0d2, 0xd4dcda, 0xe0cfb4] },
  tile2: { l: L.tile2, cols: [0xe2dacb, 0xd8cdb8] }, carpet: { l: L.carpet, cols: [0x9a5a48, 0x5f6e7e, 0x857552] },
  concrete: { l: L.concrete, cols: [0xc4beb4] }, hay: { l: L.hay, cols: [0xa89064] },
};
function drawFloor(c: BuildCtx, d: Deco) {
  const w = d.w ?? 1, dd = d.d ?? 1, y = d.y, x0 = d.x - w / 2, x1 = d.x + w / 2, z0 = d.z - dd / 2, z1 = d.z + dd / 2;
  const spec = FLOOR[d.t ?? 'concrete'] ?? FLOOR.concrete;
  const roof = c.probe.roofAbove(d.x, y + 0.3, d.z);
  const base = mulc(rgb(spec.cols[Math.floor(H(Math.round(d.x), Math.round(d.z), 41) * spec.cols.length)]), roof ? INT_K : 1);
  let pieces: [number, number, number, number][] = [[x0, z0, x1, z1]];
  if (y > 0.25) { // upper floors: only where a slab supports the finish (stair holes stay open)
    pieces = [];
    c.probe.each(x0, z0, x1, z1, (b) => {
      if (b.mat !== 'floor' || Math.abs(b.max[1] - (y - 0.012)) > 0.06) return;
      const a0 = Math.max(x0, b.min[0]), a1 = Math.min(x1, b.max[0]), c0 = Math.max(z0, b.min[2]), c1 = Math.min(z1, b.max[2]);
      if (a1 - a0 > 0.05 && c1 - c0 > 0.05) pieces.push([a0, c0, a1, c1]);
    });
  }
  const s = S[spec.l] ?? 2, wall = (b: Box) => !(WALLS.has(b.mat) || b.mat === 'counter' || b.mat === 'shelf' || b.mat === 'stairs' || b.mat === 'rack');
  const ao = (x: number, z: number) => {
    let k = 1;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (c.probe.solidAt(x + dx * 0.22, y + 0.3, z + dz * 0.22, wall)) k *= 0.8;
      else if (c.probe.solidAt(x + dx * 0.7, y + 0.3, z + dz * 0.7, wall)) k *= 0.93;
    }
    return k;
  };
  const lines = (a: number, b: number) => {
    const out = [a]; if (b - a > 1) out.push(a + 0.3);
    const n = Math.max(1, Math.round((b - a - 0.6) / 1.1));
    for (let i = 1; i < n; i++) out.push(a + 0.3 + ((b - a - 0.6) * i) / n);
    if (b - a > 1) out.push(b - 0.3); out.push(b); return out;
  };
  for (const [a0, c0, a1, c1] of pieces) {
    const F = c.flat.at((a0 + a1) / 2, (c0 + c1) / 2), xs = lines(a0, a1), zs = lines(c0, c1), nb = F.nv;
    F.layer = spec.l;
    for (const z of zs) for (const x of xs) {
      const n = (H(Math.round(x * 2), Math.round(z * 2), 43) - 0.5) * 0.08;
      F.v(x, y, z, 0, 1, 0, x / s, -z / s, mulc(base, ao(x, z) * (1 + n)));
    }
    const nx = xs.length;
    for (let j = 0; j < zs.length - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = nb + j * nx + i; F.q(a + nx, a + nx + 1, a + 1, a);
    }
  }
  // finishes: rugs on wooden floors, dust/sand and litter decals
  const D = c.decal.at(d.x, d.z), r = (k: number) => H(d.x, d.z + y, k);
  if (d.t === 'wood' && roof && r(1) < 0.6) {
    const rw = 1.4 + r(2) * 0.8, rd = 1.9 + r(3) * 0.8;
    for (let t = 0; t < 6; t++) {
      const px = x0 + 0.5 + rw / 2 + r(4 + t) * Math.max(0, w - rw - 1), pz = z0 + 0.5 + rd / 2 + r(10 + t) * Math.max(0, dd - rd - 1);
      if (c.probe.hit(px - rw / 2, y + 0.01, pz - rd / 2, px + rw / 2, y + 0.4, pz + rd / 2)) continue;
      if (!pieces.some(([a0, c0, a1, c1]) => px - rw / 2 > a0 && px + rw / 2 < a1 && pz - rd / 2 > c0 && pz + rd / 2 < c1)) continue;
      const F = c.flat.at(px, pz), m = miscUV(MISC.rug);
      F.quad([px - rw / 2, y + 0.015, pz + rd / 2], [px + rw / 2, y + 0.015, pz + rd / 2], [px + rw / 2, y + 0.015, pz - rd / 2], [px - rw / 2, y + 0.015, pz - rd / 2], uvR(m), rgb(0xffffff, INT_K * 0.9), L.misc);
      break;
    }
  }
  const nDec = Math.round((w * dd) / 14 * c.q.clutter);
  for (let i = 0; i < nDec; i++) {
    const px = x0 + 0.4 + r(20 + i) * (w - 0.8), pz = z0 + 0.4 + r(40 + i) * (dd - 0.8);
    if (!pieces.some(([a0, c0, a1, c1]) => px > a0 + 0.4 && px < a1 - 0.4 && pz > c0 + 0.4 && pz < c1 - 0.4)) continue;
    const k = r(60 + i), cell = k < 0.35 ? DEC.sand : k < 0.65 ? DEC.litter : k < 0.85 ? DEC.crackA : DEC.oil, sz = 0.8 + r(80 + i) * 1.4;
    decalQuadH(D, px, y + 0.006, pz, sz, sz, decUV(cell), rgb(0xffffff, roof ? INT_K : 1), r(90 + i) * 6.28);
  }
}

// ------------------------------------------------------------------ signs
function panel(A: Acc, w: number, h: number, dep: number, rect: [number, number, number, number] | undefined, both: boolean, frame: FO) {
  const face: FO = rect ? { l: L.signs, m: 'r', r: rect, c: rgb(0xffffff) } : frame;
  A.box(-w / 2, -h / 2, -dep / 2, w / 2, h / 2, dep / 2, { all: frame, pz: face, nz: both ? face : frame });
  // thin border lip around the face
  const e = 0.025;
  for (const s of both ? [1, -1] : [1]) {
    const z0 = s > 0 ? dep / 2 : -dep / 2 - 0.012, z1 = s > 0 ? dep / 2 + 0.012 : -dep / 2;
    A.box(-w / 2, h / 2 - e, z0, w / 2, h / 2, z1, frame); A.box(-w / 2, -h / 2, z0, w / 2, -h / 2 + e, z1, frame);
    A.box(-w / 2, -h / 2 + e, z0, -w / 2 + e, h / 2 - e, z1, frame); A.box(w / 2 - e, -h / 2 + e, z0, w / 2, h / 2 - e, z1, frame);
  }
}
function drawSign(c: BuildCtx, d: Deco) {
  const [fx, fz] = dirOf(d.r ?? 0, 0, -1), w = d.w ?? 2, h = d.h ?? 0.6, dep = 0.08, yaw = Math.atan2(fx, fz);
  const rect = d.t ? c.tex.signs.get(d.t) : undefined;
  // a sign that would sit inside something mounted on the same wall (roll-up drum) moves up above it
  let sy = d.y;
  {
    const ex = Math.abs(Math.cos(yaw)) * w / 2 + Math.abs(fx) * 0.1, ez = Math.abs(Math.sin(yaw)) * w / 2 + Math.abs(fz) * 0.1;
    for (const o of c.occ) {
      if (o.y0 === undefined || d.x + ex <= o.x0 || d.x - ex >= o.x1 || d.z + ez <= o.z0 || d.z - ez >= o.z1) continue;
      if (sy - h / 2 < (o.y1 ?? 99) && sy + h / 2 > o.y0 && (o.y1 ?? 99) + 0.04 + h / 2 - d.y < 0.75) sy = (o.y1 ?? 99) + 0.04 + h / 2;
    }
  }
  let g = -1;
  for (const yy of [sy - h / 2 + 0.05, sy, sy + h / 2 - 0.05]) { const gg = backDist(c, d.x, yy, d.z, fx, fz); if (gg >= 0 && (g < 0 || gg < g)) g = gg; }
  const off = g >= 0 && g < dep / 2 + 0.005 ? dep / 2 + 0.005 - g : 0;
  const A = c.main.at(d.x, d.z), frame: FO = { l: L.steel, c: rgb(0x3a3c3c), s: 1 };
  A.push(at(d.x + fx * off, sy, d.z + fz * off, yaw));
  panel(A, w, h, dep, rect, false, frame);
  const gap = g < 0 ? -1 : g + off - dep / 2;
  if (gap > 0.015) { // standoff brackets to the wall
    for (const sx of [-0.36, 0.36]) A.box(sx * w - 0.04, -h * 0.3, -dep / 2 - gap - 0.01, sx * w + 0.04, h * 0.3, -dep / 2, frame);
  } else if (gap < 0) { // free standing: posts down to the support below
    for (const sx of [-0.38, 0.38]) {
      const px = d.x + Math.cos(yaw) * sx * w - fx * (dep / 2 + 0.05), pz = d.z - Math.sin(yaw) * sx * w - fz * (dep / 2 + 0.05);
      const gy = c.probe.groundAt(px, pz, sy - h / 2, c.T);
      A.box(sx * w - 0.04, gy - sy, -dep / 2 - 0.09, sx * w + 0.04, h / 2 - 0.04, -dep / 2 - 0.01, frame);
    }
  }
  A.pop();
}

// ------------------------------------------------------------------ roll-up doors, awnings, clock
function drawRollup(c: BuildCtx, d: Deco) {
  const [fx, fz] = dirOf(d.r ?? 0, 0, -1), w = d.w ?? 5, big = w > 5.8;
  const g = Math.max(0, backDist(c, d.x, d.y + 0.15, d.z, fx, fz, 0.5));
  const ox = d.x - fx * g, oz = d.z - fz * g, yaw = Math.atan2(fx, fz);
  const A = c.main.at(d.x, d.z), D = c.detail.at(d.x, d.z), hh = big ? 0.6 : 0.34, hd = big ? 0.55 : 0.3;
  const steel: FO = { l: L.steel, c: rgb(0x9a9e9c, 0.92), s: 1.2 }, dark: FO = { l: L.steel, c: rgb(0x4a4e50), s: 1 };
  const floorY = c.probe.groundAt(d.x + fx * 0.5, d.z + fz * 0.5, d.y - 1, c.T);
  A.push(at(ox, d.y, oz, yaw)); D.push(at(ox, d.y, oz, yaw));
  A.box(-w / 2 - 0.12, 0, 0, w / 2 + 0.12, hh, hd, { all: steel, nz: null });
  for (const s of [-1, 1]) D.box(s * (w / 2 + 0.1) - 0.04, floorY - d.y, 0, s * (w / 2 + 0.1) + 0.04, 0, 0.09, dark);
  const drop = (big ? 0.35 : 0.12) + H(d.x, d.z, 7) * (big ? 0.9 : 0.35);
  const sl: FO = { l: L.misc, m: 'r', r: miscUV(MISC.slats), c: rgb(0xd0ccc4, 0.95) };
  D.box(-w / 2 + 0.02, -drop, hd * 0.35, w / 2 - 0.02, 0, hd * 0.35 + 0.03, { all: dark, pz: sl, nz: sl });
  D.box(-w / 2 + 0.02, -drop - 0.06, hd * 0.35 - 0.01, w / 2 - 0.02, -drop, hd * 0.35 + 0.04, dark); // bottom bar
  A.pop(); D.pop();
  // register the drum for sign placement (world AABB)
  const ax = Math.abs(Math.cos(yaw)) * (w / 2 + 0.12) + Math.abs(fx) * hd, az = Math.abs(Math.sin(yaw)) * (w / 2 + 0.12) + Math.abs(fz) * hd;
  c.occ.push({ x0: ox + fx * hd / 2 - ax, x1: ox + fx * hd / 2 + ax, z0: oz + fz * hd / 2 - az, z1: oz + fz * hd / 2 + az, y0: d.y, y1: d.y + hh });
}
const AWN = [[0xb8452e, 0xe8e0d0], [0x2f6a4a, 0xe8e0d0], [0x2f5a8a, 0xe8e0d0], [0xc9a032, 0x6a4a2a]];
function drawAwning(c: BuildCtx, d: Deco) {
  const [fx, fz] = dirOf(d.r ?? 0, 0, -1), w = d.w ?? 3, dep = d.d ?? 1.4;
  const g = Math.max(0, backDist(c, d.x, d.y - 0.3, d.z, fx, fz, dep));
  const ox = d.x - fx * g, oz = d.z - fz * g, yaw = Math.atan2(fx, fz);
  const A = c.main.at(d.x, d.z), y0 = 0.06, y1 = -0.5;
  const pal = AWN[Math.floor(H(d.x, d.z, 3) * AWN.length)], torn = H(d.x, d.z, 4) < 0.35;
  const frame: FO = { l: L.steel, c: rgb(0x3e4244), s: 1 };
  A.push(at(ox, d.y, oz, yaw));
  A.tube([[-w / 2, y0, 0.04], [w / 2, y0, 0.04]], 0.025, 5, frame);
  A.tube([[-w / 2, y1, dep], [w / 2, y1, dep]], 0.025, 5, frame);
  for (const s of [-1, 1]) {
    A.tube([[s * w / 2, y0, 0.04], [s * w / 2, y1, dep]], 0.022, 4, frame);
    A.tube([[s * w / 2, y0 - 0.55, 0.02], [s * w / 2, y1 + 0.02, dep * 0.7]], 0.018, 4, frame);
  }
  // striped fabric (double sided), valance at the front
  const n = Math.max(4, Math.round(w / 0.34)), sw = w / n;
  for (let i = 0; i < n; i++) {
    let len = 1;
    if (torn) { const t = H(d.x + i, d.z, 5); if (t < 0.25) continue; len = t < 0.6 ? 0.35 + t * 0.8 : 1; }
    const col = rgb(pal[i % 2], 0.95), xa = -w / 2 + i * sw, xb = xa + sw, yb = y0 + (y1 - y0) * len, zb = 0.04 + (dep - 0.04) * len;
    const p: V3[] = [[xa, y0 + 0.02, 0.04], [xb, y0 + 0.02, 0.04], [xb, yb + 0.02, zb], [xa, yb + 0.02, zb]];
    const uv: [number, number][] = [[0, 0], [sw / 1.2, 0], [sw / 1.2, 1.2 * len], [0, 1.2 * len]];
    A.quad(p[3], p[2], p[1], p[0], uv, col, L.fabric); A.quad(p[0], p[1], p[2], p[3], uv, mulc(col, 0.8), L.fabric);
    if (len === 1) {
      const q: V3[] = [[xa, y1 + 0.02, dep], [xb, y1 + 0.02, dep], [xb, y1 - 0.2, dep], [xa, y1 - 0.2, dep]];
      A.quad(q[3], q[2], q[1], q[0], uv, col, L.fabric); A.quad(q[0], q[1], q[2], q[3], uv, mulc(col, 0.8), L.fabric);
    }
  }
  A.pop();
}
function disc(A: Acc, R: number, seg: number, rect: [number, number, number, number], col: RGB) {
  const cu = (rect[0] + rect[2]) / 2, cv = (rect[1] + rect[3]) / 2, hu = (rect[2] - rect[0]) / 2, hv = (rect[3] - rect[1]) / 2;
  A.layer = L.misc;
  const ctr = A.v(0, 0, 0, 0, 0, 1, cu, cv, col), st = A.nv;
  for (let i = 0; i <= seg; i++) { const a = (i / seg) * Math.PI * 2; A.v(Math.cos(a) * R, Math.sin(a) * R, 0, 0, 0, 1, cu + Math.cos(a) * hu * 0.96, cv + Math.sin(a) * hv * 0.96, col); }
  for (let i = 0; i < seg; i++) A.tri(ctr, st + i, st + i + 1);
}
function drawClock(c: BuildCtx, d: Deco) {
  const [fx, fz] = dirOf(d.r ?? 0, 0, -1), A = c.main.at(d.x, d.z);
  const g = Math.max(0, backDist(c, d.x, d.y, d.z, fx, fz, 0.4));
  A.push(at(d.x - fx * g, d.y, d.z - fz * g, Math.atan2(fx, fz)));
  A.push(new THREE.Matrix4().makeRotationX(Math.PI / 2));
  A.cyl(0, 0, 0, 0.62, 0.62, 0.07, 20, { l: L.stone, c: rgb(0xd8d0c0), s: 1, caps: 'top' });
  A.pop();
  A.push(at(0, 0, 0.075, 0)); disc(A, 0.54, 20, miscUV(MISC.clock), rgb(0xffffff)); A.pop();
  A.pop();
}

// ------------------------------------------------------------------ pylons, lamps, AC
function drawMotelSign(c: BuildCtx, d: Deco) {
  const A = c.main.at(d.x, d.z), y0 = c.T(d.x, d.z), steel: FO = { l: L.steel, c: rgb(0x6a6e70), s: 1 };
  A.cyl(d.x, y0 - 0.1, d.z, 0.13, 0.11, 6.6, 8, { ...steel, caps: 'top', ao: 0.4, aoK: 0.6 });
  A.box(d.x - 0.3, y0 - 0.05, d.z - 0.3, d.x + 0.3, y0 + 0.25, d.z + 0.3, { l: L.concrete, c: rgb(0xb8b2a6), s: 1 });
  A.push(at(d.x, y0 + 5.7, d.z, 0)); panel(A, 2.8, 1.2, 0.28, c.tex.signs.get('#motel'), true, { l: L.steel, c: rgb(0x2a4a56), s: 1 }); A.pop();
  A.push(at(d.x, y0 + 4.55, d.z, 0)); panel(A, 1.9, 0.36, 0.08, c.tex.signs.get('#vacancy'), true, steel); A.pop();
  A.box(d.x - 0.03, y0 + 4.73, d.z - 0.03, d.x + 0.03, y0 + 5.1, d.z + 0.03, steel);
  // light bulbs along the top edge
  const D = c.detail.at(d.x, d.z);
  for (let i = 0; i < 9; i++) D.box(d.x - 1.3 + i * 0.325 - 0.035, y0 + 6.3, d.z - 0.035, d.x - 1.3 + i * 0.325 + 0.035, y0 + 6.38, d.z + 0.035, { l: L.misc, m: 'r', r: miscUV(MISC.glass), c: rgb(0xe8d8a0) });
}
function drawPriceSign(c: BuildCtx, d: Deco) {
  const A = c.main.at(d.x, d.z), y0 = c.T(d.x, d.z), yaw = Math.atan2(-d.x, -d.z); // face the crossroads
  A.cyl(d.x, y0 - 0.1, d.z, 0.12, 0.1, 2.3, 8, { l: L.steel, c: rgb(0xb8361f), s: 1, caps: 'none', ao: 0.4, aoK: 0.6 });
  A.box(d.x - 0.28, y0 - 0.05, d.z - 0.28, d.x + 0.28, y0 + 0.2, d.z + 0.28, { l: L.concrete, c: rgb(0xb8b2a6), s: 1 });
  A.push(at(d.x, y0 + 3.2, d.z, yaw)); panel(A, 1.3, 2.0, 0.22, c.tex.signs.get('#price'), true, { l: L.steel, c: rgb(0xb8361f), s: 1 }); A.pop();
}
function drawLamp(c: BuildCtx, d: Deco) {
  const [fx, fz] = dirOf(d.r ?? 0, 0, -1), g = backDist(c, d.x, d.y, d.z, fx, fz, 0.6);
  if (g < 0) return;
  const D = c.detail.at(d.x, d.z), m: FO = { l: L.steel, c: rgb(0x2e3032), s: 1 };
  D.push(at(d.x - fx * g, d.y, d.z - fz * g, Math.atan2(fx, fz)));
  D.box(-0.07, -0.12, 0, 0.07, 0.12, 0.03, m);
  D.tube([[0, 0.05, 0.03], [0, 0.12, 0.2], [0, 0.08, 0.3]], 0.015, 4, m);
  D.cyl(0, -0.08, 0.3, 0.13, 0.05, 0.16, 8, { ...m, caps: 'top' });
  D.cyl(0, -0.1, 0.3, 0.045, 0.045, 0.06, 6, { l: L.misc, m: 'r', r: miscUV(MISC.glass), c: rgb(0xf0e0b0), caps: 'bottom' });
  D.pop();
}
function drawAC(c: BuildCtx, d: Deco) {
  const A = c.main.at(d.x, d.z), D = c.detail.at(d.x, d.z), yaw = (d.r ?? 0) * (Math.PI / 2);
  const body: FO = { l: L.steel, c: rgb(0xc8c6be), s: 1 }, vent: FO = { l: L.misc, m: 'r', r: miscUV(MISC.vent), c: rgb(0xffffff) }, lv: FO = { l: L.misc, m: 'r', r: miscUV(MISC.louver), c: rgb(0xc8c4b8) };
  A.push(at(d.x, d.y, d.z, yaw));
  A.box(-0.55, 0.08, -0.42, 0.55, 0.82, 0.42, { all: body, py: vent, px: lv, nx: lv });
  for (const s of [-1, 1]) A.box(s * 0.45 - 0.05, 0, -0.4, s * 0.45 + 0.05, 0.08, 0.4, { l: L.steel, c: rgb(0x4a4c4c), s: 1 });
  A.pop();
  D.push(at(d.x, d.y, d.z, yaw));
  D.tube([[0.3, 0.3, 0.42], [0.3, 0.12, 0.7], [0.3, 0.06, 1.4]], 0.035, 5, { l: L.steel, c: rgb(0x2a2a2a), s: 1 });
  D.pop();
}

// ------------------------------------------------------------------ gable roofs
function drawGable(c: BuildCtx, d: Deco) {
  let W = d.w ?? 6, Dd = d.d ?? 6;
  const h = d.h ?? 1.5, ridgeX = (d.r ?? 0) % 2 === 0;
  const roof = c.probe.solidAt(d.x, d.y - 0.05, d.z, (b) => b.mat !== 'roof');
  if (roof) { // sanity: w is world x, d world z
    const rx = roof.max[0] - roof.min[0], rz = roof.max[2] - roof.min[2];
    if (Math.abs(rx - W) + Math.abs(rz - Dd) > Math.abs(rx - Dd) + Math.abs(rz - W)) [W, Dd] = [Dd, W];
  }
  // local frame: ridge along +x (length Lx), span along z (Lz)
  const Lx = ridgeX ? W : Dd, Lz = ridgeX ? Dd : W;
  let wallC = 0x8a6a48, wallM = 'wood';
  const yTop = roof ? roof.min[1] : d.y - 0.25;
  c.probe.each(d.x - W / 2, d.z - Dd / 2, d.x + W / 2, d.z + Dd / 2, (b) => { if (WALLS.has(b.mat) && b.mat !== 'iwall' && Math.abs(b.max[1] - yTop) < 0.1 && b.color !== undefined) { wallC = b.color; wallM = b.mat; return true; } });
  const A = c.main.at(d.x, d.z), roofC = rgb(d.c ?? 0x6a4a3a, 1.35);
  const end: FO = wallM === 'wood' ? { l: L.planks, c: rgb(wallC, 1.12), s: 2 } : { l: L.plaster, c: rgb(wallC), s: 3 };
  A.push(at(d.x, d.y, d.z, ridgeX ? 0 : Math.PI / 2));
  // attic volume: triangle profile (z, y) extruded along x; caps are the gable ends
  A.push(at(0, 0, 0, Math.PI / 2));
  A.prism([[-Lz / 2, 0], [Lz / 2, 0], [0, h]], -Lx / 2, Lx / 2, { l: L.planks, c: mulc(roofC, 0.6), s: 2, capFO: end });
  A.pop();
  // roof sheets with overhang (top: corrugated, bottom: planks soffit), ridge cap
  const ang = Math.atan2(h, Lz / 2), len = Math.hypot(h, Lz / 2) + 0.38, th = 0.07;
  const top: FO = { l: L.corrugated, c: roofC, s: 1.6 }, soffit: FO = { l: L.planks, c: rgb(0x8a7058, 0.75), s: 2 }, fasc: FO = { l: L.planks, c: mulc(roofC, 0.8), s: 1 };
  for (const s of [-1, 1]) {
    A.push(at(0, h + 0.02, 0, 0)); A.push(new THREE.Matrix4().makeRotationX(s * ang));
    A.box(-Lx / 2 - 0.22, 0, s > 0 ? 0 : -len, Lx / 2 + 0.22, th, s > 0 ? len : 0, { all: fasc, py: top, ny: soffit });
    A.pop(); A.pop();
  }
  A.box(-Lx / 2 - 0.24, h + 0.02, -0.12, Lx / 2 + 0.24, h + 0.14, 0.12, { l: L.steel, c: mulc(roofC, 0.75), s: 1 });
  A.pop();
}

// ------------------------------------------------------------------ bridge, tarp
function drawBridge(c: BuildCtx) {
  let deck: Box | null = null;
  for (const b of c.def.boxes) if (b.mat === 'bridge') deck = b;
  if (!deck) return;
  const [x0, y0, z0] = deck.min, [x1, , z1] = deck.max, cx = (x0 + x1) / 2;
  const conc: FO = { l: L.concrete, c: rgb(0xb4aea2), s: 3, ao: 0.6, aoK: 0.7 };
  for (const z of [z0 + 1.4, (z0 + z1) / 2, z1 - 1.4]) {
    const A = c.main.at(cx, z);
    A.box(x0 + 0.2, y0 - 0.75, z - 0.28, x1 - 0.2, y0, z + 0.28, { all: conc, py: null });
    A.box(x0 + 0.2, y0 - 0.85, z - 0.36, x1 - 0.2, y0 - 0.75, z + 0.36, conc);
  }
  for (const b of c.def.boxes) if (b.mat === 'pier') {
    const pc = (b.min[0] + b.max[0]) / 2, A = c.main.at(pc, 0);
    A.box(pc - 0.75, y0 - 1.3, z0 + 0.1, pc + 0.75, y0 - 0.85, z1 - 0.1, conc);
  }
  for (const s of [1, -1]) { // abutment walls where the banks drop below the deck
    let xe = s > 0 ? x0 : x1;
    while ((s > 0 ? xe < cx : xe > cx) && Math.max(c.T(xe, z0), c.T(xe, 0), c.T(xe, z1)) > y0 - 0.05) xe += s * 0.25;
    const xa = Math.min(xe, xe - s * 0.7), xb = Math.max(xe, xe - s * 0.7);
    const ty = Math.min(c.T(xa, z0), c.T(xb, z0), c.T(xa, z1), c.T(xb, z1), c.T(xb, 0), c.T(xa, 0));
    c.main.at((xa + xb) / 2, 0).box(xa, ty - 0.5, z0 + 0.05, xb, y0, z1 - 0.05, { all: { l: L.concrete, c: rgb(0xa8a296), s: 3 }, py: null });
  }
  // deck markings: dashed centre line + edge lines
  const D = c.decal.at(cx, 0), ln = lineUV();
  for (let x = x0 + 1; x < x1 - 1.5; x += 4) decalQuadH(D, x + 1.25, 0.012, 0, 2.5, 0.12, ln, rgb(0xffd890, 0.85));
  for (const z of [z0 + 0.75, z1 - 0.75]) for (let x = x0 + 0.5; x < x1 - 0.5; x += 3) decalQuadH(D, x + 1.5, 0.012, z, 3, 0.1, ln, rgb(0xffffff, 0.8));
}
function drawTarp(c: BuildCtx, d: Deco) {
  const A = c.main.at(d.x, d.z), y = c.T(d.x, d.z), hx = 1.8, hz = 2.0, pole: FO = { l: L.woodfloor, c: rgb(0x7a6048), s: 1 };
  const corners: [number, number][] = [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]];
  for (const [px, pz] of corners) {
    const gx = d.x + px, gz = d.z + pz, gy = c.T(gx, gz);
    A.cyl(gx, gy - 0.1, gz, 0.04, 0.035, 2.45, 5, { ...pole, caps: 'top' });
  }
  const n = 6, col = rgb(0x5f6a48), base = A.nv;
  A.layer = L.fabric;
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const u = i / n, v = j / n, sag = Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * 0.28;
    A.v(d.x - hx + 2 * hx * u, y + 2.35 - sag, d.z - hz + 2 * hz * v, 0, 1, 0, u * 3, v * 3.2, mulc(col, 0.9 + 0.1 * Math.sin(u * 9 + v * 5)));
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = base + j * (n + 1) + i; A.q(a, a + n + 1, a + n + 2, a + 1); A.q(a + 1, a + n + 2, a + n + 1, a); }
}

/** draw all non-model deco (models are in props.ts) */
export function drawDeco(c: BuildCtx) {
  const ds = c.def.deco;
  for (const d of ds) if (d.k === 'rollup') drawRollup(c, d);
  for (const d of ds) {
    switch (d.k) {
      case 'floor': drawFloor(c, d); break;
      case 'sign': drawSign(c, d); break;
      case 'awning': drawAwning(c, d); break;
      case 'clock': drawClock(c, d); break;
      case 'motelsign': drawMotelSign(c, d); break;
      case 'pricesign': drawPriceSign(c, d); break;
      case 'lamp': drawLamp(c, d); break;
      case 'ac': drawAC(c, d); break;
      case 'gable': drawGable(c, d); break;
      case 'bridge': drawBridge(c); break;
      case 'tarp': drawTarp(c, d); break;
    }
  }
}
export { mixc };
