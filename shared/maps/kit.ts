// Parametric building kit shared by the hand-built maps (pure data, runs on the server too).
// A Frame places walls, openings, stairs, slabs, roofs, furniture and visual details (deco) in a local
// frame rotated by quarter turns; templates (houses, shop rows, warehouse, ...) and props (cars, crates,
// containers, trucks, market stalls, ...) emit collision boxes plus the deco the client draws them from.
// createKit(terrain) returns fresh arrays and helpers bound to them, so every map builds its own lists.
import type { Box, Deco } from './types';

export type Op = { a: number; b: number; y0: number; y1: number; kind?: 'door' | 'win' | 'shop' | 'big' };
export interface Sink { boxes: Box[]; deco: Deco[]; loot: [number, number, number, number][] }
export type Terrain = (x: number, z: number) => number;

const round = (v: number) => Math.round(v * 100) / 100;

/** Local frame: origin (cx, cz) at height y, rotated by k quarter turns (u, v local axes). */
export class Frame {
  constructor(public s: Sink, public cx: number, public cz: number, public k: number, public y = 0) {}
  p(u: number, v: number): [number, number] {
    switch (this.k & 3) {
      case 0: return [this.cx + u, this.cz + v];
      case 1: return [this.cx - v, this.cz + u];
      case 2: return [this.cx - u, this.cz - v];
      default: return [this.cx + v, this.cz - u];
    }
  }
  box(u0: number, u1: number, v0: number, v1: number, y0: number, y1: number, mat: string, ex: Partial<Box> = {}) {
    const a = this.p(u0, v0), b = this.p(u1, v1);
    const bx: Box = { min: [Math.min(a[0], b[0]), this.y + y0, Math.min(a[1], b[1])], max: [Math.max(a[0], b[0]), this.y + y1, Math.max(a[1], b[1])], mat, ...ex };
    this.s.boxes.push(bx); return bx;
  }
  deco(k: string, u: number, y: number, v: number, o: Partial<Deco> = {}, rl = 0) {
    const [x, z] = this.p(u, v); this.s.deco.push({ k, x, y: this.y + y, z, ...o, r: ((this.k + rl + (o.r ?? 0)) % 4 + 4) % 4 });
  }
  loot(u: number, y: number, v: number, tier: number) { const [x, z] = this.p(u, v); this.s.loot.push([round(x), round(this.y + y), round(z), tier]); }
  /** wall along local u at v (center line) */
  wallU(u0: number, u1: number, v: number, t: number, y0: number, y1: number, ops: Op[], mat: string, color?: number) {
    let c = u0; const ex = color !== undefined ? { color } : {};
    for (const o of [...ops].sort((p, q) => p.a - q.a)) {
      if (o.a > c) this.box(c, o.a, v - t / 2, v + t / 2, y0, y1, mat, ex);
      if (o.y0 > y0) this.box(o.a, o.b, v - t / 2, v + t / 2, y0, o.y0, mat, ex);
      if (o.y1 < y1) this.box(o.a, o.b, v - t / 2, v + t / 2, o.y1, y1, mat, ex);
      this.deco(o.kind ?? (o.y0 > 0.6 + y0 ? 'win' : 'door'), (o.a + o.b) / 2, (o.y0 + o.y1) / 2, v, { w: o.b - o.a, h: o.y1 - o.y0, d: t });
      c = o.b;
    }
    if (c < u1) this.box(c, u1, v - t / 2, v + t / 2, y0, y1, mat, ex);
  }
  /** wall along local v at u (center line) */
  wallV(v0: number, v1: number, u: number, t: number, y0: number, y1: number, ops: Op[], mat: string, color?: number) {
    let c = v0; const ex = color !== undefined ? { color } : {};
    for (const o of [...ops].sort((p, q) => p.a - q.a)) {
      if (o.a > c) this.box(u - t / 2, u + t / 2, c, o.a, y0, y1, mat, ex);
      if (o.y0 > y0) this.box(u - t / 2, u + t / 2, o.a, o.b, y0, o.y0, mat, ex);
      if (o.y1 < y1) this.box(u - t / 2, u + t / 2, o.a, o.b, o.y1, y1, mat, ex);
      this.deco(o.kind ?? (o.y0 > 0.6 + y0 ? 'win' : 'door'), u, (o.y0 + o.y1) / 2, (o.a + o.b) / 2, { w: o.b - o.a, h: o.y1 - o.y0, d: t }, 1);
      c = o.b;
    }
    if (c < v1) this.box(u - t / 2, u + t / 2, c, v1, y0, y1, mat, ex);
  }
  /** straight stairs: footprint u0..u1 x v0..v1, n solid steps rising toward dir (keep rise / n <= STEP_H 0.5) */
  stairs(u0: number, u1: number, v0: number, v1: number, y0: number, rise: number, n: number, dir: '+u' | '-u' | '+v' | '-v', mat = 'stairs') {
    const alongU = dir[1] === 'u', len = alongU ? u1 - u0 : v1 - v0, sd = len / n;
    for (let i = 0; i < n; i++) {
      const h = y0 + (rise / n) * (i + 1), a = dir[0] === '+' ? i * sd : len - (i + 1) * sd;
      if (alongU) this.box(u0 + a, u0 + a + sd, v0, v1, y0, h, mat); else this.box(u0, u1, v0 + a, v0 + a + sd, y0, h, mat);
    }
  }
  /** floor deco (no collision) */
  floor(u0: number, u1: number, v0: number, v1: number, y: number, kind: string) {
    const [x0, z0] = this.p(u0, v0), [x1, z1] = this.p(u1, v1);
    this.s.deco.push({ k: 'floor', x: (x0 + x1) / 2, y: this.y + y + 0.012, z: (z0 + z1) / 2, w: Math.abs(x1 - x0), d: Math.abs(z1 - z0), t: kind, r: 0 });
  }
  /** flat roof slab + parapet over u0..u1 x v0..v1 at height y */
  roof(u0: number, u1: number, v0: number, v1: number, y: number, color?: number) {
    const ex = color !== undefined ? { color } : {};
    this.box(u0, u1, v0, v1, y, y + 0.25, 'roof');
    const p = 0.2, h = y + 0.7;
    this.box(u0, u1, v0, v0 + p, y + 0.25, h, 'trim', ex); this.box(u0, u1, v1 - p, v1, y + 0.25, h, 'trim', ex);
    this.box(u0, u0 + p, v0 + p, v1 - p, y + 0.25, h, 'trim', ex); this.box(u1 - p, u1, v0 + p, v1 - p, y + 0.25, h, 'trim', ex);
  }
}

