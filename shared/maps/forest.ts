// Pinewood Outpost: an abandoned military base in a misty pine forest.
// Pure data (runs on the server too): no three.js, no randomness. Point-symmetric: (x,z) -> (-x,-z).
// Blue spawns at z = -27, red at z = +27. Lanes, seen from either team: forest flank on the left
// (watchtower, pillbox bunker, pines and rocks), dirt road in the middle (wrecked truck at the centre),
// building flank on the right (2-floor barracks with exterior stairs).
import { MapBuilder, MapDef } from './types';

const B = new MapBuilder();
type Opening = [a: number, b: number, y0: number, y1: number];

/** Wall along x at z (thickness t, from x0 to x1), with openings [a,b,y0,y1] cut out. Mirrored. */
function wallX(z: number, x0: number, x1: number, t: number, y0: number, y1: number, mat: string, open: Opening[] = []) {
  let x = x0;
  const os = [...open].sort((p, q) => p[0] - q[0]);
  for (const [a, b, oy0, oy1] of os) {
    if (a > x) B.both((x + a) / 2, z, a - x, t, y1 - y0, mat, y0);
    if (oy0 > y0) B.both((a + b) / 2, z, b - a, t, oy0 - y0, mat, y0);
    if (oy1 < y1) B.both((a + b) / 2, z, b - a, t, y1 - oy1, mat, oy1);
    x = b;
  }
  if (x1 > x) B.both((x + x1) / 2, z, x1 - x, t, y1 - y0, mat, y0);
}
/** Wall along z at x (from z0 to z1), with openings [a,b,y0,y1] (a,b along z). Mirrored. */
function wallZ(x: number, z0: number, z1: number, t: number, y0: number, y1: number, mat: string, open: Opening[] = []) {
  let z = z0;
  const os = [...open].sort((p, q) => p[0] - q[0]);
  for (const [a, b, oy0, oy1] of os) {
    if (a > z) B.both(x, (z + a) / 2, t, a - z, y1 - y0, mat, y0);
    if (oy0 > y0) B.both(x, (a + b) / 2, t, b - a, oy0 - y0, mat, y0);
    if (oy1 < y1) B.both(x, (a + b) / 2, t, b - a, y1 - oy1, mat, oy1);
    z = b;
  }
  if (z1 > z) B.both(x, (z + z1) / 2, t, z1 - z, y1 - y0, mat, y0);
}

// ------------------------------------------------------------------ decor shared with the client
/** Openings for window/door trims: [x, z, axis ('x' wall runs along x), a, b, y0, y1, kind] (blue side; mirrored). */
export type Trim = [x: number, z: number, axis: 'x' | 'z', a: number, b: number, y0: number, y1: number, kind: 'door' | 'window' | 'slit'];
const trims: Trim[] = [];
function wallXo(z: number, x0: number, x1: number, t: number, y0: number, y1: number, mat: string, open: Opening[] = [], kind?: (o: Opening) => Trim[7]) {
  wallX(z, x0, x1, t, y0, y1, mat, open);
  for (const o of open) trims.push([0, z, 'x', o[0], o[1], o[2], o[3], kind ? kind(o) : o[2] <= y0 + 0.01 ? 'door' : 'window']);
}
function wallZo(x: number, z0: number, z1: number, t: number, y0: number, y1: number, mat: string, open: Opening[] = [], kind?: (o: Opening) => Trim[7]) {
  wallZ(x, z0, z1, t, y0, y1, mat, open);
  for (const o of open) trims.push([x, 0, 'z', o[0], o[1], o[2], o[3], kind ? kind(o) : o[2] <= y0 + 0.01 ? 'door' : 'window']);
}

// ------------------------------------------------------------------ perimeter (rock cliffs + tree line)
B.perimeter(30, 6, 'cliff', 1.5);
for (const b of B.boxes) b.custom = true;

// ------------------------------------------------------------------ centre (self-symmetric)
B.box(0, 0, 6.4, 2.5, 2.4, 'truck', 0, { custom: true, surface: 'metal' }); // wrecked cargo truck across the road

