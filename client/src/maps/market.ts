// Old-market details (data driven from the deco list, drawn into the shared bins so they add no draw
// calls): market stalls with striped canopies and produce baskets, sagging shade cloths, stone arches
// over openings, domes, minarets, battlements along the city wall, flatbed trucks (custom collision
// boxes) and stone fountain basins (box mat 'fountain').
import * as THREE from 'three';
import type { Box, Deco } from '../../../shared/maps/types';
import { type BuildCtx, dirOf, H } from './ctx';
import { Acc, at, mixc, mulc, rgb, type FO, type RGB, type V3 } from './geo';
import { L, MISC, S, miscUV } from './tex';
import { wheel } from './props';

const CANOPY = [[0xb8452e, 0xeadfca], [0x2f6a4a, 0xeadfca], [0x2f5a8a, 0xeadfca], [0xc9a032, 0x7a3a22], [0x7a2a4a, 0xe6d6b0]];
const PRODUCE = [0xc0582a, 0xd8a03a, 0x8a2a1a, 0x6a8a2a, 0xe2cf9a, 0x8a4a2a, 0xb8862a, 0x5a3a22];

/** double-sided quad (front colour c, back slightly darker) */
function quad2(A: Acc, p: V3[], uv: [number, number][], c: RGB, l: number) {
  A.quad(p[0], p[1], p[2], p[3], uv, c, l);
  A.quad(p[3], p[2], p[1], p[0], [uv[3], uv[2], uv[1], uv[0]], mulc(c, 0.82), l);
}

// ------------------------------------------------------------------ stalls
function drawStall(c: BuildCtx, d: Deco) {
  const [fx, fz] = dirOf(d.r ?? 0, 0, -1), yaw = Math.atan2(fx, fz), w = d.w ?? 2.6, dd = d.d ?? 0.9, top = d.y + 0.95;
  const A = c.main.at(d.x, d.z), D = c.detail.at(d.x, d.z), seed = Math.round(d.x * 13 + d.z * 7);
  A.push(at(d.x, d.y, d.z, yaw)); D.push(at(d.x, d.y, d.z, yaw));
  // produce baskets in a row along the counter (local +z = front, toward the customers)
  const n = Math.max(1, Math.floor((w - 0.2) / 0.5)), sp = (w - 0.2) / n, wick: FO = { l: L.planks, c: rgb(0x9a7a4a), s: 0.6 };
  for (let i = 0; i < n; i++) {
    if (H(seed, i, 3) < 0.18) continue;
    const bx = -w / 2 + 0.1 + sp * (i + 0.5), bz = (H(seed, i, 4) - 0.5) * Math.max(0, dd - 0.5), r = Math.min(0.2, sp * 0.42);
    const col = rgb(PRODUCE[Math.floor(H(seed, i, 5) * PRODUCE.length)]);
    D.cyl(bx, 0.95, bz, r * 0.85, r, 0.12, 8, { ...wick, caps: 'none' });
    D.cyl(bx, 1.07, bz, r * 0.98, r * 0.35, 0.09, 8, { l: L.sand, c: col, s: 0.5, caps: 'top' });
  }
  if (d.v !== 0) {
    // four poles from the counter corners, striped canopy sloping to the front, valance
    const pole: FO = { l: L.woodfloor, c: rgb(0x6a4c32), s: 1 }, xe = w / 2 - 0.05, zb = -dd / 2 + 0.05, zf = dd / 2 - 0.05;
    const yb = 2.5 - top, yf = 2.2 - top, over = 0.75;
    for (const sx of [-1, 1]) {
      A.cyl(sx * xe, 0.95, zb, 0.035, 0.035, yb + top - 0.95, 5, { ...pole, caps: 'top' });
      A.cyl(sx * xe, 0.95, zf, 0.035, 0.035, yf + top - 0.95 + (over * (yb - yf)) / (dd + over), 5, { ...pole, caps: 'top' });
    }
    const pal = d.c !== undefined ? [d.c, 0xeadfca] : CANOPY[Math.floor(H(seed, 1, 9) * CANOPY.length)];
    const ns = Math.max(3, Math.round((w + 0.3) / 0.42)), sw = (w + 0.3) / ns, z0 = -dd / 2 - 0.08, z1 = dd / 2 + over;
    const y0 = yb + top, y1 = yf + top;
    for (let i = 0; i < ns; i++) {
      const xa = -w / 2 - 0.15 + i * sw, xb = xa + sw, col = rgb(pal[i % 2], 0.96), sag = 0.05;
      const mid = (z0 + z1) / 2, ym = (y0 + y1) / 2 - sag;
      const uv: [number, number][] = [[0, 0], [sw / 1.2, 0], [sw / 1.2, 0.8], [0, 0.8]];
      quad2(A, [[xa, y0, z0], [xb, y0, z0], [xb, ym, mid], [xa, ym, mid]], uv, col, L.fabric);
      quad2(A, [[xa, ym, mid], [xb, ym, mid], [xb, y1, z1], [xa, y1, z1]], uv, col, L.fabric);
      quad2(D, [[xa, y1, z1], [xb, y1, z1], [xb, y1 - 0.2, z1 + 0.01], [xa, y1 - 0.2, z1 + 0.01]], uv, mulc(col, 0.95), L.fabric);
    }
  }
  A.pop(); D.pop();
}

