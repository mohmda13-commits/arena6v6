// "Old Souq" — a compact walled market district for 6 vs 6 team deathmatch (play area 92 x 92 m).
// Team 0 starts in the west gate courtyard, team 1 in the east one; a solid stone khan in front of each
// courtyard blocks every sightline between the two start areas. Three lanes run west -> east:
//   north: a shop alley (z -34..-28) under a bridge room (sabat) joining two 2-storey merchant houses,
//   middle: the covered market hall (x -12..12, z -9..9) between two squares with fountains,
//   south: a loading yard with trucks and containers and a warehouse with a mezzanine (z 24..45.6).
// The west half is built once and mirrored (x -> -x) with its own colours and shop names; the centre
// pieces (hall, merchant houses + sabat, warehouse, city walls, skyline) are built whole.
import type { Box, Deco, MapDef } from './types';
import { terrainHeight } from '../physics';
import { createKit, door, win, shop, big, gate, STONE, IWALL, WALL } from './kit';

const HALF = 46;
const hills = [
  { x: -78, z: -70, r: 22, h: 4 }, { x: 82, z: 64, r: 26, h: 5 }, { x: 70, z: -86, r: 20, h: 3.5 }, { x: -86, z: 58, r: 24, h: 4.5 },
];
const T = (x: number, z: number) => terrainHeight({ hills, channels: [] }, x, z);
const K = createKit(T);
const { boxes, deco, G } = K;

// palettes: [west, east] so the mirrored half reads as another part of the town
const SIDE = [
  { lime: 0xdcc8a4, rose: 0xd2a08a, ochre: 0xd8b072, white: 0xe6dfcf, sand: 0xd6bc94, khan: 0xcdb48e, store: 0xc9a77c },
  { lime: 0xd9cdb4, rose: 0xc9a690, ochre: 0xcfa56a, white: 0xe2dccc, sand: 0xcbb699, khan: 0xc8ae8c, store: 0xb9a183 },
];
const CITY = 0xd3bf9b, HALLC = 0xd9c6a2, HOUSE = 0xe0d3b8;
const W = SIDE[0];

// ------------------------------------------------------------------ helpers (world coordinates)
/** arch infill (visual) over an opening: springline y, span w, rise h, wall thickness d; r 0 = wall along x, 1 = along z */
const arch = (x: number, y: number, z: number, w: number, h: number, d: number, r: 0 | 1) => deco.push({ k: 'arch', x, y, z, w, h, d, r });
const sign = (x: number, y: number, z: number, r: number, t: string, w: number, h = 0.7, c = 0x6a3a22) => deco.push({ k: 'sign', x, y, z, r, t, w, h, c });
const awning = (x: number, y: number, z: number, r: number, w: number, d = 1.4) => deco.push({ k: 'awning', x, y, z, r, w, d });
const lamp = (x: number, y: number, z: number, r: number) => deco.push({ k: 'lamp', x, y, z, r });
/** sagging shade cloth strung between two wall points at height y */
const cloth = (x0: number, z0: number, x1: number, z1: number, y: number, w = 1.6, c?: number) => deco.push({ k: 'cloth', x: x0, y, z: z0, w, d: 0, h: 0, t: `${x1},${z1}`, c });
const crates = (pts: [number, number, number?, number?][]) => { for (const [x, z, s, y] of pts) K.crate(x, z, s ?? 1.2, y ?? 0); };

/**
 * row of market shops along x: front wall at zf (storefront + door per unit), back wall at zb (or none
 * when the city wall closes it), interior doors in every divider so the row is also a covered route.
 */
function shopRow(x0: number, x1: number, zf: number, zb: number | null, zBack: number, names: string[], color: number, H: number, cols: number[]) {
  const n = names.length, uw = (x1 - x0) / n, s = zBack > zf ? 1 : -1, t = 0.3, face = s > 0 ? 0 : 2; // s: direction into the shop
  const front: Parameters<typeof G.wallU>[6] = [];
  for (let i = 0; i < n; i++) { const a = x0 + i * uw; front.push(shop(a + 1.1, a + 4.6), door(a + uw - 3.2, a + uw - 2.0)); }
  G.wallU(x0, x1, zf, t, 0, H, front, WALL, color);
  if (zb !== null) G.wallU(x0, x1, zb, t, 0, H, [], WALL, color);
  const zi0 = Math.min(zf, zBack) + (s > 0 ? t / 2 : 0), zi1 = Math.max(zf, zBack) - (s > 0 ? 0 : t / 2);
  const dz = (d: number) => zf + s * d; // depth from the front wall centre line
  for (let i = 1; i < n; i++) {
    const a = x0 + i * uw;
    G.wallV(zi0, zi1, a, 0.2, 0, H, [door(Math.min(dz(3.4), dz(4.5)), Math.max(dz(3.4), dz(4.5)))], IWALL);
  }
  G.roof(x0, x1, Math.min(zf, zBack) - (s > 0 ? 0.15 : 0), Math.max(zf, zBack) + (s < 0 ? 0.15 : 0), H, color);
  const depth = Math.abs(zBack - zf);
  names.forEach((nm, i) => {
    const a = x0 + i * uw;
    const zz = (d0: number, d1: number): [number, number] => [Math.min(dz(d0), dz(d1)), Math.max(dz(d0), dz(d1))];
    const [c0, c1] = zz(1.7, 2.5); G.box(a + 1.3, a + 4.3, c0, c1, 0, 1.0, 'counter');
    const [b0, b1] = zz(depth - 0.75, depth - 0.12); G.box(a + 0.8, a + 5.6, b0, b1, 0, 2.0, 'shelf');
    const [e0, e1] = zz(5.6, depth - 1.4); if (e1 - e0 > 1) G.box(a + uw - 1.15, a + uw - 0.4, e0, e1, 0, 1.8, 'shelf');
    const [f0, f1] = zz(0.15, depth - 0.06); G.floor(a + 0.1, a + uw - 0.1, f0, f1, 0, i % 2 ? 'tile' : 'tile2');
    sign(a + 2.85, H - 0.6, zf - s * 0.24, face, nm, 3.8, 0.7, cols[i % cols.length]);
    awning(a + 2.85, 2.95, zf - s * 0.9, face, 3.9, 1.3);
    lamp(a + uw - 2.6, 2.75, zf - s * 0.16, face);
  });
}

