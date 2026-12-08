// Openings in walls (deco win/door/shop/big): casings, sills, window frames with broken glass,
// louvered shutters, boarded windows, door leaves (ajar or missing), storefront frames with rolled
// shutters and sliding barn doors. Everything stays inside the opening's reveal or flat on the wall.
import * as THREE from 'three';
import type { Box, Deco } from '../../../shared/maps/types';
import { type BuildCtx, H } from './ctx';
import { Acc, at, mixc, mulc, rgb, type FO, type RGB, type V3 } from './geo';
import { L, MISC, miscUV } from './tex';
import { INT_K } from './build-boxes';

const WALLS = new Set(['plaster', 'iwall', 'iwall2', 'metal', 'wood', 'trim', 'stone']);
const DOOR_COLS = [0xffffff, 0xa8c0a8, 0xa0b4cc, 0xc89a78, 0xd8cfa8, 0x9a8a7a];

export interface OpFrame {
  w: number; h: number; t: number; y0: number; ext: boolean; yaw: number; ex: number; ez: number;
  ax: number; az: number; wall: Box | null; x: number; z: number;
}

/** local frame of an opening: origin at the bottom centre, +x along the wall, +z toward the exterior */
export function opFrame(c: BuildCtx, d: Deco): OpFrame {
  const alongX = (d.r ?? 0) % 2 === 0, w = d.w ?? 1, h = d.h ?? 2, t = d.d ?? 0.25, y0 = d.y - h / 2;
  const nx = alongX ? 0 : 1, nz = alongX ? 1 : 0, o = t / 2 + 0.35, yp = y0 + Math.min(1, h / 2);
  const inA = !!c.probe.roofAbove(d.x + nx * o, yp, d.z + nz * o), inB = !!c.probe.roofAbove(d.x - nx * o, yp, d.z - nz * o);
  let sgn = 1, ext = true;
  if (inA && !inB) sgn = -1; else if (inA && inB) ext = false;
  const ex = nx * sgn, ez = nz * sgn;
  const ax = alongX ? 1 : 0, az = alongX ? 0 : 1, notWall = (b: Box) => !WALLS.has(b.mat);
  const wall = c.probe.solidAt(d.x + ax * (w / 2 + 0.06), yp, d.z + az * (w / 2 + 0.06), notWall)
    ?? c.probe.solidAt(d.x - ax * (w / 2 + 0.06), yp, d.z - az * (w / 2 + 0.06), notWall)
    ?? c.probe.solidAt(d.x, y0 + h + 0.06, d.z, notWall);
  // local +x expressed in world for the yaw: at(...,yaw) maps +z to (sin yaw, cos yaw)
  const yaw = Math.atan2(ex, ez);
  return { w, h, t, y0, ext, yaw, ex, ez, ax: Math.cos(yaw), az: -Math.sin(yaw), wall, x: d.x, z: d.z };
}
/** world position of a local point of the frame */
export function opWorld(f: OpFrame, lx: number, lz: number): [number, number] {
  return [f.x + lx * f.ax + lz * f.ex, f.z + lx * f.az + lz * f.ez];
}

function trimFO(f: OpFrame): FO {
  const m = f.wall?.mat;
  if (m === 'metal') return { l: L.steel, c: rgb(0x5f666a, 0.95), s: 1 };
  if (m === 'wood') return { l: L.planks, c: rgb(f.wall?.color === 0x8a3328 ? 0xe4ddd0 : 0x5a4030), s: 1, rot: true };
  return { l: L.stone, c: mixc(rgb(f.wall?.color ?? 0xd8d2c4), [0.95, 0.92, 0.86], 0.65), s: 1.2 };
}
function innerFO(f: OpFrame, roof: boolean): FO {
  if (f.wall?.mat === 'metal') return { l: L.steel, c: rgb(0x5f666a, INT_K), s: 1 };
  if (f.wall?.mat === 'wood') return { l: L.planks, c: rgb(0x6a5040, INT_K), s: 1, rot: true };
  return { l: L.woodfloor, c: rgb(H(f.x, f.z, 3) < 0.5 ? 0xe8e2d6 : 0x9a7a58, roof ? INT_K : 1), s: 1, rot: true };
}