// ------------------------------------------------------------------ shade cloths
function drawCloth(c: BuildCtx, d: Deco) {
  const [x1, z1] = (d.t ?? '').split(',').map(Number);
  if (!Number.isFinite(x1) || !Number.isFinite(z1)) return;
  const x0 = d.x, z0 = d.z, len = Math.hypot(x1 - x0, z1 - z0); if (len < 0.5) return;
  const ux = (x1 - x0) / len, uz = (z1 - z0) / len, px = -uz, pz = ux, hw = (d.w ?? 1.6) / 2;
  const sag = Math.min(1.0, 0.045 * len + 0.12), n = Math.max(3, Math.ceil(len / 1.4)), y = d.y;
  const col = rgb(d.c ?? 0xdccba4, 0.97), A = c.main.at((x0 + x1) / 2, (z0 + z1) / 2), rope: FO = { l: L.steel, c: rgb(0x4a3e30), s: 1 };
  const P = (t: number, s: number): V3 => {
    const ripple = Math.sin(t * Math.PI * 3 + s * 2) * 0.03;
    return [x0 + ux * len * t + px * s * hw, y - sag * 4 * t * (1 - t) - Math.abs(s) * 0.04 + ripple, z0 + uz * len * t + pz * s * hw];
  };
  for (let i = 0; i < n; i++) {
    const ta = i / n, tb = (i + 1) / n, k = 0.92 + 0.08 * Math.sin(i * 1.7);
    const uv: [number, number][] = [[(ta * len) / 1.2, 0], [(tb * len) / 1.2, 0], [(tb * len) / 1.2, (2 * hw) / 1.2], [(ta * len) / 1.2, (2 * hw) / 1.2]];
    quad2(A, [P(ta, -1), P(tb, -1), P(tb, 1), P(ta, 1)], uv, mulc(col, k), L.fabric);
  }
  // ropes at both ends to the wall anchors
  for (const t of [0, 1]) for (const s of [-1, 1]) { const p = P(t, s); A.tube([[p[0], p[1], p[2]], [p[0] - ux * (t ? -0.15 : 0.15), p[1] + 0.12, p[2] - uz * (t ? -0.15 : 0.15)]], 0.012, 3, rope); }
}