// ================================================================== WEST HALF (mirrored below)
const b0 = boxes.length, d0 = deco.length;

// --- west gate in the city wall (closed): buttress towers, lintel, wooden leaves, arch
G.box(-45.6, -44.5, -4.3, -2.6, 0, 9.2, STONE, { color: CITY }); G.box(-45.6, -44.5, 2.6, 4.3, 0, 9.2, STONE, { color: CITY });
G.box(-45.6, -45.0, -2.6, 2.6, 4.7, 9.2, STONE, { color: CITY });
G.box(-45.6, -45.35, -2.6, 2.6, 0, 4.7, 'wood', { color: 0x6e4c30 });
arch(-45.17, 3.4, 0, 5.2, 1.3, 0.34, 1);

// --- spawn courtyard x -45.6..-34, z -14..14: palms, a well, crates against the walls
K.tree(-44.3, -12.4, 1.0); K.tree(-44.2, 12.3, 0.92);
G.box(-37.1, -35.7, -13.4, -12.0, 0, 0.85, 'planter');
crates([[-35.0, 11.6], [-35.0, 12.85, 1.1], [-35.0, 11.6, 1.0, 1.2]]);
K.barrel(-44.6, 7.4); K.barrel(-44.6, 8.2);

// --- khan (caravan warehouse) x -34..-25, z -10..10: solid towards the courtyard (cover for the start area)
{
  const c = W.khan, H = 4.6, t = 0.4;
  G.wallV(-9.8, 9.8, -34, t, 0, H, [win(-6.4, -4.8, 0, 2.8, 3.8), win(4.8, 6.4, 0, 2.8, 3.8)], STONE, c);
  G.wallV(-9.8, 9.8, -25, t, 0, H, [gate(-7.4, -5.2, 3.0), win(-1.1, 1.1, 0, 1.0, 2.3), gate(5.2, 7.4, 3.0)], STONE, c);
  G.wallU(-34.2, -24.8, -10, t, 0, H, [gate(-31.0, -28.8, 3.0)], STONE, c);
  G.wallU(-34.2, -24.8, 10, t, 0, H, [gate(-31.0, -28.8, 3.0)], STONE, c);
  G.roof(-34.25, -24.75, -10.25, 10.25, H, c);
  for (const z of [-6.3, 6.3]) arch(-25, 2.3, z, 2.2, 0.7, t, 1);
  for (const z of [-10, 10]) arch(-29.9, 2.3, z, 2.2, 0.7, t, 0);
  for (const z of [-3.2, 3.2]) G.box(-29.8, -29.2, z - 0.3, z + 0.3, 0, H, 'column');
  crates([[-33.1, -9.0], [-31.85, -9.0], [-33.1, -7.75], [-33.1, -9.0, 1.1, 1.2], [-33.1, 9.0], [-33.1, 7.75, 1.1]]);
  K.sandbags(-33.2, -1.6, false, 2.6); K.sandbags(-33.2, 1.6, false, 2.6); K.sandbags(-33.2, 0, false, 0.6);
  G.box(-27.4, -25.9, -2.4, 2.4, 0, 1.0, 'counter');
  G.box(-31.4, -30.4, 4.6, 7.4, 0, 1.4, 'crate');
  G.floor(-33.8, -25.2, -9.8, 9.8, 0, 'tile2');
  sign(-24.72, 3.55, 0, 1, 'KHAN', 3.4, 0.75, 0x5a3a24);
  lamp(-24.8, 2.9, -3.0, 1); lamp(-24.8, 2.9, 3.0, 1);
}

// --- tea house x -45.6..-39, z -28..-14 (two rooms, doors to the alley, the street and the courtyard)
{
  const c = W.rose, H = 3.8, t = 0.25;
  G.wallU(-45.6, -39, -28, t, 0, H, [shop(-44.5, -42.1), door(-41.3, -40.2)], WALL, c);
  G.wallU(-45.6, -39, -14, t, 0, H, [door(-43.5, -42.4), win(-41.5, -40.3)], WALL, c);
  G.wallV(-27.875, -14.125, -39, t, 0, H, [door(-25.7, -24.6), win(-20.2, -19), door(-17.3, -16.2)], WALL, c);
  G.wallU(-45.6, -39.125, -21, 0.16, 0, H, [door(-42.6, -41.6)], IWALL);
  G.roof(-45.6, -38.875, -28.125, -13.875, H, c);
  G.box(-44.4, -43.5, -25.4, -24.5, 0, 0.8, 'table'); G.box(-41.9, -41.0, -25.0, -24.1, 0, 0.8, 'table');
  G.box(-45.4, -44.6, -20.4, -17.2, 0, 1.05, 'counter'); G.box(-45.5, -45.0, -16.8, -14.4, 0, 1.9, 'shelf');
  G.box(-42.6, -41.6, -18.8, -17.9, 0, 0.8, 'table');
  G.floor(-45.6, -39.125, -27.875, -21.08, 0, 'tile'); G.floor(-45.6, -39.125, -20.92, -14.125, 0, 'wood');
  sign(-42.4, 3.22, -28.28, 0, 'TEA HOUSE', 4.2, 0.6, 0x2f5a4a); awning(-43.3, 2.9, -28.9, 0, 2.6, 1.2);
}

