// Dune Village: adobe houses, two alleys and a central market square (point-symmetric 6v6 layout).
// Pure data (runs on the server too): no three.js, no Math.random. Everything authored for the blue half
// (z < 0) is point-mirrored (x,z) -> (-x,-z) for red. Decor metadata below lets the client place visuals
// exactly on top of the collision boxes.
import { Box, MapBuilder, MapDef } from './types';

export type Side = 'n' | 's' | 'e' | 'w';
/** opening in a house wall: `a..b` along the wall (x for n/s, z for e/w), `y0..y1` vertical */
export interface Opening { side: Side; a: number; b: number; y0: number; y1: number; kind: 'door' | 'window' | 'gap' }
export interface HouseSpec {
  x0: number; x1: number; z0: number; z1: number; y0: number;
  /** wall top (parapet top when the roof is walkable) */
  h: number;
  /** wall thickness (hollow houses) */
  t: number;
  /** hollow & enterable; roof = slab top, ceil = slab bottom */
  open: boolean; roof?: number; ceil?: number;
  /** roof reachable by stairs */
  access?: boolean;
  openings: Opening[];
  color: number; seed: number;
  /** solid house standing on another one (upper storey) */
  upper?: boolean;
}
/** arch: pillars at both ends of `a0..a1` (span along `axis`), centered on `c` across, depth d */
export interface ArchSpec { axis: 'x' | 'z'; a0: number; a1: number; c: number; d: number; pw: number; spring: number; top: number; h: number; color: number }
export interface StallSpec { x: number; z: number; w: number; d: number; face: Side; cloth: number }
export interface SailSpec { x0: number; z0: number; x1: number; z1: number; y: number; cloth: number }
export interface PropSpec { x: number; z: number; r: number; s: number }

const B = new MapBuilder();
const houses: HouseSpec[] = [];
const arches: ArchSpec[] = [];
const stalls: StallSpec[] = [];
const sails: SailSpec[] = [];
const palms: PropSpec[] = [];
const tanks: PropSpec[] = [];
const pots: PropSpec[] = [];
const bushes: PropSpec[] = [];

const MS: Record<Side, Side> = { n: 's', s: 'n', e: 'w', w: 'e' };
const TINTS = [0xe4c597, 0xd8a86e, 0xdcae8f, 0xead5b2, 0xcf9a6c, 0xe0bb80, 0xd4b48c, 0xe6c3a0];
let seedN = 1;

function push(min: [number, number, number], max: [number, number, number], mat: string, extra: Partial<Box> = {}) {
  if (max[0] - min[0] < 1e-3 || max[1] - min[1] < 1e-3 || max[2] - min[2] < 1e-3) return;
  B.boxes.push({ min, max, mat, ...extra });
}

function emitHouse(h: HouseSpec) {
  houses.push(h);
  const ex: Partial<Box> = { custom: true, color: h.color };
  if (!h.open) { push([h.x0, h.y0, h.z0], [h.x1, h.h, h.z1], 'house', ex); return; }
  const t = h.t;
  for (const side of ['n', 's', 'e', 'w'] as Side[]) {
    const ns = side === 'n' || side === 's';
    const lo = ns ? h.x0 : h.z0 + t, hi = ns ? h.x1 : h.z1 - t;
    const f0 = side === 'n' ? h.z1 - t : side === 's' ? h.z0 : side === 'e' ? h.x1 - t : h.x0, f1 = f0 + t;
    const ops = h.openings.filter((o) => o.side === side);
    const cuts = [...new Set([lo, hi, ...ops.flatMap((o) => [o.a, o.b]).filter((v) => v > lo && v < hi)])].sort((a, b) => a - b);
    for (let i = 0; i < cuts.length - 1; i++) {
      const p = cuts[i], q = cuts[i + 1];
      let ranges: [number, number][] = [[h.y0, h.h]];
      for (const o of ops) if (o.a <= p + 1e-6 && o.b >= q - 1e-6) {
        ranges = ranges.flatMap(([a, b]): [number, number][] => (o.y1 <= a || o.y0 >= b) ? [[a, b]] : [[a, Math.max(a, o.y0)], [Math.min(b, o.y1), b]]).filter(([a, b]) => b - a > 1e-3);
      }
      for (const [y0, y1] of ranges) {
        if (ns) push([p, y0, f0], [q, y1, f1], 'house', ex); else push([f0, y0, p], [f1, y1, q], 'house', ex);
      }
    }
  }
  if (h.roof !== undefined && h.ceil !== undefined) push([h.x0 + t, h.ceil, h.z0 + t], [h.x1 - t, h.roof, h.z1 - t], 'roof', { custom: true, color: h.color, surface: 'dirt' });
}
function mirrorHouse(h: HouseSpec): HouseSpec {
  return { ...h, x0: -h.x1, x1: -h.x0, z0: -h.z1, z1: -h.z0, color: TINTS[(TINTS.indexOf(h.color) + 3) % TINTS.length], seed: h.seed + 100,
    openings: h.openings.map((o) => ({ ...o, side: MS[o.side], a: -o.b, b: -o.a })) };
}
function house(x0: number, x1: number, z0: number, z1: number, h: number, o: Partial<HouseSpec> = {}) {
  const spec: HouseSpec = { x0, x1, z0, z1, y0: 0, h, t: 0.4, open: false, openings: [], color: TINTS[seedN % TINTS.length], seed: seedN++, ...o };
  emitHouse(spec); emitHouse(mirrorHouse(spec));
}
const door = (side: Side, a: number, w = 1.6, hgt = 2.5): Opening => ({ side, a, b: a + w, y0: 0, y1: hgt, kind: 'door' });
const win = (side: Side, a: number, w = 1.2, y0 = 1.1, y1 = 2.1): Opening => ({ side, a, b: a + w, y0, y1, kind: 'window' });
const gap = (side: Side, a: number, b: number, y0: number, y1: number): Opening => ({ side, a, b, y0, y1, kind: 'gap' });

