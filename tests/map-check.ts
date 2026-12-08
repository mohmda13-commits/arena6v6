// Static checks of the team deathmatch map: team start points and respawn points standable, spread and inside
// the walls, everything in one walkable region (0.5 m flood fill with step-up), no line of sight between the two
// team start areas, stairs climbable, buildings on flat ground, raycast/grid consistency against brute force.
import { getMap, DEFAULT_MAP } from '../shared/maps';
import { SOUQ_STAIRS } from '../shared/maps/souq';
import { World, rayBox, STEP_H } from '../shared/physics';
import { PLAYER_R, PLAYER_H, EYE_H } from '../shared/constants';
import { Probe, makeT, type BuildCtx } from '../client/src/maps/ctx';
import { Acc, Bins } from '../client/src/maps/geo';
import { PRESETS } from '../client/src/maps/kit';
import { drawBoxes } from '../client/src/maps/build-boxes';
import { drawOpenings } from '../client/src/maps/build-openings';
import { drawDeco } from '../client/src/maps/build-deco';
import { drawProps, setOuterHeight } from '../client/src/maps/props';
import { drawMarket } from '../client/src/maps/market';
import { buildTerrain, drawRoads, makeGround } from '../client/src/maps/terrain';
import { drawClutter } from '../client/src/maps/clutter';
const def = getMap(DEFAULT_MAP), w = new World(def);
let fails = 0; const bad = (m: string) => { fails++; console.log('FAIL', m); };
const ok = (m: string) => console.log('  ok', m);
console.log(`map ${def.id}: half ${def.half}, boxes ${def.boxes.length}, deco ${def.deco.length}, spawns ${def.spawns.length}, teamStart ${def.teamStart.map((t) => t.length).join('/')}`);

// ---------------------------------------------------------------- start points and respawn points
const LIM = def.half - 0.5 - PLAYER_R; // physics clamp
const MARGIN = 2;
const groundY = (x: number, z: number) => w.groundBelow(x, 60, z); // what the server uses
function standCheck(tag: string, x: number, z: number, clear: number) {
  const y = groundY(x, z);
  if (y > 0.3) bad(`${tag} ${x},${z} not at ground level (ground ${y.toFixed(2)}: under a roof / on a prop)`);
  if (w.collidesAt(x, y + 0.01, z)) bad(`${tag} ${x},${z} capsule inside geometry`);
  if (w.collidesAt(x, y + 0.01, z, clear, PLAYER_H + 0.4)) bad(`${tag} ${x},${z} less than ${clear} m clear (tight gap / under stairs)`);
  if (Math.abs(x) > def.half - MARGIN || Math.abs(z) > def.half - MARGIN) bad(`${tag} ${x},${z} closer than ${MARGIN} m to the bounds`);
  return y;
}
if (def.teamStart.length !== 2) bad('teamStart needs two teams');
def.teamStart.forEach((pts, t) => {
  if (pts.length < 6 || pts.length > 8) bad(`team ${t}: ${pts.length} start points (want 6-8)`);
  let minD = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const [x, z, yaw] = pts[i];
    standCheck(`team ${t} start`, x, z, PLAYER_R + 1.0);
    // yaw faces the map centre: dir = (-sin yaw, -cos yaw) points from the start point toward the origin
    const dx = -Math.sin(yaw), dz = -Math.cos(yaw), l = Math.hypot(x, z);
    if ((dx * -x + dz * -z) / l < 0.95) bad(`team ${t} start ${x},${z} yaw ${yaw} does not face the centre`);
    if (t === 0 && x > -20) bad(`team 0 start ${x},${z} not on the west side`);
    if (t === 1 && x < 20) bad(`team 1 start ${x},${z} not on the east side`);
    for (let j = i + 1; j < pts.length; j++) minD = Math.min(minD, Math.hypot(x - pts[j][0], z - pts[j][1]));
  }
  if (minD < 2) bad(`team ${t} start points closer than 2 m (${minD.toFixed(2)})`);
  ok(`team ${t}: ${pts.length} start points, min spacing ${minD.toFixed(1)} m`);
});
if (def.spawns.length < 28 || def.spawns.length > 40) bad(`${def.spawns.length} respawn points (want 28-40)`);
for (const [x, z] of def.spawns) standCheck('spawn', x, z, 0.9);
let minS = Infinity, pair = '';
for (let i = 0; i < def.spawns.length; i++) for (let j = i + 1; j < def.spawns.length; j++) {
  const d = Math.hypot(def.spawns[i][0] - def.spawns[j][0], def.spawns[i][1] - def.spawns[j][1]);
  if (d < minS) { minS = d; pair = `${def.spawns[i]} / ${def.spawns[j]}`; }
}
if (minS < 4) bad(`respawn points closer than 4 m: ${pair} (${minS.toFixed(2)})`);
ok(`${def.spawns.length} respawn points, min spacing ${minS.toFixed(1)} m`);
let wq = 0; for (const [x] of def.spawns) wq += x < -2 ? 1 : x > 2 ? -1 : 0;
if (wq !== 0) bad(`respawn points not balanced west/east (${wq})`);