// --- guard office x -45.6..-39, z 14..24 (courtyard, street and yard doors)
{
  const c = W.sand, H = 3.6, t = 0.25;
  G.wallU(-45.6, -39, 14, t, 0, H, [door(-43.5, -42.4), win(-41.5, -40.3)], WALL, c);
  G.wallU(-45.6, -39, 24, t, 0, H, [door(-44.3, -43.2), win(-42.0, -40.6)], WALL, c);
  G.wallV(14.125, 23.875, -39, t, 0, H, [win(15.8, 17.0), door(18.6, 19.7), win(21.4, 22.6)], WALL, c);
  G.roof(-45.6, -38.875, 13.875, 24.125, H, c);
  G.box(-45.4, -43.6, 21.0, 22.0, 0, 0.8, 'table'); G.box(-45.5, -45.0, 15.0, 18.0, 0, 1.9, 'shelf'); G.box(-41.0, -39.5, 22.9, 23.7, 0, 1.0, 'counter');
  G.floor(-45.6, -39.125, 14.125, 23.875, 0, 'tile2');
  lamp(-38.85, 2.7, 19.15, 1);
}

// --- north shop row (back = city wall) x -45.6..-7.85, storefronts on the alley at z -34
shopRow(-45.6, -8.15, -34, null, -45.6, ['SPICES', 'TEXTILES', 'COPPER', 'LAMPS'], W.white, 4, [0x8a3a22, 0x2f5f7a, 0x7a5a22, 0x3f6a4a]);
G.wallV(-45.6, -34.15, -8, 0.3, 0, 4, [door(-35.95, -34.85)], WALL, W.white); // end wall / door into the merchant house

// --- south shop row x -32..-8, z -28..-18 (storefronts on the alley, back doors on the north street)
{
  const c = W.ochre, H = 4, t = 0.25, names = ['BAKERY', 'PERFUME', 'POTTERY'], cols = [0x7a4a22, 0x6a3a6a, 0x8a4a2a];
  const front: Parameters<typeof G.wallU>[6] = [], back: Parameters<typeof G.wallU>[6] = [];
  names.forEach((_, i) => { const a = -32 + i * 8; front.push(shop(a + 0.8, a + 4.3), door(a + 5.4, a + 6.6)); back.push(door(a + 1.2, a + 2.3), win(a + 4.4, a + 5.6)); });
  G.wallU(-32, -8, -28, t, 0, H, front, WALL, c);
  G.wallU(-32, -8, -18, t, 0, H, back, WALL, c);
  G.wallV(-27.875, -18.125, -32, t, 0, H, [door(-24.2, -23.1)], WALL, c);
  G.wallV(-27.875, -18.125, -8, t, 0, H, [win(-24.5, -23.1)], WALL, c);
  for (let i = 1; i < 3; i++) G.wallV(-27.875, -18.125, -32 + i * 8, 0.2, 0, H, [door(-24.6, -23.5)], IWALL);
  G.roof(-32.125, -7.875, -28.125, -17.875, H, c);
  names.forEach((nm, i) => {
    const a = -32 + i * 8;
    G.box(a + 1.0, a + 4.0, -26.2, -25.4, 0, 1.0, 'counter'); G.box(a + 5.8, a + 7.75, -19.0, -18.125, 0, 1.9, 'shelf');
    G.floor(a + 0.1, a + 7.9, -27.875, -18.125, 0, i % 2 ? 'tile' : 'wood');
    sign(a + 2.55, 3.4, -28.24, 0, nm, 3.6, 0.7, cols[i]);
    awning(a + 2.55, 2.95, -28.9, 0, 3.7, 1.3);
    lamp(a + 6.0, 2.75, -28.14, 0);
  });
  G.box(-31.8, -30.2, -21.4, -20.0, 0, 0.8, 'table'); // bakery table
}

// --- storehouse x -34..-21, z 15..24 and workshop x -18..-3, z 15..24 (separate the middle from the yard)
{
  const c = W.store, H = 4.2, t = 0.25;
  G.wallU(-34, -21, 15, t, 0, H, [door(-28.3, -27.2), win(-25.2, -23.8)], WALL, c);
  G.wallU(-34, -21, 24, t, 0, H, [door(-31.7, -30.6), win(-28.1, -26.7), door(-24.7, -23.6)], WALL, c);
  G.wallV(15.125, 23.875, -34, t, 0, H, [door(18.7, 19.8)], WALL, c);
  G.wallV(15.125, 23.875, -21, t, 0, H, [win(18.6, 20.0)], WALL, c);
  G.roof(-34.125, -20.875, 14.875, 24.125, H, c);
  G.box(-33.7, -32.9, 15.6, 18.0, 0, 2.0, 'shelf'); G.box(-23.2, -21.4, 15.3, 16.0, 0, 2.0, 'shelf');
  crates([[-29.2, 21.2], [-27.9, 21.2], [-28.55, 21.2, 1.1, 1.2], [-22.0, 22.9, 1.1]]);
  K.sandbags(-31.6, 21.4, true, 2.2);
  G.floor(-33.875, -21.125, 15.125, 23.875, 0, 'concrete');
  sign(-27.75, 3.55, 14.76, 0, 'GRAIN', 2.6, 0.6, 0x6a5a2a);

  const g = W.sand, Hg = 4.6;
  G.wallU(-18, -3, 15, t, 0, Hg, [win(-16.2, -14.8), door(-11.3, -10.2), win(-7.2, -5.8)], WALL, g);
  G.wallU(-18, -3, 24, t, 0, Hg, [big(-15.6, -10.6, 3.6), door(-7.5, -6.4)], WALL, g);
  G.wallV(15.125, 23.875, -18, t, 0, Hg, [door(19.2, 20.3)], WALL, g);
  G.wallV(15.125, 23.875, -3, t, 0, Hg, [door(17.0, 18.1), win(20.6, 22.0)], WALL, g);
  G.roof(-18.125, -2.875, 14.875, 24.125, Hg, g);
  K.car(-13.1, 19.4, 0, 0x7a2a22, true);
  G.box(-17.6, -16.8, 15.6, 18.6, 0, 2.2, 'rack'); G.box(-6.0, -3.4, 15.4, 16.2, 0, 1.0, 'counter'); G.box(-8.6, -7.6, 21.6, 22.6, 0, 0.9, 'tires');
  G.floor(-17.875, -3.125, 15.125, 23.875, 0, 'concrete');
  deco.push({ k: 'rollup', x: -13.1, y: 3.6, z: 24.15, w: 5, r: 2 });
  sign(-10.75, 3.75, 14.76, 0, 'WORKSHOP', 3.2, 0.6, 0x7a3a1c);
}