// ------------------------------------------------------------------ openings
export const door = (a: number, b: number, y0 = 0): Op => ({ a, b, y0, y1: y0 + 2.25, kind: 'door' });
export const win = (a: number, b: number, y0 = 0, sill = 1.0, head = 2.15): Op => ({ a, b, y0: y0 + sill, y1: y0 + head, kind: 'win' });
export const shop = (a: number, b: number, y0 = 0): Op => ({ a, b, y0: y0 + 0.42, y1: y0 + 2.7, kind: 'shop' });
export const big = (a: number, b: number, h: number, y0 = 0): Op => ({ a, b, y0, y1: y0 + h, kind: 'big' });
/** tall opening drawn as a doorway (arched visually when the map adds an 'arch' deco over it) */
export const gate = (a: number, b: number, h: number, y0 = 0): Op => ({ a, b, y0, y1: y0 + h, kind: 'door' });

export const WALL = 'plaster', IWALL = 'iwall', STONE = 'stone';
export const PAL = { sand: 0xd8c3a0, rose: 0xcfa08a, mint: 0xa9c2a8, sky: 0xa8bcc8, ochre: 0xd6ad6c, white: 0xe2ddd2, grey: 0xb3afa6, brick: 0xa8664c };

// ------------------------------------------------------------------ building templates
/** 1-storey house 10 x 8 (front at -v) */
export function house1(f: Frame, color: number, tier = 1) {
  const t = 0.25, H = 3.2;
  f.wallU(-5, 5, -4, t, 0, H, [win(-3.7, -2.5), door(-0.6, 0.6), win(2.5, 3.7)], WALL, color);
  f.wallU(-5, 5, 4, t, 0, H, [win(-3.6, -2.4), door(2.5, 3.6)], WALL, color);
  f.wallV(-3.875, 3.875, -5, t, 0, H, [win(-0.6, 0.6)], WALL, color);
  f.wallV(-3.875, 3.875, 5, t, 0, H, [win(-1.8, -0.6)], WALL, color);
  f.wallU(-4.875, 4.875, 0.6, 0.16, 0, H, [door(-3.1, -2.1), door(1.9, 2.9)], IWALL);
  f.wallV(0.68, 3.875, 0.3, 0.16, 0, H, [], IWALL);
  f.roof(-5.1, 5.1, -4.1, 4.1, H, color);
  f.floor(-4.875, 4.875, -3.875, 0.52, 0, 'wood'); f.floor(-4.875, 4.875, 0.68, 3.875, 0, 'tile');
  f.box(-4.6, -3.0, 1.0, 1.9, 0, 0.55, 'bed'); f.box(1.2, 2.4, -3.6, -3.0, 0, 0.9, 'shelf'); f.box(-1.2, 0.2, -1.6, -0.8, 0, 0.75, 'table');
  f.box(3.6, 4.7, 2.8, 3.7, 0, 0.9, 'counter');
  f.loot(-3, 0, -2.2, tier); f.loot(-2.4, 0, 2.6, tier); f.loot(2.6, 0, 1.9, tier);
  f.deco('ac', 4.2, H + 0.25, 2.5, {}); f.deco('lamp', 0, 2.6, -4.4, {});
}