// ------------------------------------------------------------------ blue half (mirrored to red)
// Spawn yard: old broken base wall with two gates (road gate and forest gate).
const BASE_Z = -22.5;
B.both(-14, BASE_Z, 2.8, 0.45, 2.3, 'basewall');
B.both(-4.25, BASE_Z, 7.5, 0.45, 2.5, 'basewall');
B.both(6.25, BASE_Z, 5.5, 0.45, 2.2, 'basewall');
B.both(11.5, BASE_Z, 3, 0.45, 2.6, 'basewall');
// gate posts
B.both(-12.3, BASE_Z, 0.6, 0.6, 2.9, 'basepost'); B.both(-8.2, BASE_Z, 0.6, 0.6, 2.9, 'basepost');
B.both(-0.2, BASE_Z, 0.6, 0.6, 2.9, 'basepost'); B.both(3.8, BASE_Z, 0.6, 0.6, 2.9, 'basepost');
// spawn yard props
B.both(-17.5, -25.5, 1.2, 1.2, 1.2, 'crate'); B.both(-17.5, -25.5, 1.2, 1.2, 1.2, 'crate', 1.2); B.both(-4, -27.3, 1.2, 1.2, 1.2, 'crate'); B.both(-4, -27.3, 1.2, 1.2, 1.2, 'crate', 1.2); B.both(-16.4, -25.8, 1.0, 1.0, 1.0, 'crate');
B.both(15.5, -25, 1.2, 1.2, 1.2, 'crate'); B.both(15.5, -25, 1.2, 1.2, 1.2, 'crate', 1.2);
B.both(-6, -25.5, 1.2, 1.2, 1.2, 'crate'); B.both(9, -24, 1.2, 1.2, 1.2, 'crate'); B.both(9, -24, 1.2, 1.2, 1.2, 'crate', 1.2); B.both(10.1, -24.2, 1.0, 1.0, 1.0, 'crate');
B.both(-18.75, -23.75, 1.0, 1.0, 1.0, 'crate'); B.both(-18.75, -23.75, 1.0, 1.0, 1.0, 'crate', 1.0);
B.both(-21.25, -28.9, 1.2, 1.2, 1.2, 'crate'); B.both(-21.25, -28.9, 1.2, 1.2, 1.2, 'crate', 1.2); B.both(-22.4, -28.9, 1.0, 1.0, 1.0, 'crate');
B.both(15.2, -22.1, 2.2, 2.6, 2.6, 'booth', 0, { custom: true, surface: 'concrete' }); // guard booth at the east end of the base wall
B.both(21.5, -28, 3.4, 2.6, 2.6, 'shed', 0, { custom: true, surface: 'metal' }); // tin generator shed

// Building flank: 2-floor barracks x[13,22] z[-15,-7] (ground floor concrete, upper floor wood).
const BX0 = 13, BX1 = 22, BZ0 = -15, BZ1 = -7, T = 0.3, F1 = 3.0, SL = 3.25, TOP = 6.0;
wallXo(BZ0 + T / 2, BX0, BX1, T, 0, F1, 'conc', [[14, 16, 0, 2.4]]);                                       // south
wallXo(BZ1 - T / 2, BX0, BX1, T, 0, F1, 'conc', [[13.8, 15.4, 1.0, 2.1], [16.5, 18.5, 0, 2.4], [19.5, 21, 1.0, 2.1]]); // north
wallZo(BX0 + T / 2, BZ0 + T, BZ1 - T, T, 0, F1, 'conc', [[-14, -12.6, 1.0, 2.1], [-11, -9, 0, 2.4]]);      // west
wallZo(BX1 - T / 2, BZ0 + T, BZ1 - T, T, 0, F1, 'conc', [[-13.5, -11.5, 0, 2.4], [-10, -8.2, 1.0, 2.1]]); // east
B.both((BX0 + BX1) / 2, (BZ0 + BZ1) / 2, BX1 - BX0, BZ1 - BZ0, SL - F1, 'slab', F1);                      // upper floor
// upper floor: wooden walls, ruined north side (parapet), partial tin roof over the east part
wallXo(BZ0 + T / 2, BX0, BX1, T, SL, TOP, 'plank', [[16.8, 18.6, SL, SL + 2.4], [19.6, 21.1, SL + 1.0, SL + 2.1]]);
wallXo(BZ1 - T / 2, BX0 + 1, BX1 - 1, T, SL, SL + 1.05, 'plank');                                         // low ruined parapet
B.both(BX0 + 0.5, BZ1 - T / 2, 1, T, TOP - SL, 'plank', SL); B.both(BX1 - 0.5, BZ1 - T / 2, 1, T, TOP - SL, 'plank', SL);
wallZo(BX0 + T / 2, BZ0 + T, BZ1 - T, T, SL, SL + 1.1, 'plank');                                          // west: half-collapsed
wallZo(BX1 - T / 2, BZ0 + T, BZ1 - T, T, SL, TOP, 'plank', [[-13.6, -12, SL + 0.95, SL + 2.1], [-10.2, -8.6, SL + 0.95, SL + 2.1]]);
B.both(18.9, (BZ0 + BZ1) / 2, 6.6, BZ1 - BZ0 + 0.5, 0.15, 'tinroof', TOP, { custom: true });              // roof (x 15.6..22.2)
// exterior stairs along the south wall, rising toward -x, plus a landing in front of the upper door
for (let i = 0; i < 7; i++) {
  const x = 21.9 - (i + 0.5) * 0.5, h = (SL / 7) * (i + 1);
  B.both(x, BZ0 - 0.7, 0.5, 1.4, h, 'stair');
}
B.both(17.6, BZ0 - 0.7, 1.6, 1.4, SL, 'stair');
// interior: two support pillars under the upper floor, props
B.both(17.5, -9.4, 0.6, 0.6, F1, 'pillar'); B.both(17.5, -12.8, 0.6, 0.6, F1, 'pillar');
B.both(21.2, -5.4, 1.2, 1.2, 1.2, 'crate'); B.both(21.2, -5.4, 1.2, 1.2, 1.2, 'crate', 1.2); B.both(22.4, -5.6, 1.1, 1.1, 1.1, 'crate');
B.both(20.9, -13.9, 1.2, 1.2, 1.2, 'crate'); B.both(20.9, -12.7, 1.0, 1.0, 1.0, 'crate');
B.both(14.2, -8.0, 1.2, 1.2, 1.0, 'crate', SL); B.both(20.6, -8.3, 1.6, 0.9, 1.0, 'crate', SL);
// around the barracks
B.both(25.8, -12, 2.0, 4.2, 1.7, 'jeep', 0, { custom: true, surface: 'metal' });  // wrecked jeep in the east alley
B.both(17, -19, 3.4, 0.9, 1.1, 'sandbag');
B.both(24.5, -19.5, 0.9, 3.0, 1.1, 'sandbag');
B.both(10.5, -10, 1.2, 1.2, 1.2, 'crate'); B.both(10.5, -8.8, 1.2, 1.2, 1.2, 'crate'); B.both(10.5, -9.4, 1.2, 1.2, 1.2, 'crate', 1.2);
B.both(9.5, -16, 5, 2.4, 2.4, 'tank', 0, { custom: true, surface: 'metal' });       // old fuel tank on cradles
B.both(18.5, -3.75, 3.2, 0.7, 1.0, 'barrier');
B.both(25, -4.5, 1.2, 1.2, 1.2, 'crate');