/** shard triangles hanging from the edges of a pane (glass atlas cell, double sided) */
function shards(D: Acc, x0: number, y0: number, x1: number, y1: number, z: number, seed: number) {
  const g = miscUV(MISC.glass), n = 2 + Math.floor(H(x0, y0, seed) * 4), col = rgb(0xffffff, 0.95);
  const uv = (x: number, y: number): [number, number] => [g[0] + (g[2] - g[0]) * ((x - x0) / (x1 - x0)), g[1] + (g[3] - g[1]) * ((y - y0) / (y1 - y0))];
  for (let i = 0; i < n; i++) {
    const e = Math.floor(H(i, seed, x0) * 4), r1 = H(i, seed, 2), r2 = H(i, seed, 3), r3 = H(i, seed, 4);
    const w = x1 - x0, h = y1 - y0, bw = 0.08 + r2 * 0.25, len = 0.08 + r3 * 0.3;
    let a: V3, b: V3, p: V3;
    if (e === 0) { const s = x0 + r1 * Math.max(0.01, w - bw); a = [s, y0, z]; b = [s + bw, y0, z]; p = [s + bw * (0.2 + r2 * 0.6), y0 + Math.min(h * 0.7, len * 1.3), z]; }
    else if (e === 1) { const s = x0 + r1 * Math.max(0.01, w - bw); a = [s + bw, y1, z]; b = [s, y1, z]; p = [s + bw * (0.2 + r3 * 0.6), y1 - Math.min(h * 0.7, len * 1.6), z]; }
    else if (e === 2) { const s = y0 + r1 * Math.max(0.01, h - bw); a = [x0, s + bw, z]; b = [x0, s, z]; p = [x0 + Math.min(w * 0.6, len), s + bw * (0.3 + r2 * 0.5), z]; }
    else { const s = y0 + r1 * Math.max(0.01, h - bw); a = [x1, s, z]; b = [x1, s + bw, z]; p = [x1 - Math.min(w * 0.6, len), s + bw * (0.3 + r2 * 0.5), z]; }
    D.tri3(a, b, p, [uv(a[0], a[1]), uv(b[0], b[1]), uv(p[0], p[1])], col, L.misc, true);
  }
}

/** louvered shutter leaf on the wall face (local frame), hinged at hx, extends toward dir */
function shutter(A: Acc, hx: number, dir: number, w: number, h: number, zf: number, col: RGB, ang: number) {
  A.push(at(hx, 0, zf, -dir * ang));
  const lv: FO = { l: L.misc, m: 'r', r: miscUV(MISC.louver), c: col };
  const x0 = dir > 0 ? 0 : -w, x1 = dir > 0 ? w : 0;
  A.box(x0, 0, 0, x1, h, 0.03, { all: { l: L.woodfloor, c: mulc(col, 0.85), s: 1 }, pz: lv, nz: lv });
  A.pop();
}