// ---------------------------------------------------------------- reachability flood fill
// nodes: every standable support height at each 0.5 m grid point; edges to the 4 neighbours when the height
// difference is within the auto step-up (walkable both ways) and the capsule fits at the higher level
const S = 0.5, N = Math.floor((2 * LIM) / S) + 1, X0 = -LIM;
const tops = [0, ...new Set(def.boxes.map((b) => +b.max[1].toFixed(4)))].sort((a, b) => a - b);
const levels: number[][] = new Array(N * N);
let nodeN = 0;
for (let k = 0; k < N; k++) for (let j = 0; j < N; j++) {
  const x = X0 + j * S, z = X0 + k * S, ls: number[] = [];
  for (const t of tops) {
    if (t > 12) break;
    const g = w.groundBelow(x, t + 0.001, z);
    if (Math.abs(g - t) > 1e-3 || ls.includes(g)) continue;
    if (!w.collidesAt(x, g + 0.002, z)) ls.push(g);
  }
  levels[k * N + j] = ls; nodeN += ls.length;
}
const id = (j: number, k: number, l: number) => (k * N + j) * 16 + l;
const seen = new Set<number>();
function flood(x: number, z: number) {
  const j = Math.round((x - X0) / S), k = Math.round((z - X0) / S);
  const ls = levels[k * N + j]; if (!ls?.length) return 0;
  const l0 = ls.indexOf(Math.min(...ls)); // ground level
  if (seen.has(id(j, k, l0))) return -1;
  const st = [[j, k, l0]]; seen.add(id(j, k, l0)); let n = 0;
  while (st.length) {
    const [cj, ck, cl] = st.pop()!; n++;
    const y = levels[ck * N + cj][cl];
    for (const [dj, dk] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nj = cj + dj, nk = ck + dk; if (nj < 0 || nk < 0 || nj >= N || nk >= N) continue;
      const nl = levels[nk * N + nj];
      for (let q = 0; q < nl.length; q++) {
        const ny = nl[q]; if (Math.abs(ny - y) > STEP_H + 1e-3) continue;
        const hy = Math.max(y, ny), mx = X0 + (cj + nj) * S / 2, mz = X0 + (ck + nk) * S / 2;
        if (w.collidesAt(mx, hy + 0.002, mz)) continue;
        const key = id(nj, nk, q); if (seen.has(key)) continue;
        seen.add(key); st.push([nj, nk, q]);
      }
    }
  }
  return n;
}
const mainN = flood(def.teamStart[0][0][0], def.teamStart[0][0][1]);
const inMain = (x: number, z: number, y = 0) => {
  const j = Math.round((x - X0) / S), k = Math.round((z - X0) / S), ls = levels[k * N + j] ?? [];
  const l = ls.findIndex((v) => Math.abs(v - y) < 0.3);
  return l >= 0 && seen.has(id(j, k, l));
};
let unreached = 0;
for (const [x, z] of [...def.spawns, ...def.teamStart.flat().map(([x, z]) => [x, z])]) if (!inMain(x, z, groundY(x, z))) { unreached++; bad(`point ${x},${z} not connected to the team 0 start area`); }
for (const [, , x, z, y] of SOUQ_STAIRS) if (!inMain(x, z, y)) bad(`upper floor at ${x},${z} (y ${y}) not reachable by walking`);
// any other sizeable region left over (walkable ground that cannot be reached)?
let others = 0, otherBig = 0;
for (let k = 0; k < N; k++) for (let j = 0; j < N; j++) {
  const ls = levels[k * N + j]; if (!ls.length || ls[0] > 0.05) continue;
  if (seen.has(id(j, k, 0))) continue;
  const n = flood(X0 + j * S, X0 + k * S); if (n > 0) { others++; if (n > 40) { otherBig++; console.log(`  isolated ground region at ${(X0 + j * S).toFixed(1)},${(X0 + k * S).toFixed(1)}: ${n} nodes`); } }
}
ok(`flood fill: ${nodeN} standable nodes, ${mainN} in the main region, ${unreached} spawn/start points outside it, ${others} small pockets (${otherBig} > 10 m2)`);
if (otherBig) bad(`${otherBig} isolated walkable ground regions larger than 10 m2`);

