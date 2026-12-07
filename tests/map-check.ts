// Validates map layouts: npx tsx tests/map-check.ts [mapId...]
import { MAPS } from '../shared/maps';
import { World } from '../shared/physics';
import { buildNav, nearestNode, findPath } from '../shared/nav';
let fails = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
for (const id of process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(MAPS)) {
  const def = MAPS[id]; const w = new World(def);
  console.log(`--- ${id}: ${def.boxes.length} boxes, half ${def.half}`);
  ok(def.boxes.every((b) => b.min.every((v, i) => v < b.max[i])), 'all boxes have min < max');
  ok(def.boxes.every((b) => b.max[1] <= 30 && b.min[1] >= 0), 'boxes within height 0..30');
  ok(def.spawns[0].length >= 6 && def.spawns[1].length >= 6, '>= 6 spawns per team');
  const bad = def.spawns.flat().filter(([x, z]) => w.collidesAt(x, w.groundBelow(x, 50, z) + 0.05, z) || Math.abs(x) > def.half - 1 || Math.abs(z) > def.half - 1);
  ok(!bad.length, 'spawns are free and inside bounds ' + JSON.stringify(bad));
  const nav = buildNav(w); const live = nav.filter((n) => n.n.length).length;
  ok(live > 80, `nav nodes ${live}`);
  const a = nearestNode(nav, ...def.spawns[0][0]), b = nearestNode(nav, ...def.spawns[1][0]);
  ok(findPath(nav, a, b).length > 0, 'bots can path from blue spawn to red spawn');
  // spawn-to-spawn direct line of sight should be blocked
  let los = 0;
  for (const [x1, z1] of def.spawns[0]) for (const [x2, z2] of def.spawns[1]) {
    const dx = x2 - x1, dz = z2 - z1, d = Math.hypot(dx, dz);
    if (w.raycast(x1, 1.6, z1, dx / d, 0, dz / d, d) >= d - 0.5) los++;
  }
  ok(los === 0, `no direct LOS between enemy spawns (${los} open pairs)`);
  // longest open sightline sample at eye height across map center lines
  let longest = 0;
  for (let i = -def.half + 2; i <= def.half - 2; i += 2) for (const [dx, dz] of [[0, 1], [1, 0]]) {
    const ox = dz ? i : -def.half + 1, oz = dz ? -def.half + 1 : i;
    longest = Math.max(longest, w.raycast(ox, 1.6, oz, dx, 0, dz, 200));
  }
  console.log(`info longest axis-aligned sightline ${longest.toFixed(1)} m`);
}
console.log(fails ? `${fails} FAILED` : 'ALL MAP CHECKS PASSED');
process.exit(fails ? 1 : 0);