// Forest flank: watchtower (platform 3.0 m) with stairs on its south side.
const TX = -19, TZ = -15, TH = 3.0, TR = 6.0;
for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.both(TX + sx * 1.475, TZ + sz * 1.475, 0.25, 0.25, TR, 'post');
B.both(TX, TZ, 3.2, 3.2, 0.2, 'deck', TH - 0.2);
B.both(TX, TZ + 1.54, 3.2, 0.12, 1.05, 'rail', TH);
B.both(TX - 1.54, TZ, 0.12, 3.2, 1.05, 'rail', TH); B.both(TX + 1.54, TZ, 0.12, 3.2, 1.05, 'rail', TH);
B.both(TX - 1.1, TZ - 1.54, 1.0, 0.12, 1.05, 'rail', TH); B.both(TX + 1.1, TZ - 1.54, 1.0, 0.12, 1.05, 'rail', TH);
B.both(TX, TZ, 3.6, 3.6, 0.15, 'tinroof', TR, { custom: true });
B.both(TX - 0.6, TZ + 0.8, 1.2, 1.2, 1.2, 'crate'); B.both(TX - 0.6, TZ + 0.8, 1.2, 1.2, 1.2, 'crate', 1.2); B.both(TX + 0.7, TZ + 0.9, 1.0, 1.0, 1.0, 'crate');
for (let i = 0; i < 7; i++) B.both(TX, TZ - 1.6 - 3.5 + (i + 0.5) * 0.5, 1.2, 0.5, (TH / 7) * (i + 1), 'tstair');