/** 2-storey house 12 x 9 with interior stairs (front at -v) */
export function house2(f: Frame, color: number, tier = 1) {
  const t = 0.25, H = 3.2, H2 = 6.2;
  f.wallU(-6, 6, -4.5, t, 0, H, [win(-5, -3.8), door(-1, 0.2), win(1.5, 2.7)], WALL, color);
  f.wallU(-6, 6, 4.5, t, 0, H, [win(-4.4, -3.2), door(1.6, 2.7)], WALL, color);
  f.wallV(-4.375, 4.375, -6, t, 0, H, [win(-2.6, -1.4), win(1.6, 2.8)], WALL, color);
  f.wallV(-4.375, 4.375, 6, t, 0, H, [win(-0.4, 0.8)], WALL, color);
  f.wallU(-5.875, 4.3, 0.5, 0.16, 0, H, [door(-2.6, -1.5), door(1.4, 2.4)], IWALL);
  f.stairs(4.5, 5.875, -3.4, 2.6, 0, H, 12, '+v');
  f.box(4.5, 5.875, 2.6, 4.375, 0, H, 'stairs');
  f.box(-5.875, 4.45, -4.375, 4.375, H - 0.25, H, 'floor');
  f.box(4.45, 5.875, -4.375, -3.4, H - 0.25, H, 'floor');
  f.box(4.33, 4.45, -3.4, 2.0, H, H + 1.0, 'rail');
  f.wallU(-6, 6, -4.5, t, H, H2, [win(-5, -3.8, H), win(-1, 0.2, H), win(1.5, 2.7, H)], WALL, color);
  f.wallU(-6, 6, 4.5, t, H, H2, [win(-4.4, -3.2, H), win(1.6, 2.7, H)], WALL, color);
  f.wallV(-4.375, 4.375, -6, t, H, H2, [win(-0.6, 0.6, H)], WALL, color);
  f.wallV(-4.375, 4.375, 6, t, H, H2, [win(-2.6, -1.4, H)], WALL, color);
  f.wallV(-4.375, 4.375, -0.4, 0.16, H, H2, [door(0.9, 1.9, H)], IWALL);
  f.roof(-6.1, 6.1, -4.6, 4.6, H2, color);
  f.floor(-5.875, 4.3, -4.375, 0.42, 0, 'wood'); f.floor(-5.875, 4.3, 0.58, 4.375, 0, 'tile'); f.floor(-5.875, 4.45, -4.375, 4.375, H, 'wood');
  f.box(-5.6, -4.0, 1.2, 2.2, 0, 0.9, 'counter'); f.box(-2.2, -0.8, -3.0, -2.0, 0, 0.75, 'table'); f.box(-5.6, -3.8, -3.9, -2.4, H, H + 0.55, 'bed');
  f.box(1.4, 3.2, 3.6, 4.2, H, H + 1.8, 'shelf'); f.box(-3.0, -1.2, 3.4, 4.2, 0, 0.85, 'sofa');
  f.loot(-3.5, 0, -2.6, tier); f.loot(-3, 0, 2.6, tier); f.loot(2.4, H, -2.6, tier + 1); f.loot(-3, H, 2.6, tier); f.loot(-3.4, H, -1.4, tier);
  f.deco('ac', -4, H2 + 0.25, 3, {}); f.deco('lamp', -0.4, 2.6, -4.9, {});
}

/** row of shops (8 m units, 10 deep, 4 m high), storefronts at -v */
export function shops(f: Frame, names: string[], color: number) {
  const t = 0.25, H = 4, n = names.length, W = 8 * n, u0 = -W / 2;
  const front: Op[] = [], back: Op[] = [];
  names.forEach((_, i) => { const a = u0 + i * 8; front.push(shop(a + 0.6, a + 4.2), door(a + 5.4, a + 6.6)); back.push(door(a + 5.2, a + 6.3)); });
  f.wallU(u0, u0 + W, -5, t, 0, H, front, WALL, color);
  f.wallU(u0, u0 + W, 5, t, 0, H, back, WALL, color);
  f.wallV(-4.875, 4.875, u0, t, 0, H, [], WALL, color); f.wallV(-4.875, 4.875, u0 + W, t, 0, H, [win(-1, 0.4)], WALL, color);
  for (let i = 1; i < n; i++) f.wallV(-4.875, 4.875, u0 + i * 8, 0.2, 0, H, i === 1 ? [door(1.5, 2.6)] : [], IWALL);
  f.roof(u0 - 0.1, u0 + W + 0.1, -5.1, 5.1, H, color);
  names.forEach((nm, i) => {
    const a = u0 + i * 8;
    f.box(a + 1.0, a + 4.0, 0.6, 1.4, 0, 1.0, 'counter'); f.box(a + 0.6, a + 5.0, 4.2, 4.875, 0, 1.9, 'shelf'); f.box(a + 6.6, a + 7.6, -1.5, 1.5, 0, 1.6, 'shelf');
    f.floor(a + 0.125, a + 7.875, -4.875, 4.875, 0, i % 2 ? 'tile' : 'tile2');
    f.deco('sign', a + 4, H - 0.55, -5.25, { w: 6.2, h: 0.8, t: nm, c: [0x2f6f8f, 0x8f3f2f, 0x3f7f4f, 0x7f6a2f][i % 4] });
    f.deco('awning', a + 2.4, 2.95, -5.9, { w: 4.2, d: 1.5 });
    f.loot(a + 2.5, 0, -2.5, 1); f.loot(a + 3.4, 0, 3.0, i === 1 ? 2 : 1);
  });
}

