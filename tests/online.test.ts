// Online integration test: independent WebSocket clients against the real server (wrangler dev or node).
import WebSocket from 'ws';
import { dirFromAngles, World } from '../shared/physics';
import { getMap } from '../shared/maps';
import { buildNav, findPath, nearestNode } from '../shared/nav';
const BASE = process.env.WS || 'ws://127.0.0.1:8787/ws';
const room = 't' + Date.now().toString(36);
// PASSIVE=1 (server started with ARENA_TEST=1): bots in the scripted room stand still so the duel is deterministic;
// bot behaviour is then checked in a second, normal room.
const PASSIVE = process.env.PASSIVE === '1';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c: boolean, msg: string) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };

class Client {
  ws: WebSocket; id = 0; team = -1; token = ''; roster: any[] = []; snap: any = null; hits = 0; kills = 0; spawn: any = null; msgs = 0; xp: any[] = [];
  constructor(public name: string, token = '', w = 0, rm = room) {
    this.ws = new WebSocket(`${BASE}?room=${rm}&map=${process.env.MAP || 'industrial'}${rm === room && PASSIVE ? '&test=passive' : ''}`);
    this.ws.on('open', () => this.ws.send(JSON.stringify({ t: 'join', name, token, w })));
    this.ws.on('message', (d) => {
      const m = JSON.parse(d.toString()); this.msgs++;
      if (m.t === 'welcome') { this.id = m.id; this.team = m.team; this.token = m.token; }
      if (m.t === 'roster') this.roster = m.r;
      if (m.t === 'snap') this.snap = m;
      if (m.t === 'spawn') this.spawn = m;
      if (m.t === 'xp') this.xp.push(m);
      if (m.t === 'corr') (this as any).corr = ((this as any).corr || 0) + 1;
      if (m.t === 'hit') { this.hits++; if (m.kill) this.kills++; }
    });
  }
  send(m: any) { this.ws.send(JSON.stringify(m)); }
  me() { return this.snap?.p.find((p: any) => p[0] === this.id); }
}

const a = new Client('Alice', '', 1); // joins with SMG
await sleep(800);
ok(a.id > 0, 'client A joined, id=' + a.id);
ok(a.spawn?.w === 1 && a.me()[10] === 1 && a.me()[8] === 32 && a.me()[11] === 160, 'loadout synced: SMG 32/160 from server');
ok(a.roster.length === 12, `room has 12 slots (got ${a.roster.length})`);
ok(a.roster.filter((r) => r.bot).length === 11, 'A + 11 bots');
ok(!!a.snap && a.snap.p.length === 12, 'snapshots streaming with 12 players');
const b = new Client('Bob');
await sleep(800);
ok(b.id > 0 && b.team !== a.team, `client B joined on other team (A=${a.team}, B=${b.team})`);
ok(b.roster.length === 12 && b.roster.filter((r) => !r.bot).length === 2, 'B replaced a bot: still 12 slots, 2 humans');
for (const t of [0, 1]) ok(b.roster.filter((r) => r.team === t).length === 6, `team ${t} has 6 players`);

// tick rate
const n0 = a.msgs; await sleep(1000); const rate = a.msgs - n0;
ok(rate >= 15 && rate <= 26, `~20Hz snapshots (${rate} msgs/s incl. roster)`);

// movement sync: A moves, B sees it
const sa = a.me(); const nx = sa[1] + 0.3;
a.send({ t: 'i', x: nx, y: sa[2], z: sa[3], yaw: 0.5, pitch: 0 }); await sleep(300);
const seen = b.snap.p.find((p: any) => p[0] === a.id);
ok(Math.abs(seen[1] - nx) < 0.01 && Math.abs(seen[4] - 0.5) < 0.01, 'B sees A movement + yaw');
// speed-hack rejected
a.send({ t: 'i', x: nx + 20, y: 0, z: sa[3], yaw: 0.5, pitch: 0 }); await sleep(300);
ok(Math.abs(a.me()[1] - nx) < 0.01, 'teleport/speed hack rejected by server');