function windowOp(c: BuildCtx, f: OpFrame, A: Acc, D: Acc, seed: number) {
  const { w, h, t } = f, hw = w / 2, tf = t / 2, metal = f.wall?.mat === 'metal';
  const roof = !!c.probe.roofAbove(f.x - f.ex * (tf + 0.3), f.y0 + 0.5, f.z - f.ez * (tf + 0.3));
  const trim = trimFO(f), inner = innerFO(f, roof);
  if (f.ext && !metal) {
    A.box(-hw - 0.09, 0, tf, -hw, h, tf + 0.035, { all: trim, nz: null });
    A.box(hw, 0, tf, hw + 0.09, h, tf + 0.035, { all: trim, nz: null });
    A.box(-hw - 0.12, h, tf, hw + 0.12, h + 0.13, tf + 0.05, { all: trim, nz: null });
    A.box(-hw - 0.12, -0.06, -0.02, hw + 0.12, 0.015, tf + 0.07, trim); // sill
    A.box(-hw - 0.05, -0.03, -tf - 0.05, hw + 0.05, 0.012, -0.03, inner); // inner window board
  } else if (metal) {
    A.box(-hw - 0.06, -0.04, tf, hw + 0.06, 0.02, tf + 0.08, trim); // flashing
  }
  // frame at the wall centre plane + mullion
  const fr = 0.055, fo: FO = metal ? { l: L.steel, c: rgb(0x80888a), s: 1 } : { l: L.woodfloor, c: rgb(H(f.x, f.z, 9) < 0.6 ? 0xe9e4da : 0x8a6440, 0.95), s: 1, rot: true };
  A.box(-hw, 0, -0.035, -hw + fr, h, 0.035, fo); A.box(hw - fr, 0, -0.035, hw, h, 0.035, fo);
  A.box(-hw + fr, h - fr, -0.035, hw - fr, h, 0.035, fo); A.box(-hw + fr, 0, -0.035, hw - fr, fr, 0.035, fo);
  const panes: [number, number][] = [];
  const np = metal ? Math.max(2, Math.round(w / 1.25)) : w > 0.9 ? 2 : 1;
  for (let i = 0; i < np; i++) panes.push([-hw + fr + ((w - 2 * fr) * i) / np, -hw + fr + ((w - 2 * fr) * (i + 1)) / np]);
  for (let i = 1; i < np; i++) { const x = panes[i][0]; D.box(x - 0.025, fr, -0.03, x + 0.025, h - fr, 0.03, fo); }
  if (metal) { D.box(-hw + fr, h * 0.5 - 0.02, -0.03, hw - fr, h * 0.5 + 0.02, 0.03, fo); }
  panes.forEach(([x0, x1], i) => {
    const s = H(f.x + i, f.z, seed);
    if (s < 0.62) shards(D, x0 + (i > 0 ? 0.025 : 0), fr, x1 - (i < np - 1 ? 0.025 : 0), h - fr, 0.004, seed + i);
  });
  if (!f.ext || metal) return;
  // boarded (some ground floor windows) or louvered shutters (houses)
  const ground = f.y0 < c.T(f.x, f.z) + 1.6, hb = H(f.x, f.z, seed + 7);
  if (ground && hb < 0.2) {
    const pl: FO = { l: L.planks, c: rgb(0xb09a7a, 0.8 + H(f.x, f.z, 4) * 0.2), s: 1.4 };
    const zf = tf + 0.04, ys = [h * 0.22, h * 0.62];
    for (const y of ys) D.box(-hw - 0.14, y, zf, hw + 0.14, y + 0.16, zf + 0.025, pl);
    D.push(at(0, h / 2, zf + 0.03, 0)); D.push(new THREE.Matrix4().makeRotationZ(Math.atan2(h * 0.8, w + 0.1) * (hb < 0.1 ? 1 : -1)));
    const dl = Math.hypot(h * 0.8, w + 0.1) / 2; D.box(-dl, -0.08, 0, dl, 0.08, 0.025, pl); D.pop(); D.pop();
    return;
  }
  if ((f.wall?.mat ?? 'plaster') === 'plaster' && hb > 0.55 && w <= 1.4) {
    const col = rgb([0x6f8f6a, 0x5d7a94, 0x8a6a48, 0xc9b48a][Math.floor(H(f.x, f.z, 12) * 4)], 0.9);
    const lw = hw + 0.02, zf = tf + 0.035;
    for (const side of [-1, 1]) {
      const hx = side * (hw + 0.09);
      // free wall beside the window? (no other opening, wall continues)
      let ok = true;
      for (const yy of [0.1, h - 0.1]) for (const k of [0.3, 1]) {
        const [px, pz] = opWorld(f, hx + side * lw * k, 0);
        if (!c.probe.solidAt(px, f.y0 + yy, pz, (b) => !WALLS.has(b.mat))) ok = false;
      }
      if (!ok || H(f.x + side, f.z, seed + 3) < 0.15) continue;
      const ang = Math.PI - (H(f.x, f.z + side, 5) < 0.3 ? 0.5 + H(f.x, f.z, 6) * 0.6 : 0.03);
      shutter(D, hx, side, lw, h, zf, col, Math.PI - ang);
    }
  }
}