/** warehouse 24 x 16 x 8 with back mezzanine, big doors front and back (front at -v) */
export function warehouse(f: Frame, color: number, name: string) {
  const t = 0.3, H = 8, M = 3.45;
  f.wallU(-12, 12, -8, t, 0, H, [big(-3, 3, 5), door(6.5, 7.7), win(-10, -6, 0, 5.4, 6.8), win(8.5, 11, 0, 5.4, 6.8)], 'metal', color);
  f.wallU(-12, 12, 8, t, 0, H, [big(-3, 3, 5), win(-10, -5, 0, 5.4, 6.8), win(5, 10, 0, 5.4, 6.8)], 'metal', color);
  f.wallV(-7.85, 7.85, -12, t, 0, H, [door(-1.2, 0), win(-6, -3, 0, 5.4, 6.8), win(3, 6, 0, 5.4, 6.8)], 'metal', color);
  f.wallV(-7.85, 7.85, 12, t, 0, H, [door(-1.2, 0), win(-6, -3, 0, 5.4, 6.8)], 'metal', color);
  f.box(-11.85, 11.85, 3.5, 7.85, M - 0.25, M, 'catwalk');
  f.stairs(0.6, 7.2, 2.3, 3.5, 0, M, 12, '+u', 'mstairs');
  f.box(7.2, 8.6, 2.3, 3.5, 0, M, 'catwalk');
  f.box(-11.85, 0.6, 3.5, 3.6, M, M + 1.05, 'rail'); f.box(8.6, 11.85, 3.5, 3.6, M, M + 1.05, 'rail');
  for (const u of [-8, -2, 4, 10]) f.box(u - 0.15, u + 0.15, 3.55, 3.85, 0, M - 0.25, 'column');
  f.roof(-12.15, 12.15, -8.15, 8.15, H, color);
  for (const [u, v] of [[-8, -3.5], [-8, 0], [7.5, -4], [7.5, -1]] as const) f.box(u - 2.6, u + 2.6, v - 0.55, v + 0.55, 0, 2.6, 'rack');
  for (const [u, v, s, h] of [[-2, -5.5, 1.3, 1.3], [-0.6, -5.4, 1.3, 1.3], [-1.3, -5.45, 1.2, 2.5], [3.5, 0.5, 1.4, 1.4], [-10.6, 6.5, 1.3, M + 1.3]] as const) f.box(u - s / 2, u + s / 2, v - s / 2, v + s / 2, h > 2 && h > M ? M : 0, h, 'crate');
  f.box(-5.5, -3.3, 5.3, 6.5, M, M + 1.2, 'crate');
  f.floor(-11.85, 11.85, -7.85, 7.85, 0, 'concrete');
  f.deco('sign', 0, 6.2, -8.35, { w: 7, h: 1.1, t: name, c: 0x30404d });
  f.deco('rollup', 0, 5.0, -8.15, { w: 6 }); f.deco('rollup', 0, 5.0, 8.15, { w: 6, r: 2 });
  f.loot(-7, M, 5.8, 2); f.loot(0, M, 6.2, 2); f.loot(7, M, 5.8, 2); f.loot(-8, 0, -6.2, 1); f.loot(7.5, 0, 1.6, 1); f.loot(-2, 0, 1.5, 1); f.loot(3, 0, -5.8, 1);
}