// ------------------------------------------------------------------ arches
function drawArch(c: BuildCtx, d: Deco) {
  const w = d.w ?? 2.4, h = d.h ?? 0.8, t = d.d ?? 0.4, a = w / 2, b = h, n = 12;
  const yaw = (d.r ?? 0) % 2 === 0 ? 0 : Math.PI / 2;
  // stone colour from the wall around the opening
  let col = 0xd8c8a8;
  c.probe.each(d.x - a - 0.6, d.z - a - 0.6, d.x + a + 0.6, d.z + a + 0.6, (o) => { if ((o.mat === 'stone' || o.mat === 'plaster') && o.color !== undefined && o.max[1] > d.y + h) { col = o.color; return true; } });
  const A = c.main.at(d.x, d.z), D = c.detail.at(d.x, d.z);
  const stone: FO = { l: L.stone, c: rgb(col, 1.08), s: 1.6 }, band: FO = { l: L.stone, c: mixc(rgb(col, 1.1), [0.98, 0.95, 0.9], 0.35), s: 1.2 };
  const arc = (ra: number, rb: number, i: number): [number, number] => { const th = (i / n) * Math.PI; return [ra * Math.cos(th), rb * Math.sin(th)]; };
  A.push(at(d.x, d.y, d.z, yaw)); D.push(at(d.x, d.y, d.z, yaw));
  // spandrel infill: rectangle top corners minus the elliptical intrados, extruded through the wall
  const prof: [number, number][] = [[-a, 0], [-a, h], [a, h], [a, 0]];
  for (let i = 1; i < n; i++) prof.push(arc(a, b, i));
  A.prism(prof, -t / 2 + 0.005, t / 2 - 0.005, { ...stone, capFO: stone });
  // voussoir band on both faces (clipped to the infill), keystone
  const e = 0.17, cl = (p: [number, number]): [number, number] => [Math.max(-a, Math.min(a, p[0])), Math.min(h, p[1])];
  const ring: [number, number][] = [];
  for (let i = 0; i <= n; i++) ring.push(cl(arc(a + e, b + e, i)));
  for (let i = n; i >= 0; i--) ring.push(arc(a, b, i));
  for (const s of [1, -1]) D.prism(ring, s > 0 ? t / 2 - 0.005 : -t / 2 - 0.02, s > 0 ? t / 2 + 0.02 : -t / 2 + 0.005, { ...band, capFO: band });
  D.box(-0.13, b - 0.02, -t / 2 - 0.03, 0.13, Math.min(h + 0.16, b + 0.24), t / 2 + 0.03, band);
  A.pop(); D.pop();
}

