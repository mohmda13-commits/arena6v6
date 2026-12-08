// Models for deco props whose collision boxes are custom: cars and wrecks, barrels, rocks, date palms
// and acacias, utility poles with sagging wires, street lamps, the plaza statue, water tower, silo,
// radio tower with a blinking light and its equipment shed. Each model stays inside its box.
import * as THREE from 'three';
import type { Box, Deco } from '../../../shared/maps/types';
import { type BuildCtx, dirOf, H } from './ctx';
import { Acc, at, mixc, mulc, rgb, type FO, type RGB, type V3 } from './geo';
import { DEC, FOL, L, MISC, decUV, miscUV } from './tex';
import { decalDrape, type Rect4 } from './decals';

const rx90 = () => new THREE.Matrix4().makeRotationX(Math.PI / 2);

/** disc (r0 = 0) or ring in the local xy plane facing +z, mapping a square atlas cell */
function disc(A: Acc, R: number, seg: number, rect: Rect4, col: RGB, layer: number = L.misc) {
  const cu = (rect[0] + rect[2]) / 2, cv = (rect[1] + rect[3]) / 2, hu = ((rect[2] - rect[0]) / 2) * 0.97, hv = ((rect[3] - rect[1]) / 2) * 0.97;
  A.layer = layer;
  const ctr = A.v(0, 0, 0, 0, 0, 1, cu, cv, col), st = A.nv;
  for (let i = 0; i <= seg; i++) { const a = (i / seg) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a); A.v(ca * R, sa * R, 0, 0, 0, 1, cu + ca * hu, cv + sa * hv, col); }
  for (let i = 0; i < seg; i++) A.tri(ctr, st + i, st + i + 1);
}
function findBox(c: BuildCtx, x: number, y: number, z: number, mat: string): Box | null {
  let r: Box | null = null;
  c.probe.each(x - 0.1, z - 0.1, x + 0.1, z + 0.1, (b) => {
    if (b.mat === mat && Math.abs(b.min[1] - y) < 0.35 && x >= b.min[0] - 0.05 && x <= b.max[0] + 0.05 && z >= b.min[2] - 0.05 && z <= b.max[2] + 0.05) { r = b; return true; }
  });
  return r;
}