/** town hall 18 x 14, two floors (3.6), grand stairs, portico with roof balcony (front at -v) */
export function townHall(f: Frame) {
  const t = 0.3, H = 3.6, H2 = 7.0, C = PAL.white;
  f.wallU(-9, 9, -7, t, 0, H, [win(-7.6, -6.2), win(-4.4, -3), { a: -1.5, b: 1.5, y0: 0, y1: 2.9, kind: 'door' }, win(3, 4.4), win(6.2, 7.6)], WALL, C);
  f.wallU(-9, 9, 7, t, 0, H, [win(-6.5, -5.1), door(-0.6, 0.6), win(5.1, 6.5)], WALL, C);
  f.wallV(-6.85, 6.85, -9, t, 0, H, [door(-4.5, -3.4), win(1.5, 2.9)], WALL, C);
  f.wallV(-6.85, 6.85, 9, t, 0, H, [win(-4.5, -3.1), door(1.8, 2.9)], WALL, C);
  f.wallV(-6.85, 6.85, -4, 0.18, 0, H, [door(-2.8, -1.7), door(3.2, 4.3)], IWALL);
  f.wallV(-6.85, 6.85, 4, 0.18, 0, H, [door(-2.8, -1.7), door(3.2, 4.3)], IWALL);
  f.wallU(-8.85, -4.09, 0.5, 0.18, 0, H, [], IWALL); f.wallU(4.09, 8.85, 0.5, 0.18, 0, H, [], IWALL);
  f.stairs(-1.1, 1.1, -0.6, 5.0, 0, H, 14, '+v');
  f.box(-1.1, 1.1, 5.0, 6.85, 0, H, 'stairs');
  f.box(-8.85, -1.15, -6.85, 6.85, H - 0.3, H, 'floor'); f.box(1.15, 8.85, -6.85, 6.85, H - 0.3, H, 'floor'); f.box(-1.15, 1.15, -6.85, -0.6, H - 0.3, H, 'floor');
  f.box(-1.27, -1.15, -0.6, 4.4, H, H + 1.0, 'rail'); f.box(1.15, 1.27, -0.6, 4.4, H, H + 1.0, 'rail');
  f.wallU(-9, 9, -7, t, H, H2, [win(-7.6, -6.2, H), win(-4.4, -3, H), door(-0.6, 0.6, H), win(3, 4.4, H), win(6.2, 7.6, H)], WALL, C);
  f.wallU(-9, 9, 7, t, H, H2, [win(-6.5, -5.1, H), win(5.1, 6.5, H)], WALL, C);
  f.wallV(-6.85, 6.85, -9, t, H, H2, [win(-4.5, -3.1, H), win(1.5, 2.9, H)], WALL, C);
  f.wallV(-6.85, 6.85, 9, t, H, H2, [win(-4.5, -3.1, H), win(1.5, 2.9, H)], WALL, C);
  f.wallV(-6.85, 6.85, -4, 0.18, H, H2, [door(-5.2, -4.1, H), door(1.5, 2.6, H)], IWALL);
  f.wallV(-6.85, 6.85, 4, 0.18, H, H2, [door(-5.2, -4.1, H), door(1.5, 2.6, H)], IWALL);
  f.wallU(-8.85, -4.09, -0.5, 0.18, H, H2, [], IWALL); f.wallU(4.09, 8.85, -0.5, 0.18, H, H2, [], IWALL);
  f.roof(-9.15, 9.15, -7.15, 7.15, H2, C);
  for (const u of [-4.6, -1.8, 1.8, 4.6]) f.box(u - 0.3, u + 0.3, -9.6, -9.0, 0, H - 0.3, 'column');
  f.box(-5.4, 5.4, -10.2, -7.15, H - 0.3, H, 'floor');
  f.box(-5.4, 5.4, -10.2, -10.0, H, H + 1.0, 'rail'); f.box(-5.4, -5.2, -10.0, -7.15, H, H + 1.0, 'rail'); f.box(5.2, 5.4, -10.0, -7.15, H, H + 1.0, 'rail');
  f.box(-2.4, 2.4, -11.0, -10.2, 0, 0.3, 'step');
  f.box(-0.9, 0.9, -0.9, 0.9, H2 + 0.25, H2 + 4.2, 'tower');
  f.deco('clock', 0, H2 + 3.2, -0.95, {}); f.deco('sign', 0, H + 1.6, -10.25, { w: 7.5, h: 0.7, t: 'TOWN HALL', c: 0x6b4f2a });
  f.floor(-8.85, 8.85, -6.85, 6.85, 0, 'tile2'); f.floor(-8.85, 8.85, -6.85, 6.85, H, 'wood');
  f.box(-8.4, -6.2, -5.0, -3.6, 0, 0.8, 'table'); f.box(6.2, 8.4, -5.0, -3.6, 0, 0.8, 'table'); f.box(-8.6, -7.8, 2.0, 6.0, 0, 1.9, 'shelf'); f.box(7.8, 8.6, 2.0, 6.0, 0, 1.9, 'shelf');
  f.box(-8.3, -6.3, 4.4, 5.6, H, H + 0.8, 'table'); f.box(6.3, 8.3, -4.0, -2.8, H, H + 0.8, 'table'); f.box(-3.6, -2.0, 4.6, 6.6, H, H + 1.9, 'shelf');
  f.loot(-6.5, 0, -2, 1); f.loot(6.5, 0, -2, 1); f.loot(-6.5, 0, 4, 1); f.loot(2.6, 0, -4.5, 1);
  f.loot(-6.5, H, -4.5, 2); f.loot(6.5, H, 4.5, 2); f.loot(-6.5, H, 3, 2); f.loot(2.5, H, 5.6, 1); f.loot(0, H, -8.6, 1);
}