// jumping (up to 1.2 m, the jump apex is 1.25 m) and dropping: no roof or wall top may be reachable
{
  const seenJ = new Set<number>(); const j0 = Math.round((def.teamStart[0][0][0] - X0) / S), k0 = Math.round((def.teamStart[0][0][1] - X0) / S);
  const st = [[j0, k0, 0]]; seenJ.add(id(j0, k0, 0));
  const TOPS = new Set(['roof', 'trim', 'plaster', 'iwall', 'iwall2', 'stone', 'metal', 'wood']);
  const onTop = new Map<string, number>();
  while (st.length) {
    const [cj, ck, cl] = st.pop()!; const y = levels[ck * N + cj][cl];
    for (const [dj, dk] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nj = cj + dj, nk = ck + dk; if (nj < 0 || nk < 0 || nj >= N || nk >= N) continue;
      const nl = levels[nk * N + nj];
      for (let q = 0; q < nl.length; q++) {
        const ny = nl[q]; if (ny - y > 1.2) continue;
        const hy = Math.max(y, ny), mx = X0 + (cj + nj) * S / 2, mz = X0 + (ck + nk) * S / 2;
        if (w.collidesAt(mx, hy + 0.002, mz)) continue;
        if (ny - y > STEP_H && w.collidesAt(X0 + cj * S, y + 0.002, X0 + ck * S, PLAYER_R, PLAYER_H + 1.3)) continue; // no headroom to jump
        const key = id(nj, nk, q); if (seenJ.has(key)) continue;
        seenJ.add(key); st.push([nj, nk, q]);
        const x = X0 + nj * S, z = X0 + nk * S;
        const sup = def.boxes.find((b) => Math.abs(b.max[1] - ny) < 1e-3 && x + PLAYER_R > b.min[0] && x - PLAYER_R < b.max[0] && z + PLAYER_R > b.min[2] && z - PLAYER_R < b.max[2]);
        const thr = def.boxes.some((b) => (b.mat === 'floor' || b.mat === 'catwalk') && Math.abs(b.max[1] - ny) < 0.05 && x + 0.6 > b.min[0] && x - 0.6 < b.max[0] && z + 0.6 > b.min[2] && z - 0.6 < b.max[2]); // door threshold beside a floor
        if (sup && TOPS.has(sup.mat) && ny > 2.5 && !thr) { const k = `${sup.mat} y${ny.toFixed(1)} near ${x.toFixed(0)},${z.toFixed(0)}`; onTop.set(k, (onTop.get(k) ?? 0) + 1); }
      }
    }
  }
  const hi = [...seenJ].filter((k) => { const c = Math.floor(k / 16), l = k % 16; return levels[c][l] > 2.5; }).length;
  if (onTop.size) { bad(`roofs / wall tops reachable by jumping: ${onTop.size} spots`); for (const [k, n] of [...onTop].slice(0, 12)) console.log('   ', k, n); }
  else ok(`jump flood: ${seenJ.size} nodes (${hi} above 2.5 m: floors, props), no roof or wall top reachable`);
}