// ------------------------------------------------------------------ cars
export function wheel(A: Acc, x: number, z: number, R: number, wd: number, squash: number, rimOnly: boolean) {
  const tire: FO = { l: L.misc, m: 'r', r: miscUV(MISC.tire), c: rgb(0xffffff, 0.85) };
  A.push(at(x, R * squash, z, 0, 1, squash, 1));
  A.push(rx90());
  if (!rimOnly) A.cyl(0, -wd / 2, 0, R, R, wd, 12, { ...tire, caps: 'none' });
  A.pop();
  const rr = rimOnly ? R * 0.68 : R;
  A.push(at(0, 0, wd / 2 + 0.002, 0)); disc(A, rr, 12, miscUV(MISC.rim), rgb(0xffffff)); A.pop();
  A.push(at(0, 0, -wd / 2 - 0.002, Math.PI)); disc(A, rr, 12, miscUV(MISC.rim), rgb(0xffffff, 0.5)); A.pop();
  A.pop();
}
const carDrop = (wreck: number) => (wreck === 2 ? 0.1 : wreck ? 0.05 : 0);
function carModel(c: BuildCtx, A: Acc, D: Acc, L2: number, W2: number, col: RGB, wreck: number, seed: number) {
  // wreck: 0 intact, 1 rusted (flat tyres, empty windows), 2 burnt (rims only, dark)
  const burnt = wreck === 2, body: FO = { l: wreck ? L.rust : L.steel, c: burnt ? rgb(0x6e655c) : wreck ? mulc(mixc(col, rgb(0x9a6a40), 0.35 + H(seed, 1, 2) * 0.3), 1.12) : col, s: 1.4 };
  const R = 0.33, wx = L2 - 0.85, wz = W2 - 0.13, sq = wreck === 1 ? 0.84 : 1, drop = carDrop(wreck);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    if (wreck === 1 && H(seed, sx, sz) < 0.2) continue; // missing wheel
    wheel(A, sx * wx, sz * wz, burnt ? R * 0.72 : R, 0.22, sq, burnt);
  }
  A.push(at(0, -drop, 0, 0));
  const y0 = 0.32, arch = (xc: number): [number, number][] => [[xc - 0.5, y0], [xc - 0.42, 0.55], [xc - 0.22, 0.69], [xc + 0.22, 0.69], [xc + 0.42, 0.55], [xc + 0.5, y0]];
  const prof: [number, number][] = [[-L2, y0], ...arch(-wx), ...arch(wx), [L2, y0], [L2, 0.62], [L2 - 0.1, 0.8], [L2 - 0.95, 0.89], [-L2 + 0.75, 0.91], [-L2 + 0.06, 0.87], [-L2, 0.7]];
  A.prism(prof, -W2, W2, body);
  A.box(-L2 + 0.35, 0.16, -W2 + 0.18, L2 - 0.35, y0 + 0.01, W2 - 0.18, { l: L.steel, c: rgb(0x1e1e1e), s: 1 }); // chassis
  // cabin
  const xf0 = L2 - 1.05, xf1 = L2 - 1.75, xr0 = -L2 + 0.55, xr1 = -L2 + 0.95, zc = W2 - 0.14, yb = 0.88, yt = 1.42;
  A.prism([[xr0, yb], [xf0, yb], [xf1, yt], [xr1, yt]], -zc, zc, { ...body, c: mulc(body.c, 0.97) });
  // glass (dark and empty on wrecks)
  const g = miscUV(MISC.glass), gc = wreck ? rgb(0x161412) : rgb(0xd8e0e4), GL: [number, number][] = [[g[0], g[1]], [g[2], g[1]], [g[2], g[3]], [g[0], g[3]]];
  const e = 0.006, zi = zc - 0.07;
  { // windshield (front slope) and rear window
    const ex = xf1 - xf0, ey = yt - yb, l = Math.hypot(ex, ey), nx = ey / l, ny = -ex / l;
    const P = (t: number, z: number): V3 => [xf0 + ex * t + nx * e, yb + ey * t + ny * e, z];
    A.quad(P(0.08, zi), P(0.08, -zi), P(0.92, -zi), P(0.92, zi), GL, gc, L.misc);
    const rx = xr1 - xr0, ry = yt - yb, rl = Math.hypot(rx, ry), mx = -ry / rl, my = rx / rl;
    const Q = (t: number, z: number): V3 => [xr0 + rx * t + mx * e, yb + ry * t + my * e, z];
    A.quad(Q(0.1, -zi), Q(0.1, zi), Q(0.9, zi), Q(0.9, -zi), GL, gc, L.misc);
  }
  const xF = (y: number) => xf0 + ((y - yb) / (yt - yb)) * (xf1 - xf0) - 0.07, xR = (y: number) => xr0 + ((y - yb) / (yt - yb)) * (xr1 - xr0) + 0.07;
  for (const s of [1, -1]) {
    const z = s * (zc + e), ya = 0.97, yb2 = 1.35;
    const wins: [V3, V3, V3, V3][] = [
      [[xR(ya), ya, z], [-0.3, ya, z], [-0.3, yb2, z], [xR(yb2), yb2, z]],
      [[-0.18, ya, z], [xF(ya), ya, z], [xF(yb2), yb2, z], [-0.18, yb2, z]],
    ];
    for (const w of wins) s > 0 ? A.quad(w[0], w[1], w[2], w[3], GL, gc, L.misc) : A.quad(w[1], w[0], w[3], w[2], GL, gc, L.misc);
  }
  // lights, bumpers, mirrors, handles
  const fr = miscUV(MISC.carFront), rr = miscUV(MISC.carRear), lc = burnt ? rgb(0x4a4a4a) : rgb(0xffffff, wreck ? 0.7 : 1);
  A.quad([L2 + 0.003, 0.42, W2 - 0.03], [L2 + 0.003, 0.42, -W2 + 0.03], [L2 + 0.003, 0.66, -W2 + 0.03], [L2 + 0.003, 0.66, W2 - 0.03], [[fr[0], fr[1] + 0.3 * (fr[3] - fr[1])], [fr[2], fr[1] + 0.3 * (fr[3] - fr[1])], [fr[2], fr[1] + 0.7 * (fr[3] - fr[1])], [fr[0], fr[1] + 0.7 * (fr[3] - fr[1])]], lc, L.misc);
  A.quad([-L2 - 0.003, 0.42, -W2 + 0.03], [-L2 - 0.003, 0.42, W2 - 0.03], [-L2 - 0.003, 0.72, W2 - 0.03], [-L2 - 0.003, 0.72, -W2 + 0.03], [[rr[0], rr[1] + 0.3 * (rr[3] - rr[1])], [rr[2], rr[1] + 0.3 * (rr[3] - rr[1])], [rr[2], rr[1] + 0.75 * (rr[3] - rr[1])], [rr[0], rr[1] + 0.75 * (rr[3] - rr[1])]], lc, L.misc);
  const bump: FO = { l: L.steel, c: burnt ? rgb(0x2a2826) : rgb(wreck ? 0x6a6460 : 0xa8aaa8), s: 1 };
  A.box(L2 - 0.06, 0.26, -W2 + 0.02, L2 + 0.04, 0.42, W2 - 0.02, bump); A.box(-L2 - 0.04, 0.26, -W2 + 0.02, -L2 + 0.06, 0.42, W2 - 0.02, bump);
  for (const s of [-1, 1]) {
    D.box(xf0 - 0.12, 0.95, s > 0 ? zc : -W2 + 0.02, xf0, 1.06, s > 0 ? W2 - 0.02 : -zc, { l: L.steel, c: mulc(body.c, 0.8), s: 1 });
    for (const hx of [0.35, -0.75]) D.box(hx, 0.78, s > 0 ? W2 : -W2 - 0.012, hx + 0.16, 0.81, s > 0 ? W2 + 0.012 : -W2, { l: L.steel, c: rgb(0x2a2a2a), s: 1 });
    // door seams
    for (const sxm of [-0.24, 0.62]) D.box(sxm - 0.006, 0.36, s > 0 ? W2 : -W2 - 0.004, sxm + 0.006, 0.86, s > 0 ? W2 + 0.004 : -W2, { l: L.steel, c: mulc(body.c, 0.55), s: 1 });
  }
  A.pop();
  void c;
}
function drawCar(c: BuildCtx, d: Deco, wreckK: boolean) {
  const b = findBox(c, d.x, d.y, d.z, 'car');
  const longX = b ? b.max[0] - b.min[0] >= b.max[2] - b.min[2] : (d.r ?? 0) % 2 === 0;
  const [ux, uz] = dirOf(d.r ?? 0, 1, 0);
  let sgn = longX ? Math.sign(ux) : Math.sign(uz);
  if (!sgn) sgn = H(d.x, d.z, 3) < 0.5 ? 1 : -1;
  const cx = b ? (b.min[0] + b.max[0]) / 2 : d.x, cz = b ? (b.min[2] + b.max[2]) / 2 : d.z, y = b ? b.min[1] : d.y;
  const L2 = b ? Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]) / 2 : 2.2, W2 = b ? Math.min(b.max[0] - b.min[0], b.max[2] - b.min[2]) / 2 : 0.95;
  const yaw = longX ? (sgn > 0 ? 0 : Math.PI) : sgn > 0 ? -Math.PI / 2 : Math.PI / 2;
  const seed = Math.round(cx * 7 + cz * 13), wreck = !wreckK ? 0 : H(cx, cz, 5) < 0.3 ? 2 : 1;
  const A = c.main.at(cx, cz), D = c.detail.at(cx, cz);
  if (y > c.T(cx, cz) + 0.6) {
    // stacked wreck (junkyard): upside down, roof resting on the roof of the same-type wreck below, wheels up
    const yr = c.T(cx, cz) + 1.42 - carDrop(wreck) - 0.01, m = new THREE.Matrix4().makeRotationX(Math.PI);
    for (const T of [A, D]) { T.push(at(cx, yr + 1.42 - carDrop(wreck), cz, yaw)); T.push(m); }
    carModel(c, A, D, L2, W2, rgb(d.c ?? 0x6a6a6a), wreck, seed + 1);
    A.pop(); D.pop(); A.pop(); D.pop();
    return;
  }
  A.push(at(cx, y, cz, yaw)); D.push(at(cx, y, cz, yaw));
  carModel(c, A, D, L2, W2, rgb(d.c ?? 0x6a6a6a), wreck, seed);
  A.pop(); D.pop();
  const ground = c.T(cx, cz);
  if (y < ground + 0.3) {
    const dec = c.decal.at(cx, cz), w = longX ? 2 * L2 + 0.4 : 2 * W2 + 0.4, dd = longX ? 2 * W2 + 0.4 : 2 * L2 + 0.4;
    decalDrape(dec, cx, cz, w, dd, 0, decUV(DEC.blobRect), rgb(0xffffff, 0.95), c.T, 0.03, 2);
    if (wreck) decalDrape(dec, cx + (H(cx, cz, 8) - 0.5), cz + (H(cx, cz, 9) - 0.5), 2.6, 2.6, H(cx, cz, 10) * 6, decUV(wreck === 2 ? DEC.scorch : DEC.oil), rgb(0xffffff), c.T, 0.035, 2);
  }
}