/** two-storey motel 20 x 8: 5 rooms per floor, front walkway + exterior stairs (front at -v) */
export function motel(f: Frame, color: number) {
  const t = 0.25, H = 3.2, H2 = 6.4;
  const fr = (y0: number): Op[] => [-8, -4, 0, 4, 8].flatMap((c) => [door(c - 1.4, c - 0.4, y0), win(c + 0.3, c + 1.5, y0)]);
  f.wallU(-10, 10, -4, t, 0, H, fr(0), WALL, color); f.wallU(-10, 10, -4, t, H, H2, fr(H), WALL, color);
  f.wallU(-10, 10, 4, t, 0, H, [-8, -4, 0, 4, 8].map((c) => win(c - 0.5, c + 0.5, 0, 1.6, 2.3)), WALL, color);
  f.wallU(-10, 10, 4, t, H, H2, [-8, -4, 0, 4, 8].map((c) => win(c - 0.5, c + 0.5, H, 1.6, 2.3)), WALL, color);
  f.wallV(-3.875, 3.875, -10, t, 0, H2, [], WALL, color); f.wallV(-3.875, 3.875, 10, t, 0, H2, [], WALL, color);
  for (const u of [-6, -2, 2, 6]) f.wallV(-3.875, 3.875, u, 0.18, 0, H2, [], IWALL);
  for (const c of [-8, -4, 0, 4, 8]) for (const y of [0, H]) {
    f.box(c + 0.1, c + 1.85, 0.9, 3.85, y, y + 0.55, 'bed'); f.box(c - 1.9, c - 0.4, 2.2, 2.3, y, y + 2.3, 'iwall2');
  }
  f.box(-9.875, 9.875, -3.875, 3.875, H - 0.25, H, 'floor');
  f.roof(-10.1, 10.1, -4.1, 4.1, H2, color);
  f.box(-10, 12.4, -6.2, -4.125, H - 0.25, H, 'catwalk');
  f.box(-10, 10.9, -6.2, -6.05, H, H + 1.0, 'rail'); f.box(-10, -9.85, -6.05, -4.125, H, H + 1.0, 'rail');
  for (const u of [-9.6, -5, 0, 5]) f.box(u - 0.15, u + 0.15, -6.15, -5.85, 0, H - 0.25, 'column');
  f.stairs(11.2, 12.4, -4.125, 3.6, 0, H, 12, '-v');
  f.floor(-9.875, 9.875, -3.875, 3.875, 0, 'carpet'); f.floor(-9.875, 9.875, -3.875, 3.875, H, 'carpet');
  [-8, -4, 0, 4, 8].forEach((c, i) => { f.loot(c - 0.4, 0, 0, 1); f.loot(c - 0.4, H, 0, i % 2 ? 2 : 1); });
  f.deco('motelsign', -12, 0, -7, {}); f.box(-12.14, -11.86, -7.14, -6.86, 0, 6.5, 'pole', { custom: true });
}

/** garage / workshop 12 x 10, big door (front at -v) */
export function garage(f: Frame, color: number, name: string) {
  const t = 0.25, H = 4.5;
  f.wallU(-6, 6, -5, t, 0, H, [big(-4.5, 1, 3.6), door(2.8, 3.9)], WALL, color);
  f.wallU(-6, 6, 5, t, 0, H, [win(-4, -2.5, 0, 1.4, 2.5), door(2.6, 3.7)], WALL, color);
  f.wallV(-4.875, 4.875, -6, t, 0, H, [win(-1, 0.6, 0, 1.3, 2.5)], WALL, color); f.wallV(-4.875, 4.875, 6, t, 0, H, [win(0, 1.6, 0, 1.3, 2.5)], WALL, color);
  f.roof(-6.1, 6.1, -5.1, 5.1, H, color);
  f.box(-5.8, -1.8, 3.9, 4.8, 0, 1.0, 'counter'); f.box(4.6, 5.8, -3.5, 1.5, 0, 2.2, 'rack');
  car(f, -1.8, -0.2, 1, 0x7a2a22, false);
  f.box(2.2, 3.2, 1.6, 2.6, 0, 0.9, 'tires');
  f.floor(-5.875, 5.875, -4.875, 4.875, 0, 'concrete');
  f.deco('sign', -1.75, H - 0.5, -5.25, { w: 5.5, h: 0.75, t: name, c: 0x8a3a1c });
  f.deco('rollup', -1.75, 3.6, -5.12, { w: 5.5 });
  f.loot(3.6, 0, -2.5, 1); f.loot(-4.2, 0, 3.0, 1); f.loot(3.8, 0, 3.4, 1);
}

/** small cabin 6 x 6 (front at -v) */
export function cabin(f: Frame, tier = 1) {
  const t = 0.22, H = 3;
  f.wallU(-3, 3, -3, t, 0, H, [door(-0.5, 0.5), win(1.2, 2.3)], 'wood', 0x8a6a48);
  f.wallU(-3, 3, 3, t, 0, H, [win(-1.5, -0.3)], 'wood', 0x8a6a48);
  f.wallV(-2.89, 2.89, -3, t, 0, H, [win(-0.5, 0.7)], 'wood', 0x8a6a48); f.wallV(-2.89, 2.89, 3, t, 0, H, [], 'wood', 0x8a6a48);
  f.box(-3.2, 3.2, -3.2, 3.2, H, H + 0.25, 'roof'); f.deco('gable', 0, H + 0.25, 0, { w: 6.4, d: 6.4, h: 1.6, c: 0x5a4030 });
  f.box(-2.7, -1.0, 1.1, 2.7, 0, 0.55, 'bed'); f.box(1.4, 2.7, 1.6, 2.7, 0, 0.8, 'table');
  f.floor(-2.89, 2.89, -2.89, 2.89, 0, 'wood');
  f.loot(0.5, 0, 0.8, tier); f.loot(-2, 0, -1.8, tier);
}