function doorOp(c: BuildCtx, f: OpFrame, A: Acc, D: Acc, seed: number) {
  const { w, h, t } = f, hw = w / 2, tf = t / 2, metal = f.wall?.mat === 'metal';
  const roof = !!c.probe.roofAbove(f.x - f.ex * (tf + 0.3), f.y0 + 0.5, f.z - f.ez * (tf + 0.3));
  const trim = trimFO(f), inner = innerFO(f, roof || !f.ext);
  const cw = metal ? 0.06 : 0.08, stone = f.wall?.mat === 'stone';
  for (const side of stone ? [] : [1, -1]) {
    const fo = side > 0 && f.ext ? trim : inner, z0 = side > 0 ? tf : -tf - 0.025, z1 = side > 0 ? tf + 0.025 : -tf;
    const back = side > 0 ? { nz: null } : { pz: null };
    A.box(-hw - cw, 0, z0, -hw, h + 0.005, z1, { all: fo, ...back, ny: null });
    A.box(hw, 0, z0, hw + cw, h + 0.005, z1, { all: fo, ...back, ny: null });
    A.box(-hw - cw, h, z0, hw + cw, h + cw + 0.02, z1, { all: fo, ...back });
  }
  // lining in the reveal and threshold
  const lin: FO = metal ? { l: L.steel, c: rgb(0x6a7074, 0.9), s: 1 } : stone ? { ...trim, c: mulc(trim.c, 0.92) } : { l: L.woodfloor, c: rgb(0x8a6a4a, INT_K), s: 1, rot: true };
  A.box(-hw, 0, -tf, -hw + 0.03, h, tf, { all: lin, nx: null }); A.box(hw - 0.03, 0, -tf, hw, h, tf, { all: lin, px: null });
  A.box(-hw + 0.03, h - 0.03, -tf, hw - 0.03, h, tf, { all: lin, py: null });
  D.box(-hw, 0, -tf - 0.02, hw, 0.014, tf + 0.02, { l: metal ? L.steel : L.stone, c: rgb(metal ? 0x5a6064 : 0xb8b0a0, roof ? INT_K : 1), s: 1 });
  // leaf: ajar (pivoted into the room) or missing (sometimes lying on the floor nearby)
  const r = H(f.x, f.z, seed), W = w - 0.07, lh = h - 0.03;
  const cell = metal || (f.wall?.mat === 'plaster' && w < 1.05 && H(f.x, f.z, 31) < 0.3) ? MISC.doorMetal : MISC.doorWood;
  const col = rgb(cell === MISC.doorMetal ? 0xd0ccc4 : DOOR_COLS[Math.floor(H(f.x, f.z, 32) * DOOR_COLS.length)], f.ext ? 1 : INT_K);
  const face: FO = { l: L.misc, m: 'r', r: miscUV(cell), c: col }, edge: FO = { l: L.woodfloor, c: mulc(col, 0.6), s: 1 };
  if (r < 0.55 && w < 1.6) {
    const tries: [number, number][] = f.ext ? [[1, -1], [-1, -1]] : [[1, -1], [-1, -1], [1, 1], [-1, 1]];
    if (H(f.x, f.z, 33) < 0.5) tries.reverse();
    for (const [s, sw] of tries) {
      const th = (95 + H(f.x, f.z, 34) * 18) * (Math.PI / 180);
      const hx = s * (hw - 0.035), hz = sw * (tf - 0.03), dx = -s * Math.cos(th), dz = sw * Math.sin(th);
      let ok = true;
      for (const k of [0.35, 0.7, 1]) for (const yy of [0.3, 1.2]) {
        const [px, pz] = opWorld(f, hx + dx * W * k, hz + dz * W * k);
        if (c.probe.solidAt(px, f.y0 + yy, pz)) ok = false;
      }
      if (!ok) continue;
      D.push(at(hx, 0.008, hz, Math.atan2(-dz, dx)));
      D.box(0, 0, -0.022, W, lh, 0.022, { all: edge, pz: face, nz: face });
      D.box(W - 0.12, lh * 0.45, 0.022, W - 0.06, lh * 0.45 + 0.03, 0.06, { l: L.steel, c: rgb(0x8a8478), s: 1 });
      D.pop();
      return;
    }
  }
  if (r > 0.82 && w < 1.6) { // fallen leaf on the floor beside the opening
    const sw = f.ext ? -1 : 1, ox = (H(f.x, f.z, 35) - 0.5) * 0.4, oz = sw * (tf + 0.15 + lh / 2);
    const [px, pz] = opWorld(f, ox, oz), y = c.probe.groundAt(px, pz, f.y0 + 0.2, c.T);
    if (Math.abs(y - f.y0) < 0.1 && !c.probe.hit(px - lh / 2, f.y0 + 0.02, pz - lh / 2, px + lh / 2, f.y0 + 0.3, pz + lh / 2)) {
      D.push(at(ox, 0.003, oz, 0.2 + H(f.x, f.z, 36) * 0.5));
      D.box(-W / 2, 0, -lh / 2, W / 2, 0.045, lh / 2, { all: edge, py: face });
      D.pop();
    }
  }
}