// Forest flank: concrete pillbox bunker x[-22,-16] z[-7,-3] with slit windows and two doors.
const PX0 = -22, PX1 = -16, PZ0 = -7, PZ1 = -3, PT = 0.5, PH = 2.8;
const slit = () => 'slit' as const;
wallXo(PZ1 - PT / 2, PX0, PX1, PT, 0, PH, 'bunker', [[-21.3, -18.4, 1.3, 1.75]], slit);            // north (slit)
wallXo(PZ0 + PT / 2, PX0, PX1, PT, 0, PH, 'bunker', [[-18.5, -16.5, 0, 2.3]]);                         // south door
wallZo(PX0 + PT / 2, PZ0 + PT, PZ1 - PT, PT, 0, PH, 'bunker', [[-6.2, -3.8, 1.3, 1.75]], slit);   // west (slit)
wallZo(PX1 - PT / 2, PZ0 + PT, PZ1 - PT, PT, 0, PH, 'bunker', [[-6, -4, 0, 2.3]]);                 // east door
B.both((PX0 + PX1) / 2, (PZ0 + PZ1) / 2, PX1 - PX0 + 0.4, PZ1 - PZ0 + 0.4, 0.45, 'bunkerroof', PH);
B.both(-14.6, -8.2, 3.0, 0.9, 1.1, 'sandbag');

// Rocks (approximate boulders): [cx, cz, w, d, h]
const rocks: [number, number, number, number, number][] = [
  [-12.8, -13.8, 2.6, 2.0, 1.3], [-12.4, -13.4, 1.3, 1.2, 2.1],
  [-25.5, -9, 3.0, 2.4, 2.3],
  [-6.5, -15.5, 2.2, 1.6, 1.15], [-7.1, -15.8, 1.2, 1.0, 1.9],
  [-7.5, -19, 2.2, 2.4, 1.8],
  [-28.4, -10.2, 1.6, 2.4, 2.4], [-24, -22.25, 2.4, 2.8, 2.0], [28.5, -14.5, 1.4, 2.2, 2.1], [-8.5, -28.8, 2.4, 1.8, 1.9],
  [-7.6, -1.2, 3.0, 1.6, 2.3],
  [-27.5, -19, 2.0, 2.6, 1.8],
  [-11, -19.5, 1.8, 1.4, 1.0],
  [27, -27, 2.4, 2.2, 2.0],
  [-12.5, -2.2, 2.6, 2.0, 2.2],
];
for (const [x, z, w, d, h] of rocks) B.both(x, z, w, d, h, 'rock', 0, { custom: true, surface: 'rock' });

// Centre lane cover
// ruined concrete walls (old checkpoint) breaking the long diagonals through the middle
B.both(4.6, -6.2, 3.6, 0.5, 2.4, 'ruin'); B.both(6.15, -4.8, 0.5, 2.3, 1.5, 'ruin');
B.both(10, -3.5, 0.5, 3.2, 2.3, 'ruin');
B.both(13.75, -1.25, 1.0, 1.0, 1.0, 'crate'); B.both(13.75, -1.25, 1.0, 1.0, 1.0, 'crate', 1.0); B.both(12.7, -1.25, 1.0, 1.0, 1.0, 'crate');
B.both(-3.5, -12, 3.2, 0.9, 1.1, 'sandbag'); B.both(-5.5, -11.2, 0.9, 1.6, 1.1, 'sandbag');
B.both(2.5, -18, 3.2, 0.7, 1.0, 'barrier');
B.both(-5.5, -4.8, 1.2, 1.2, 1.2, 'crate');
B.both(-1.2, -8.4, 2.0, 4.2, 1.7, 'jeep', 0, { custom: true, surface: 'metal' }); // second wreck on the road shoulder
B.both(4.5, -9.5, 1.2, 1.2, 1.2, 'crate');
B.both(-10, -7.5, 0.7, 3.2, 1.0, 'barrier');

// Trees with trunk collision: [x, z, kind (0 pine, 1 birch, 2 dead pine), scale]
export type Tree = [x: number, z: number, kind: number, scale: number];
const trees: Tree[] = [
  [-26.5, -23.5, 0, 1.1], [-21.25, -19.4, 0, 0.95], [-28, -15.5, 0, 1.15], [-24.5, -16, 1, 1.0], [-25.5, -12.5, 0, 1.0],
  [-21.5, -10.5, 0, 0.9], [-28, -6.5, 0, 1.05], [-26.2, -1.0, 1, 0.95], [-16.25, -18.75, 0, 1.0], [-15.5, -11.5, 1, 0.9],
  [-12, -5.5, 0, 1.1], [-10.5, -16.5, 2, 1.0], [-14, -1.5, 0, 0.95], [-9, -9.5, 1, 0.85], [-22.5, -25.5, 0, 0.9],
  [-19.5, -22, 1, 0.9], [-12.5, -26.5, 0, 1.0], [-3, -7, 1, 0.8], [8, -2.5, 0, 0.9], [9.6, -0.4, 1, 0.8], [11.5, -4, 1, 0.9],
  [7, -24.5, 0, 0.95], [21, -26.5, 0, 1.05], [27.5, -23, 0, 1.0], [28, -15.5, 1, 0.9], [27.8, -6.5, 0, 1.0],
  [12.8, -19.2, 1, 0.85], [-2, -20, 2, 0.9], [22.5, -1.5, 0, 0.95], [-17.5, -0.6, 1, 0.85], [-8.5, -20.5, 0, 0.8], [8.6, -19.8, 0, 0.9], [-1.4, -14.6, 1, 0.8], [7, -12.2, 0, 0.9], [1.2, -11.2, 1, 0.8], [12.6, -17.6, 0, 0.9],
];
for (const [x, z, k, s] of trees) { const w = k === 1 ? 0.5 : 0.6 * Math.max(0.85, s); B.both(x, z, w, w, 4.5, 'trunk', 0, { custom: true, surface: 'wood' }); }