/** barn 16 x 12 with hayloft (front at -v) */
export function barn(f: Frame) {
  const t = 0.25, H = 5, L = 3.1, C = 0x8a3328;
  f.wallU(-8, 8, -6, t, 0, H, [big(-2.5, 2.5, 4)], 'wood', C);
  f.wallU(-8, 8, 6, t, 0, H, [big(-2.5, 2.5, 4), win(4.5, 6, L, 1, 2)], 'wood', C);
  f.wallV(-5.875, 5.875, -8, t, 0, H, [win(-3, -1.6, 0, 1.4, 2.4), door(1.5, 2.6)], 'wood', C);
  f.wallV(-5.875, 5.875, 8, t, 0, H, [win(-3, -1.6, 0, 1.4, 2.4), win(2.0, 3.4, L, 1, 2)], 'wood', C);
  f.box(-7.875, 7.875, 1.5, 5.875, L - 0.25, L, 'floor');
  f.stairs(-7.875, -6.7, -5.2, 1.5, 0, L, 12, '+v');
  f.box(-6.6, 7.875, 1.5, 1.62, L, L + 1.0, 'rail');
  f.box(-8.1, 8.1, -6.1, 6.1, H, H + 0.2, 'roof'); f.deco('gable', 0, H + 0.2, 0, { w: 16.4, d: 12.4, h: 2.6, c: 0x6a2a22, r: 1 });
  for (const [u, v, y] of [[4, -3.5, 0], [5.3, -3.5, 0], [4.6, -3.5, 0.9], [-3, 3.5, L], [-1.7, 3.5, L], [5, 4.4, L], [3, -1, 0]] as const) f.box(u - 0.6, u + 0.6, v - 0.6, v + 0.6, y, y + 0.9, 'hay');
  f.floor(-7.875, 7.875, -5.875, 5.875, 0, 'hay');
  f.loot(1.5, L, 4, 2); f.loot(-5, L, 4.5, 2); f.loot(-4, 0, -3, 1); f.loot(5.5, 0, 2.5, 1);
}

// ------------------------------------------------------------------ props
/** car or wreck (custom box drawn from its deco); k: quarter turns of the long axis in the frame */
export function car(f: Frame, x: number, z: number, k: number, color: number, wreck = false) {
  const along = k % 2 === 0;
  const w = along ? 4.4 : 1.9, d = along ? 1.9 : 4.4;
  const b = f.box(x - w / 2, x + w / 2, z - d / 2, z + d / 2, 0, 1.45, 'car', { color, custom: true });
  const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2;
  f.s.deco.push({ k: wreck ? 'wreck' : 'car', x: cx, y: b.min[1], z: cz, c: color, r: ((f.k + k) % 4 + 4) % 4 });
}

