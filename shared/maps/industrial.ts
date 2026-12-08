// "Foundry Yard": industrial yard with two mezzanine warehouses on the flanks, a 2-floor control
// tower in the middle linked to both warehouses by 3.3 m catwalk bridges, container stacks and a
// gantry crane over the approaches. Pure data (runs on the server too): no three.js, no randomness.
// Point-symmetric: everything authored on one side is mirrored (x,z) -> (-x,-z) with both().
import { Box, MapBuilder, MapDef } from './types';

const B = new MapBuilder();
type Ex = Partial<Box>;
/** mirrored box from min/max corners */
function R(x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, mat: string, ex: Ex = {}) {
  B.both((x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, y1 - y0, mat, y0, ex);
}
/** single (self-symmetric) box from min/max corners */
function S(x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, mat: string, ex: Ex = {}) {
  B.box((x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, y1 - y0, mat, y0, ex);
}
/** mirrored staircase; x0..x1 / z0..z1 footprint, rising toward `dir` (+x,-x,+z,-z) */
function stairs(x0: number, x1: number, z0: number, z1: number, rise: number, n: number, dir: '+x' | '-x' | '+z' | '-z', mat = 'stairs') {
  const along = dir[1] === 'x', len = along ? x1 - x0 : z1 - z0, sd = len / n;
  for (let i = 0; i < n; i++) {
    const h = (rise / n) * (i + 1), a = dir[0] === '+' ? i * sd : len - (i + 1) * sd;
    if (along) R(x0 + a, x0 + a + sd, z0, z1, 0, h, mat);
    else R(x0, x1, z0 + a, z0 + a + sd, 0, h, mat);
  }
}
/** mirrored shipping container (6.0 x 2.4 x 2.6), along x unless rot */
function container(cx: number, cz: number, color: number, rot = false, level = 0) {
  const w = rot ? 2.4 : 6, d = rot ? 6 : 2.4;
  B.both(cx, cz, w, d, 2.6, 'container', level * 2.6, { color });
}
const CONT = { blue: 0x2c5f8a, red: 0x9c3b2a, green: 0x3e6b45, orange: 0xc06a26, grey: 0x6d7178, teal: 0x2f7d7a, yellow: 0xc9a032, white: 0xb9bcbc };

// ------------------------------------------------------------------ perimeter
B.perimeter(30, 4.5, 'perimeter');

// ------------------------------------------------------------------ warehouses (west, mirrored east)
// footprint x -30..-16.8, z -10.2..10.2, eaves 7.5 m. Mezzanine (3.3 m) runs along the inner wall.
const WH = 7.5, MZ = 3.3;
R(-30, -29.6, -10.2, 10.2, 0, WH, 'whwall'); // back wall (against the perimeter)
for (const s of [-1, 1]) {
  const z0 = s < 0 ? -10.2 : 9.8, z1 = z0 + 0.4;
  R(-29.6, -27.5, z0, z1, 0, WH, 'whwall');
  R(-24, -16.8, z0, z1, 0, WH, 'whwall');
  R(-27.5, -24, z0, z1, 3.6, WH, 'whdoor'); // roller-door header (door 3.5 x 3.6)
}
// inner wall x -17.2..-16.8: two ground doors (2 x 2.6), mezzanine windows and the bridge doorway
const IW0 = -17.2, IW1 = -16.8;
R(IW0, IW1, -9.8, -6.6, 0, MZ, 'whwall'); R(IW0, IW1, -4.6, 4.6, 0, MZ, 'whwall'); R(IW0, IW1, 6.6, 9.8, 0, MZ, 'whwall');
R(IW0, IW1, -6.6, -4.6, 2.6, MZ, 'whwall'); R(IW0, IW1, 4.6, 6.6, 2.6, MZ, 'whwall');
for (const [z0, z1, kind] of [[-9.8, -8, 'full'], [-8, -4, 'win'], [-4, -1, 'full'], [-1, 1, 'door'], [1, 4, 'full'], [4, 8, 'win'], [8, 9.8, 'full']] as const) {
  if (kind === 'full') R(IW0, IW1, z0, z1, MZ, WH, 'whwall');
  else if (kind === 'win') { R(IW0, IW1, z0, z1, MZ, 4.35, 'whwall'); R(IW0, IW1, z0, z1, 5.45, WH, 'whwall'); }
  else R(IW0, IW1, z0, z1, 5.9, WH, 'whwall');
}
// mezzanine slab + railing panel along its open edge (gaps over the stair tops at both ends)
R(-21.6, IW0, -9.8, 9.8, 3.02, MZ, 'slab', { surface: 'metal' });
R(-21.62, -21.5, -8.2, 8.2, MZ, MZ + 1.05, 'railing');
R(-21.62, -21.32, -2.65, -2.35, 0, 3.02, 'column'); R(-21.62, -21.32, 2.35, 2.65, 0, 3.02, 'column');
// steel stairs up to the mezzanine (8 steps of 0.41 m), rising toward the end walls
stairs(-23.1, -21.6, -9.8, -5.8, MZ, 8, '-z');
stairs(-23.1, -21.6, 5.8, 9.8, MZ, 8, '+z');
// interior: pallet racks (loaded) and crates break the long axis
R(-29.6, -28.4, -6.5, -1.5, 0, 3.2, 'rack');
R(-29.6, -28.4, 3.5, 7.5, 0, 3.2, 'rack');
R(-26.4, -24.6, -1.4, 1.4, 0, 2.4, 'rack');
R(-25.3, -24.1, -6.4, -5.2, 0, 1.2, 'crate'); R(-25.3, -24.1, -6.4, -5.2, 1.2, 2.4, 'crate'); R(-24.0, -22.8, -6.6, -5.4, 0, 1.2, 'crate');
R(-27.8, -26.6, 5.4, 6.6, 0, 1.2, 'crate');
R(-20.4, -19.2, -8.8, -7.6, 0, 1.2, 'crate'); R(-21.2, -20.0, 2.8, 4.0, 0, 1.2, 'crate'); R(-19.6, -18.0, 0.6, 1.8, 0, 1.0, 'barrels');

// ------------------------------------------------------------------ control tower (centre, self-symmetric)
// 10 x 7 m, ground floor 3.02 m ceiling, open upper deck (3.3 m) with parapets and a roof on posts.
const TX = 5, TZ = 3.5, TW = 0.3, TS = MZ, PH = 1.1;
S(-TX, TX, -TZ, TZ, 3.02, TS, 'slab');
R(-TX, 1, -TZ, -TZ + TW, 0, 3.02, 'tower'); R(3, TX, -TZ, -TZ + TW, 0, 3.02, 'tower'); R(1, 3, -TZ, -TZ + TW, 2.4, 3.02, 'tower');
R(-TX, -TX + TW, -TZ + TW, -1, 0, 3.02, 'tower'); R(-TX, -TX + TW, 1, TZ - TW, 0, 3.02, 'tower'); R(-TX, -TX + TW, -1, 1, 2.4, 3.02, 'tower');
S(-1.2, 1.2, -0.6, 0.6, 0, 2.2, 'cabinet'); // server racks in the middle of the ground floor
// upper deck parapets (gaps for the stairs and the two bridges) + roof posts + central HVAC unit
R(-TX, -2, -TZ, -TZ + 0.25, TS, TS + PH, 'parapet'); R(-0.4, TX, -TZ, -TZ + 0.25, TS, TS + PH, 'parapet');
R(-TX, -TX + 0.25, -TZ + 0.25, -0.8, TS, TS + PH, 'parapet'); R(-TX, -TX + 0.25, 0.8, TZ - 0.25, TS, TS + PH, 'parapet');
R(-TX, -TX + 0.3, -TZ, -TZ + 0.3, TS + PH, 6.3, 'column'); R(TX - 0.3, TX, -TZ, -TZ + 0.3, TS + PH, 6.3, 'column');
S(-1, 1, -0.7, 0.7, TS, TS + 1.45, 'hvac');
// external concrete stairs (8 x 0.41 m) along the south face, rising toward +x
stairs(-4.6, -0.6, -5.0, -TZ, TS, 8, '+x', 'cstairs');

// ------------------------------------------------------------------ bridges (warehouse mezzanine <-> tower deck)
R(IW1, -TX, -0.8, 0.8, 3.05, MZ, 'deck', { surface: 'metal' });
R(IW1, -TX, -0.8, -0.7, MZ, MZ + 0.55, 'kick'); R(IW1, -TX, 0.7, 0.8, MZ, MZ + 0.55, 'kick');
R(-11.2, -10.8, -0.2, 0.2, 0, 3.05, 'column');

// ------------------------------------------------------------------ yards beside the tower
container(-13, -6.6, CONT.blue, true);
R(-16.8, -15.2, -3.4, -1.2, 0, 2.2, 'transformer');
R(11.6, 12.8, -6.6, -5.4, 0, 1.2, 'crate'); R(12.8, 14.0, -6.6, -5.4, 0, 1.2, 'crate'); R(12.2, 13.4, -6.4, -5.2, 1.2, 2.4, 'crate');
R(7.4, 8.7, -2.9, -1.6, 0, 1.0, 'barrels');
R(13.2, 16.4, -1.9, -1.3, 0, 1.1, 'barrier');
R(-9.0, -5.8, -8.2, -7.6, 0, 1.1, 'barrier');

// ------------------------------------------------------------------ approaches (blue side; mirrored for red)
// spawn shields
container(-9, -20.8, CONT.orange);
container(7, -20.4, CONT.green);
R(-3.0, 1.8, -24.1, -21.9, 0, 2.6, 'container', { color: CONT.red }); // short site container: hides the spawn from the tower deck
// south-west: container wall + crates in front of the west warehouse door
container(-19.2, -15, CONT.red, true); container(-19.2, -15, CONT.grey, true, 1);
R(-27.6, -26.4, -15.6, -14.4, 0, 1.2, 'crate'); R(-26.4, -25.2, -15.6, -14.4, 0, 1.2, 'crate'); R(-27.0, -25.8, -15.4, -14.2, 1.2, 2.4, 'crate');
R(-24.6, -23.3, -20.6, -19.3, 0, 1.0, 'barrels');
// centre: container + jersey barriers in front of the tower stairs
container(2, -11, CONT.white);
R(-3.8, -0.6, -15.3, -14.7, 0, 1.1, 'barrier');
R(-4.6, -4.0, -11.4, -8.2, 0, 1.1, 'barrier');
// south-east: two-high container stack (landmark) + forklift + barrels near the east warehouse door
container(10, -13.2, CONT.blue); container(10, -13.2, CONT.yellow, false, 1);
R(19.9, 21.3, -18.2, -15.8, 0, 2.2, 'forklift'); R(20.1, 21.1, -15.8, -14.6, 0, 0.18, 'forks');
R(26.6, 27.9, -18.6, -17.3, 0, 1.0, 'barrels'); R(27.9, 29.2, -18.6, -17.3, 0, 1.0, 'barrels');
// gantry crane legs (portal frames at z = +-16; girders are visual only, far above play)
R(-15, -14, -16.5, -15.5, 0, 11, 'craneleg'); R(14, 15, -16.5, -15.5, 0, 11, 'craneleg');
// light masts in the spawn corners
R(-29.6, -28.9, -24.4, -23.7, 0, 12, 'mast');
// spawn zone side cover + extra approach cover
R(-20.2, -18.8, -26.6, -23.4, 0, 1.9, 'genset');
R(-0.8, 0.8, -29.9, -27.6, 0, 2.2, 'booth');
container(21, -24.8, CONT.teal, true);
R(-4.6, -3.4, -18.1, -16.9, 0, 1.2, 'crate'); R(-3.4, -2.2, -18.0, -16.8, 0, 1.2, 'crate');
R(12.4, 13.6, -10.9, -9.7, 0, 1.3, 'pallets');
R(-14.6, -13.3, -11.6, -10.3, 0, 1.0, 'barrels');
// spawn corner: site office hut against the south wall
R(-30, -24.5, -30, -27.2, 0, 2.9, 'hut');

// footstep surfaces for the custom material keys
const METAL = ['stairs', 'deck', 'kick', 'railing', 'column', 'forklift', 'forks', 'genset', 'booth', 'hvac', 'cabinet', 'transformer', 'barrels', 'craneleg', 'mast', 'rack', 'hut', 'whwall', 'whdoor'];
for (const b of B.boxes) if (!b.surface) b.surface = METAL.includes(b.mat) ? 'metal' : b.mat === 'pallets' ? 'wood' : undefined;
for (const b of B.boxes) if (b.surface === undefined) delete b.surface;

const BLUE: [number, number][] = [[-14, -26.5], [-10.5, -26], [-1.8, -26.8], [1.2, -26.6], [8.5, -26], [12.5, -26.8], [-12, -28.6]];

export const industrial: MapDef = {
  id: 'industrial', name: 'Foundry Yard', nameAr: 'المنطقة الصناعية', descAr: 'مستودعات بطابق علوي وبرج تحكم وجسور معلقة',
  half: 30, boxes: B.boxes, ground: 'concrete',
  // spawn points sit behind the shields so the tower deck cannot see them either
  spawns: [BLUE, BLUE.map(([x, z]) => [-x, -z] as [number, number])],
  theme: {
    skyTop: 0x4f6d8f, skyHorizon: 0xd6c6ad, skyGround: 0x6e6a64, fog: 0xb4b2aa, fogNear: 45, fogFar: 190,
    sunDir: [-0.62, 0.48, 0.42], sunColor: 0xffd09a, sunIntensity: 2.8, hemiSky: 0xbcd0e6, hemiGround: 0x8a7f70, hemiIntensity: 1.25, exposure: 1.0,
  },
  minimap: { bg: 'rgba(28,32,38,.85)', solid: '#a9b0b8', low: '#666e78' },
};
