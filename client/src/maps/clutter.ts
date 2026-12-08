// Small deterministic clutter that sells abandonment: sand drifts against walls, rubble, dry grass and
// tumbleweeds, wadi stones, pallets, loose tyres, bottles and cans on floors, graffiti, posters, rust
// streaks and bullet holes on walls. Density scales with the quality preset; nothing large enough to
// look solid is placed where players walk without a collision box.
import * as THREE from 'three';
import type { Box } from '../../../shared/maps/types';
import { type BuildCtx, free, nearOpening } from './ctx';
import { Acc, at, mulc, rgb, type FO, type RGB } from './geo';
import { rng } from './kit';
import { DEC, FOL, L, MISC, decUV, miscUV } from './tex';
import { decalQuadV } from './decals';
import { pebble } from './props';
import { tire } from './build-boxes';
import type { Ground } from './terrain';

type R = () => number;
const rz90 = () => new THREE.Matrix4().makeRotationZ(Math.PI / 2);
const WALLS = new Set(['plaster', 'metal', 'wood', 'stone']);

function onRoad(c: BuildCtx, x: number, z: number, pad = 0.5) {
  if (c.paved && (c.paved(x, z) || c.paved(x - pad, z) || c.paved(x + pad, z) || c.paved(x, z - pad) || c.paved(x, z + pad))) return true;
  for (const [x0, z0, x1, z1, k] of c.def.roads) {
    if (k === 'dirt') continue;
    if (x > Math.min(x0, x1) - pad && x < Math.max(x0, x1) + pad && z > Math.min(z0, z1) - pad && z < Math.max(z0, z1) + pad) return true;
  }
  return false;
}
/** exterior faces of ground-level walls: [box, outward normal x, z] */
function exteriorFaces(c: BuildCtx, minLen = 1.5): [Box, number, number][] {
  const out: [Box, number, number][] = [];
  for (const b of c.def.boxes) {
    if (!WALLS.has(b.mat) || b.custom) continue;
    const lx = b.max[0] - b.min[0], lz = b.max[2] - b.min[2], alongX = lx >= lz;
    if (Math.max(lx, lz) < minLen || Math.min(lx, lz) > 0.45) continue;
    const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2, y = b.min[1] + 0.5;
    for (const s of [-1, 1]) {
      const nx = alongX ? 0 : s, nz = alongX ? s : 0;
      const px = cx + nx * (lx / 2 + 0.4), pz = cz + nz * (lz / 2 + 0.4);
      if (c.probe.roofAbove(px, y, pz)) continue;
      out.push([b, nx, nz]);
    }
  }
  return out;
}
function pick<T>(r: R, a: T[]): T { return a[Math.floor(r() * a.length) % a.length]; }