/** world-space props bound to one map's arrays and terrain */
export function createKit(T: Terrain) {
  const sink: Sink = { boxes: [], deco: [], loot: [] };
  const { boxes, deco, loot } = sink;
  const F = (cx: number, cz: number, k: number, y = 0) => new Frame(sink, cx, cz, k, y);
  const G = F(0, 0, 0);
  /** prop base height on (possibly sloped) terrain: lowest corner, slightly sunk */
  const base = (x: number, z: number, w: number, d: number) => { const m = Math.min(T(x - w / 2, z - d / 2), T(x + w / 2, z - d / 2), T(x - w / 2, z + d / 2), T(x + w / 2, z + d / 2)); return m < -0.02 || m > 0.02 ? m - 0.05 : 0; };
  const kit = {
    ...sink, F, G, base,
    car: (x: number, z: number, k: number, color: number, wreck = false) => car(G, x, z, k, color, wreck),
    crate(x: number, z: number, s = 1.3, y = 0) { if (y === 0) y = base(x, z, s, s); G.box(x - s / 2, x + s / 2, z - s / 2, z + s / 2, y, y + s, 'crate'); },
    barrel(x: number, z: number) { const y = base(x, z, 0.64, 0.64); G.box(x - 0.32, x + 0.32, z - 0.32, z + 0.32, y, y + 0.95, 'barrel', { custom: true }); deco.push({ k: 'barrel', x, y, z, c: [0x8a2f22, 0x2f5a8a, 0x4a6a3a][Math.abs(Math.round(x * 7 + z * 3)) % 3] }); },
    container(x: number, z: number, along: boolean, color: number, level = 0) {
      const w = along ? 6.06 : 2.44, d = along ? 2.44 : 6.06;
      G.box(x - w / 2, x + w / 2, z - d / 2, z + d / 2, level * 2.6, level * 2.6 + 2.6, 'container', { color });
    },
    sandbags(x: number, z: number, along: boolean, len = 2.6) { const w = along ? len : 0.8, d = along ? 0.8 : len, y = base(x, z, w, d); G.box(x - w / 2, x + w / 2, z - d / 2, z + d / 2, y, y + 0.95, 'sandbag'); },
    /** axis aligned run, 1.1 m high (jumpable) */
    fence(x0: number, z0: number, x1: number, z1: number, mat = 'fence') {
      const t = 0.12; if (Math.abs(z1 - z0) < 0.01) G.box(Math.min(x0, x1), Math.max(x0, x1), z0 - t / 2, z0 + t / 2, 0, 1.1, mat); else G.box(x0 - t / 2, x0 + t / 2, Math.min(z0, z1), Math.max(z0, z1), 0, 1.1, mat);
    },
    rock(x: number, z: number, w: number, d: number, h: number) { const y0 = T(x, z) - 0.35; G.box(x - w / 2, x + w / 2, z - d / 2, z + d / 2, y0, y0 + h, 'rock', { custom: true }); deco.push({ k: 'rock', x, y: y0, z, w, d, h }); },
    tree(x: number, z: number, s = 1) { const y = T(x, z); G.box(x - 0.22, x + 0.22, z - 0.22, z + 0.22, y - 0.2, y + 3.2 * s, 'trunk', { custom: true }); deco.push({ k: 'tree', x, y, z, v: s }); },
    pole(x: number, z: number) { G.box(x - 0.14, x + 0.14, z - 0.14, z + 0.14, 0, 7, 'pole', { custom: true }); deco.push({ k: 'pole', x, y: 0, z }); },
    dumpster(x: number, z: number, along: boolean) { const w = along ? 2 : 1.25, d = along ? 1.25 : 2; G.box(x - w / 2, x + w / 2, z - d / 2, z + d / 2, 0, 1.35, 'dumpster', { color: 0x2f5a3a }); },
    bench(x: number, z: number, along: boolean) { const w = along ? 1.8 : 0.55, d = along ? 0.55 : 1.8; G.box(x - w / 2, x + w / 2, z - d / 2, z + d / 2, 0, 0.5, 'bench'); },
    streetLamp(x: number, z: number, k: number) { G.box(x - 0.1, x + 0.1, z - 0.1, z + 0.1, 0, 5.5, 'pole', { custom: true }); deco.push({ k: 'streetlamp', x, y: 0, z, r: k }); },
    outdoorLoot(x: number, z: number, tier = 0) { loot.push([x, round(T(x, z)), z, tier]); },
    /**
     * flatbed truck carrying a container: cab + chassis (custom box, drawn from the 'truck' deco) and the
     * container on the bed (regular container box). dir: +1 cab toward +x (or +z when !alongX), -1 the other way.
     */
    truck(x: number, z: number, alongX: boolean, dir: 1 | -1, color: number, contColor: number) {
      const L2 = 4.6, W2 = 1.25, bedTop = 1.25, cab = 2.3;
      const P = (s: number, t: number): [number, number] => (alongX ? [x + s * dir, z + t] : [x + t, z + s * dir]);
      const bx = (s0: number, s1: number, t0: number, t1: number, y0: number, y1: number, mat: string, ex: Partial<Box> = {}) => {
        const a = P(s0, t0), b = P(s1, t1);
        G.box(Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[1], b[1]), y0, y1, mat, ex);
      };
      bx(L2 - cab, L2, -W2, W2, 0, 2.9, 'truck', { color, custom: true }); // cab
      bx(-L2, L2 - cab, -W2, W2, 0, bedTop, 'truck', { color, custom: true }); // chassis + bed
      bx(-L2 + 0.1, L2 - cab - 0.15, -1.22, 1.22, bedTop, bedTop + 2.6, 'container', { color: contColor });
      deco.push({ k: 'truck', x, y: 0, z, c: color, r: alongX ? (dir > 0 ? 0 : 2) : dir > 0 ? 1 : 3, w: 2 * L2, d: 2 * W2 });
    },
    /** market stall: counter (collision) with a striped canopy on poles and produce crates (deco 'stall') */
    stall(x: number, z: number, alongX: boolean, w = 2.6, d = 0.9, front: 1 | -1 = 1, color?: number) {
      const hw = alongX ? w / 2 : d / 2, hd = alongX ? d / 2 : w / 2;
      G.box(x - hw, x + hw, z - hd, z + hd, 0, 0.95, 'counter');
      deco.push({ k: 'stall', x, y: 0, z, w, d, r: alongX ? (front > 0 ? 2 : 0) : front > 0 ? 1 : 3, c: color });
    },
  };
  return kit;
}
export type Kit = ReturnType<typeof createKit>;