// --- north street / middle ring: stalls, carts, crates; west square with a fountain
{
  // fountain: stone basin (collision) + spout column
  G.box(-20.3, -16.7, -1.8, 1.8, 0, 0.75, 'fountain');
  G.box(-18.8, -18.2, -0.3, 0.3, 0.75, 2.4, 'column');
  K.stall(-21.5, -6.6, true, 2.6, 0.9, 1); K.stall(-21.5, 6.6, true, 2.6, 0.9, -1);
  K.stall(-15.0, -12.6, true, 2.6, 0.9, 1); K.stall(-27.5, -15.6, true, 2.6, 0.9, 1);
  K.stall(-21.0, 12.3, true, 2.6, 0.9, -1); K.stall(-8.0, 12.0, true, 2.4, 0.9, -1);
  K.tree(-23.2, -2.4, 1.0); K.tree(-14.2, 2.4, 0.9);
  K.bench(-18.5, -3.0, true); K.bench(-18.5, 3.0, true);
  crates([[-30.6, -13.0], [-30.6, -11.75, 1.1], [-21.0, -15.2, 1.3], [-9.6, -15.6, 1.2], [-29.4, 12.5, 1.2], [-15.6, 13.2, 1.1]]);
  K.barrel(-13.4, -16.9); K.barrel(-12.7, -17.3); K.barrel(-30.0, 11.2); K.barrel(-26.2, 13.8);
  // alley cover: crates, a cart (counter on wheels look), barrels
  crates([[-36.4, -30.1, 1.2], [-36.4, -31.35, 1.1], [-22.0, -32.6, 1.3], [-22.0, -32.6, 1.0, 1.3], [-12.4, -29.6, 1.1]]);
  K.barrel(-29.4, -32.9); K.barrel(-28.7, -33.2); K.barrel(-16.6, -29.0);
  G.box(-31.4, -29.4, -30.9, -29.9, 0, 1.0, 'counter');
  // north street (x -39..-32) between the courtyard and the alley
  crates([[-33.0, -16.4, 1.2], [-38.2, -26.6, 1.1]]); K.barrel(-38.3, -19.6);
  // south street (x -39..-34) and the strip
  crates([[-38.2, 15.0, 1.1], [-34.9, 22.9, 1.1]]);
  // shade cloths over the alley and the north street
  cloth(-40.0, -34.2, -40.0, -27.9, 4.3, 2.2); cloth(-26.0, -34.2, -26.0, -27.9, 4.4, 2.4, 0xb8452e); cloth(-15.0, -34.2, -15.0, -27.9, 4.3, 2.0, 0x2f6a8a);
  cloth(-24.0, -17.9, -24.0, -10.2, 4.3, 2.4, 0xc9a032);
}

// --- loading yard x -45.6..-12, z 24..45.6
{
  K.truck(-26.0, 35.6, true, 1, 0x2f5f8a, 0xc06a26);
  K.container(-41.6, 31.6, false, 0x3e6b45); K.container(-41.6, 31.6, false, 0x9c3b2a, 1);
  K.container(-41.6, 41.8, false, 0x2c5f8a);
  K.container(-32.0, 42.9, true, 0x6d7178);
  K.car(-35.6, 27.4, 0, 0x8a8f96);
  K.car(-19.5, 28.0, 1, 0x6a4a3a, true);
  crates([[-25.4, 41.8, 1.3], [-24.1, 41.8, 1.3], [-24.75, 41.8, 1.2, 1.3], [-14.2, 43.6, 1.2], [-15.5, 43.6, 1.2]]);
  K.barrel(-44.4, 26.0); K.barrel(-43.7, 26.7); K.barrel(-23.0, 30.4); K.barrel(-36.6, 38.6);
  K.sandbags(-31.0, 29.4, true, 2.6);
  K.dumpster(-37.6, 44.6, true);
}

// ================================================================== mirror the west half to the east
const NAME_E: Record<string, string> = {
  SPICES: 'GOLD', TEXTILES: 'CARPETS', COPPER: 'SPICE MILL', LAMPS: 'DATES', BAKERY: 'SWEETS', PERFUME: 'HERBS', POTTERY: 'LEATHER',
  'TEA HOUSE': 'COFFEE', KHAN: 'CARAVAN', GRAIN: 'STORES', WORKSHOP: 'GARAGE',
};
const COLOR_E = new Map<number, number>(Object.keys(SIDE[0]).map((k) => [SIDE[0][k as keyof typeof W], SIDE[1][k as keyof typeof W]]));
COLOR_E.set(0x2f5f8a, 0x8a3a2a); COLOR_E.set(0xc06a26, 0x2f7d7a); COLOR_E.set(0x3e6b45, 0xc9a032); COLOR_E.set(0x9c3b2a, 0x2c5f8a); COLOR_E.set(0x2c5f8a, 0x6d7178); COLOR_E.set(0x6d7178, 0x9c3b2a);
COLOR_E.set(0x8a8f96, 0xd8d4c8); COLOR_E.set(0x7a2a22, 0x2c4f7c);
{
  const nb = boxes.length, nd = deco.length;
  for (let i = b0; i < nb; i++) {
    const b = boxes[i], m: Box = { ...b, min: [-b.max[0], b.min[1], b.min[2]], max: [-b.min[0], b.max[1], b.max[2]] };
    if (b.color !== undefined) m.color = COLOR_E.get(b.color) ?? b.color;
    boxes.push(m);
  }
  for (let i = d0; i < nd; i++) {
    const d = deco[i], m: Deco = { ...d, x: -d.x };
    const r = d.r ?? 0;
    // u-axis props (cars, trucks) flip their nose; front-facing details mirror their facing
    m.r = d.k === 'car' || d.k === 'wreck' || d.k === 'truck' ? (6 - r) % 4 : (4 - r) % 4;
    if (d.k === 'sign' && d.t) m.t = NAME_E[d.t] ?? d.t;
    if (d.k === 'cloth' && d.t) { const [x1, z1] = d.t.split(',').map(Number); m.t = `${-x1},${z1}`; }
    if (d.c !== undefined && d.k !== 'sign') m.c = COLOR_E.get(d.c) ?? d.c;
    deco.push(m);
  }
}