function arch(a: Omit<ArchSpec, 'color'>, color = 0xdcb68a) {
  for (const s of [a, { ...a, a0: -a.a1, a1: -a.a0, c: -a.c }]) {
    const sp: ArchSpec = { ...s, color }; arches.push(sp);
    const ex: Partial<Box> = { custom: true, color };
    const c0 = s.c - s.d / 2, c1 = s.c + s.d / 2;
    const bx = (a0: number, a1: number, y0: number, y1: number) => s.axis === 'x' ? push([a0, y0, c0], [a1, y1, c1], 'arch', ex) : push([c0, y0, a0], [c1, y1, a1], 'arch', ex);
    bx(s.a0, s.a0 + s.pw, 0, s.h); bx(s.a1 - s.pw, s.a1, 0, s.h); bx(s.a0 + s.pw, s.a1 - s.pw, s.top, s.h);
  }
}
function stall(s: StallSpec) {
  for (const t of [s, { ...s, x: -s.x, z: -s.z, face: MS[s.face] }]) { stalls.push(t); B.box(t.x, t.z, t.w, t.d, 1.05, 'stall', 0, { custom: true, surface: 'wood' }); }
}
function both(cx: number, cz: number, w: number, d: number, h: number, mat: string, y0 = 0, extra: Partial<Box> = {}) { B.both(cx, cz, w, d, h, mat, y0, extra); }
function crate(x: number, z: number, y0 = 0, s = 1.2) { both(x, z, s, s, s, 'crate', y0, { surface: 'wood' }); }
function prop(list: PropSpec[], x: number, z: number, r = 0, s = 1) { list.push({ x, z, r, s }, { x: -x, z: -z, r: r + Math.PI, s }); }

// ---------------------------------------------------------------- outer frame
B.perimeter(30, 5, 'perim');

// ---------------------------------------------------------------- houses (blue half, mirrored for red)
// H1: big house west of the market, roof reachable from the spawn courtyard
house(-19, -11, -21, -13, 4.2, { open: true, roof: 3.2, ceil: 2.9, access: true, openings: [
  door('w', -17.8), door('e', -17.8), win('e', -15.2), win('n', -17.2), win('n', -14), gap('s', -15.8, -13.2, 3.2, 4.2)] });
B.stairs(-18.9, -21.7, 1.4, 4.9, 3.2, 7, 'x', 1, 'stairs');
B.stairs(18.9, 21.7, 1.4, 4.9, 3.2, 7, 'x', -1, 'stairs');
// H2: two-storey landmark (solid)
house(-19, -11, -8, -2, 3.6, { color: 0xd8a86e });
house(-17.8, -13.2, -7, -3, 6.8, { y0: 3.6, upper: true, color: 0xd8a86e });
// H3: house east of the market, enterable, offset doors
house(11, 19, -20, -14, 3.9, { open: true, roof: 3.2, ceil: 2.9, openings: [
  door('w', -16.6), door('e', -19.2), win('n', 12.6), win('n', 16.2), win('s', 14.4, 1.2, 1.2, 2.0)] });