// ------------------------------------------------------------------ barrels, rocks
function drawBarrel(c: BuildCtx, d: Deco) {
  const A = c.main.at(d.x, d.z), D = c.detail.at(d.x, d.z), rust = H(d.x, d.z, 1) < 0.4;
  const col = rgb(d.c ?? 0x8a2f22, 0.95), body: FO = { l: rust ? L.rust : L.steel, c: rust ? mixc(col, rgb(0x8a5a36), 0.4) : col, s: 0.9, ao: 0.3, aoK: 0.6 };
  A.cyl(d.x, d.y, d.z, 0.3, 0.3, 0.92, 12, { ...body, caps: 'top', cTop: mulc(body.c, 0.8), a0: H(d.x, d.z, 2) * 6 });
  for (const ry of [0.29, 0.61]) D.cyl(d.x, d.y + ry, d.z, 0.31, 0.31, 0.035, 12, { ...body, c: mulc(body.c, 0.85), caps: 'none', ao: 0 });
  D.cyl(d.x, d.y + 0.9, d.z, 0.3, 0.29, 0.035, 12, { ...body, c: mulc(body.c, 0.75), caps: 'none', ao: 0 });
  D.cyl(d.x + 0.14, d.y + 0.92, d.z + 0.05, 0.035, 0.035, 0.015, 6, { l: L.steel, c: rgb(0x5a5a5a), s: 1 });
}
function drawRock(c: BuildCtx, d: Deco) {
  const w = d.w ?? 2, dd = d.d ?? 2, h = d.h ?? 1.5, seed = Math.round(d.x * 31 + d.z * 17);
  const g = new THREE.IcosahedronGeometry(1, w * dd > 7 ? 2 : 1), P = g.attributes.position;
  const base = rgb([0xb09a7c, 0xa48c6e, 0xbca88a][Math.abs(seed) % 3]);
  for (let i = 0; i < P.count; i++) {
    let x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    const k = 1 / Math.cbrt(Math.abs(x) ** 3 + Math.abs(y) ** 3 + Math.abs(z) ** 3); // rounded box (fills the collision corners)
    const n = 1 + (H(Math.round(x * 50), Math.round(y * 50) + Math.round(z * 50) * 101, seed) - 0.5) * 0.16;
    x *= k * n; y *= k * n; z *= k * n;
    P.setXYZ(i, x * (w / 2) * 1.02, Math.max(0.08, (y * 0.5 + 0.5)) * h, z * (dd / 2) * 1.02);
  }
  g.computeVertexNormals();
  const N = g.attributes.normal, A = c.main.at(d.x, d.z), m = at(d.x, d.y, d.z, H(d.x, d.z, 4) < 0.5 ? 0 : Math.PI);
  A.push(m); A.layer = L.rock;
  const b0 = A.nv;
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i), ny = N.getY(i);
    const k = (0.62 + 0.38 * Math.min(1, (y - 0.35) / (h * 0.6) + 0.3)) * (0.9 + ny * 0.1) * (0.92 + H(i, seed, 3) * 0.12);
    const ax = Math.abs(N.getX(i)), ay = Math.abs(ny), az = Math.abs(N.getZ(i));
    const u = ay >= ax && ay >= az ? x / 2.5 : ax >= az ? z / 2.5 : x / 2.5, v = ay >= ax && ay >= az ? z / 2.5 : y / 2.5;
    A.v(x, y, z, N.getX(i), ny, N.getZ(i), u + d.x * 0.1, v, mulc(base, k));
  }
  for (let i = 0; i < P.count; i += 3) A.tri(b0 + i, b0 + i + 1, b0 + i + 2);
  A.pop(); g.dispose();
  // pebbles around the base
  const D = c.detail.at(d.x, d.z);
  for (let i = 0; i < 6; i++) {
    const a = H(d.x, d.z, 10 + i) * 6.28, r = Math.max(w, dd) / 2 + 0.2 + H(d.x, d.z, 20 + i) * 0.9, px = d.x + Math.cos(a) * r, pz = d.z + Math.sin(a) * r, s = 0.08 + H(d.x, d.z, 30 + i) * 0.14;
    if (c.probe.solidAt(px, c.T(px, pz) + 0.05, pz)) continue;
    pebble(D, px, c.T(px, pz), pz, s, mulc(base, 0.9), seed + i);
  }
}
const PEB = new THREE.IcosahedronGeometry(1, 0);
export function pebble(A: Acc, x: number, y: number, z: number, s: number, col: RGB, seed: number) {
  const P = PEB.attributes.position, N = PEB.attributes.normal, sy = 0.55 + (seed % 5) * 0.08;
  A.push(at(x, y - s * 0.2, z, seed * 0.7, s * (0.9 + (seed % 3) * 0.15), s * sy, s));
  A.layer = L.rock; const b0 = A.nv;
  for (let i = 0; i < P.count; i++) A.v(P.getX(i), P.getY(i), P.getZ(i), N.getX(i), N.getY(i), N.getZ(i), P.getX(i) * 0.3, P.getZ(i) * 0.3, mulc(col, 0.85 + 0.15 * N.getY(i)));
  for (let i = 0; i < P.count; i += 3) A.tri(b0 + i, b0 + i + 1, b0 + i + 2);
  A.pop();
}

