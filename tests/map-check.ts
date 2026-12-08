// Static checks of the battle royale map: start points free and spread, loot spots reachable (not inside
// geometry, standing room above), raycast/grid consistency against a brute-force reference.
import { getMap } from '../shared/maps';
import { World, rayBox } from '../shared/physics';
const def = getMap('sarab'), w = new World(def);
let fails = 0; const bad = (m: string) => { fails++; console.log('FAIL', m); };
console.log(`boxes ${def.boxes.length}, deco ${def.deco.length}, loot ${def.loot.length}, spawns ${def.spawns.length}`);
for (const [x, z] of def.spawns) {
  const y = w.groundBelow(x, 50, z);
  if (w.collidesAt(x, y + 0.05, z)) bad(`spawn ${x},${z} inside geometry`);
  if (Math.abs(x) > def.half - 2 || Math.abs(z) > def.half - 2) bad(`spawn ${x},${z} at the border`);
}
let minD = Infinity;
for (let i = 0; i < def.spawns.length; i++) for (let j = i + 1; j < def.spawns.length; j++) minD = Math.min(minD, Math.hypot(def.spawns[i][0] - def.spawns[j][0], def.spawns[i][1] - def.spawns[j][1]));
console.log('min distance between start points', minD.toFixed(1));
if (minD < 12) bad('start points too close');
for (const [x, y, z] of def.loot) {
  if (w.collidesAt(x, y + 0.05, z, 0.25, 1.7)) bad(`loot ${x},${y},${z} blocked`);
  const g = w.groundBelow(x, y + 0.3, z, 0.1);
  if (Math.abs(g - y) > 0.3) bad(`loot ${x},${y},${z} floating/sunk (ground ${g.toFixed(2)})`);
}
// buildings stand on flat ground
const BLD = new Set(['plaster', 'iwall', 'metal', 'wood', 'floor', 'stairs', 'mstairs', 'catwalk', 'column', 'roof']);
for (const b of def.boxes) {
  if (!BLD.has(b.mat) || b.min[1] > 0.05) continue;
  for (const [x, z] of [[b.min[0], b.min[2]], [b.max[0], b.min[2]], [b.min[0], b.max[2]], [b.max[0], b.max[2]]]) if (Math.abs(w.terrainAt(x, z)) > 0.08) { bad(`${b.mat} at ${x.toFixed(1)},${z.toFixed(1)} on a slope (${w.terrainAt(x, z).toFixed(2)})`); break; }
}
// overlapping solid boxes (excluding intentional stacks: one on top of another)
// raycast grid vs brute force
let rs = 1; const r = () => ((rs = (rs * 1664525 + 1013904223) >>> 0) / 4294967296);
let mism = 0;
for (let i = 0; i < 3000; i++) {
  const ox = (r() - 0.5) * 150, oz = (r() - 0.5) * 150, oy = 0.5 + r() * 8;
  let dx = r() - 0.5, dy = (r() - 0.5) * 0.4, dz = r() - 0.5; const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
  let best = Math.min(150, w.terrainRay(ox, oy, oz, dx, dy, dz, 150));
  for (const b of def.boxes) { const t = rayBox(ox, oy, oz, dx, dy, dz, b.min[0], b.min[1], b.min[2], b.max[0], b.max[1], b.max[2]); if (t < best) best = t; }
  const g = w.raycast(ox, oy, oz, dx, dy, dz, 150);
  if (Math.abs(g - best) > 1e-6) { mism++; if (mism < 4) console.log('ray mismatch', g, best); }
}
if (mism) bad(`${mism} raycast mismatches`);
const t0 = performance.now(); for (let i = 0; i < 20000; i++) w.raycast((r() - 0.5) * 150, 1.6, (r() - 0.5) * 150, r() - 0.5, 0, r() - 0.5, 150);
console.log('raycast avg', ((performance.now() - t0) / 20000 * 1000).toFixed(1), 'us');
console.log(fails ? `MAP CHECK FAILED (${fails})` : 'MAP CHECK PASSED');
process.exit(fails ? 1 : 0);
