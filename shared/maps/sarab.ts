// "Sarab" — an abandoned desert-edge town for battle royale (160 x 160 m).
// Town core around a crossroads (town hall, gas station, shops, motel), residential NW, industrial NE
// (warehouses + container yard), farm SW, hills + radio tower SE, junkyard W, dry river bed + bridge E.
// Pure data (runs on the server): buildings are parametric templates emitting collision boxes, visual
// details (deco) and loot spots in a local frame rotated by quarter turns.
import type { Box, Deco, MapDef, Hill, Channel } from './types';
import { terrainHeight } from '../physics';

const boxes: Box[] = [];
const deco: Deco[] = [];
const loot: [number, number, number, number][] = [];
const HALF = 80;

// ------------------------------------------------------------------ terrain
const hills: Hill[] = [
  { x: 32, z: 66, r: 18, h: 6.5 }, // radio hill (SE)
  { x: 52, z: 70, r: 14, h: 3.5 },
  { x: -74, z: -76, r: 14, h: 5 }, // NW corner
  { x: -76, z: 40, r: 16, h: 3.2 },
  { x: 74, z: -62, r: 14, h: 4 },
  { x: 76, z: 30, r: 12, h: 3 },
  { x: 8, z: 74, r: 12, h: 2.2 },
  { x: -46, z: 74, r: 12, h: 1.6 },
];
const channels: Channel[] = [{ pts: [[60, -90], [63, -40], [60, 0], [64, 40], [61, 90]], w: 9, d: 3.2 }];
const T = (x: number, z: number) => terrainHeight({ hills, channels }, x, z);
/** prop base height on (possibly sloped) terrain: lowest corner, slightly sunk */
const base = (x: number, z: number, w: number, d: number) => { const m = Math.min(T(x - w / 2, z - d / 2), T(x + w / 2, z - d / 2), T(x - w / 2, z + d / 2), T(x + w / 2, z + d / 2)); return m < -0.02 || m > 0.02 ? m - 0.05 : 0; };

// ------------------------------------------------------------------ frame helpers
type Op = { a: number; b: number; y0: number; y1: number; kind?: 'door' | 'win' | 'shop' | 'big' };
class F {
  constructor(public cx: number, public cz: number, public k: number, public y = 0) {}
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
    boxes.push(bx); return bx;
  }
  deco(k: string, u: number, y: number, v: number, o: Partial<Deco> = {}, rl = 0) {
    const [x, z] = this.p(u, v); deco.push({ k, x, y: this.y + y, z, ...o, r: ((this.k + rl + (o.r ?? 0)) % 4 + 4) % 4 });
  }
  loot(u: number, y: number, v: number, tier: number) { const [x, z] = this.p(u, v); loot.push([round(x), round(this.y + y), round(z), tier]); }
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
  /** straight stairs: footprint u0..u1 x v0..v1, n solid steps rising toward dir */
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
    deco.push({ k: 'floor', x: (x0 + x1) / 2, y: this.y + y + 0.012, z: (z0 + z1) / 2, w: Math.abs(x1 - x0), d: Math.abs(z1 - z0), t: kind, r: 0 });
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
const round = (v: number) => Math.round(v * 100) / 100;
const D = (y0 = 0): Op => ({ a: 0, b: 0, y0, y1: y0 + 2.25, kind: 'door' });
const at = (o: Op, a: number, b: number): Op => ({ ...o, a, b });
const door = (a: number, b: number, y0 = 0): Op => ({ a, b, y0, y1: y0 + 2.25, kind: 'door' });
const win = (a: number, b: number, y0 = 0, sill = 1.0, head = 2.15): Op => ({ a, b, y0: y0 + sill, y1: y0 + head, kind: 'win' });
const shop = (a: number, b: number, y0 = 0): Op => ({ a, b, y0: y0 + 0.42, y1: y0 + 2.7, kind: 'shop' });
void D; void at;

const WALL = 'plaster', IWALL = 'iwall';
const PAL = { sand: 0xd8c3a0, rose: 0xcfa08a, mint: 0xa9c2a8, sky: 0xa8bcc8, ochre: 0xd6ad6c, white: 0xe2ddd2, grey: 0xb3afa6, brick: 0xa8664c };