// ------------------------------------------------------------------ trees
function palm(c: BuildCtx, x: number, y: number, z: number, s: number, seed: number) {
  const A = c.main.at(x, z), F = c.fol, ht = (5.2 + H(x, z, 2) * 2.2) * s, la = H(x, z, 3) * 6.28, lean = (0.4 + H(x, z, 4) * 0.8) * s;
  const pts: V3[] = [], rad: number[] = [];
  for (let i = 0; i <= 7; i++) { const t = i / 7; pts.push([x + Math.cos(la) * lean * t * t, y - 0.2 + (ht + 0.2) * t, z + Math.sin(la) * lean * t * t]); rad.push((0.24 - 0.07 * t) * Math.min(1.15, s)); }
  A.tube(pts, rad, 7, { l: L.palm, c: rgb(0xffffff, 0.95), s: 1.2 });
  const top = pts[pts.length - 1];
  A.cyl(top[0], top[1] - 0.05, top[2], rad[7] * 1.1, rad[7] * 0.6, 0.35, 7, { l: L.bark, c: rgb(0x8a7458), s: 1, caps: 'top' });
  const fr = FOL.frond, nf = 15;
  const frond = (az: number, el: number, len: number, wid: number, col: RGB, droop: number) => {
    const dx = Math.cos(az), dz = Math.sin(az), sx = -dz, sz = dx, segs = 4;
    const p: V3[] = [];
    for (let k = 0; k <= segs; k++) {
      const t = k / segs, e = el - droop * t * t, r = len * t;
      p.push([top[0] + dx * Math.cos(e) * r * 0.98 + dx * 0.1, top[1] + 0.25 + Math.sin(el) * r * 0.35 + (Math.sin(e) - Math.sin(el) * 0.35) * r * 0.75, top[2] + dz * Math.cos(e) * r * 0.98 + dz * 0.1]);
    }
    for (let k = 0; k < segs; k++) {
      const wa = wid * (k === 0 ? 0.55 : 1) / 2, wb = wid * (k === segs - 1 ? 0.6 : 1) / 2, fa = 0.12 * wid, fb = 0.12 * wid;
      const va = fr[1] + (fr[3] - fr[1]) * (k / segs), vb = fr[1] + (fr[3] - fr[1]) * ((k + 1) / segs), um = (fr[0] + fr[2]) / 2;
      const a = p[k], b = p[k + 1], ca = mulc(col, 0.75 + 0.25 * (k / segs)), cb = mulc(col, 0.75 + 0.25 * ((k + 1) / segs));
      // two halves folded up into a shallow V
      F.quad([a[0] - sx * wa, a[1] + fa, a[2] - sz * wa], [a[0], a[1], a[2]], [b[0], b[1], b[2]], [b[0] - sx * wb, b[1] + fb, b[2] - sz * wb], [[fr[0], va], [um, va], [um, vb], [fr[0], vb]], [ca, ca, cb, cb], 0);
      F.quad([a[0], a[1], a[2]], [a[0] + sx * wa, a[1] + fa, a[2] + sz * wa], [b[0] + sx * wb, b[1] + fb, b[2] + sz * wb], [b[0], b[1], b[2]], [[um, va], [fr[2], va], [fr[2], vb], [um, vb]], [ca, ca, cb, cb], 0);
    }
  };
  for (let i = 0; i < nf; i++) {
    const az = (i / nf) * Math.PI * 2 + H(x, z, 10 + i) * 0.4, young = i % 3 === 0;
    const el = young ? 0.85 + H(x, i, 1) * 0.3 : 0.25 + H(x, i, 2) * 0.35;
    frond(az, el, (2.5 + H(z, i, 3) * 0.9) * s, 0.95 * s, rgb(0xffffff, 0.88 + H(i, x, 4) * 0.12), young ? 0.5 : 1.5 + H(z, i, 5) * 0.6);
  }
  for (let i = 0; i < 7; i++) frond((i / 7) * 6.28 + 0.3, -0.9, 1.5 * s, 0.6 * s, rgb(0xa07848), 0.4); // dead skirt
  void seed;
}
function acacia(c: BuildCtx, x: number, y: number, z: number, s: number) {
  const A = c.main.at(x, z), F = c.fol, bark: FO = { l: L.bark, c: rgb(0x7a6a58), s: 1.2 };
  const fork: V3 = [x + (H(x, z, 1) - 0.5) * 0.3, y + 1.5 * s, z + (H(x, z, 2) - 0.5) * 0.3];
  A.tube([[x, y - 0.2, z], [x, y + 0.6 * s, z], fork], [0.2 * s, 0.17 * s, 0.14 * s], 6, bark);
  const hc = y + (3.9 + H(x, z, 3) * 0.6) * s, Rc = (2.6 + H(x, z, 4) * 0.8) * s, nb = 4;
  for (let i = 0; i < nb; i++) {
    const a = (i / nb) * 6.28 + H(x, z, 5 + i), r = Rc * (0.45 + H(x, z, 9 + i) * 0.3);
    const tip: V3 = [x + Math.cos(a) * r, hc - 0.25, z + Math.sin(a) * r];
    A.tube([fork, [fork[0] + Math.cos(a) * r * 0.4, (fork[1] + hc) / 2, fork[2] + Math.sin(a) * r * 0.4], tip], [0.11 * s, 0.07 * s, 0.035 * s], 5, bark);
  }
  const cl = FOL.clump, uv: [number, number][] = [[cl[0], cl[1]], [cl[2], cl[1]], [cl[2], cl[3]], [cl[0], cl[3]]];
  const n = 12;
  for (let i = 0; i < n; i++) { // flat umbrella: horizontal clumps
    const a = H(x, z, 20 + i) * 6.28, r = Math.sqrt(H(x, z, 40 + i)) * Rc * 0.75, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
    const sz = (1.7 + H(x, z, 60 + i) * 0.8) * s, py = hc + (H(x, z, 80 + i) - 0.5) * 0.35, rot = H(x, z, 90 + i) * 6.28, cr = Math.cos(rot) * sz / 2, sr = Math.sin(rot) * sz / 2;
    const col = rgb(0xffffff, 0.8 + H(x, z, 100 + i) * 0.2);
    F.quad([px - cr - sr, py, pz + sr - cr], [px + cr - sr, py + 0.12, pz - sr - cr], [px + cr + sr, py, pz - sr + cr], [px - cr + sr, py - 0.12, pz + sr + cr], uv, col, 0);
  }
  for (let i = 0; i < 8; i++) { // vertical clumps for the side silhouette
    const a = (i / 8) * 6.28 + H(x, z, 120 + i), r = Rc * (0.35 + H(x, z, 130 + i) * 0.4), px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
    const w = (1.8 + H(x, z, 140 + i)) * s, h = 0.9 * s, yaw = a + Math.PI / 2, dx = Math.cos(yaw) * w / 2, dz = -Math.sin(yaw) * w / 2;
    const col = rgb(0xffffff, 0.75 + H(x, z, 150 + i) * 0.2), y0 = hc - h * 0.55;
    F.quad([px - dx, y0, pz - dz], [px + dx, y0, pz + dz], [px + dx, y0 + h, pz + dz], [px - dx, y0 + h, pz - dz], uv, [mulc(col, 0.7), mulc(col, 0.7), col, col], 0);
  }
}
function drawTree(c: BuildCtx, d: Deco) {
  const s = d.v ?? 1, inTown = Math.abs(d.x) < 50 && Math.abs(d.z) < 62;
  if (inTown ? H(d.x, d.z, 1) < 0.8 : H(d.x, d.z, 1) < 0.3) palm(c, d.x, d.y, d.z, s, Math.round(d.x + d.z * 3));
  else acacia(c, d.x, d.y, d.z, s);
}