// ------------------------------------------------------------------ domes, minarets, battlements
function hemi(A: Acc, x: number, y: number, z: number, R: number, o: FO, seg = 16) {
  const g = new THREE.SphereGeometry(R, seg, Math.max(4, seg / 2 - 1), 0, Math.PI * 2, 0, Math.PI / 2);
  g.translate(x, y, z); A.geo(g, o); g.dispose();
}
function drawDome(c: BuildCtx, d: Deco) {
  const R = (d.w ?? 4) / 2, A = c.main.at(d.x, d.z), col = rgb(d.c ?? 0xc8b490);
  const drum: FO = { l: L.plaster2, c: rgb(0xe2d6bc), s: 3 }, seg = R > 2 ? 18 : 12;
  A.cyl(d.x, d.y - 0.05, d.z, R * 1.02, R * 1.02, R * 0.32 + 0.05, seg, { ...drum, caps: 'none' });
  A.cyl(d.x, d.y + R * 0.32, d.z, R * 1.08, R * 1.08, 0.12, seg, { l: L.stone, c: rgb(0xd8ccb4), s: 1.5, caps: 'both' });
  hemi(A, d.x, d.y + R * 0.32 + 0.1, d.z, R, { l: d.c === 0x5f8f8a ? L.tile : L.plaster, c: col, s: 1.6 }, seg);
  A.cyl(d.x, d.y + R * 1.42, d.z, 0.07, 0.04, Math.max(0.5, R * 0.3), 6, { l: L.steel, c: rgb(0xb89a4a), s: 1, caps: 'top' });
  if (R > 1.6) for (let i = 0; i < 8; i++) { // small windows around the drum
    const th = (i / 8) * Math.PI * 2, wx = d.x + Math.cos(th) * (R * 1.025), wz = d.z + Math.sin(th) * (R * 1.025);
    A.push(at(wx, d.y + R * 0.06, wz, -th + Math.PI / 2));
    A.box(-0.16, 0, -0.01, 0.16, R * 0.2, 0.02, { l: L.misc, m: 'r', r: miscUV(MISC.glass), c: rgb(0x403a34) });
    A.pop();
  }
}
function drawMinaret(c: BuildCtx, d: Deco) {
  const h = d.h ?? 16, w = d.w ?? 2.6, A = c.main.at(d.x, d.z), D = c.detail.at(d.x, d.z), y = d.y;
  const wall: FO = { l: L.plaster2, c: rgb(0xe8dcc4), s: 3, ao: 1.2, aoK: 0.7 }, stone: FO = { l: L.stone, c: rgb(0xd6c8ac), s: 1.6 };
  const hb = h * 0.34, hs = h * 0.74, hu = h * 0.9;
  A.box(d.x - w / 2, y - 0.3, d.z - w / 2, d.x + w / 2, y + hb, d.z + w / 2, wall);
  A.box(d.x - w / 2 - 0.06, y + hb, d.z - w / 2 - 0.06, d.x + w / 2 + 0.06, y + hb + 0.22, d.z + w / 2 + 0.06, stone);
  const r1 = w * 0.45, r2 = w * 0.3;
  A.cyl(d.x, y + hb + 0.22, d.z, r1, r1 * 0.92, hs - hb - 0.22, 8, { ...wall, ao: 0, caps: 'none', a0: Math.PI / 8 });
  // balcony: corbel, floor ring, parapet
  A.cyl(d.x, y + hs - 0.45, d.z, r1 * 0.92, w * 0.66, 0.45, 8, { ...stone, caps: 'none', a0: Math.PI / 8 });
  A.cyl(d.x, y + hs, d.z, w * 0.66, w * 0.66, 0.14, 8, { ...stone, caps: 'both', a0: Math.PI / 8 });
  D.cyl(d.x, y + hs + 0.14, d.z, w * 0.64, w * 0.64, 0.8, 8, { ...wall, ao: 0, caps: 'none', a0: Math.PI / 8 });
  A.cyl(d.x, y + hs + 0.14, d.z, r2, r2, hu - hs - 0.14, 8, { ...wall, ao: 0, caps: 'none', a0: Math.PI / 8 });
  for (let i = 0; i < 4; i++) { // dark openings on the upper shaft
    const th = (i / 4) * Math.PI * 2 + Math.PI / 8;
    D.push(at(d.x + Math.cos(th) * r2 * 0.93, y + hs + 1.0, d.z + Math.sin(th) * r2 * 0.93, -th + Math.PI / 2));
    D.box(-0.17, 0, -0.01, 0.17, 0.9, 0.04, { l: L.concrete, c: rgb(0x2e2a26), s: 1 });
    D.pop();
  }
  A.cyl(d.x, y + hu, d.z, r2 * 1.25, r2 * 1.25, 0.16, 8, { ...stone, caps: 'bottom', a0: Math.PI / 8 });
  A.cyl(d.x, y + hu + 0.16, d.z, r2 * 1.2, 0.03, h - hu + 0.6, 8, { l: L.tile, c: rgb(0x5f8f8a), s: 1.2, caps: 'none', a0: Math.PI / 8 });
  A.cyl(d.x, y + h + 0.7, d.z, 0.05, 0.03, 0.9, 5, { l: L.steel, c: rgb(0xb89a4a), s: 1, caps: 'top' });
}
function drawMerlons(c: BuildCtx, d: Deco) {
  const w = d.w ?? 90, t = d.d ?? 1, y = d.y, hw = w / 2, mt = t * 0.5;
  let col = 0xd3bf9b;
  c.probe.each(d.x + hw - t, d.z - 1, d.x + hw, d.z + 1, (o) => { if (o.mat === 'stone' && o.color !== undefined) { col = o.color; return true; } });
  const st: FO = { l: L.stone, c: rgb(col, 1.1), s: 1.6 }, cap: FO = { l: L.stone, c: rgb(col, 0.98), s: 1.6 };
  const step = 1.9, mw = 1.0;
  for (const side of [0, 1, 2, 3]) {
    // local: along u in [-hw, hw], outer face at v = hw (toward the outside)
    const P = (u: number, v: number): [number, number] => (side === 0 ? [d.x + u, d.z - v] : side === 1 ? [d.x + v, d.z + u] : side === 2 ? [d.x - u, d.z + v] : [d.x - v, d.z - u]);
    const box = (A: Acc, u0: number, u1: number, v0: number, v1: number, y0: number, y1: number, o: FO) => {
      const [ax, az] = P(u0, v0), [bx, bz] = P(u1, v1);
      A.box(Math.min(ax, bx), y0, Math.min(az, bz), Math.max(ax, bx), y1, Math.max(az, bz), o);
    };
    // parapet base along the outer half, then merlons on it
    for (let u = -hw; u < hw - 0.01; u += 20) { const u1 = Math.min(hw, u + 20), [mx, mz] = P((u + u1) / 2, hw); box(c.main.at(mx, mz), u, u1, hw - mt, hw, y, y + 0.35, cap); }
    for (let u = -hw + 0.6; u + mw <= hw - 0.4; u += step) { const [mx, mz] = P(u, hw); box(c.main.at(mx, mz), u, u + mw, hw - mt + 0.04, hw, y + 0.35, y + 1.15, st); }
  }
}