// ================================================================== CENTRE PIECES (built whole)
// --- city walls (8 m) closing the whole play area
G.box(-46.6, 46.6, -46.6, -45.6, 0, 8, STONE, { color: CITY }); G.box(-46.6, 46.6, 45.6, 46.6, 0, 8, STONE, { color: CITY });
G.box(-46.6, -45.6, -45.6, 45.6, 0, 8, STONE, { color: CITY }); G.box(45.6, 46.6, -45.6, 45.6, 0, 8, STONE, { color: CITY });
deco.push({ k: 'merlons', x: 0, y: 8, z: 0, w: 93.2, d: 1.0 });

// --- merchant house north of the alley x -8..8, z -45.6..-34 (2 storeys, stairs along the west wall)
{
  const c = HOUSE, H = 4.0, H2 = 7.6, t = 0.3;
  G.wallU(-8.15, 8.15, -34, t, 0, H, [shop(-6.9, -4.5), door(-0.7, 0.7), shop(4.5, 6.9)], WALL, c);
  G.stairs(-7.85, -6.45, -44.0, -37.0, 0, H, 14, '-v');
  G.box(-7.85, -6.45, -45.6, -44.0, 0, H, 'stairs');
  G.box(-6.45, 7.85, -45.6, -34.15, H - 0.25, H, 'floor'); G.box(-7.85, -6.45, -37.0, -34.15, H - 0.25, H, 'floor');
  G.box(-6.57, -6.45, -44.0, -37.0, H, H + 1.0, 'rail');
  G.wallU(-8.15, 8.15, -34, t, H, H2, [win(-7.1, -5.1, H, 0.9, 2.3), door(-0.8, 0.8, H), win(5.1, 7.1, H, 0.9, 2.3)], WALL, c);
  G.wallV(-45.6, -34.15, -8, t, H, H2, [win(-41.2, -39.6, H)], WALL, c);
  G.wallV(-45.6, -34.15, 8, t, H, H2, [win(-41.2, -39.6, H)], WALL, c);
  G.roof(-8.15, 8.15, -45.6, -33.85, H2, c);
  // ground: rug merchant (counter, rolls on shelves); upper: lookout room
  G.box(1.0, 4.4, -38.2, -37.4, 0, 1.0, 'counter'); G.box(-4.6, 4.6, -45.55, -44.9, 0, 2.0, 'shelf'); G.box(6.9, 7.8, -43.6, -39.0, 0, 1.8, 'shelf');
  G.box(-4.0, -1.6, -41.6, -40.4, 0, 0.6, 'sofa');
  G.box(-3.0, 3.0, -45.55, -44.9, H, H + 1.9, 'shelf'); G.box(2.4, 4.2, -40.4, -39.2, H, H + 0.8, 'table'); G.box(5.6, 7.6, -44.0, -42.6, H, H + 0.55, 'bed');
  G.box(-4.6, -2.8, -38.6, -36.6, H, H + 0.85, 'sofa');
  G.floor(-7.85, 7.85, -45.6, -34.15, 0, 'wood'); G.floor(-7.85, 7.85, -45.6, -34.15, H, 'carpet');
  sign(0, 3.05, -33.62, 2, 'CARPETS', 2.4, 0.5, 0x6a2a2a);
  awning(-5.7, 2.95, -33.1, 2, 2.6, 1.2); awning(5.7, 2.95, -33.1, 2, 2.6, 1.2);
}

// --- bridge room (sabat) over the alley x -4..4, z -33.85..-28.125, floor 4.0
{
  const c = HOUSE, H = 4.0, Hr = 7.2, t = 0.25;
  G.box(-4, 4, -33.85, -28.125, H - 0.3, H, 'floor');
  G.wallV(-33.85, -28.125, -4, t, H, Hr, [win(-32.6, -29.4, H, 0.9, 2.4)], WALL, c);
  G.wallV(-33.85, -28.125, 4, t, H, Hr, [win(-32.6, -29.4, H, 0.9, 2.4)], WALL, c);
  G.roof(-4.125, 4.125, -33.85, -28.125, Hr, c);
  G.floor(-3.875, 3.875, -33.85, -28.125, H, 'wood');
  for (const x of [-4, 4]) arch(x, 2.5, -31, 5.7, 1.2, 0.5, 1);
  G.box(-3.6, -2.6, -33.6, -32.6, H, H + 1.0, 'crate');
}