// ---------------------------------------------------------------- stairs climbable with the real movement code
for (const [x0, z0, x1, z1, top] of SOUQ_STAIRS) {
  const p = { x: x0, y: w.groundBelow(x0, 0.5, z0), z: z0, vy: 0, onGround: true };
  const dx = x1 - x0, dz = z1 - z0, l = Math.hypot(dx, dz);
  for (let i = 0; i < 400 && Math.hypot(x1 - p.x, z1 - p.z) > 0.3; i++) w.moveBody(p, (dx / l) * 5, (dz / l) * 5, 1 / 60, false);
  if (Math.abs(p.y - top) > 0.05 || Math.hypot(x1 - p.x, z1 - p.z) > 0.5) bad(`stairs ${x0},${z0} -> ${x1},${z1}: ended at ${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)} (want y ${top})`);
  else ok(`stairs ${x0},${z0} -> ${x1},${z1} climbed to ${p.y.toFixed(2)}`);
}

// ---------------------------------------------------------------- no line of sight between the start areas
function los(ax: number, ay: number, az: number, bx: number, by: number, bz: number) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, l = Math.hypot(dx, dy, dz);
  return w.raycast(ax, ay, az, dx / l, dy / l, dz / l, l) >= l - 0.05;
}
let losN = 0, losPairs = 0;
for (const a of def.teamStart[0]) for (const b of def.teamStart[1]) {
  for (const ea of [EYE_H, 1.15]) for (const eb of [EYE_H, 1.15]) {
    losPairs++;
    if (los(a[0], groundY(a[0], a[1]) + ea, a[1], b[0], groundY(b[0], b[1]) + eb, b[1])) { losN++; if (losN < 5) bad(`line of sight between starts ${a[0]},${a[1]} and ${b[0]},${b[1]}`); }
  }
}
// the whole start areas too (bounding box of each team's points + 1.5 m), on a 1 m grid, eye height
const area = (t: number) => {
  const xs = def.teamStart[t].map((p) => p[0]), zs = def.teamStart[t].map((p) => p[1]), pts: [number, number][] = [];
  for (let x = Math.min(...xs) - 1.5; x <= Math.max(...xs) + 1.5; x += 1) for (let z = Math.min(...zs) - 1.5; z <= Math.max(...zs) + 1.5; z += 1) if (!w.collidesAt(x, groundY(x, z) + 0.01, z)) pts.push([x, z]);
  return pts;
};
const A0 = area(0), A1 = area(1);
for (const a of A0) for (const b of A1) {
  losPairs++;
  if (los(a[0], groundY(a[0], a[1]) + EYE_H, a[1], b[0], groundY(b[0], b[1]) + EYE_H, b[1])) { losN++; if (losN < 5) bad(`line of sight between start areas ${a} and ${b}`); }
}
if (losN) bad(`${losN} lines of sight between the team start areas`);
else ok(`no line of sight between the team start areas (${losPairs} eye-to-eye rays)`);
// cover in front of each start area: rays from each start point toward the centre hit something within 15 m
for (const t of [0, 1]) for (const [x, z] of def.teamStart[t]) {
  const y = groundY(x, z) + EYE_H, l = Math.hypot(x, z);
  if (w.raycast(x, y, z, -x / l, 0, -z / l, 60) > 15) bad(`team ${t} start ${x},${z} has no cover toward the centre within 15 m`);
}

// ---------------------------------------------------------------- closed edges
// a wall at least 3 m tall all around, between the physics clamp and the bounds
{
  const e = (LIM + PLAYER_R + def.half) / 2; let open = 0;
  for (let s = -def.half; s <= def.half; s += 0.25) for (const [x, z] of [[s, -e], [s, e], [-e, s], [e, s]]) if (!w.collidesAt(x, 0.01, z, 0.05, 3)) { if (!open) bad(`edge not walled at ${x.toFixed(2)},${z.toFixed(2)}`); open++; }
  if (!open) ok(`edges closed by walls >= 3 m (checked at +-${e.toFixed(2)})`);
}

// ---------------------------------------------------------------- buildings stand on flat ground
const BLD = new Set(['plaster', 'iwall', 'iwall2', 'stone', 'metal', 'wood', 'floor', 'stairs', 'mstairs', 'catwalk', 'column', 'roof', 'fountain', 'container']);
let slope = 0;
for (const b of def.boxes) {
  if (!BLD.has(b.mat) || b.min[1] > 0.05) continue;
  if (Math.abs(b.min[0]) > def.half + 1 || Math.abs(b.min[2]) > def.half + 1) continue; // scenery outside the walls is sunk into the ground
  for (const [x, z] of [[b.min[0], b.min[2]], [b.max[0], b.min[2]], [b.min[0], b.max[2]], [b.max[0], b.max[2]]]) if (Math.abs(w.terrainAt(x, z)) > 0.02) { slope++; bad(`${b.mat} at ${x.toFixed(1)},${z.toFixed(1)} on a slope (${w.terrainAt(x, z).toFixed(2)})`); break; }
}
for (let x = -def.half; x <= def.half; x += 1) for (let z = -def.half; z <= def.half; z += 1) if (Math.abs(w.terrainAt(x, z)) > 0.02) { slope++; bad(`play area not flat at ${x},${z}`); x = z = 1e9; }
if (!slope) ok('play area and buildings on flat ground');