// ------------------------------------------------------------------ poles, wires, street lamps
interface PoleN { x: number; z: number; y: number; dir: number; arm: [number, number]; top: number; virt: boolean }
function polePoints(p: PoleN): V3[] {
  return [-0.75, 0, 0.75].map((o) => [p.x + p.arm[0] * o, p.y + p.top + 0.14, p.z + p.arm[1] * o] as V3);
}
function wire(A: Acc, a: V3, b: V3, sagK = 0.028) {
  const len = Math.hypot(b[0] - a[0], b[2] - a[2]), n = Math.max(3, Math.ceil(len / 3)), sag = len * sagK, pts: V3[] = [];
  for (let i = 0; i <= n; i++) { const t = i / n; pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t]); }
  A.tube(pts, 0.014, 3, { l: L.steel, c: rgb(0x2a2a28), s: 1 });
}
function drawPole(c: BuildCtx, p: PoleN) {
  const A = c.main.at(Math.max(-79, Math.min(79, p.x)), Math.max(-79, Math.min(79, p.z))), D = A;
  const wood: FO = { l: L.bark, c: rgb(0x8a7058), s: 1.5, ao: 0.5, aoK: 0.7 };
  A.cyl(p.x, p.y - 0.3, p.z, 0.13, 0.1, p.top + 0.55, 7, { ...wood, caps: 'top' });
  const yaw = Math.atan2(-p.arm[1], p.arm[0]), ya = p.y + p.top;
  A.push(at(p.x, ya, p.z, yaw));
  A.box(-0.95, -0.12, -0.06, 0.95, 0, 0.06, { l: L.woodfloor, c: rgb(0x6a5440), s: 1 });
  for (const o of [-0.75, 0, 0.75]) D.cyl(o, 0, 0, 0.04, 0.03, 0.14, 6, { l: L.misc, m: 'r', r: miscUV(MISC.glass), c: rgb(0x9ab0a0), caps: 'top' });
  for (const s of [-1, 1]) D.tube([[0, -0.6, 0], [s * 0.6, -0.08, 0]], 0.018, 3, { l: L.steel, c: rgb(0x4a4a48), s: 1 });
  A.pop();
  if (!p.virt && H(p.x, p.z, 7) < 0.5) { // transformer can
    const ox = -p.arm[1] * 0.36, oz = p.arm[0] * 0.36;
    A.cyl(p.x + ox, p.y + p.top - 1.8, p.z + oz, 0.28, 0.28, 0.8, 9, { l: L.steel, c: rgb(0x8a9090), s: 1, caps: 'top' });
    A.box(p.x + ox * 0.4 - 0.05, p.y + p.top - 1.5, p.z + oz * 0.4 - 0.05, p.x + ox * 0.6 + 0.05, p.y + p.top - 1.2, p.z + oz * 0.6 + 0.05, { l: L.steel, c: rgb(0x4a4c4c), s: 1 });
  }
}
function drawPowerLines(c: BuildCtx) {
  const ps: PoleN[] = c.def.deco.filter((d) => d.k === 'pole').map((d) => ({ x: d.x, z: d.z, y: c.T(d.x, d.z), dir: 0, arm: [1, 0], top: 7.0, virt: false }));
  if (!ps.length) return;
  // minimum spanning tree with spans <= 45 m
  const edges: [number, number][] = [], inT = new Set<number>([0]);
  const comps: number[][] = [];
  const left = new Set(ps.map((_, i) => i)); left.delete(0);
  let cur = [0];
  while (true) {
    let best: [number, number, number] | null = null;
    for (const i of inT) for (const j of left) { const dl = Math.hypot(ps[i].x - ps[j].x, ps[i].z - ps[j].z); if (dl <= 45 && (!best || dl < best[2])) best = [i, j, dl]; }
    if (best) { edges.push([best[0], best[1]]); inT.add(best[1]); left.delete(best[1]); cur.push(best[1]); continue; }
    comps.push(cur);
    if (!left.size) break;
    const n = left.values().next().value as number; left.delete(n); inT.clear(); inT.add(n); cur = [n];
  }
  // each component continues off map along x toward the nearer side (virtual poles outside the boundary)
  const half = c.def.half, spans: [PoleN, PoleN][] = edges.map(([a, b]) => [ps[a], ps[b]]);
  for (const comp of comps) {
    const deg = (i: number) => edges.filter((e) => e[0] === i || e[1] === i).length;
    const ends = comp.filter((i) => deg(i) <= 1).sort((a, b) => Math.abs(ps[b].x) - Math.abs(ps[a].x));
    const e = ends[0] ?? comp[0], p = ps[e], sx = p.x >= 0 ? 1 : -1;
    let prev = p;
    for (let x = sx * (half + 8); Math.abs(x) < half + 200; x += sx * 40) {
      const v: PoleN = { x, z: p.z + (H(x, p.z, 1) - 0.5) * 2, y: c.T(x, p.z), dir: 0, arm: [1, 0], top: 7.0, virt: true };
      if (Math.abs(x) > half + 40) v.y = vTerrainY(c, v.x, v.z);
      spans.push([prev, v]); ps.push(v); prev = v;
    }
  }
  // crossarms perpendicular to the average span direction at each pole
  for (const p of ps) {
    let ax = 0, az = 0;
    for (const [a, b] of spans) if (a === p || b === p) { const o = a === p ? b : a; let dx = o.x - p.x, dz = o.z - p.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l; if (dx * ax + dz * az < 0) { dx = -dx; dz = -dz; } ax += dx; az += dz; }
    const l = Math.hypot(ax, az) || 1; p.arm = [-az / l, ax / l];
    drawPole(c, p);
  }
  for (const [a, b] of spans) {
    const pa = polePoints(a), pb = polePoints(b);
    // match conductor sides so the wires don't cross
    const flip = (pa[0][0] - pa[2][0]) * (pb[0][0] - pb[2][0]) + (pa[0][2] - pa[2][2]) * (pb[0][2] - pb[2][2]) < 0;
    const A = c.main.at(Math.max(-79, Math.min(79, (a.x + b.x) / 2)), Math.max(-79, Math.min(79, (a.z + b.z) / 2)));
    for (let k = 0; k < 3; k++) wire(A, pa[k], pb[flip ? 2 - k : k]);
  }
  // service drops to the nearest roof parapet within 16 m
  for (const p of ps) {
    if (p.virt) continue;
    let best: [number, number, number, number] | null = null;
    c.probe.each(p.x - 16, p.z - 16, p.x + 16, p.z + 16, (b) => {
      if (b.mat !== 'trim') return;
      const qx = Math.max(b.min[0], Math.min(b.max[0], p.x)), qz = Math.max(b.min[2], Math.min(b.max[2], p.z)), dl = Math.hypot(qx - p.x, qz - p.z);
      if (dl > 2 && dl < 16 && b.max[1] < p.y + p.top - 0.5 && (!best || dl < best[3])) best = [qx, b.max[1] + 0.25, qz, dl];
    });
    if (!best) continue;
    const bb = best as [number, number, number, number], A = c.main.at(p.x, p.z);
    wire(A, [p.x, p.y + p.top - 0.6, p.z], [bb[0], bb[1], bb[2]], 0.04);
    A.box(bb[0] - 0.04, bb[1] - 0.25, bb[2] - 0.04, bb[0] + 0.04, bb[1] + 0.05, bb[2] + 0.04, { l: L.steel, c: rgb(0x3a3a3a), s: 1 });
  }
}
/** visual terrain height outside the playable area (matches terrain.ts) */
let vTerrainY = (c: BuildCtx, x: number, z: number) => c.T(x, z);
export function setOuterHeight(fn: (x: number, z: number) => number) { vTerrainY = (_c, x, z) => fn(x, z); }