function shopOp(c: BuildCtx, f: OpFrame, A: Acc, D: Acc, seed: number) {
  const { w, h, t } = f, hw = w / 2, tf = t / 2;
  const al: FO = { l: L.steel, c: rgb(0x9aa0a2), s: 1 }, fr = 0.06;
  A.box(-hw, 0, -0.04, -hw + fr, h, 0.04, al); A.box(hw - fr, 0, -0.04, hw, h, 0.04, al);
  A.box(-hw + fr, h - fr, -0.04, hw - fr, h, 0.04, al); A.box(-hw + fr, 0, -0.04, hw - fr, fr, 0.04, al);
  const np = Math.max(1, Math.round(w / 1.3)), ty = h - 0.5;
  D.box(-hw + fr, ty - 0.03, -0.035, hw - fr, ty + 0.03, 0.035, al);
  for (let i = 1; i < np; i++) { const x = -hw + (w * i) / np; A.box(x - 0.03, fr, -0.04, x + 0.03, h - fr, 0.04, al); }
  for (let i = 0; i < np; i++) {
    const x0 = -hw + (w * i) / np + 0.03, x1 = -hw + (w * (i + 1)) / np - 0.03;
    if (H(f.x + i, f.z, seed) < 0.7) shards(D, x0, fr, x1, ty - 0.03, 0.004, seed + i);
    if (H(f.x + i, f.z, seed + 1) < 0.5) shards(D, x0, ty + 0.03, x1, h - fr, 0.004, seed + 9 + i);
  }
  // inner stall board below the glass
  A.box(-hw, -0.03, -tf - 0.04, hw, 0.012, 0.04, { l: L.woodfloor, c: rgb(0x8a6a4a, INT_K), s: 1, rot: true });
  if (!f.ext) return;
  A.box(-hw - 0.08, -0.05, -0.04, hw + 0.08, 0.015, tf + 0.06, trimFO(f));
  // roller shutter: housing above, guide rails, slats partly down
  const hz = 0.2, hh = 0.2, steel: FO = { l: L.steel, c: rgb(0x8c9090, 0.9), s: 1 };
  A.box(-hw - 0.08, h, tf, hw + 0.08, h + hh, tf + hz, { all: steel, nz: null });
  for (const s of [-1, 1]) D.box(s > 0 ? hw - 0.02 : -hw - 0.05, 0, tf, s > 0 ? hw + 0.05 : -hw + 0.02, h, tf + 0.06, steel);
  const drop = 0.12 + H(f.x, f.z, seed + 5) * 0.4;
  const sl: FO = { l: L.misc, m: 'r', r: miscUV(MISC.slats), c: rgb(0xd8d6d0, 0.95) };
  D.box(-hw + 0.01, h - drop, tf + 0.02, hw - 0.01, h, tf + 0.045, { all: steel, pz: sl, nz: sl });
}