// H4: mid house east, roof reachable by stairs from the right alley
house(11, 18, -10, -3, 4.2, { open: true, roof: 3.2, ceil: 2.9, access: true, openings: [
  door('w', -7.3), door('n', 12.4), win('n', 15.6), win('s', 14), gap('e', -9.3, -6.9, 3.2, 4.2)] });
B.stairs(18.7, -3.6, 1.4, 4.9, 3.2, 7, 'z', -1, 'stairs');
B.stairs(-18.7, 3.6, 1.4, 4.9, 3.2, 7, 'z', 1, 'stairs');
// outer houses lining the alleys (solid)
house(-30, -26.5, -22, -14.5, 4.6);
house(-30, -27, -8.5, -3, 3.4);
house(-30, -23.5, -30, -25.5, 4.0);
house(26.5, 30, -27, -19.5, 4.3);
house(27, 30, -12.5, -6, 3.8);
house(27.6, 30, -19.5, -16, 6.2);
// market kiosk
house(-2.2, 2.2, -13.8, -10.8, 2.8);
// annex narrowing the west alley, spawn yard sheds
house(-21.4, -19, -7.6, -4.8, 2.8);

// ---------------------------------------------------------------- arches
arch({ axis: 'x', a0: -26.5, a1: -19, c: -11, d: 0.8, pw: 0.7, spring: 2.6, top: 3.3, h: 4.2 });
arch({ axis: 'x', a0: 19, a1: 27, c: -15.5, d: 0.8, pw: 0.7, spring: 2.6, top: 3.3, h: 4.2 });
arch({ axis: 'x', a0: -3.1, a1: 3.1, c: -22.3, d: 0.6, pw: 0.6, spring: 2.4, top: 3.0, h: 3.8 }, 0xe0bb80);
// spawn gate walls either side of the gate arch
both(-6.05, -22.3, 5.9, 0.6, 2.4, 'lowwall', 0, { color: 0xe0bb80 });
both(6.05, -22.3, 5.9, 0.6, 2.4, 'lowwall', 0, { color: 0xe0bb80 });

// ---------------------------------------------------------------- market
B.box(0, 0, 2.4, 2.4, 1.0, 'well', 0, { custom: true });
stall({ x: -8.6, z: -14.1, w: 1.3, d: 3.4, face: 'e', cloth: 0 });
stall({ x: 8.7, z: -9.5, w: 1.3, d: 3.2, face: 'w', cloth: 1 });
stall({ x: -5.2, z: -2.6, w: 3.2, d: 1.2, face: 's', cloth: 2 });
stall({ x: -2.5, z: -8.2, w: 3.0, d: 1.2, face: 'n', cloth: 3 });

// ---------------------------------------------------------------- cover
crate(-4.2, -18.2); crate(-3, -18.2); crate(-1.8, -18.2); crate(-3.6, -18.2, 1.2); crate(-2.4, -18.2, 1.2);
crate(22.2, -21.6); crate(22.2, -20.4); crate(22.2, -21, 1.2);
crate(-24.9, -6.3); crate(-24.9, -5.1); crate(-24.9, -5.7, 1.2);
crate(6.6, -24.4); crate(-12.5, -26.8, 0, 1.0);
crate(4.2, -4.8); crate(5.2, -5.6, 0, 0.9);
crate(-21.5, 0.4); crate(-21.5, 0.4, 1.2, 1.0);
crate(15.5, -12.3, 0, 1.1);
both(5.2, -17.6, 2.4, 1.3, 1.8, 'cart', 0, { custom: true, surface: 'wood' });
both(23.4, -9, 1.3, 2.4, 1.8, 'cart', 0, { custom: true, surface: 'wood' });
both(-8, -6.4, 3.2, 0.6, 2.3, 'lowwall');
crate(10, -12.2); crate(10, -12.2, 1.2); crate(9.9, -4.4); crate(9.9, -4.4, 1.2, 1.1);
crate(-7.4, 0.5); crate(-7.4, 0.5, 1.2, 1.1);
both(-7, -27.4, 0.6, 5.2, 2.4, 'lowwall'); both(7, -27.4, 0.6, 5.2, 2.4, 'lowwall');
crate(-12.6, -24.2); crate(-12.6, -23); crate(-12.6, -23.6, 1.2);
crate(21.4, -24.2); crate(21.4, -23); crate(21.4, -23.6, 1.2);
both(-22.6, -18.6, 2.6, 0.6, 1.1, 'lowwall');
both(23.8, -1.6, 0.6, 2.8, 1.15, 'lowwall');
both(-15, -10.6, 2.4, 0.6, 1.1, 'lowwall');
both(8.4, -1.2, 1.7, 1.7, 0.7, 'planter');
both(-9.5, -24.8, 1.8, 1.8, 0.7, 'planter');
both(-20.4, -24.2, 1.2, 1.2, 0.9, 'pots', 0, { custom: true });
both(12.6, -21.2, 1.0, 1.0, 0.9, 'pots', 0, { custom: true });
both(-11.9, -11.8, 1.0, 1.0, 0.9, 'pots', 0, { custom: true });