// footstep surfaces
const SURF: Record<string, 'wood' | 'concrete' | 'dirt'> = { plank: 'wood', post: 'wood', deck: 'wood', rail: 'wood', tstair: 'wood', crate: 'wood', sandbag: 'dirt' };
for (const b of B.boxes) if (!b.surface && SURF[b.mat]) b.surface = SURF[b.mat];

// ------------------------------------------------------------------ spawns
const blue: [number, number][] = [[-11, -27], [-6, -27.5], [-2, -26.5], [2, -27.5], [6.5, -26.8], [11, -27.5], [-16, -28], [16, -28.2]];

const mirror = <T extends [number, number, ...unknown[]]>(a: T): T => { const c = [...a] as T; c[0] = -a[0]; c[1] = -a[1]; return c; };

/** Visual-only decor that must line up with the collision layout (read by client/src/maps/forest.ts). */
export const forestDecor = {
  trees: [...trees, ...trees.map(mirror)] as Tree[],
  /** door/window/slit openings (already mirrored): x for 'z' walls, z for 'x' walls */
  trims: [...trims, ...trims.map((t): Trim => { const s = t[2] === 'x' ? [0, -t[1]] : [-t[0], 0]; return [s[0], s[1], t[2], -t[4], -t[3], t[5], t[6], t[7]]; })],
  /** dirt road centre line (point-symmetric), width in meters */
  road: (() => {
    const half: [number, number][] = [[1.5, -34], [1.5, -27], [1.6, -22.5], [-0.5, -18], [-3.8, -13.5], [-5.2, -8.5], [-4.2, -4], [0, 0]];
    return { pts: [...half, ...half.slice(0, -1).reverse().map(([x, z]) => [-x, -z] as [number, number])], width: 4.6 };
  })(),
  /** side track from the road to the barracks (blue side; mirrored) */
  track: [[-4.6, -9.5], [2, -9.8], [8, -12.5], [12, -11]] as [number, number][],
  /** barracks / tower / bunker parameters for detailing */
  barracks: { x0: BX0, x1: BX1, z0: BZ0, z1: BZ1, t: T, f1: F1, slab: SL, top: TOP, roofX0: 15.6 },
  tower: { x: TX, z: TZ, h: TH, roof: TR },
  bunker: { x0: PX0, x1: PX1, z0: PZ0, z1: PZ1, t: PT, h: PH },
  /** visual-only fences: [x0, z0, x1, z1, broken?] (blue side; mirrored) */
  fences: [
    [-29.3, -29.3, -29.3, -14, 0], [-29.3, -29.3, -20, -29.3, 0], [-20, -29.3, -8, -29.3, 1], [-8, -29.3, 8, -29.3, 0],
    [8, -29.3, 29.3, -29.3, 0], [29.3, -29.3, 29.3, -10, 1], [29.3, -10, 29.3, 2, 0], [-29.3, -14, -29.3, 0, 1],
  ] as [number, number, number, number, number][],
};

export const forest: MapDef = {
  id: 'forest', name: 'Pinewood Outpost', nameAr: 'القاعدة المهجورة', descAr: 'غابة وصخور ومبانٍ قديمة وطرق ترابية',
  half: 30, boxes: B.boxes, ground: 'grass',
  spawns: [blue, blue.map(mirror)],
  theme: {
    skyTop: 0x8ea3b4, skyHorizon: 0xd2dad7, skyGround: 0x5d6656, fog: 0xbfc9c6, fogNear: 16, fogFar: 105,
    sunDir: [0.8, 0.48, 0.12], sunColor: 0xffe4c2, sunIntensity: 2.1, hemiSky: 0xd4e0e8, hemiGround: 0x66704f, hemiIntensity: 1.75, exposure: 1.08,
  },
  minimap: { bg: 'rgba(28,40,30,.88)', solid: '#a9b39a', low: '#6a7a5a' },
};