// ---------------------------------------------------------------- raycast grid vs brute force
let rs = 1; const r = () => ((rs = (rs * 1664525 + 1013904223) >>> 0) / 4294967296);
let mism = 0; const R = def.half * 1.6;
for (let i = 0; i < 3000; i++) {
  const ox = (r() - 0.5) * R, oz = (r() - 0.5) * R, oy = 0.5 + r() * 8;
  let dx = r() - 0.5, dy = (r() - 0.5) * 0.4, dz = r() - 0.5; const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
  let best = Math.min(150, w.terrainRay(ox, oy, oz, dx, dy, dz, 150));
  for (const b of def.boxes) { const t = rayBox(ox, oy, oz, dx, dy, dz, b.min[0], b.min[1], b.min[2], b.max[0], b.max[1], b.max[2]); if (t < best) best = t; }
  const g = w.raycast(ox, oy, oz, dx, dy, dz, 150);
  if (Math.abs(g - best) > 1e-6) { mism++; if (mism < 4) console.log('ray mismatch', g, best); }
}
if (mism) bad(`${mism} raycast mismatches`); else ok('3000 random rays match the brute-force reference');
const t0 = performance.now(); for (let i = 0; i < 20000; i++) w.raycast((r() - 0.5) * 2 * def.half, 1.6, (r() - 0.5) * 2 * def.half, r() - 0.5, 0, r() - 0.5, 150);
console.log('raycast avg', ((performance.now() - t0) / 20000 * 1000).toFixed(1), 'us');
void PLAYER_R;
// ---------------------------------------------------------------- client geometry: no NaN / Infinity positions
// runs every geometry builder of the town (everything but the canvas textures) for each quality preset and
// scans the accumulated vertex positions (THREE would warn "computeBoundingBox(): ... NaN" at load)
for (const quality of ['low', 'medium', 'high', 'ultra'] as const) {
  const c: BuildCtx = {
    def, q: PRESETS[quality], tex: { signs: new Map() } as unknown as BuildCtx['tex'], quality,
    main: new Bins(40), detail: new Bins(20), flat: new Bins(40), decal: new Bins(20), fol: new Acc(), flag: new Acc(),
    probe: new Probe(def.boxes, def.half), T: makeT(def), occ: [], openings: [], lights: [],
  };
  const g = makeGround(def); setOuterHeight(g.h);
  drawBoxes(c); drawOpenings(c); drawDeco(c); drawProps(c); drawMarket(c);
  const of = new Acc(), om = new Acc(); drawRoads(c, g, of, om); drawClutter(c, g);
  const ter = buildTerrain(c, g);
  const accs: [string, Acc][] = [['fol', c.fol], ['flag', c.flag], ['outer-roads', of], ['outer', om], ['terrain-outer', ter.outer], ...ter.chunks.map((A) => ['terrain', A] as [string, Acc])];
  for (const [n, B] of [['main', c.main], ['detail', c.detail], ['flat', c.flat], ['decal', c.decal]] as const) for (const A of B.map.values()) accs.push([n, A]);
  let nanM = 0, tris = 0;
  for (const [n, A] of accs) {
    tris += A.tris;
    for (let i = 0; i < A.nv * 3; i++) if (!Number.isFinite(A.P[i])) { nanM++; bad(`${quality}: non-finite vertex position in a '${n}' geometry (vertex ${Math.floor(i / 3)})`); break; }
  }
  if (!nanM) ok(`${quality}: ${accs.length} geometries, ${Math.round(tris / 1000)}k triangles, all vertex positions finite`);
}

console.log(fails ? `MAP CHECK FAILED (${fails})` : 'MAP CHECK PASSED');
process.exit(fails ? 1 : 0);