// ---------------------------------------------------------------- decor (visual only)
prop(palms, 8.4, -1.2, 0.3, 1.1); prop(palms, -9.5, -24.8, 1.2, 1.0); prop(palms, -21.5, -27.8, 2.0, 0.95);
prop(palms, 24, -24, 0.8, 1.05); prop(palms, -1.8, -29, 2.6, 0.9); prop(palms, 20.3, -12.2, 4.0, 0.85);
both(-21.5, -27.8, 1.3, 1.3, 0.6, 'planter'); both(24, -24, 1.3, 1.3, 0.6, 'planter'); both(-1.8, -29, 1.3, 1.3, 0.6, 'planter'); both(20.3, -12.2, 1.3, 1.3, 0.6, 'planter');
prop(tanks, -28.2, -18, 0, 1); prop(tanks, -15.2, -4.5, 0.5, 1.1); prop(tanks, 28.8, -9, 0, 0.9); prop(tanks, 28.6, -17.8, 0, 1);
prop(pots, -10.4, -19.6, 0, 1); prop(pots, 11.4, -2.6, 0.5, 0.9); prop(pots, -26, -13.6, 1, 1); prop(pots, 26.6, -18.9, 2, 1.1);
prop(pots, -1.5, -24, 0, 0.8); prop(pots, 19.4, -2.4, 1, 1); prop(pots, -10.4, -2.6, 2, 0.9);
for (const [x, z, s] of [[-28.5, -11, 1], [-23, -24.5, 0.8], [12, -23.5, 0.9], [28.5, -2.5, 1], [-6, -10.5, 0.7], [18.6, -26.5, 1], [-19.5, -1, 0.8], [1.6, -20, 0.6], [25.8, -27.8, 0.9], [-13.8, -28.8, 0.8]] as const) prop(bushes, x, z, x * 0.7, s);
for (const s of [
  { x0: -26.5, z0: -6, x1: -19, z1: -4, y: 3.7, cloth: 2 }, { x0: 19, z0: -21, x1: 26.5, z1: -22.5, y: 3.6, cloth: 4 },
  { x0: -11, z0: -16, x1: -6.5, z1: -14, y: 3.2, cloth: 1 },
]) sails.push(s, { x0: -s.x0, z0: -s.z0, x1: -s.x1, z1: -s.z1, y: s.y, cloth: s.cloth });

export const DESERT_DECOR = { houses, arches, stalls, sails, palms, tanks, pots, bushes };

const blue: [number, number][] = [[-16, -27.5], [-10.5, -27], [-3.5, -27.5], [3.5, -27.5], [0, -28.5], [10.5, -27], [16, -27.5]];
export const desert: MapDef = {
  id: 'desert', name: 'Dune Village', nameAr: 'القرية الصحراوية', descAr: 'مبانٍ طينية وأزقة وساحات رملية',
  half: 30, boxes: B.boxes, ground: 'sand',
  spawns: [blue, blue.map(([x, z]) => [-x, -z] as [number, number])],
  theme: {
    skyTop: 0x8fbfec, skyHorizon: 0xf4e6d0, skyGround: 0xe5d6bd, fog: 0xe8c9a0, fogNear: 45, fogFar: 330,
    sunDir: [0.62, 0.36, -0.7], sunColor: 0xffc27e, sunIntensity: 3.4,
    hemiSky: 0xc8d4e6, hemiGround: 0xc28c5c, hemiIntensity: 1.05, exposure: 1.0,
  },
  minimap: { bg: 'rgba(70,55,35,.85)', solid: '#e6cfa3', low: '#a88b62' },
};