// ------------------------------------------------------------------ trucks
function drawTruck(c: BuildCtx, d: Deco) {
  const r = d.r ?? 0, [ux, uz] = dirOf(r, 1, 0), yaw = Math.atan2(-uz, ux), L2 = (d.w ?? 9.2) / 2, W2 = (d.d ?? 2.5) / 2, cabL = 2.3;
  const A = c.main.at(d.x, d.z), D = c.detail.at(d.x, d.z), y = d.y;
  const body = rgb(d.c ?? 0x2f5f8a), paint: FO = { l: L.steel, c: mulc(mixc(body, rgb(0x9a8a70), 0.18), 1.05), s: 1.4 };
  const dark: FO = { l: L.steel, c: rgb(0x2a2a2a), s: 1 }, steel: FO = { l: L.steel, c: rgb(0x8a8c88), s: 1 };
  A.push(at(d.x, y, d.z, yaw)); D.push(at(d.x, y, d.z, yaw));
  const R = 0.5, wz = W2 - 0.2;
  for (const wx of [L2 - 1.1, -L2 + 1.2, -L2 + 2.35]) for (const s of [-1, 1]) wheel(A, wx, s * wz, R, 0.34, 1, false);
  // chassis rails, bed deck with side rails, mudguards, fuel tank, rear lights
  const xc = L2 - cabL;
  A.box(-L2 + 0.15, 0.5, -0.6, xc + 0.5, 0.82, 0.6, dark);
  A.box(-L2, 0.95, -W2, xc - 0.06, 1.22, W2, { all: { l: L.steel, c: rgb(0x4a4c4a), s: 1 }, py: { l: L.planks, c: rgb(0x8a7458), s: 1.5 } });
  D.box(-L2, 0.82, -W2, xc - 0.06, 0.95, W2, { l: L.steel, c: mulc(body, 0.7), s: 1 });
  for (const s of [-1, 1]) {
    D.box(-L2 + 0.6, 1.05, s > 0 ? W2 - 0.4 : -W2, -L2 + 2.95, 1.13, s > 0 ? W2 : -W2 + 0.4, dark);
    D.box(-L2 + 0.02, 0.6, s * (W2 - 0.35) - 0.12, -L2 + 0.08, 0.78, s * (W2 - 0.35) + 0.12, { l: L.steel, c: rgb(0x9a2a1a), s: 1 });
  }
  D.box(xc - 1.5, 0.45, W2 - 0.62, xc - 0.2, 0.9, W2 - 0.08, steel); // fuel tank
  // cab: lower body + bonnet, upper cabin with windows, grille, bumper, mirrors, exhaust
  A.box(xc, 0.55, -W2 + 0.02, L2 - 0.06, 1.55, W2 - 0.02, paint);
  A.box(xc + 0.06, 1.55, -W2 + 0.07, L2 - 0.42, 2.82, W2 - 0.07, { ...paint, c: mulc(paint.c, 0.97) });
  A.box(xc + 0.02, 2.82, -W2 + 0.04, L2 - 0.38, 2.9, W2 - 0.04, { l: L.steel, c: mulc(paint.c, 0.8), s: 1 });
  const g = miscUV(MISC.glass), GL: [number, number][] = [[g[0], g[1]], [g[2], g[1]], [g[2], g[3]], [g[0], g[3]]], gc = rgb(0xb8c4c8, 0.95), xf = L2 - 0.42 + 0.006;
  A.quad([xf, 1.72, W2 - 0.17], [xf, 1.72, -W2 + 0.17], [xf, 2.66, -W2 + 0.17], [xf, 2.66, W2 - 0.17], GL, gc, L.misc);
  for (const s of [1, -1]) {
    const z = s * (W2 - 0.07 + 0.006), xa = L2 - 1.45, xb = L2 - 0.55;
    const q: V3[] = [[xa, 1.78, z], [xb, 1.78, z], [xb, 2.62, z], [xa, 2.62, z]];
    s > 0 ? A.quad(q[0], q[1], q[2], q[3], GL, gc, L.misc) : A.quad(q[1], q[0], q[3], q[2], GL, gc, L.misc);
    D.box(L2 - 0.5, 1.9, s > 0 ? W2 - 0.02 : -W2 - 0.12, L2 - 0.42, 2.5, s > 0 ? W2 + 0.12 : -W2 + 0.02, dark); // mirror arm
    D.box(xc + 0.5, 0.7, s > 0 ? W2 - 0.02 : -W2 - 0.005, xc + 0.52, 1.5, s > 0 ? W2 + 0.005 : -W2 + 0.02, { l: L.steel, c: mulc(paint.c, 0.55), s: 1 }); // door seam
  }
  const fr = miscUV(MISC.carFront);
  A.quad([L2 - 0.055, 0.8, W2 - 0.08], [L2 - 0.055, 0.8, -W2 + 0.08], [L2 - 0.055, 1.42, -W2 + 0.08], [L2 - 0.055, 1.42, W2 - 0.08], [[fr[0], fr[1] + 0.15 * (fr[3] - fr[1])], [fr[2], fr[1] + 0.15 * (fr[3] - fr[1])], [fr[2], fr[1] + 0.85 * (fr[3] - fr[1])], [fr[0], fr[1] + 0.85 * (fr[3] - fr[1])]], rgb(0xffffff, 0.9), L.misc);
  A.box(L2 - 0.2, 0.42, -W2 + 0.02, L2, 0.66, W2 - 0.02, steel);
  D.cyl(xc - 0.12, 1.22, -W2 + 0.3, 0.07, 0.07, 2.4, 6, { ...steel, caps: 'top' });
  A.pop(); D.pop();
}