// --- merchant house south of the alley x -5.5..5.5, z -28..-18 (stairs along the south wall)
{
  const c = HOUSE, H = 4.0, H2 = 7.4, t = 0.25;
  G.wallU(-5.5, 5.5, -28, t, 0, H, [shop(-4.7, -2.3), door(-0.6, 0.6), shop(2.3, 4.7)], WALL, c);
  G.wallU(-5.5, 5.5, -18, t, 0, H, [door(3.5, 4.6)], WALL, c);
  G.wallV(-27.875, -18.125, -5.5, t, 0, H, [door(-24.7, -23.6), win(-21.4, -20.2)], WALL, c);
  G.wallV(-27.875, -18.125, 5.5, t, 0, H, [door(-24.7, -23.6), win(-21.4, -20.2)], WALL, c);
  G.stairs(-5.375, 0.025, -19.5, -18.125, 0, H, 12, '+u');
  G.box(0.025, 1.4, -19.5, -18.125, 0, H, 'stairs');
  G.box(-5.375, 5.375, -27.875, -19.5, H - 0.25, H, 'floor'); G.box(1.4, 5.375, -19.5, -18.125, H - 0.25, H, 'floor');
  G.box(-5.375, 0.025, -19.62, -19.5, H, H + 1.0, 'rail');
  G.wallU(-5.5, 5.5, -28, t, H, H2, [win(-5.15, -4.3, H, 0.9, 2.3), door(-0.8, 0.8, H), win(4.3, 5.15, H, 0.9, 2.3)], WALL, c);
  G.wallU(-5.5, 5.5, -18, t, H, H2, [win(-3.8, -1.8, H, 0.9, 2.3), win(1.9, 4.9, H, 0.9, 2.3)], WALL, c);
  G.wallV(-27.875, -18.125, -5.5, t, H, H2, [win(-24.8, -23.4, H)], WALL, c);
  G.wallV(-27.875, -18.125, 5.5, t, H, H2, [win(-24.8, -23.4, H)], WALL, c);
  G.roof(-5.625, 5.625, -28.125, -17.875, H2, c);
  G.box(-1.5, 1.5, -24.6, -23.6, 0, 1.0, 'counter'); G.box(-5.3, -4.6, -27.7, -25.2, 0, 1.9, 'shelf'); G.box(4.6, 5.3, -27.7, -25.2, 0, 1.9, 'shelf');
  G.box(-2.0, 0.0, -26.4, -25.4, H, H + 0.8, 'table'); G.box(3.6, 5.3, -27.7, -26.6, H, H + 1.2, 'crate'); G.box(-5.3, -3.6, -27.7, -27.0, H, H + 1.9, 'shelf');
  G.floor(-5.375, 5.375, -27.875, -18.125, 0, 'tile'); G.floor(-5.375, 5.375, -27.875, -18.125, H, 'wood');
  sign(0, 3.05, -28.24, 0, 'BRASS', 2.2, 0.5, 0x5a4a1a);
  lamp(0, 2.75, -17.86, 2);
}
// stone water kiosk (sabil) in the north street and low cover in the south strip
G.box(-1.2, 1.2, -14.7, -12.3, 0, 2.7, STONE, { color: CITY }); deco.push({ k: 'dome', x: 0, y: 2.7, z: -13.5, w: 2.4, c: 0xc8b490 });
G.box(-1.0, 1.0, -12.3, -11.5, 0, 0.6, 'fountain');
K.stall(0, 12.3, true, 3.0, 0.9, -1);

// --- covered market hall x -12..12, z -9..9: stone walls, two arched entrances per side, skylight
{
  const c = HALLC, H = 6.4, t = 0.5, gh = 3.4;
  for (const x of [-12, 12]) {
    G.wallV(-8.75, 8.75, x, t, 0, H, [gate(-7.2, -4.8, gh), win(-1.6, 1.6, 0, 3.9, 5.6), gate(4.8, 7.2, gh)], STONE, c);
    for (const z of [-6, 6]) arch(x, 2.6, z, 2.4, 0.8, t, 1);
  }
  for (const z of [-9, 9]) {
    G.wallU(-12.25, 12.25, z, t, 0, H, [win(-10.6, -8.8, 0, 3.9, 5.6), gate(-7.2, -4.8, gh), win(-2.0, 2.0, 0, 3.9, 5.6), gate(4.8, 7.2, gh), win(8.8, 10.6, 0, 3.9, 5.6)], STONE, c);
    for (const x of [-6, 6]) arch(x, 2.6, z, 2.4, 0.8, t, 0);
  }
  // roof in two halves around a skylight over the central aisle
  for (const s of [-1, 1]) {
    const z0 = s < 0 ? -9.25 : 1.6, z1 = s < 0 ? -1.6 : 9.25;
    G.box(-12.25, 12.25, z0, z1, H, H + 0.3, 'roof');
    G.box(-12.25, 12.25, s < 0 ? -9.25 : 9.05, s < 0 ? -9.05 : 9.25, H + 0.3, H + 0.8, 'trim', { color: c });
    G.box(-12.25, -12.05, s < 0 ? -9.05 : 1.6, s < 0 ? -1.6 : 9.05, H + 0.3, H + 0.8, 'trim', { color: c });
    G.box(12.05, 12.25, s < 0 ? -9.05 : 1.6, s < 0 ? -1.6 : 9.05, H + 0.3, H + 0.8, 'trim', { color: c });
    G.box(-12.05, 12.05, s < 0 ? -1.8 : 1.6, s < 0 ? -1.6 : 1.8, H + 0.3, H + 0.55, 'trim', { color: c });
  }
  for (const x of [-6, 6]) for (const z of [-3, 3]) G.box(x - 0.3, x + 0.3, z - 0.3, z + 0.3, 0, H, 'column');
  // two rows of back-to-back stalls (counters on the aisles, shelf partition between)
  for (const zr of [-3, 3]) for (const [a, b] of [[-11.0, -6.45], [-5.55, -1.6], [1.6, 5.55], [6.45, 11.0]] as const) {
    G.box(a, b, zr - 1.0, zr - 0.35, 0, 0.95, 'counter'); G.box(a, b, zr + 0.35, zr + 1.0, 0, 0.95, 'counter');
    G.box(a + 0.1, b - 0.1, zr - 0.35, zr + 0.35, 0, 1.8, 'shelf');
    for (const s of [-1, 1]) deco.push({ k: 'stall', x: (a + b) / 2, y: 0, z: zr + s * 0.67, w: b - a - 0.2, d: 0.6, r: s < 0 ? 0 : 2, v: 0 });
  }
  G.floor(-11.75, 11.75, -8.75, 8.75, 0, 'tile2');
  sign(0, 3.1, -9.3, 0, 'OLD SOUQ', 3.6, 0.8, 0x6a2a1a); sign(0, 3.1, 9.3, 2, 'OLD SOUQ', 3.6, 0.8, 0x6a2a1a);
  for (const [x, z] of [[-6, -9], [6, -9], [-6, 9], [6, 9]] as const) lamp(x + (x < 0 ? -1.7 : 1.7), 3.0, z + (z < 0 ? -0.26 : 0.26), z < 0 ? 0 : 2);
  cloth(-11.7, -5.0, 11.7, -5.0, 5.2, 1.4, 0xb8452e); cloth(-11.7, 5.0, 11.7, 5.0, 5.2, 1.4, 0x2f6a4a);
}