// server-authoritative hit: walk A and B (via the bot nav graph of the room's map) to two nearby open spots, A shoots B
const MAP = process.env.MAP || 'industrial';
const world = new World(getMap(MAP)), nav = buildNav(world);
const place = (c: Client, x: number, z: number, yaw: number, y0: number) => c.send({ t: 'i', x, y: world.groundBelow(x, y0 + 0.55, z), z, yaw, pitch: 0 });
async function walk(c: Client, tx: number, tz: number) {
  for (let i = 0; i < 200; i++) {
    const p = c.me(); if (!p[7]) return false;
    const dx = tx - p[1], dz = tz - p[3], d = Math.hypot(dx, dz);
    if (d < 0.05) return true;
    const s = Math.min(d, 0.3); place(c, p[1] + dx / d * s, p[3] + dz / d * s, 0, p[2]); await sleep(55);
  }
  return false;
}
// nearest nav node that can be walked to in a straight line (spawns often have cover right in front)
function reachableNode(x: number, y: number, z: number, to: number) {
  const order = nav.map((n, i) => [Math.hypot(n.x - x, n.z - z), i]).sort((a, b) => a[0] - b[0]);
  for (const [d, i] of order.slice(0, 12)) {
    const ux = (nav[i].x - x) / (d || 1), uz = (nav[i].z - z) / (d || 1), px = -uz * 0.45, pz = ux * 0.45;
    if ([-1, 0, 1].every((o) => world.raycast(x + px * o, y + 0.6, z + pz * o, ux, 0, uz, d + 0.4) >= d) && findPath(nav, i, to).length) return i;
  }
  return nearestNode(nav, x, z);
}
async function route(c: Client, node: number) {
  for (let k = 0; k < 4; k++) {
    while (!c.me()[7]) await sleep(100);
    const p = c.me(), path = findPath(nav, reachableNode(p[1], p[2], p[3], node), node);
    let okp = path.length > 0;
    for (const n of path) { if (!okp) break; okp = await walk(c, nav[n].x, nav[n].z); if (!okp && process.env.DBG) console.log('  walk fail', c.name, 'at', c.me().slice(1, 4), '-> node', nav[n].x, nav[n].z, 'corr', (c as any).corr, 'alive', c.me()[7]); }
    if (process.env.DBG) console.log('  route', c.name, 'path', path.length, 'ok', okp);
    if (okp && c.me()[7]) return true;
  }
  return false;
}
// duel spots: two connected nav nodes ~2.5m apart with clear line of sight, farthest from both spawns' centroid
const sp = getMap(MAP).spawns.flat();
let best = [0, 0], bestScore = -1;
for (let i = 0; i < nav.length; i++) for (const j of nav[i].n) {
  const A = nav[i], B = nav[j];
  const dd = Math.hypot(A.x - B.x, A.z - B.z); if (dd > 2.6) continue;
  // the shot goes from A's eye (1.62) to B's chest (1.1): that line must be clear too, not just the walking line
  const ry = (1.1 - 1.62) / dd, rl = Math.hypot(1, ry);
  if (world.raycast(A.x, 1.62, A.z, (B.x - A.x) / dd / rl, ry / rl, (B.z - A.z) / dd / rl, dd * rl) < dd * rl - 0.3) continue;
  if (world.raycast(A.x, 1.62, A.z, (B.x - A.x) / dd, 0, (B.z - A.z) / dd, dd) < dd) continue;
  const sc = Math.min(...sp.map(([x, z]) => Math.hypot(A.x - x, A.z - z))) - Math.hypot(A.x, A.z) * 0.2;
  if (sc > bestScore) { bestScore = sc; best = [i, j]; }
}
while (a.snap.phase !== 'play') await sleep(100);
ok(true, `pre-match countdown finished -> play (duel at ${nav[best[0]].x},${nav[best[0]].z})`);
let pa: any, pb: any, hpB = 0, d: number[] = [], scoreBefore = 0;
for (let attempt = 0; attempt < 5; attempt++) { // bots may interfere with the scripted duel -> retry
  await Promise.all([route(a, best[0]), route(b, best[1])]);
  pa = a.me(); pb = b.me(); hpB = pb[6];
  const dx = pb[1] - pa[1], dz = pb[3] - pa[3], dist = Math.hypot(dx, dz);
  d = dirFromAngles(Math.atan2(-dx, -dz), Math.atan2(pb[2] + 1.1 - pa[2] - 1.62, dist));
  scoreBefore = a.snap.sc[a.team];
  for (let i = 0; i < 10 && b.me()[7] && a.me()[7]; i++) { a.send({ t: 's', d: [d[0], d[1], d[2]], rt: Date.now() }); await sleep(130); }
  if (a.kills === 1) break;
  console.log('  retry duel', JSON.stringify({ pa: pa?.slice(0, 8), pb: pb?.slice(0, 8), spot: [nav[best[0]], nav[best[1]]].map((n) => [n.x, n.z]) })); while (!b.me()[7] || !a.me()[7]) await sleep(100);
}
await sleep(200);
ok(a.hits >= 1, `server confirmed hits (${a.hits}) on B (hp ${hpB} -> ${b.me()[6]})`);
ok(a.kills === 1 && b.me()[7] === 0, 'B killed by server-authoritative damage');
ok(a.snap.sc[a.team] >= scoreBefore + 1, `team score increased (${scoreBefore} -> ${a.snap.sc[a.team]})`);
ok(a.roster.find((r) => r.id === a.id).k === 1, 'kill credited exactly once in roster');
const kx = a.xp.filter((x) => x.kind === 'kill');
ok(kx.length === 1 && kx[0].xp >= 100 && kx[0].victim === 'Bob', `exactly one +${kx[0]?.xp} XP kill event for Bob`);
await sleep(150); ok(a.roster.find((r) => r.id === a.id).s === a.xp.reduce((t, x) => t + x.xp, 0), 'score in roster matches sum of XP events');
// extra shots at the dead player must not count
for (let i = 0; i < 3; i++) { a.send({ t: 's', d: [d[0], d[1], d[2]], rt: Date.now() }); await sleep(120); }
ok(a.kills === 1 && a.xp.filter((x) => x.kind === 'kill').length === 1, 'shooting a dead player adds nothing (no double count)');
const tDeath = Date.now();
while (!b.me()[7] && Date.now() - tDeath < 5000) await sleep(100);
const rs = (Date.now() - tDeath) / 1000;
ok(b.me()[7] === 1 && rs > 2.0 && rs < 3.8, `B respawned after ~3s (${rs.toFixed(1)}s) with hp ${b.me()[6]}`);