// ------------------------------------------------------------------ fountain basin (box mat 'fountain')
export function drawFountain(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, k = Math.min(0.28, (x1 - x0) / 5, (z1 - z0) / 5);
  const st: FO = { l: L.stone, c: rgb(b.color ?? 0xd8ccb0, 1.05), s: 1.4, ao: 0.3, aoK: 0.65 }, cap: FO = { l: L.stone, c: rgb(0xe4dac6), s: 1.4 };
  A.box(x0, y0, z0, x1, y1 - 0.08, z0 + k, { ...st }); A.box(x0, y0, z1 - k, x1, y1 - 0.08, z1, { ...st });
  A.box(x0, y0, z0 + k, x0 + k, y1 - 0.08, z1 - k, { ...st }); A.box(x1 - k, y0, z0 + k, x1, y1 - 0.08, z1 - k, { ...st });
  for (const [a0, a1, c0, c1] of [[x0, x1, z0, z0 + k], [x0, x1, z1 - k, z1], [x0, x0 + k, z0 + k, z1 - k], [x1 - k, x1, z0 + k, z1 - k]]) A.box(a0, y1 - 0.08, c0, a1, y1, c1, cap);
  // basin floor and water surface
  A.box(x0 + k, y0, z0 + k, x1 - k, y0 + 0.12, z1 - k, { l: L.tile, c: rgb(0x5f8a86, 0.8), s: 1 });
  const g = miscUV(MISC.glass), wy = y1 - 0.2, F = c.flat.at((x0 + x1) / 2, (z0 + z1) / 2);
  F.quad([x0 + k, wy, z1 - k], [x1 - k, wy, z1 - k], [x1 - k, wy, z0 + k], [x0 + k, wy, z0 + k], [[g[0], g[1]], [g[2], g[1]], [g[2], g[3]], [g[0], g[3]]], rgb(0x9cc8c4, 1.1), L.misc);
  void S;
}

/** draw every market deco */
export function drawMarket(c: BuildCtx) {
  for (const d of c.def.deco) {
    switch (d.k) {
      case 'stall': drawStall(c, d); break;
      case 'cloth': drawCloth(c, d); break;
      case 'arch': drawArch(c, d); break;
      case 'dome': drawDome(c, d); break;
      case 'minaret': drawMinaret(c, d); break;
      case 'merlons': drawMerlons(c, d); break;
      case 'truck': drawTruck(c, d); break;
    }
  }
}