function roadDir(c: BuildCtx, x: number, z: number): [number, number] {
  let best = Infinity, dir: [number, number] = [0, 1];
  for (const [x0, z0, x1, z1, k] of c.def.roads) {
    if (k !== 'asphalt' && k !== 'plaza') continue;
    const qx = Math.max(Math.min(x0, x1), Math.min(Math.max(x0, x1), x)), qz = Math.max(Math.min(z0, z1), Math.min(Math.max(z0, z1), z));
    const dl = Math.hypot(qx - x, qz - z);
    if (dl > 0.01 && dl < best) { best = dl; dir = [(qx - x) / dl, (qz - z) / dl]; }
  }
  // snap to the dominant axis
  return Math.abs(dir[0]) > Math.abs(dir[1]) ? [Math.sign(dir[0]), 0] : [0, Math.sign(dir[1]) || 1];
}
function drawStreetLamp(c: BuildCtx, d: Deco) {
  const A = c.main.at(d.x, d.z), D = c.detail.at(d.x, d.z), y = c.T(d.x, d.z);
  const steel: FO = { l: L.steel, c: rgb(0x4e5654), s: 1.2 };
  A.box(d.x - 0.14, y - 0.1, d.z - 0.14, d.x + 0.14, y + 0.4, d.z + 0.14, { l: L.concrete, c: rgb(0xb4aea2), s: 1, ao: 0.2, aoK: 0.6 });
  A.cyl(d.x, y + 0.4, d.z, 0.085, 0.055, 5.2, 8, { ...steel, caps: 'top' });
  const [ax, az] = roadDir(c, d.x, d.z), L1 = 1.7;
  const arm: V3[] = [[d.x, y + 5.1, d.z], [d.x + ax * 0.5, y + 5.55, d.z + az * 0.5], [d.x + ax * 1.2, y + 5.72, d.z + az * 1.2], [d.x + ax * L1, y + 5.72, d.z + az * L1]];
  A.tube(arm, 0.04, 5, steel);
  const hx = d.x + ax * (L1 + 0.25), hz = d.z + az * (L1 + 0.25), yaw = Math.atan2(-az, ax);
  A.push(at(hx, y + 5.66, hz, yaw));
  A.box(-0.32, 0, -0.14, 0.32, 0.12, 0.14, steel);
  A.box(-0.26, -0.03, -0.1, 0.26, 0, 0.1, { l: L.misc, m: 'r', r: miscUV(MISC.glass), c: rgb(0xe8e0c8) });
  A.pop();
  // street name blades on the crossroads lamp (x > 0, z > 0)
  if (d.x > 0 && d.z > 0 && d.x < 10 && d.z < 10) {
    const fr: FO = { l: L.steel, c: rgb(0x2f6a4a), s: 1 };
    for (const [k, yaw2, yy] of [['#st1', 0, 2.75], ['#st2', Math.PI / 2, 3.05]] as const) {
      const rect = c.tex.signs.get(k), face: FO = rect ? { l: L.signs, m: 'r', r: rect, c: rgb(0xffffff) } : fr;
      D.push(at(d.x, y + yy, d.z, yaw2));
      D.box(0.07, -0.12, -0.012, 1.17, 0.12, 0.012, { all: fr, pz: face, nz: face });
      D.pop();
    }
  }
}