// sand drift: smooth mound against a wall (heightfield patch in the wall's frame)
function drift(A: Acc, x: number, y: number, z: number, nx: number, nz: number, len: number, dep: number, h: number, col: RGB) {
  const tx = -nz, tz = nx, nu = 6, nv = 3, base = A.nv;
  A.layer = L.sand;
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const u = i / nu, v = j / nv, f = Math.sin(u * Math.PI) ** 0.8, gh = (1 - v) ** 1.6, yy = y - 0.04 + h * f * gh;
    const px = x + tx * (u - 0.5) * len + nx * v * dep, pz = z + tz * (u - 0.5) * len + nz * v * dep;
    const dydv = (h * f * 1.6 * (1 - v) ** 0.6) / dep, dydu = (h * gh * Math.PI * Math.cos(u * Math.PI) * 0.8) / len;
    let ny = 1, ex = nx * dydv - tx * dydu, ez = nz * dydv - tz * dydu; const l = Math.hypot(ex, ny, ez); ex /= l; ny /= l; ez /= l;
    A.v(px, yy, pz, ex, ny, ez, px / 6, -pz / 6, mulc(col, 0.95 + 0.05 * f));
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = base + j * (nu + 1) + i, b = a + 1, cc = a + nu + 2, d = a + nu + 1;
    // winding depends on the frame handedness: make the normal point up
    const flip = tx * nz - tz * nx > 0;
    if (flip) A.q(a, b, cc, d); else A.q(a, d, cc, b);
  }
}
function sandDrifts(c: BuildCtx, g: Ground, r: R, n: number, faces: [Box, number, number][]) {
  const col: RGB = [0.98, 0.94, 0.87];
  for (let i = 0, tries = 0; i < n && tries < n * 6; tries++) {
    const [b, nx, nz] = pick(r, faces);
    if (b.min[1] > g.h((b.min[0] + b.max[0]) / 2, (b.min[2] + b.max[2]) / 2) + 0.1) continue;
    const alongX = nz !== 0, wl = alongX ? b.max[0] - b.min[0] : b.max[2] - b.min[2], len = Math.min(wl - 0.2, 1.4 + r() * 2.8);
    if (len < 1.2) continue;
    const t = (r() - 0.5) * (wl - len), cx = (b.min[0] + b.max[0]) / 2 + (alongX ? t : 0), cz = (b.min[2] + b.max[2]) / 2 + (alongX ? 0 : t);
    const fx = cx + nx * ((b.max[0] - b.min[0]) / 2), fz = cz + nz * ((b.max[2] - b.min[2]) / 2), dep = 0.7 + r() * 0.8, h = 0.22 + r() * 0.35;
    const y = g.h(fx + nx * 0.3, fz + nz * 0.3);
    if (nearOpening(c, fx, fz, y, len / 2 + 1)) continue;
    const x0 = Math.min(fx, fx + nx * dep) - (alongX ? len / 2 : 0), x1 = Math.max(fx, fx + nx * dep) + (alongX ? len / 2 : 0);
    const z0 = Math.min(fz, fz + nz * dep) - (alongX ? 0 : len / 2), z1 = Math.max(fz, fz + nz * dep) + (alongX ? 0 : len / 2);
    if (!free(c, x0 + Math.abs(nx) * 0.02, z0 + Math.abs(nz) * 0.02, x1, z1, y, 0.5, 0) && !free(c, x0 + nx * 0.03, z0 + nz * 0.03, x1 + nx * 0.03, z1 + nz * 0.03, y, 0.5, 0)) continue;
    drift(c.detail.at(fx, fz), fx + nx * 0.01, y, fz + nz * 0.01, nx, nz, len, dep, h, col);
    c.occ.push({ x0, z0, x1, z1, y0: y, y1: y + h });
    i++;
  }
}
function rubble(c: BuildCtx, g: Ground, r: R, n: number, faces: [Box, number, number][]) {
  const cols = [0xd8cfc0, 0xc9bca8, 0xb0a898, 0xe2d6c4];
  for (let i = 0, tries = 0; i < n && tries < n * 5; tries++) {
    const [b, nx, nz] = pick(r, faces);
    const alongX = nz !== 0, wl = alongX ? b.max[0] - b.min[0] : b.max[2] - b.min[2], t = (r() - 0.5) * (wl - 1);
    const cx = (b.min[0] + b.max[0]) / 2 + (alongX ? t : 0) + nx * ((b.max[0] - b.min[0]) / 2 + 0.35), cz = (b.min[2] + b.max[2]) / 2 + (alongX ? 0 : t) + nz * ((b.max[2] - b.min[2]) / 2 + 0.35);
    const y = c.probe.groundAt(cx, cz, b.min[1] + 0.3, g.h);
    if (Math.abs(y - b.min[1]) > 0.3 && b.min[1] > 0.1) continue;
    if (!free(c, cx - 0.5, cz - 0.5, cx + 0.5, cz + 0.5, y, 0.3) || nearOpening(c, cx, cz, y, 1.2)) continue;
    const D = c.detail.at(cx, cz), col = rgb(pick(r, cols));
    for (let k = 0; k < 7; k++) pebble(D, cx + (r() - 0.5) * 0.9, y, cz + (r() - 0.5) * 0.9, 0.05 + r() * 0.16, mulc(col, 0.85 + r() * 0.2), Math.floor(r() * 1000));
    i++;
  }
}
function card2(F: Acc, x: number, y: number, z: number, w: number, h: number, yaw: number, rc: [number, number, number, number], col: RGB) {
  for (const a of [yaw, yaw + Math.PI / 2]) {
    const dx = (Math.cos(a) * w) / 2, dz = (-Math.sin(a) * w) / 2;
    F.quad([x - dx, y - 0.03, z - dz], [x + dx, y - 0.03, z + dz], [x + dx, y + h, z + dz], [x - dx, y + h, z - dz], [[rc[0], rc[1]], [rc[2], rc[1]], [rc[2], rc[3]], [rc[0], rc[3]]], [mulc(col, 0.75), mulc(col, 0.75), col, col], 0);
  }
}
function shrubs(c: BuildCtx, g: Ground, r: R, n: number) {
  const half = c.def.half - 1, dry = FOL.dry;
  for (let i = 0, tries = 0; i < n && tries < n * 4; tries++) {
    const x = (r() * 2 - 1) * half, z = (r() * 2 - 1) * half, y = g.h(x, z);
    if (onRoad(c, x, z) || c.probe.roofAbove(x, y + 0.5, z) || c.probe.hit(x - 0.3, y - 0.2, z - 0.3, x + 0.3, y + 0.6, z + 0.3)) continue;
    const wd = g.wadi(x, z), s = (0.45 + r() * 0.55) * (wd > 0.5 ? 1.2 : 1), col = rgb(r() < 0.3 ? 0xb8b890 : 0xe0c898, 0.85 + r() * 0.2);
    card2(c.fol, x, y, z, s * 1.2, s * 0.8, r() * 3, dry, col);
    i++;
  }
}
function tumbleweeds(c: BuildCtx, g: Ground, r: R, n: number, faces: [Box, number, number][]) {
  const cl = FOL.dry;
  for (let i = 0, tries = 0; i < n && tries < n * 6; tries++) {
    let x: number, z: number;
    if (r() < 0.6 && faces.length) { const [b, nx, nz] = pick(r, faces); x = (b.min[0] + b.max[0]) / 2 + nx * ((b.max[0] - b.min[0]) / 2 + 0.45) + (nz ? (r() - 0.5) * (b.max[0] - b.min[0]) : 0); z = (b.min[2] + b.max[2]) / 2 + nz * ((b.max[2] - b.min[2]) / 2 + 0.45) + (nx ? (r() - 0.5) * (b.max[2] - b.min[2]) : 0); }
    else { x = (r() * 2 - 1) * (c.def.half - 2); z = (r() * 2 - 1) * (c.def.half - 2); }
    const y = c.probe.groundAt(x, z, 0.5, g.h);
    if (!free(c, x - 0.4, z - 0.4, x + 0.4, z + 0.4, y, 0.8, 0) || c.probe.roofAbove(x, y + 0.5, z)) continue;
    const s = 0.55 + r() * 0.4, col = rgb(0xc8a878, 0.8 + r() * 0.2);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI + r() * 0.3, dx = (Math.cos(a) * s) / 2, dz = (-Math.sin(a) * s) / 2, tilt = (r() - 0.5) * 0.4;
      c.fol.quad([x - dx, y + tilt * s, z - dz], [x + dx, y - tilt * s, z + dz], [x + dx, y + s - tilt * s, z + dz], [x - dx, y + s + tilt * s, z - dz], [[cl[0], cl[1]], [cl[2], cl[1]], [cl[2], cl[3]], [cl[0], cl[3]]], col, 0);
      c.fol.quad([x - dx, y + s * 0.5, z - dz], [x + dx, y + s * 0.5, z + dz], [x + dx * 0.2, y + s * 0.95, z + dz * 0.2], [x - dx * 0.2, y + s * 0.95, z - dz * 0.2], [[cl[0], cl[1]], [cl[2], cl[1]], [cl[2], cl[3]], [cl[0], cl[3]]], mulc(col, 0.9), 0);
    }
    c.occ.push({ x0: x - 0.4, z0: z - 0.4, x1: x + 0.4, z1: z + 0.4, y0: y, y1: y + s });
    i++;
  }
}
function wadiStones(c: BuildCtx, g: Ground, r: R, n: number) {
  const half = c.def.half - 1, cols = [0x9a8a74, 0xb0a08a, 0x857868, 0xc0b098];
  for (const ch of c.def.channels) for (let i = 0, tries = 0; i < n && tries < n * 5; tries++) {
    const s = Math.floor(r() * (ch.pts.length - 1)), t = r(), [ax, az] = ch.pts[s], [bx, bz] = ch.pts[s + 1];
    const x = ax + (bx - ax) * t + (r() - 0.5) * ch.w * 1.4, z = az + (bz - az) * t;
    if (Math.abs(x) > half || Math.abs(z) > half || g.wadi(x, z) < 0.6) continue;
    const y = g.h(x, z);
    if (c.probe.hit(x - 0.3, y - 0.3, z - 0.3, x + 0.3, y + 0.5, z + 0.3)) continue;
    const sz = r() < 0.12 ? 0.3 + r() * 0.25 : 0.07 + r() * 0.16;
    pebble(c.detail.at(x, z), x, y, z, sz, rgb(pick(r, cols), 0.9 + r() * 0.15), Math.floor(r() * 1000));
    i++;
  }
}
function pallet(A: Acc, x: number, y: number, z: number, yaw: number, col: RGB) {
  const w: FO = { l: L.woodfloor, c: col, s: 1 };
  A.push(at(x, y, z, yaw));
  for (const sz of [-0.45, 0, 0.45]) A.box(-0.6, 0, sz - 0.05, 0.6, 0.1, sz + 0.05, w);
  for (let i = 0; i < 5; i++) { const sx = -0.52 + i * 0.26; A.box(sx - 0.06, 0.1, -0.5, sx + 0.06, 0.13, 0.5, { ...w, c: mulc(col, 1.05 + (i % 2) * 0.05) }); }
  A.pop();
}
function pallets(c: BuildCtx, g: Ground, r: R, n: number) {
  const zones = c.def.boxes.filter((b) => b.mat === 'container' || b.mat === 'metal' || b.mat === 'rack');
  if (!zones.length) return;
  for (let i = 0, tries = 0; i < n && tries < n * 8; tries++) {
    const b = pick(r, zones), x = b.min[0] - 1.5 + r() * (b.max[0] - b.min[0] + 3), z = b.min[2] - 1.5 + r() * (b.max[2] - b.min[2] + 3);
    const y = c.probe.groundAt(x, z, b.min[1] + 0.5, g.h), yaw = r() < 0.7 ? Math.round(r() * 4) * (Math.PI / 2) : r() * 3;
    const stack = r() < 0.4 ? 1 + Math.floor(r() * 3) : 1, hh = stack * 0.135;
    if (!free(c, x - 0.75, z - 0.75, x + 0.75, z + 0.75, y, hh + 0.05) || nearOpening(c, x, z, y, 2.5) || onRoad(c, x, z, 0.2)) continue;
    const A = c.detail.at(x, z), col = rgb(0xb89a70, 0.8 + r() * 0.25);
    for (let k = 0; k < stack; k++) pallet(A, x + (r() - 0.5) * 0.06, y + k * 0.135, z + (r() - 0.5) * 0.06, yaw + (r() - 0.5) * 0.08, col);
    c.occ.push({ x0: x - 0.75, z0: z - 0.75, x1: x + 0.75, z1: z + 0.75, y0: y, y1: y + hh });
    i++;
  }
}
function looseTyres(c: BuildCtx, g: Ground, r: R, n: number) {
  const zones = c.def.boxes.filter((b) => b.mat === 'tires' || (b.mat === 'car' && b.min[1] < 0.5));
  if (!zones.length) return;
  const rub: FO = { l: L.misc, m: 'r', r: miscUV(MISC.tire), c: rgb(0xffffff, 0.85), s: 1 };
  for (let i = 0, tries = 0; i < n && tries < n * 8; tries++) {
    const b = pick(r, zones), a = r() * 6.28, d = 1.2 + r() * 2.5, x = (b.min[0] + b.max[0]) / 2 + Math.cos(a) * d, z = (b.min[2] + b.max[2]) / 2 + Math.sin(a) * d;
    const y = g.h(x, z);
    if (!free(c, x - 0.4, z - 0.4, x + 0.4, z + 0.4, y, 0.3) || onRoad(c, x, z, 0)) continue;
    tire(c.detail.at(x, z), x, y - 0.02, z, 0.33, rub, 16);
    c.occ.push({ x0: x - 0.4, z0: z - 0.4, x1: x + 0.4, z1: z + 0.4, y0: y, y1: y + 0.25 });
    i++;
  }
}
function wallDecals(c: BuildCtx, g: Ground, r: R, n: number, faces: [Box, number, number][]) {
  for (let i = 0, tries = 0; i < n && tries < n * 6; tries++) {
    const [b, nx, nz] = pick(r, faces), alongX = nz !== 0, wl = alongX ? b.max[0] - b.min[0] : b.max[2] - b.min[2];
    const q = r(), kind = q < 0.28 ? 'streak' : q < 0.5 ? 'graff' : q < 0.62 ? 'poster' : q < 0.82 ? 'holes' : 'stain';
    const w = kind === 'streak' ? 1.2 + r() * 1.2 : kind === 'graff' ? 1.4 + r() * 1.4 : kind === 'poster' ? 0.7 : kind === 'holes' ? 0.8 + r() * 0.6 : 1.4 + r();
    const h = kind === 'streak' ? 1.3 + r() * 1.2 : kind === 'poster' ? 0.9 : w * (kind === 'graff' ? 0.6 : 1);
    if (wl < w + 0.2) continue;
    const t = (r() - 0.5) * (wl - w - 0.2), cx = (b.min[0] + b.max[0]) / 2 + (alongX ? t : 0), cz = (b.min[2] + b.max[2]) / 2 + (alongX ? 0 : t);
    const fx = cx + nx * ((b.max[0] - b.min[0]) / 2 + 0.008), fz = cz + nz * ((b.max[2] - b.min[2]) / 2 + 0.008);
    const top = b.max[1], y = kind === 'streak' ? top - h / 2 - 0.02 : kind === 'graff' ? b.min[1] + 0.5 + h / 2 + r() * 0.5 : b.min[1] + 1.1 + r() * 0.9;
    if (y + h / 2 > top + 0.01 || y - h / 2 < b.min[1] - 0.01) continue;
    // the whole decal must sit on this wall box (no openings)
    const tx = alongX ? 1 : 0, tz = alongX ? 0 : 1;
    let ok = true;
    for (const [du, dv] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5], [0, 0]]) {
      const px = fx - nx * 0.05 + tx * du * w, pz = fz - nz * 0.05 + tz * du * w;
      if (!c.probe.solidAt(px, y + dv * h, pz, (o) => o.mat !== b.mat)) { ok = false; break; }
    }
    if (!ok) continue;
    const cell = kind === 'streak' ? DEC.streak : kind === 'graff' ? pick(r, [DEC.graffA, DEC.graffB, DEC.graffC]) : kind === 'poster' ? DEC.poster : kind === 'holes' ? DEC.holes : DEC.scorch;
    decalQuadV(c.decal.at(fx, fz), fx, y, fz, w, h, nx, nz, decUV(cell), rgb(0xffffff, kind === 'stain' ? 0.6 : 1));
    i++;
  }
  void g;
}
function floorBits(c: BuildCtx, r: R, n: number) {
  const floors = c.def.deco.filter((d) => d.k === 'floor');
  if (!floors.length) return;
  const glass = miscUV(MISC.glass), can: FO = { l: L.steel, c: rgb(0xb0b4b4), s: 1 };
  for (let i = 0, tries = 0; i < n && tries < n * 6; tries++) {
    const f = pick(r, floors), w = f.w ?? 1, d = f.d ?? 1, x = f.x + (r() - 0.5) * (w - 0.6), z = f.z + (r() - 0.5) * (d - 0.6), y = f.y - 0.012;
    if (!c.probe.roofAbove(x, y + 0.5, z) || c.probe.hit(x - 0.2, y + 0.01, z - 0.2, x + 0.2, y + 0.3, z + 0.2)) continue;
    if (!c.probe.solidAt(x, y - 0.05, z) && y > 0.2) continue; // over a stair hole
    const D = c.detail.at(x, z), k = r();
    if (k < 0.45) { // bottle lying or standing
      const col = rgb(r() < 0.5 ? 0x3f6a3a : 0x6a4a2a);
      if (r() < 0.5) D.cyl(x, y, z, 0.035, 0.03, 0.24, 6, { l: L.misc, m: 'r', r: glass, c: col, caps: 'top' });
      else { D.push(at(x, y + 0.035, z, r() * 6)); D.push(rz90()); D.cyl(0, -0.12, 0, 0.035, 0.03, 0.24, 6, { l: L.misc, m: 'r', r: glass, c: col, caps: 'both' }); D.pop(); D.pop(); }
    } else if (k < 0.8) { // crushed can
      D.cyl(x, y, z, 0.033, 0.033, 0.07 + r() * 0.05, 6, { ...can, c: rgb(pick(r, [0xb83a2a, 0x2a6aa8, 0xd8d4c8, 0x3a8a4a])), caps: 'top' });
    } else { // cardboard box
      const s = 0.25 + r() * 0.25; D.push(at(x, y, z, r() * 3)); D.box(-s / 2, 0, -s / 2, s / 2, s * 0.7, s / 2, { l: L.crate, m: 'f', c: rgb(0xc8a878, 0.75) }); D.pop();
    }
    i++;
  }
}

export function drawClutter(c: BuildCtx, g: Ground) {
  const r = rng(7741), k = c.q.clutter, n = (v: number) => Math.round(v * k);
  const faces = exteriorFaces(c);
  sandDrifts(c, g, r, n(110), faces);
  rubble(c, g, r, n(70), faces);
  shrubs(c, g, r, n(300));
  tumbleweeds(c, g, r, n(30), faces);
  wadiStones(c, g, r, n(220));
  pallets(c, g, r, n(22));
  looseTyres(c, g, r, n(18));
  wallDecals(c, g, r, n(160), faces);
  floorBits(c, r, n(120));
}