// --- warehouse x -12..12, z 31..45.6: big doors east and west (the south lane runs through), mezzanine
{
  const c = 0x8a8478, H = 7, t = 0.3, M = 3.45;
  for (const x of [-12, 12]) G.wallV(31.15, 45.3, x, t, 0, H, [win(32.2, 33.8, 0, 4.6, 6.0), big(34.6, 39.6, 4.6), win(41.6, 44.2, 0, 4.6, 6.0)], 'metal', c);
  G.wallU(-12.15, 12.15, 31, t, 0, H, [door(-8.1, -6.9), win(-5.4, -3.4, 0, 4.6, 6.0), big(-2.5, 2.5, 4.4), win(3.4, 5.4, 0, 4.6, 6.0), door(6.9, 8.1)], 'metal', c);
  G.wallU(-12.15, 12.15, 45.45, t, 0, H, [], 'metal', c);
  G.roof(-12.3, 12.3, 30.85, 45.6, H, c);
  G.box(-11.85, 11.85, 41.5, 45.3, M - 0.25, M, 'catwalk');
  for (const s of [-1, 1]) {
    const x0 = s < 0 ? -9.4 : 8.2, x1 = s < 0 ? -8.2 : 9.4;
    G.stairs(x0, x1, 35.5, 41.5, 0, M, 12, '+v', 'mstairs');
    G.box(s < 0 ? -11.85 : 9.4, s < 0 ? -9.4 : 11.85, 41.4, 41.5, M, M + 1.05, 'rail');
    G.box(s < 0 ? -8.2 : 0.6, s < 0 ? -0.6 : 8.2, 41.4, 41.5, M, M + 1.05, 'rail');
  }
  for (const x of [-6, 0, 6]) G.box(x - 0.15, x + 0.15, 41.55, 41.85, 0, M - 0.25, 'column');
  G.box(-6.6, -1.2, 35.0, 36.1, 0, 2.6, 'rack'); G.box(1.2, 6.6, 35.0, 36.1, 0, 2.6, 'rack');
  for (const [x, z, s, y] of [[-10.6, 44.4, 1.3, 0], [-9.3, 44.4, 1.3, 0], [-10.0, 44.4, 1.2, 1.3], [3.5, 39.0, 1.4, 0], [-3.6, 39.2, 1.3, 0], [10.4, 32.6, 1.3, 0], [-2.0, 43.6, 1.2, M], [4.2, 44.2, 1.1, M]] as const) K.crate(x, z, s, y);
  G.floor(-11.85, 11.85, 31.15, 45.3, 0, 'concrete');
  deco.push({ k: 'rollup', x: 0, y: 4.4, z: 30.84, w: 5, r: 0 });
  for (const x of [-12, 12]) deco.push({ k: 'rollup', x: x < 0 ? -12.16 : 12.16, y: 4.6, z: 37.1, w: 5, r: x < 0 ? 3 : 1 });
  sign(0, 5.6, 30.6, 0, 'DEPOT', 3.2, 0.8, 0x30404d);
}
// centre of the yard strip and the south passage
K.container(0, 27.4, true, 0xc9a032);
crates([[-4.6, 29.6, 1.2], [4.8, 25.6, 1.2]]);
K.barrel(-1.8, 21.0); K.barrel(1.9, 18.4);
cloth(-2.9, 16.0, 2.9, 16.0, 4.2, 1.6, 0xc9a032);