// ------------------------------------------------------------------ building templates
/** 1-storey house 10 x 8 (front at -v) */
function house1(f: F, color: number, tier = 1) {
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
function house2(f: F, color: number, tier = 1) {
  const t = 0.25, H = 3.2, H2 = 6.2;
  // ground floor
  f.wallU(-6, 6, -4.5, t, 0, H, [win(-5, -3.8), door(-1, 0.2), win(1.5, 2.7)], WALL, color);
  f.wallU(-6, 6, 4.5, t, 0, H, [win(-4.4, -3.2), door(1.6, 2.7)], WALL, color);
  f.wallV(-4.375, 4.375, -6, t, 0, H, [win(-2.6, -1.4), win(1.6, 2.8)], WALL, color);
  f.wallV(-4.375, 4.375, 6, t, 0, H, [win(-0.4, 0.8)], WALL, color);
  f.wallU(-5.875, 4.3, 0.5, 0.16, 0, H, [door(-2.6, -1.5), door(1.4, 2.4)], IWALL);
  // stairs along +u wall, rising toward +v, hole in the slab above
  f.stairs(4.5, 5.875, -3.4, 2.6, 0, H, 12, '+v');
  f.box(4.5, 5.875, 2.6, 4.375, 0, H, 'stairs'); // landing block
  f.box(-5.875, 4.45, -4.375, 4.375, H - 0.25, H, 'floor'); // slab (west of hole)
  f.box(4.45, 5.875, -4.375, -3.4, H - 0.25, H, 'floor');
  f.box(4.33, 4.45, -3.4, 2.0, H, H + 1.0, 'rail');
  // upper floor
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
function shops(f: F, names: string[], color: number) {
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
function warehouse(f: F, color: number, name: string) {
  const t = 0.3, H = 8, M = 3.45;
  f.wallU(-12, 12, -8, t, 0, H, [{ a: -3, b: 3, y0: 0, y1: 5, kind: 'big' }, door(6.5, 7.7), win(-10, -6, 0, 5.4, 6.8), win(8.5, 11, 0, 5.4, 6.8)], 'metal', color);
  f.wallU(-12, 12, 8, t, 0, H, [{ a: -3, b: 3, y0: 0, y1: 5, kind: 'big' }, win(-10, -5, 0, 5.4, 6.8), win(5, 10, 0, 5.4, 6.8)], 'metal', color);
  f.wallV(-7.85, 7.85, -12, t, 0, H, [door(-1.2, 0), win(-6, -3, 0, 5.4, 6.8), win(3, 6, 0, 5.4, 6.8)], 'metal', color);
  f.wallV(-7.85, 7.85, 12, t, 0, H, [door(-1.2, 0), win(-6, -3, 0, 5.4, 6.8)], 'metal', color);
  f.box(-11.85, 11.85, 3.5, 7.85, M - 0.25, M, 'catwalk');
  f.stairs(0.6, 7.2, 2.3, 3.5, 0, M, 12, '+u', 'mstairs');
  f.box(7.2, 8.6, 2.3, 3.5, 0, M, 'catwalk');
  f.box(-11.85, 0.6, 3.5, 3.6, M, M + 1.05, 'rail'); f.box(8.6, 11.85, 3.5, 3.6, M, M + 1.05, 'rail');
  for (const u of [-8, -2, 4, 10]) f.box(u - 0.15, u + 0.15, 3.55, 3.85, 0, M - 0.25, 'column');
  f.roof(-12.15, 12.15, -8.15, 8.15, H, color);
  // racks and crates
  for (const [u, v] of [[-8, -3.5], [-8, 0], [7.5, -4], [7.5, -1]] as const) f.box(u - 2.6, u + 2.6, v - 0.55, v + 0.55, 0, 2.6, 'rack');
  for (const [u, v, s, h] of [[-2, -5.5, 1.3, 1.3], [-0.6, -5.4, 1.3, 1.3], [-1.3, -5.45, 1.2, 2.5], [3.5, 0.5, 1.4, 1.4], [-10.6, 6.5, 1.3, M + 1.3]] as const) f.box(u - s / 2, u + s / 2, v - s / 2, v + s / 2, h > 2 && h > M ? M : 0, h > M ? h : h, 'crate');
  f.box(-5.5, -3.3, 5.3, 6.5, M, M + 1.2, 'crate');
  f.floor(-11.85, 11.85, -7.85, 7.85, 0, 'concrete');
  f.deco('sign', 0, 6.2, -8.35, { w: 7, h: 1.1, t: name, c: 0x30404d });
  f.deco('rollup', 0, 5.0, -8.15, { w: 6 }); f.deco('rollup', 0, 5.0, 8.15, { w: 6, r: 2 });
  f.loot(-7, M, 5.8, 2); f.loot(0, M, 6.2, 2); f.loot(7, M, 5.8, 2); f.loot(-8, 0, -6.2, 1); f.loot(7.5, 0, 1.6, 1); f.loot(-2, 0, 1.5, 1); f.loot(3, 0, -5.8, 1);
}

/** town hall 18 x 14, two floors (3.6), grand stairs, portico with roof balcony (front at -v) */
function townHall(f: F) {
  const t = 0.3, H = 3.6, H2 = 7.0, C = PAL.white;
  f.wallU(-9, 9, -7, t, 0, H, [win(-7.6, -6.2), win(-4.4, -3), { a: -1.5, b: 1.5, y0: 0, y1: 2.9, kind: 'door' }, win(3, 4.4), win(6.2, 7.6)], WALL, C);
  f.wallU(-9, 9, 7, t, 0, H, [win(-6.5, -5.1), door(-0.6, 0.6), win(5.1, 6.5)], WALL, C);
  f.wallV(-6.85, 6.85, -9, t, 0, H, [door(-4.5, -3.4), win(1.5, 2.9)], WALL, C);
  f.wallV(-6.85, 6.85, 9, t, 0, H, [win(-4.5, -3.1), door(1.8, 2.9)], WALL, C);
  // interior: offices left/right of the hall
  f.wallV(-6.85, 6.85, -4, 0.18, 0, H, [door(-2.8, -1.7), door(3.2, 4.3)], IWALL);
  f.wallV(-6.85, 6.85, 4, 0.18, 0, H, [door(-2.8, -1.7), door(3.2, 4.3)], IWALL);
  f.wallU(-8.85, -4.09, 0.5, 0.18, 0, H, [], IWALL); f.wallU(4.09, 8.85, 0.5, 0.18, 0, H, [], IWALL);
  // grand stairs: center back, rising toward +v
  f.stairs(-1.1, 1.1, -0.6, 5.0, 0, H, 14, '+v');
  f.box(-1.1, 1.1, 5.0, 6.85, 0, H, 'stairs');
  // slab with stair hole
  f.box(-8.85, -1.15, -6.85, 6.85, H - 0.3, H, 'floor'); f.box(1.15, 8.85, -6.85, 6.85, H - 0.3, H, 'floor'); f.box(-1.15, 1.15, -6.85, -0.6, H - 0.3, H, 'floor');
  f.box(-1.27, -1.15, -0.6, 4.4, H, H + 1.0, 'rail'); f.box(1.15, 1.27, -0.6, 4.4, H, H + 1.0, 'rail');
  // upper floor
  f.wallU(-9, 9, -7, t, H, H2, [win(-7.6, -6.2, H), win(-4.4, -3, H), door(-0.6, 0.6, H), win(3, 4.4, H), win(6.2, 7.6, H)], WALL, C);
  f.wallU(-9, 9, 7, t, H, H2, [win(-6.5, -5.1, H), win(5.1, 6.5, H)], WALL, C);
  f.wallV(-6.85, 6.85, -9, t, H, H2, [win(-4.5, -3.1, H), win(1.5, 2.9, H)], WALL, C);
  f.wallV(-6.85, 6.85, 9, t, H, H2, [win(-4.5, -3.1, H), win(1.5, 2.9, H)], WALL, C);
  f.wallV(-6.85, 6.85, -4, 0.18, H, H2, [door(-5.2, -4.1, H), door(1.5, 2.6, H)], IWALL);
  f.wallV(-6.85, 6.85, 4, 0.18, H, H2, [door(-5.2, -4.1, H), door(1.5, 2.6, H)], IWALL);
  f.wallU(-8.85, -4.09, -0.5, 0.18, H, H2, [], IWALL); f.wallU(4.09, 8.85, -0.5, 0.18, H, H2, [], IWALL);
  f.roof(-9.15, 9.15, -7.15, 7.15, H2, C);
  // portico: columns + balcony slab with balustrade
  for (const u of [-4.6, -1.8, 1.8, 4.6]) f.box(u - 0.3, u + 0.3, -9.6, -9.0, 0, H - 0.3, 'column');
  f.box(-5.4, 5.4, -10.2, -7.15, H - 0.3, H, 'floor');
  f.box(-5.4, 5.4, -10.2, -10.0, H, H + 1.0, 'rail'); f.box(-5.4, -5.2, -10.0, -7.15, H, H + 1.0, 'rail'); f.box(5.2, 5.4, -10.0, -7.15, H, H + 1.0, 'rail');
  f.box(-2.4, 2.4, -11.0, -10.2, 0, 0.3, 'step'); // entrance step
  f.box(-0.9, 0.9, -0.9, 0.9, H2 + 0.25, H2 + 4.2, 'tower'); // clock tower on the roof
  f.deco('clock', 0, H2 + 3.2, -0.95, {}); f.deco('sign', 0, H + 1.6, -10.25, { w: 7.5, h: 0.7, t: 'TOWN HALL', c: 0x6b4f2a });
  f.floor(-8.85, 8.85, -6.85, 6.85, 0, 'tile2'); f.floor(-8.85, 8.85, -6.85, 6.85, H, 'wood');
  f.box(-8.4, -6.2, -5.0, -3.6, 0, 0.8, 'table'); f.box(6.2, 8.4, -5.0, -3.6, 0, 0.8, 'table'); f.box(-8.6, -7.8, 2.0, 6.0, 0, 1.9, 'shelf'); f.box(7.8, 8.6, 2.0, 6.0, 0, 1.9, 'shelf');
  f.box(-8.3, -6.3, 4.4, 5.6, H, H + 0.8, 'table'); f.box(6.3, 8.3, -4.0, -2.8, H, H + 0.8, 'table'); f.box(-3.6, -2.0, 4.6, 6.6, H, H + 1.9, 'shelf');
  f.loot(-6.5, 0, -2, 1); f.loot(6.5, 0, -2, 1); f.loot(-6.5, 0, 4, 1); f.loot(2.6, 0, -4.5, 1);
  f.loot(-6.5, H, -4.5, 2); f.loot(6.5, H, 4.5, 2); f.loot(-6.5, H, 3, 2); f.loot(2.5, H, 5.6, 1); f.loot(0, H, -8.6, 1);
}

/** two-storey motel 20 x 8: 5 rooms per floor, front walkway + exterior stairs (front at -v) */
function motel(f: F, color: number) {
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
  // walkway + railing + posts, stairs at the east end
  f.box(-10, 12.4, -6.2, -4.125, H - 0.25, H, 'catwalk');
  f.box(-10, 10.9, -6.2, -6.05, H, H + 1.0, 'rail'); f.box(-10, -9.85, -6.05, -4.125, H, H + 1.0, 'rail');
  for (const u of [-9.6, -5, 0, 5]) f.box(u - 0.15, u + 0.15, -6.15, -5.85, 0, H - 0.25, 'column');
  f.stairs(11.2, 12.4, -4.125, 3.6, 0, H, 12, '-v');
  f.floor(-9.875, 9.875, -3.875, 3.875, 0, 'carpet'); f.floor(-9.875, 9.875, -3.875, 3.875, H, 'carpet');
  [-8, -4, 0, 4, 8].forEach((c, i) => { f.loot(c - 0.4, 0, 0, 1); f.loot(c - 0.4, H, 0, i % 2 ? 2 : 1); });
  f.deco('motelsign', -12, 0, -7, {}); f.box(-12.14, -11.86, -7.14, -6.86, 0, 6.5, 'pole', { custom: true }); // sign pole collides
}

/** garage / workshop 12 x 10, big door (front at -v) */
function garage(f: F, color: number, name: string) {
  const t = 0.25, H = 4.5;
  f.wallU(-6, 6, -5, t, 0, H, [{ a: -4.5, b: 1, y0: 0, y1: 3.6, kind: 'big' }, door(2.8, 3.9)], WALL, color);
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
function cabin(f: F, tier = 1) {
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
function barn(f: F) {
  const t = 0.25, H = 5, L = 3.1, C = 0x8a3328;
  f.wallU(-8, 8, -6, t, 0, H, [{ a: -2.5, b: 2.5, y0: 0, y1: 4, kind: 'big' }], 'wood', C);
  f.wallU(-8, 8, 6, t, 0, H, [{ a: -2.5, b: 2.5, y0: 0, y1: 4, kind: 'big' }, win(4.5, 6, L, 1, 2)], 'wood', C);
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
function car(f: F | null, x: number, z: number, k: number, color: number, wreck = false) {
  const along = k % 2 === 0; // long axis along local u
  const w = along ? 4.4 : 1.9, d = along ? 1.9 : 4.4;
  const fr = f ?? new F(0, 0, 0);
  const b = fr.box(x - w / 2, x + w / 2, z - d / 2, z + d / 2, 0, 1.45, 'car', { color, custom: true });
  const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2;
  deco.push({ k: wreck ? 'wreck' : 'car', x: cx, y: b.min[1], z: cz, c: color, r: ((fr.k + k) % 4 + 4) % 4 });
}
const G = new F(0, 0, 0);
function crate(x: number, z: number, s = 1.3, y = 0) { if (y === 0) y = base(x, z, s, s); G.box(x - s / 2, x + s / 2, z - s / 2, z + s / 2, y, y + s, 'crate'); }
function barrel(x: number, z: number) { const y = base(x, z, 0.64, 0.64); G.box(x - 0.32, x + 0.32, z - 0.32, z + 0.32, y, y + 0.95, 'barrel', { custom: true }); deco.push({ k: 'barrel', x, y, z, c: [0x8a2f22, 0x2f5a8a, 0x4a6a3a][Math.abs(Math.round(x * 7 + z * 3)) % 3] }); }
function container(x: number, z: number, along: boolean, color: number, level = 0) {
  const w = along ? 6.06 : 2.44, d = along ? 2.44 : 6.06;
  G.box(x - w / 2, x + w / 2, z - d / 2, z + d / 2, level * 2.6, level * 2.6 + 2.6, 'container', { color });
}
function sandbags(x: number, z: number, along: boolean, len = 2.6) { const w = along ? len : 0.8, d = along ? 0.8 : len, y = base(x, z, w, d); G.box(x - w / 2, x + w / 2, z - d / 2, z + d / 2, y, y + 0.95, 'sandbag'); }
function fence(x0: number, z0: number, x1: number, z1: number, mat = 'fence') { // axis aligned run, 1.1 m high (jumpable)
  const t = 0.12; if (Math.abs(z1 - z0) < 0.01) G.box(Math.min(x0, x1), Math.max(x0, x1), z0 - t / 2, z0 + t / 2, 0, 1.1, mat); else G.box(x0 - t / 2, x0 + t / 2, Math.min(z0, z1), Math.max(z0, z1), 0, 1.1, mat);
}
function rock(x: number, z: number, w: number, d: number, h: number) {
  const y0 = T(x, z) - 0.35; G.box(x - w / 2, x + w / 2, z - d / 2, z + d / 2, y0, y0 + h, 'rock', { custom: true }); deco.push({ k: 'rock', x, y: y0, z, w, d, h });
}
function tree(x: number, z: number, s = 1) { const y = T(x, z); G.box(x - 0.22, x + 0.22, z - 0.22, z + 0.22, y - 0.2, y + 3.2 * s, 'trunk', { custom: true }); deco.push({ k: 'tree', x, y, z, v: s }); }
function pole(x: number, z: number) { G.box(x - 0.14, x + 0.14, z - 0.14, z + 0.14, 0, 7, 'pole', { custom: true }); deco.push({ k: 'pole', x, y: 0, z }); }
function dumpster(x: number, z: number, along: boolean) { const w = along ? 2 : 1.25, d = along ? 1.25 : 2; G.box(x - w / 2, x + w / 2, z - d / 2, z + d / 2, 0, 1.35, 'dumpster', { color: 0x2f5a3a }); }
function bench(x: number, z: number, along: boolean) { const w = along ? 1.8 : 0.55, d = along ? 0.55 : 1.8; G.box(x - w / 2, x + w / 2, z - d / 2, z + d / 2, 0, 0.5, 'bench'); }
function streetLamp(x: number, z: number, k: number) { G.box(x - 0.1, x + 0.1, z - 0.1, z + 0.1, 0, 5.5, 'pole', { custom: true }); deco.push({ k: 'streetlamp', x, y: 0, z, r: k }); }
function outdoorLoot(x: number, z: number, tier = 0) { loot.push([x, round(T(x, z)), z, tier]); }

// ------------------------------------------------------------------ layout
// roads (x0, z0, x1, z1, kind)
const roads: [number, number, number, number, string][] = [
  [-4, -80, 4, 80, 'asphalt'], [-80, -4, 51, 4, 'asphalt'], [71, -4, 80, 4, 'asphalt'],
  [-62, -40, 52, -34, 'asphalt'], [-62, 34, 52, 40, 'asphalt'], [-40, -62, -34, 62, 'asphalt'], [34, -62, 40, 62, 'asphalt'],
  [-6, -6, 6, 6, 'plaza'],
  [10, -30, 30, -20, 'lot'], [8, 8, 32, 20, 'lot'], [6, -18, 26, -7, 'lot'],
  [-60, 44, -44, 47, 'dirt'], [-30, 40, -27, 54, 'dirt'], [40, 20, 51, 23, 'dirt'], [12, 40, 15, 48, 'dirt'],
];

// --- town core
townHall(new F(-19, -21, 2)); // front faces south (+z) toward the crossroads plaza
// plaza between the town hall and the cross street
G.box(-21.2, -16.8, -8.6, -6.2, 0, 0.9, 'planter'); deco.push({ k: 'statue', x: -19, y: 0.9, z: -7.4 }); G.box(-19.45, -18.55, -7.85, -6.95, 0.9, 3.4, 'statue', { custom: true });
bench(-25, -8, true); bench(-13, -8, true); streetLamp(-28, -7, 0); streetLamp(-10, -7, 0); outdoorLoot(-27, -11); outdoorLoot(-11, -11);

// gas station (NE inner): canopy, pumps, kiosk, garage
{
  const cx = 17, cz = -13;
  for (const [u, v] of [[-6, -3.6], [6, -3.6], [-6, 3.6], [6, 3.6]]) G.box(cx + u - 0.25, cx + u + 0.25, cz + v - 0.25, cz + v + 0.25, 0, 4.6, 'column');
  G.box(cx - 7.5, cx + 7.5, cz - 5, cz + 5, 4.6, 5.1, 'canopy');
  for (const u of [-3, 3]) for (const v of [-1.2, 1.2]) G.box(cx + u - 0.35, cx + u + 0.35, cz + v - 0.55, cz + v + 0.55, 0, 1.6, 'pump');
  for (const u of [-3, 3]) G.box(cx + u - 0.6, cx + u + 0.6, cz - 2.0, cz + 2.0, 0, 0.2, 'step');
  deco.push({ k: 'sign', x: cx, y: 4.85, z: cz - 5.05, w: 8, h: 0.45, t: 'SARAB FUEL', c: 0xb8361f, r: 0 });
  deco.push({ k: 'pricesign', x: 6.5, y: 0, z: -7.5 }); G.box(6.37, 6.63, -7.63, -7.37, 0, 2.3, 'pole', { custom: true }); // price-sign pole collides
  const kiosk = new F(29, -13, 3);
  kiosk.wallU(-4.5, 4.5, -3.5, 0.22, 0, 3.4, [shop(-3.6, -0.8), door(0.2, 1.3), shop(2, 3.8)], WALL, PAL.white);
  kiosk.wallU(-4.5, 4.5, 3.5, 0.22, 0, 3.4, [door(2.6, 3.6)], WALL, PAL.white);
  kiosk.wallV(-3.39, 3.39, -4.5, 0.22, 0, 3.4, [win(-1, 0.4)], WALL, PAL.white); kiosk.wallV(-3.39, 3.39, 4.5, 0.22, 0, 3.4, [], WALL, PAL.white);
  kiosk.roof(-4.6, 4.6, -3.6, 3.6, 3.4, PAL.white);
  kiosk.box(-3.8, -1.6, 0.4, 1.2, 0, 1.0, 'counter'); kiosk.box(0.5, 4.2, 2.6, 3.3, 0, 1.8, 'shelf'); kiosk.box(1.0, 3.5, -0.4, 0.4, 0, 1.4, 'shelf');
  kiosk.floor(-4.39, 4.39, -3.39, 3.39, 0, 'tile');
  kiosk.loot(-2.5, 0, -1.6, 1); kiosk.loot(2.4, 0, 1.6, 1);
  garage(new F(20, -26, 3), PAL.grey, 'AUTO REPAIR');
  dumpster(31, -24, false); crate(9.5, -21.5); barrel(10.5, -20.4); barrel(11.2, -21.3);
  car(null, 13, -19, 0, 0x2a4f7a); outdoorLoot(24, -18.6); outdoorLoot(9, -13);
}

// shops + diner (SW inner)
shops(new F(-11, 20, 1), ['MARKET', 'PHARMACY', 'HARDWARE'], PAL.sand); // storefronts face east (Main St)
shops(new F(-28, 16, 0), ['DINER'], PAL.rose);
dumpster(-18, 31, true); crate(-19.5, 8.5, 1.2); crate(-19.5, 8.5, 1.2, 1.2); barrel(-31, 26); barrel(-30.2, 26.8);
car(null, -29, 27, 0, 0x8a8f96, true); car(null, -25, 8.5, 0, 0x3a6a4a); bench(-6.6, 12, false);
streetLamp(-7, 30, 1); outdoorLoot(-22, 26); outdoorLoot(-32, 9);

// motel + parking (SE inner)
motel(new F(20, 27, 0), PAL.ochre);
for (const [x, c, k] of [[11, 0xa33b2a, 1], [16, 0x2c4f7c, 1], [27, 0xd8d4c8, 1]] as const) car(null, x, 14, k, c);
car(null, 23, 9.5, 0, 0x4a4a4a, true);
G.box(8, 32, 19.6, 19.8, 0, 0.18, 'curb'); sandbags(31, 10, false); crate(7.5, 22); outdoorLoot(13, 10); outdoorLoot(30, 16);

// crossroads details
for (const [x, z] of [[-7, -7], [7, -7], [-7, 7], [7, 7]] as const) streetLamp(x, z, 0);
car(null, 0.5, 18, 1, 0x6b5a3a, true); car(null, -1.5, -24, 1, 0x3a3f46, true); car(null, -48, 1.5, 0, 0x7d2f2a, true);
for (const [x, z] of [[2.2, -48], [-2.2, 52], [22, 0.8], [-24, -1.2]] as const) G.box(x - 1.2, x + 1.2, z - 0.35, z + 0.35, 0, 0.95, 'barrier');
outdoorLoot(-2.6, 30); outdoorLoot(2.8, -30); outdoorLoot(30, -1.5); outdoorLoot(-30, 1.8);

// --- residential NW
house2(new F(-52, -52, 2), PAL.sky); house1(new F(-31, -51, 2), PAL.rose); house2(new F(-13, -52, 2), PAL.mint);
house1(new F(-55, -70, 0), PAL.sand); house1(new F(-30, -70, 0), PAL.white); house2(new F(-12, -70, 0), PAL.ochre);
for (const x of [-63, -42, -22]) fence(x, -63, x, -46);
fence(-63, -62.5, -4.5, -62.5); fence(-63, -46, -60, -46);
for (const [x, z] of [[-39.5, -58], [-21, -59], [-59.5, -58]] as const) tree(x, z, 1.1);
crate(-40, -66); crate(-21, -74, 1.1); barrel(-46, -66); car(null, -24, -44.5, 0, 0x5a6d7a); car(null, -46, -44.5, 0, 0xb59b5a, true);
outdoorLoot(-45, -61); outdoorLoot(-25, -63.5); outdoorLoot(-6.5, -60); outdoorLoot(-60, -64);

// --- west: houses + junkyard + water tower
house2(new F(-54, -22, 1), PAL.grey); house1(new F(-54, 24, 1), PAL.sand); cabin(new F(-70, 8, 1));
{ // junkyard: stacked wrecks and tyres inside a broken fence
  const W = [[-72, -6, 0], [-67, -10, 1], [-63, -3, 0], [-74, -15, 1], [-65, -19, 0], [-71, -25, 0]] as const;
  W.forEach(([x, z, k], i) => {
    car(null, x, z, k, [0x6a4a3a, 0x4a5a6a, 0x7a6a3a, 0x5a3a3a][i % 4], true);
    if (i % 2 === 0) { G.box(x - (k ? 0.95 : 2.2), x + (k ? 0.95 : 2.2), z - (k ? 2.2 : 0.95), z + (k ? 2.2 : 0.95), 1.45, 2.9, 'car', { color: 0x5a5048, custom: true }); deco.push({ k: 'wreck', x, y: 1.45, z, c: 0x5a5048, r: (k + 1) % 4 }); }
  });
  for (const [x, z] of [[-67, -1.5], [-61, -12], [-76, -20]] as const) G.box(x - 0.8, x + 0.8, z - 0.8, z + 0.8, 0, 1.2, 'tires');
  fence(-78, 2, -60, 2); fence(-60, 2, -60, -8); fence(-60, -14, -60, -30); fence(-78, -30, -62, -30);
  outdoorLoot(-64, -13.5, 1); outdoorLoot(-69, -17.5); outdoorLoot(-62, -24);
}
{ // water tower
  const x = -62, z = 16;
  for (const [u, v] of [[-2.2, -2.2], [2.2, -2.2], [-2.2, 2.2], [2.2, 2.2]]) G.box(x + u - 0.2, x + u + 0.2, z + v - 0.2, z + v + 0.2, 0, 9, 'pole', { custom: true });
  G.box(x - 2.6, x + 2.6, z - 2.6, z + 2.6, 9, 13.5, 'tank', { custom: true }); deco.push({ k: 'watertower', x, y: 0, z });
  crate(x + 3.6, z + 1); outdoorLoot(x, z + 0.5);
}

// --- industrial NE: warehouses + container yard
warehouse(new F(18, -63, 0), 0x7f8c8d, 'SARAB LOGISTICS');
warehouse(new F(43, -66, 1), 0x8a6d4f, 'DEPOT 2');
{
  const C = [0x2c5f8a, 0x9c3b2a, 0x3e6b45, 0xc06a26, 0x6d7178, 0x2f7d7a, 0xc9a032];
  const yard: [number, number, boolean, number, number][] = [
    [10, -46, true, 0, 0], [16.5, -46, true, 1, 0], [16.5, -46, true, 2, 1], [26, -47, false, 3, 0], [31, -44.5, true, 4, 0],
    [40, -46, true, 5, 0], [46.5, -46, true, 6, 0], [40, -46, true, 0, 1], [24, -53, true, 1, 0], [51.5, -50, false, 2, 0],
  ];
  for (const [x, z, a, c, l] of yard) container(x, z, a, C[c], l);
  crate(35, -51, 1.4); crate(36.4, -51, 1.4); crate(35.7, -51, 1.2, 1.4); barrel(30, -53); barrel(30.7, -53.6); barrel(13, -51.5);
  sandbags(4.8, -53, false); pole(33, -42); pole(6, -42);
  outdoorLoot(20.5, -48.6, 1); outdoorLoot(43.2, -49.6, 1); outdoorLoot(28, -43); outdoorLoot(4.8, -58); outdoorLoot(53, -58);
}

// --- farm SW
barn(new F(-30, 60, 0));
house2(new F(-56, 54, 1), PAL.white, 1);
{ // silo (two crossed boxes approximate the cylinder)
  const x = -15, z = 58;
  G.box(x - 2.3, x + 2.3, z - 1.5, z + 1.5, 0, 12, 'silo', { custom: true }); G.box(x - 1.5, x + 1.5, z - 2.3, z + 2.3, 0, 12, 'silo', { custom: true });
  deco.push({ k: 'silo', x, y: 0, z });
}
for (let i = 0; i < 6; i++) G.box(-50 + i * 4.2, -48.8 + i * 4.2, 69, 76, 0, 0.35, 'crops'); // furrow beds (steppable)
for (const [x, z] of [[-40, 52], [-21, 66], [-44, 66], [-12, 70]] as const) G.box(x - 0.6, x + 0.6, z - 0.6, z + 0.6, 0, 0.9, 'hay');
fence(-62, 46, -44, 46); fence(-62, 46, -62, 78); fence(-44, 78, -8, 78); fence(-8, 49, -8, 66);
tree(-36, 46, 1.2); tree(-8, 46, 1); car(null, -46, 59, 1, 0x7a2a22); G.box(-21, -18, 72, 74.4, 0, 1.1, 'trough');
outdoorLoot(-24, 51); outdoorLoot(-48, 64); outdoorLoot(-12, 64, 1);

// --- SE: radio hill, cabins, rocks
cabin(new F(12, 52, 2), 1); cabin(new F(45, 48, 1), 1);
{
  const x = 32, z = 66, y = T(x, z);
  G.box(x - 0.9, x + 0.9, z - 0.9, z + 0.9, y - 0.3, y + 18, 'radio', { custom: true }); deco.push({ k: 'radiotower', x, y, z });
  const sy = Math.min(T(x + 2, z - 1.5), T(x + 5, z + 1.5), T(x + 5, z - 1.5)) - 0.1; G.box(x + 2, x + 5, z - 1.5, z + 1.5, sy, y + 2.4, 'shed', { custom: true }); deco.push({ k: 'shed', x: x + 3.5, y: sy, z, h: y + 2.4 - sy, r: 0 });
  sandbags(x - 3, z - 4, true); sandbags(x - 3, z + 4, true);
  loot.push([x + 1.2, round(T(x + 1.2, z - 2.2)), z - 2.2, 2], [x - 2.8, round(T(x - 2.8, z + 2.5)), z + 2.5, 2]);
}
for (const [x, z, w, d, h] of [[20, 50, 3, 2.4, 1.8], [42, 60, 2.6, 3.4, 2.2], [24, 76, 4, 2.6, 2], [48, 74, 2.8, 2.2, 1.6], [6, 64, 2.4, 2, 1.5], [38, 54, 2, 2.2, 1.4]] as const) rock(x, z, w, d, h);
tree(16, 60, 1); tree(40, 72, 1.1); tree(52, 46, 0.9);
outdoorLoot(20, 70); outdoorLoot(44, 58); outdoorLoot(8, 46);

// --- east: bridge over the dry river, depot on the west bank, rocks on both banks
{
  G.box(49.5, 71.5, -4.6, 4.6, -0.4, 0, 'bridge', { surface: 'concrete' });
  G.box(49.5, 71.5, -4.6, -4.25, 0, 1.0, 'rail'); G.box(49.5, 71.5, 4.25, 4.6, 0, 1.0, 'rail');
  for (const x of [56, 64]) G.box(x - 0.6, x + 0.6, -4.0, 4.0, -3.6, -0.4, 'pier');
  deco.push({ k: 'bridge', x: 60.5, y: 0, z: 0 });
  car(null, 58, 1.8, 0, 0x5a6a7a, true);
}
garage(new F(46, -22, 3), PAL.sand, 'DEPOT');
sandbags(45, 12, true); sandbags(47.6, 12, true); crate(44, 20); crate(44, 21.3, 1.1);
for (const [x, z, w, d, h] of [[61, -30, 3, 2.4, 1.6], [59, 22, 2.6, 3, 1.8], [74, -20, 3.4, 2.6, 2.2], [76, 12, 2.4, 3, 1.6], [62, 50, 3, 2.4, 1.5], [70, -46, 2.4, 2.4, 1.8], [64, -60, 2.6, 3.2, 1.6], [74, 52, 3, 2.6, 2]] as const) rock(x, z, w, d, h);
for (const [x, z] of [[75, -32], [77, -30]] as const) sandbags(x, z, false); deco.push({ k: 'tarp', x: 76, y: 0, z: -31 });
tree(70, 18, 0.9); tree(46, 30, 1); tree(54, -40, 1.1); tree(-46, 6, 1); tree(-46, 30, 0.9); tree(-72, 42, 1); tree(-76, -40, 1.1); tree(70, -72, 1);
outdoorLoot(60, -12, 1); outdoorLoot(62, 34); outdoorLoot(76, -26, 1); outdoorLoot(47, 6); outdoorLoot(74, 4);

// north/south outskirts extras
cabin(new F(-70, -40, 1), 1); car(null, 54, -36, 1, 0x7a6a5a, true); crate(52, -24, 1.2); pole(-36, -46); pole(36, 46); pole(-36, 46); pole(36, -46);
outdoorLoot(-70, 30); outdoorLoot(-66, -50); outdoorLoot(0.5, 66); outdoorLoot(0.5, -66); outdoorLoot(-50, 40); outdoorLoot(50, -30);

// ------------------------------------------------------------------ start points (outdoors, spread)
const spawns: [number, number][] = [
  [-72, -60], [-46, -60], [-20, -61], [-4, -74], [8, -76], [30, -74], [56, -76], [74, -48],
  [-74, -34], [-44, -27], [-24, -40], [8, -40], [30, -32], [50, -42], [76, -10], [44, 2],
  [-76, -6], [-46, 12], [-24, 2], [24, -3], [76, 22], [52, 28], [-72, 34], [-44, 44],
  [-20, 40], [12, 36], [36, 40], [70, 64], [-70, 64], [-30, 74], [4, 60], [44, 62],
];

export const sarab: MapDef = {
  id: 'sarab', name: 'Sarab', nameAr: 'بلدة سراب',
  descAr: 'بلدة صحراوية مهجورة: مبنى بلدية ومحطة وقود ومتاجر وموتيل ومستودعات ومزرعة ووادٍ جاف تحت جسر.',
  half: HALF, boxes, hills, channels, spawns, loot, roads, deco,
  ground: 'sand',
  theme: {
    skyTop: 0x3f78b8, skyHorizon: 0xe9cda4, skyGround: 0x8a7458,
    fog: 0xd9c4a3, fogNear: 70, fogFar: 260,
    sunDir: [0.55, 0.62, 0.42], sunColor: 0xffe2b8, sunIntensity: 2.6,
    hemiSky: 0xbfd6f0, hemiGround: 0x9a7f5c, hemiIntensity: 0.9,
    exposure: 1.0,
  },
  minimap: { bg: '#b49a72', solid: '#5d5248', low: '#8a7a64', road: '#5c5a57', roof: '#6f625a' },
};