// ------------------------------------------------------------------ statue, water tower, silo, radio tower, shed
function drawStatue(c: BuildCtx, d: Deco) {
  const b = findBox(c, d.x, d.y, d.z, 'statue'), y0 = d.y, A = c.main.at(d.x, d.z);
  const hw = b ? (b.max[0] - b.min[0]) / 2 : 0.45, top = b ? b.max[1] : y0 + 2.5;
  const stone: FO = { l: L.stone, c: rgb(0xd8d0c0), s: 1.2 }, br: FO = { l: L.steel, c: rgb(0x6f8466), s: 0.8 };
  A.box(d.x - hw, y0, d.z - hw, d.x + hw, y0 + 0.18, d.z + hw, stone);
  A.box(d.x - hw + 0.06, y0 + 0.18, d.z - hw + 0.06, d.x + hw - 0.06, y0 + 0.98, d.z + hw - 0.06, { ...stone, c: rgb(0xe2dacb) });
  A.box(d.x - hw, y0 + 0.98, d.z - hw, d.x + hw, y0 + 1.1, d.z + hw, stone);
  A.box(d.x - 0.22, y0 + 0.4, d.z + hw - 0.06, d.x + 0.22, y0 + 0.7, d.z + hw - 0.04, { l: L.steel, c: rgb(0x5a4a2a), s: 1 });
  const fy = y0 + 1.1, H2 = top - fy;
  A.push(at(d.x, fy, d.z, 0, H2 / 1.4));
  A.cyl(0, 0, 0, 0.22, 0.16, 0.88, 10, { ...br, caps: 'none' });
  A.cyl(0, 0.88, 0, 0.16, 0.19, 0.28, 10, { ...br, caps: 'top' });
  A.box(-0.23, 1.1, -0.09, 0.23, 1.18, 0.09, br);
  A.cyl(0, 1.18, 0, 0.05, 0.05, 0.06, 6, { ...br, caps: 'none' });
  const head = new THREE.SphereGeometry(0.1, 8, 6); head.translate(0, 1.32, 0.01); A.geo(head, br); head.dispose();
  A.cyl(0, 1.33, 0, 0.115, 0.09, 0.08, 10, { ...br, c: mulc(br.c, 0.9), caps: 'top' });
  A.tube([[0.21, 1.15, 0], [0.25, 0.92, 0.03], [0.24, 0.72, 0.06]], [0.05, 0.045, 0.04], 6, br);
  A.tube([[-0.21, 1.15, 0], [-0.3, 1.3, 0.16], [-0.34, 1.42, 0.38]], [0.05, 0.045, 0.04], 6, br);
  A.pop();
}
function drawWaterTower(c: BuildCtx, d: Deco) {
  const A = c.main.at(d.x, d.z), D = c.detail.at(d.x, d.z), y = c.T(d.x, d.z);
  const steel: FO = { l: L.steel, c: rgb(0x7a8078), s: 1.5, ao: 0.6, aoK: 0.6 }, thin: FO = { l: L.steel, c: rgb(0x6a706a), s: 1 };
  const legs: [number, number][] = [[-2.2, -2.2], [2.2, -2.2], [2.2, 2.2], [-2.2, 2.2]];
  for (const [u, v] of legs) A.box(d.x + u - 0.14, y - 0.1, d.z + v - 0.14, d.x + u + 0.14, 9.05, d.z + v + 0.14, steel);
  for (let i = 0; i < 4; i++) {
    const [ua, va] = legs[i], [ub, vb] = legs[(i + 1) % 4];
    for (const [ya, yb] of [[2.3, 5.6], [5.6, 8.8]]) {
      A.tube([[d.x + ua, ya, d.z + va], [d.x + ub, yb, d.z + vb]], 0.03, 4, thin);
      A.tube([[d.x + ub, ya, d.z + vb], [d.x + ua, yb, d.z + va]], 0.03, 4, thin);
      A.tube([[d.x + ua, yb, d.z + va], [d.x + ub, yb, d.z + vb]], 0.04, 4, thin);
    }
  }
  const tank: FO = { l: L.steel, c: rgb(0xd2d0c4), s: 2.2 }, rust: FO = { l: L.rust, c: rgb(0xb8a894), s: 2 };
  A.cyl(d.x, 9.0, d.z, 2.2, 2.55, 0.45, 18, { ...rust, caps: 'bottom' });
  A.cyl(d.x, 9.45, d.z, 2.55, 2.55, 3.95, 18, { ...tank, caps: 'none' });
  for (const yy of [10.6, 11.9]) D.cyl(d.x, yy, d.z, 2.58, 2.58, 0.08, 18, { ...tank, c: mulc(tank.c, 0.85), caps: 'none' });
  A.cyl(d.x, 13.4, d.z, 2.68, 0.25, 1.2, 18, { l: L.corrugated, c: rgb(0xb0aca0), s: 1.5, caps: 'none' });
  A.cyl(d.x, 14.55, d.z, 0.08, 0.05, 0.6, 6, { ...thin, caps: 'top' });
  // balcony ring + railing posts, ladder
  A.cyl(d.x, 9.0, d.z, 2.85, 2.85, 0.06, 18, { ...thin, caps: 'top' });
  for (let i = 0; i < 16; i++) { const a = (i / 16) * 6.28; D.cyl(d.x + Math.cos(a) * 2.82, 9.06, d.z + Math.sin(a) * 2.82, 0.02, 0.02, 1.0, 4, { ...thin, caps: 'none' }); }
  D.cyl(d.x, 10.0, d.z, 2.84, 2.84, 0.04, 18, { ...thin, caps: 'none' });
  const lx = d.x + 2.2 + 0.32, lz = d.z - 2.2;
  for (const o of [-0.22, 0.22]) D.tube([[lx, y, lz + o], [lx, 9.0, lz + o]], 0.025, 4, thin);
  for (let yy = y + 0.4; yy < 9; yy += 0.35) D.tube([[lx, yy, lz - 0.22], [lx, yy, lz + 0.22]], 0.015, 3, thin);
  // stencil around the tank (curved strips in the decal layer)
  const dec = c.decal.at(d.x, d.z), r = decUV(DEC.stencil), n = 8, a0 = 0.5, a1 = 1.6;
  for (let i = 0; i < n; i++) {
    const t0 = i / n, t1 = (i + 1) / n, A0 = a0 + (a1 - a0) * t0, A1 = a0 + (a1 - a0) * t1, R = 2.565;
    const p = (a: number, yy: number): V3 => [d.x + Math.cos(a) * R, yy, d.z + Math.sin(a) * R];
    const u0 = r[2] - (r[2] - r[0]) * t0, u1 = r[2] - (r[2] - r[0]) * t1;
    dec.quad(p(A0, 10.9), p(A1, 10.9), p(A1, 12.5), p(A0, 12.5), [[u0, r[1]], [u1, r[1]], [u1, r[3]], [u0, r[3]]], rgb(0xffffff, 0.9), 0);
  }
}
function drawSilo(c: BuildCtx, d: Deco) {
  const A = c.main.at(d.x, d.z), D = c.detail.at(d.x, d.z), y = c.T(d.x, d.z), R = 2.6;
  const body: FO = { l: L.corrugated, c: rgb(0xd0d0c8), s: 1.6, ao: 1.2, aoK: 0.62 };
  A.cyl(d.x, y - 0.1, d.z, R, R, 12.1, 22, { ...body, caps: 'none' });
  for (let yy = 2.4; yy < 12; yy += 2.4) D.cyl(d.x, y + yy, d.z, R + 0.025, R + 0.025, 0.07, 22, { l: L.steel, c: rgb(0x9a9a92), s: 1, caps: 'none' });
  A.cyl(d.x, y + 12, d.z, R + 0.12, 0.45, 1.5, 22, { l: L.corrugated, c: rgb(0xc0c0b8), s: 1.4, caps: 'none' });
  A.cyl(d.x, y + 13.45, d.z, 0.5, 0.3, 0.45, 10, { l: L.steel, c: rgb(0x8a8a84), s: 1, caps: 'top' });
  A.cyl(d.x, y - 0.05, d.z, R + 0.12, R + 0.12, 0.17, 22, { l: L.concrete, c: rgb(0xb8b2a6), s: 2, caps: 'top' });
  const lx = d.x + R + 0.06;
  for (const o of [-0.2, 0.2]) D.tube([[lx + 0.04, y + 0.6, d.z + o], [lx + 0.04, y + 12.2, d.z + o]], 0.02, 3, { l: L.steel, c: rgb(0x6a6a64), s: 1 });
  for (let yy = y + 0.9; yy < y + 12; yy += 0.4) D.tube([[lx + 0.04, yy, d.z - 0.2], [lx + 0.04, yy, d.z + 0.2]], 0.012, 3, { l: L.steel, c: rgb(0x6a6a64), s: 1 });
  // rust streaks (decal strips on the shell)
  const dec = c.decal.at(d.x, d.z), st = decUV(DEC.streak);
  for (let i = 0; i < 6; i++) {
    const a = H(d.x, d.z, i) * 6.28, aw = 0.35, yy = y + 2 + H(d.x, i, 2) * 8, p = (aa: number, yv: number): V3 => [d.x + Math.cos(aa) * (R + 0.012), yv, d.z + Math.sin(aa) * (R + 0.012)];
    dec.quad(p(a + aw, yy - 2), p(a - aw, yy - 2), p(a - aw, yy), p(a + aw, yy), [[st[0], st[1]], [st[2], st[1]], [st[2], st[3]], [st[0], st[3]]], rgb(0xffffff), 0);
  }
}
function drawRadioTower(c: BuildCtx, d: Deco) {
  const A = c.main.at(d.x, d.z), D = c.detail.at(d.x, d.z), y = d.y, Ht = 18, b0 = 0.82, b1 = 0.3;
  const red: FO = { l: L.steel, c: rgb(0xb83a2a), s: 1 }, white: FO = { l: L.steel, c: rgb(0xe8e4dc), s: 1 };
  const corner = (k: number, t: number): V3 => { const hw = b0 + (b1 - b0) * t, sx = k === 0 || k === 3 ? -1 : 1, sz = k < 2 ? -1 : 1; return [d.x + sx * hw, y + t * Ht - (t === 0 ? 0.3 : 0), d.z + sz * hw]; };
  const nSec = 9;
  for (let k = 0; k < 4; k++) for (let s = 0; s < nSec; s++) {
    const fo = Math.floor(s / 3) % 2 ? white : red;
    A.tube([corner(k, s / nSec), corner(k, (s + 1) / nSec)], 0.055 - s * 0.003, 5, fo);
  }
  for (let s = 0; s < nSec; s++) for (let k = 0; k < 4; k++) {
    const t0 = s / nSec, t1 = (s + 1) / nSec, fo = Math.floor(s / 3) % 2 ? white : red, k2 = (k + 1) % 4;
    D.tube([corner(k, t1), corner(k2, t1)], 0.025, 3, fo);
    D.tube([corner(k, t0), corner(k2, t1)], 0.02, 3, fo);
    D.tube([corner(k2, t0), corner(k, t1)], 0.02, 3, fo);
  }
  // platform, mast, antennas
  const tp = 12 / Ht, hp = b0 + (b1 - b0) * tp;
  A.box(d.x - hp, y + 12, d.z - hp, d.x + hp, y + 12.06, d.z + hp, { l: L.grating, c: rgb(0x9a9a94), s: 1 });
  A.cyl(d.x, y + Ht - 0.2, d.z, 0.05, 0.03, 3.0, 5, { ...white, caps: 'top' });
  for (const [k, yy] of [[0, 14.5], [2, 15.6]] as const) {
    const p = corner(k, yy / Ht), ox = p[0] - d.x, oz = p[2] - d.z, l = Math.hypot(ox, oz), ux = ox / l, uz = oz / l;
    D.push(at(p[0] + ux * 0.15, p[1], p[2] + uz * 0.15, Math.atan2(ux, uz)));
    D.push(rx90()); D.cyl(0, 0, 0, 0.42, 0.42, 0.12, 12, { l: L.steel, c: rgb(0xd8d6d0), s: 1, caps: 'top' }); D.pop();
    D.pop();
  }
  for (let k = 1; k < 4; k += 2) { const p = corner(k, 16.5 / Ht); D.box(p[0] - 0.08, p[1] - 0.6, p[2] - 0.08, p[0] + 0.08, p[1] + 0.6, p[2] + 0.08, white); }
  c.lights.push([d.x, y + Ht + 2.85, d.z]);
  // guy wires to three anchors
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5, ax = d.x + Math.cos(a) * 13, az = d.z + Math.sin(a) * 13, ay = c.T(ax, az);
    if (c.probe.solidAt(ax, ay + 0.2, az)) continue;
    const p = corner(i % 4, 15 / Ht);
    D.tube([[ax, ay + 0.15, az], p], 0.012, 3, { l: L.steel, c: rgb(0x3a3a3a), s: 1 });
    A.box(ax - 0.3, ay - 0.2, az - 0.3, ax + 0.3, ay + 0.15, az + 0.3, { l: L.concrete, c: rgb(0xb0aa9e), s: 1 });
  }
}
function drawShed(c: BuildCtx, d: Deco) {
  const b = findBox(c, d.x, d.y, d.z, 'shed');
  if (!b) return;
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, A = c.main.at(d.x, d.z), D = c.detail.at(d.x, d.z);
  A.box(x0, y0, z0, x1, y1 - 0.18, z1, { l: L.plaster2, c: rgb(0xd4ccbc), s: 3, ao: 0.9, aoK: 0.55 });
  A.box(x0 - 0.1, y1 - 0.18, z0 - 0.1, x1 + 0.1, y1, z1 + 0.1, { l: L.concrete, c: rgb(0xbcb6aa), s: 2 });
  const gy = c.T(x0, (z0 + z1) / 2), door: FO = { l: L.misc, m: 'r', r: miscUV(MISC.doorMetal), c: rgb(0xb8b4aa) };
  D.box(x0 - 0.03, gy, (z0 + z1) / 2 - 0.5, x0, gy + 2.05, (z0 + z1) / 2 + 0.5, { all: { l: L.steel, c: rgb(0x5a5c5c), s: 1 }, nx: door, px: null });
  D.box(x1, y1 - 1.2, z0 + 0.8, x1 + 0.02, y1 - 0.6, z0 + 1.5, { all: { l: L.steel, c: rgb(0x8a8c88), s: 1 }, px: { l: L.misc, m: 'r', r: miscUV(MISC.louver), c: rgb(0xd0ccc0) }, nx: null });
  // cable tray to the tower
  const tx = d.x - 3.5 + 0.35;
  D.box(tx, y1 - 0.42, (z0 + z1) / 2 - 0.12, x0, y1 - 0.36, (z0 + z1) / 2 + 0.12, { l: L.grating, c: rgb(0x8a8a84), s: 1 });
}

/** draw every model deco */
export function drawProps(c: BuildCtx) {
  for (const d of c.def.deco) {
    switch (d.k) {
      case 'car': drawCar(c, d, false); break;
      case 'wreck': drawCar(c, d, true); break;
      case 'barrel': drawBarrel(c, d); break;
      case 'rock': drawRock(c, d); break;
      case 'tree': drawTree(c, d); break;
      case 'streetlamp': drawStreetLamp(c, d); break;
      case 'statue': drawStatue(c, d); break;
      case 'watertower': drawWaterTower(c, d); break;
      case 'silo': drawSilo(c, d); break;
      case 'radiotower': drawRadioTower(c, d); break;
      case 'shed': drawShed(c, d); break;
    }
  }
  drawPowerLines(c);
}