// --- skyline outside the walls (scenery only: blocks, domes, minarets)
{
  // a 6 m deep band of town blocks just behind the city wall (kept inside the physics grid, +-54)
  const blocks: [number, number, number, number, number, number][] = [
    // x0, z0, x1, z1, height, colour
    [-53.8, -53.8, -41, -47.8, 11, 0xd8c8a8], [-39, -53.8, -26, -47.8, 9.5, 0xd2b898], [-24, -53.8, -9, -47.8, 12.5, 0xe0d4bc], [-7, -53.8, 7, -47.8, 10, 0xd4c0a0], [9, -53.8, 24, -47.8, 11.5, 0xdcccae], [26, -53.8, 39, -47.8, 9.5, 0xcfb898], [41, -53.8, 53.8, -47.8, 12, 0xd8c6a8],
    [-53.8, 47.8, -41, 53.8, 10, 0xd6c4a4], [-39, 47.8, -24, 53.8, 12, 0xdccfb5], [-22, 47.8, -8, 53.8, 9.5, 0xd0ba96], [-6, 47.8, 8, 53.8, 11, 0xe2d6c0], [10, 47.8, 25, 53.8, 12.5, 0xd4be9c], [27, 47.8, 39, 53.8, 10, 0xd8c6a6], [41, 47.8, 53.8, 53.8, 11, 0xdcccae],
    [-53.8, -39, -47.8, -24, 10.5, 0xd4c0a0], [-53.8, -22, -47.8, -8, 12, 0xdccdb0], [-53.8, 8, -47.8, 22, 9.5, 0xd2b898], [-53.8, 24, -47.8, 39, 11, 0xe0d2b8],
    [47.8, -39, 53.8, -24, 11.5, 0xd8c6a8], [47.8, -22, 53.8, -8, 9.5, 0xd2bc9a], [47.8, 8, 53.8, 22, 12, 0xdccaa8], [47.8, 24, 53.8, 39, 10.5, 0xd6c2a0],
    [-53.8, -6, -47.8, 6, 9, 0xcdb48e], [47.8, -6, 53.8, 6, 9, 0xc8ae8c],
  ];
  for (const [x0, z0, x1, z1, h, col] of blocks) {
    const y0 = -1.2;
    G.box(x0, x1, z0, z1, y0, h, WALL, { color: col });
    G.box(x0, x1, z0, z1, h, h + 0.25, 'roof');
    G.box(x0, x1, z0, z0 + 0.25, h + 0.25, h + 0.9, 'trim', { color: col }); G.box(x0, x1, z1 - 0.25, z1, h + 0.25, h + 0.9, 'trim', { color: col });
    G.box(x0, x0 + 0.25, z0 + 0.25, z1 - 0.25, h + 0.25, h + 0.9, 'trim', { color: col }); G.box(x1 - 0.25, x1, z0 + 0.25, z1 - 0.25, h + 0.25, h + 0.9, 'trim', { color: col });
  }
  deco.push({ k: 'dome', x: -16.5, y: 12.75, z: -50.8, w: 5.6, c: 0x5f8f8a }, { k: 'dome', x: 17.5, y: 12.75, z: 50.8, w: 5.6, c: 0xc8b490 }, { k: 'dome', x: -50.8, y: 12.25, z: -15, w: 5.4, c: 0xc8b490 }, { k: 'dome', x: 50.8, y: 12.25, z: 15, w: 5.4, c: 0x5f8f8a });
  deco.push({ k: 'minaret', x: -31.5, y: 12, z: 50.8, h: 16, w: 2.6 }, { k: 'minaret', x: 50.8, y: 11.5, z: -31.5, h: 14, w: 2.4 });
}

// ------------------------------------------------------------------ start points, respawn points
const yawTo = (x: number, z: number) => Math.round(Math.atan2(x, z) * 1000) / 1000;
const start0: [number, number][] = [[-42.0, -7.5], [-38.5, -7.5], [-42.0, -2.5], [-38.5, -2.5], [-42.0, 2.5], [-38.5, 2.5], [-42.0, 7.5], [-38.5, 7.5]];
const teamStart: [number, number, number][][] = [
  start0.map(([x, z]) => [x, z, yawTo(x, z)]),
  start0.map(([x, z]) => [-x, z, yawTo(-x, z)]),
];
const spawnW: [number, number][] = [
  [-41.0, -11.5], [-38.5, 11.5], // start courtyard corners
  [-36.0, -22.0], [-36.5, 19.0], // north / south streets beside the courtyard
  [-41.0, -31.0], [-27.0, -30.5], [-17.5, -31.0], // shop alley
  [-30.0, -14.5], [-19.0, -14.0], // ring street north of the square
  [-18.5, -6.0], [-16.0, 6.0], // fountain square
  [-25.0, 11.8], [-13.0, 11.6], // ring street south of the square
  [-30.0, 27.8], [-36.0, 35.0], [-19.0, 39.0], [-15.5, 31.5], // loading yard
];
const spawns: [number, number][] = [...spawnW, ...spawnW.map(([x, z]) => [-x, z] as [number, number]), [0, -16.3], [0, 20.5], [0, 25.0]];

/** stair runs for tests: [x, z of the bottom, x, z beyond the top, floor height reached] */
export const SOUQ_STAIRS: [number, number, number, number, number][] = [
  [-7.15, -36.4, -7.15, -45.0, 4.0], // merchant house north (up toward -z)
  [-5.0, -18.8, 3.0, -18.8, 4.0], // merchant house south (up toward +x)
  [-8.8, 35.0, -8.8, 42.6, 3.45], [8.8, 35.0, 8.8, 42.6, 3.45], // warehouse mezzanine
];

export const souq: MapDef = {
  id: 'souq', name: 'Old Souq', nameAr: 'السوق القديم',
  descAr: 'حيّ سوق قديم مهجور داخل سور حجري: زقاق دكاكين تحت غرفة جسرية، وسوق مسقوف بين ساحتين بنافورتين، وساحة تحميل بشاحنات وحاويات ومستودع.',
  half: HALF, boxes, hills, channels: [], spawns, teamStart, loot: [], deco,
  roads: [
    [-34, -45.6, 34, 24, 'plaza'], [-45.6, -45.6, -34, -14, 'plaza'], [34, -45.6, 45.6, -14, 'plaza'],
    [-45.6, 14, -34, 24, 'plaza'], [34, 14, 45.6, 24, 'plaza'],
    [-45.6, 24, 45.6, 45.6, 'lot'],
    [-45.6, -14, -34, 14, 'dirt'], [34, -14, 45.6, 14, 'dirt'],
  ],
  ground: 'concrete',
  theme: {
    // warm hazy morning: pale sky, soft sun from the south-east (no team looks into it along the lanes)
    skyTop: 0x7fa6cc, skyHorizon: 0xf2e4cc, skyGround: 0x9c8a70,
    fog: 0xe9dcc6, fogNear: 55, fogFar: 210,
    sunDir: [0.32, 0.6, 0.73], sunColor: 0xfff1da, sunIntensity: 2.35,
    hemiSky: 0xdce8f4, hemiGround: 0xb8a284, hemiIntensity: 1.1,
    exposure: 1.04,
  },
  minimap: { bg: '#b8a582', solid: '#5f5346', low: '#8f7e66', road: '#a89a84', roof: '#76685a' },
};