// weapon switch + reload synced
while (!a.me()[7]) await sleep(100);
a.send({ t: 'sw', s: 1 }); await sleep(300);
ok(a.me()[10] === 4 && a.me()[8] === 12, 'switch to pistol synced (12 rounds) got ' + JSON.stringify(a.me()));
a.send({ t: 'sw', s: 0 }); await sleep(450);
for (let i = 0; i < 4; i++) { a.send({ t: 's', d: [0, -1, 0], rt: Date.now() }); await sleep(120); }
await sleep(150);
const magBefore = a.me()[8], resBefore = a.me()[11];
a.send({ t: 'r' }); await sleep(1900);
ok(a.me()[8] === 32 && a.me()[11] === resBefore - (32 - magBefore), `reload moves ammo from reserve (${magBefore}/${resBefore} -> ${a.me()[8]}/${a.me()[11]})`);
// wall blocks shots: A shoots at B through a wall -> put B behind container? Use world raycast check instead: shoot toward perimeter wall
const hitsBefore = a.hits;
a.send({ t: 's', d: [0, -1, 0], rt: Date.now() }); await sleep(200);
ok(a.hits === hitsBefore, 'shot into the ground hits nobody');
ok(a.snap.phase === 'play', 'phase is play during the match');

// reconnect: close B, reconnect with token -> same id
const oldId = b.id, tok = b.token; b.ws.close(); await sleep(500);
const b2 = new Client('Bob', tok); await sleep(800);
ok(b2.id === oldId && b2.roster.length === 12, 'B reconnected into same slot with token');

// 3rd/4th human -> bots replaced, teams balanced
const c = new Client('Carl'), e = new Client('Dana'); await sleep(900);
const hum = e.roster.filter((r) => !r.bot);
ok(e.roster.length === 12 && hum.length === 4, `4 humans + 8 bots (${hum.length})`);
ok(hum.filter((r) => r.team === 0).length === 2, 'humans balanced 2v2');

// bots are active (moving + shooting) -- in a normal room
const live = PASSIVE ? new Client('Eve', '', 0, room + 'b') : a;
if (PASSIVE) { await sleep(800); while (live.snap?.phase !== 'play') await sleep(200); }
const p1 = new Map(live.snap.p.map((p: any) => [p[0], p])); await sleep(2000);
const moved = live.snap.p.filter((p: any) => { const o: any = p1.get(p[0]); return o && live.roster.find((r) => r.id === p[0])?.bot && Math.hypot(p[1] - o[1], p[3] - o[3]) > 1; }).length;
ok(moved >= 4, `bots move around (${moved} moved >1m in 2s)`);
let shots = 0; const h = (d: any) => { const m = JSON.parse(d.toString()); if (m.t === 'snap') shots += m.ev.filter((x: any) => x[0] === 'f').length; };
live.ws.on('message', h); await sleep(8000); live.ws.off('message', h);
ok(shots > 0, `bots fire at enemies (${shots} shots in 8s), score ${live.snap.sc}`);

for (const x of [a, b2, c, e, live]) x.ws.close();
await sleep(300);
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);