function bigOp(c: BuildCtx, f: OpFrame, A: Acc, D: Acc) {
  const { w, h, t } = f, hw = w / 2, tf = t / 2, wood = f.wall?.mat === 'wood';
  const trim = trimFO(f), cw = 0.16;
  for (const side of f.ext ? [1, -1] : [1]) {
    const z0 = side > 0 ? tf : -tf - 0.04, z1 = side > 0 ? tf + 0.04 : -tf, back = side > 0 ? { nz: null } : { pz: null };
    const fo = side > 0 ? trim : { ...trim, c: mulc(trim.c, INT_K) };
    A.box(-hw - cw, 0, z0, -hw, h + 0.01, z1, { all: fo, ...back, ny: null }); A.box(hw, 0, z0, hw + cw, h + 0.01, z1, { all: fo, ...back, ny: null });
    A.box(-hw - cw, h, z0, hw + cw, h + cw, z1, { all: fo, ...back });
  }
  if (!wood || !f.ext) return;
  // sliding barn doors pushed aside on a top rail
  const zf = tf + 0.06, rail: FO = { l: L.steel, c: rgb(0x3a3c3c), s: 1 }, lw = hw + 0.15;
  A.box(-w - 0.3, h + 0.18, tf, w + 0.3, h + 0.28, zf + 0.02, { all: rail, nz: null });
  const col = rgb(f.wall?.color ?? 0x8a3328, 1.05), pl: FO = { l: L.planks, c: col, s: 2, rot: true }, white = rgb(0xe4ddd0);
  for (const s of [-1, 1]) {
    const gap = 0.02 + H(f.x + s, f.z, 3) * 0.12, xa = s > 0 ? hw + gap : -hw - gap - lw, xb = xa + lw;
    // keep the leaf on solid wall
    const [px, pz] = opWorld(f, s > 0 ? xb - 0.1 : xa + 0.1, 0);
    if (!c.probe.solidAt(px, f.y0 + 1, pz)) continue;
    A.box(xa, 0.03, zf, xb, h + 0.15, zf + 0.06, { all: pl, nz: null });
    const tr: FO = { l: L.planks, c: white, s: 1 };
    D.box(xa, 0.03, zf + 0.06, xb, 0.2, zf + 0.08, tr); D.box(xa, h - 0.05, zf + 0.06, xb, h + 0.15, zf + 0.08, tr);
    D.box(xa, 0.2, zf + 0.06, xa + 0.15, h - 0.05, zf + 0.08, tr); D.box(xb - 0.15, 0.2, zf + 0.06, xb, h - 0.05, zf + 0.08, tr);
    const dl = Math.hypot(lw - 0.3, h - 0.25);
    D.push(at((xa + xb) / 2, (h + 0.15) / 2, zf + 0.07, 0)); D.push(new THREE.Matrix4().makeRotationZ(Math.atan2(h - 0.25, lw - 0.3) * s));
    D.box(-dl / 2 + 0.05, -0.07, -0.01, dl / 2 - 0.05, 0.07, 0.01, tr); D.pop(); D.pop();
  }
}

/** draw every opening deco; registers door/opening positions for clutter placement */
export function drawOpenings(c: BuildCtx) {
  c.def.deco.forEach((d, i) => {
    if (d.k !== 'win' && d.k !== 'door' && d.k !== 'shop' && d.k !== 'big') return;
    const f = opFrame(c, d), A = c.main.at(d.x, d.z), D = c.detail.at(d.x, d.z), m = at(d.x, f.y0, d.z, f.yaw);
    A.push(m); D.push(m);
    if (d.k === 'win') windowOp(c, f, A, D, 100 + i);
    else if (d.k === 'door') doorOp(c, f, A, D, 200 + i);
    else if (d.k === 'shop') shopOp(c, f, A, D, 300 + i);
    else bigOp(c, f, A, D);
    A.pop(); D.pop();
    if (d.k !== 'win') c.openings.push({ x: d.x, z: d.z, y: f.y0, r: d.r ?? 0 });
  });
}
export type { RGB };
