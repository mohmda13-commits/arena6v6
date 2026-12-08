// Real multi-client online tests: separate WebSocket clients against the Node game server, which runs the same
// authoritative Game class as the Cloudflare Durable Object. Nothing here is a bot in the game: these are test
// clients that connect like browsers do, and they only exist while this script runs.
// Run: npx tsx tests/online.test.ts
//   spawns `ARENA_TEST=1 tsx server/dev-node.ts` (test hooks + ?ts= time scale) and a production-mode server
//   (no test hooks) on free ports, runs every scenario, prints PASS/FAIL lines and a metrics summary.
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { Client, clients, startPrivate, getJSON, sleep, uid, type Msg } from './lib/client';
import { World, terrainHeight } from '../shared/physics';
import { getMap } from '../shared/maps';
import { EYE_H } from '../shared/constants';
import { F_ALIVE, F_DC, K_WEAPON } from '../shared/br';

const TEST_PORT = 8890 + Math.floor(Math.random() * 50), PROD_PORT = TEST_PORT + 100;
let fails = 0, passes = 0;
const ok = (c: boolean, msg: string) => { if (c) passes++; else fails++; console.log((c ? 'PASS ' : 'FAIL ') + msg); return c; };
const metrics: Record<string, string | number> = {};


// ------------------------------------------------------------------ geometry helpers (shared map data)
const def = getMap('sarab');
const world = new World(def);
/** two open-ground points `d` metres apart with a clear line of sight between eye and chest */
function duelSpot(d = 7, skip = 0): [number, number, number, number, number, number] {
  let found = 0;
  for (let x = -60; x <= 60; x += 4) for (let z = -60; z <= 60; z += 4) {
    const t = terrainHeight(def, x, z), g = world.groundBelow(x, 60, z);
    const x2 = x + d, t2 = terrainHeight(def, x2, z), g2 = world.groundBelow(x2, 60, z);
    if (Math.abs(g - t) > 0.01 || Math.abs(g2 - t2) > 0.01 || Math.abs(g - g2) > 0.4) continue;
    if (world.raycast(x, g + 0.5, z, 0, 1, 0, 4) < 4 || world.raycast(x2, g2 + 0.5, z, 0, 1, 0, 4) < 4) continue;
    const oy = g + EYE_H, ty = g2 + 1.2, L = Math.hypot(d, ty - oy);
    if (world.raycast(x, oy, z, d / L, (ty - oy) / L, 0, L) < L - 0.05) continue;
    if (world.raycast(x2, g2 + EYE_H, z, -d / L, (g + 1.2 - g2 - EYE_H) / L, 0, L) < L - 0.05) continue;
    if (found++ < skip) continue;
    return [x, g, z, x2, g2, z];
  }
  throw new Error('no open duel spot found');
}
async function tp(c: Client, x: number, y: number, z: number) {
  const p = c.next((m) => m.t === 'corr', 3000, 'corr');
  c.send({ t: 'dbg', c: 'tp', x, y, z }); await p;
  await c.next((m) => m.t === 'snap' && Math.abs((c.me()?.[1] ?? 1e9) - x) < 0.05, 3000, 'teleported snapshot');
}
/** shoot `target` with the current weapon until it is eliminated (aims at the chest from the shooter's eye) */
async function shootUntilDead(shooter: Client, target: Client, ms = 15000) {
  const t0 = Date.now();
  let shots = 0;
  const elim = target.next((m) => m.t === 'elim', ms, 'elim');
  let done = false; elim.then(() => { done = true; }, () => { done = true; });
  while (!done && Date.now() - t0 < ms) {
    const a = shooter.me(), b = shooter.entry(target.id);
    if (a && b) {
      const ox = a[1], oy = a[2] + EYE_H, oz = a[3], dx = b[1] - ox, dy = b[2] + 1.2 - oy, dz = b[3] - oz, l = Math.hypot(dx, dy, dz);
      shooter.send({ t: 's', d: [dx / l, dy / l, dz / l], rt: shooter.lastSnap!.st }); shots++;
    }
    await sleep(190);
  }
  return { elim: await elim, shots };
}

// ------------------------------------------------------------------ servers
function startServer(port: number, test: boolean): Promise<ChildProcess> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, PORT: String(port) } as Record<string, string>;
    if (test) env.ARENA_TEST = '1'; else delete env.ARENA_TEST;
    const p = spawn(process.execPath, ['--import', 'tsx', 'server/dev-node.ts'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const t = setTimeout(() => reject(new Error('server did not start: ' + out)), 20000);
    p.stdout!.on('data', (d) => { out += d; if (out.includes('dev server')) { clearTimeout(t); resolve(p); } });
    p.stderr!.on('data', (d) => { out += d; });
    p.on('exit', (c) => { if (c) reject(new Error('server exited ' + c + ': ' + out)); });
  });
}
function cpuTicks(pid: number) { const f = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' '); return Number(f[11]) + Number(f[12]); }

// ------------------------------------------------------------------ scenarios
async function scale(n: number) {
  const room = `scale${n}-${uid()}`;
  const cs = await clients(TEST_PORT, room, n, 10);
  const ids = new Set(cs.map((c) => c.id));
  ok(ids.size === n, `[${n} players] every client got its own player id (${[...ids].join(',')})`);
  const lob = await cs[n - 1].any((m) => m.t === 'lobby' && m.pl.length === n, 4000, 'lobby');
  ok(lob.host === cs[0].id && lob.pl.length === n, `[${n} players] lobby lists all ${n} real players, first one hosts`);
  const st = await startPrivate(cs);
  ok(st.every((s) => s.n === n && s.pl.length === n), `[${n} players] everyone received start with n=${n}`);
  // fair, spread-out start points
  let minD = 1e9;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) minD = Math.min(minD, Math.hypot(st[i].x - st[j].x, st[i].z - st[j].z));
  ok(minD >= 15, `[${n} players] start points are spread out (closest pair ${minD.toFixed(1)} m)`);
  metrics[`spawn min distance (${n})`] = minD.toFixed(1) + ' m';
  // snapshot rate and size over 2 s of play (everybody standing still; zone running)
  for (const c of cs) { c.snapsSinceMark = 0; c.snapBytes = 0; }
  await sleep(2000);
  const rates = cs.map((c) => c.snapsSinceMark / 2);
  const rate = rates.reduce((a, b) => a + b, 0) / n;
  ok(Math.min(...rates) >= 16, `[${n} players] every client receives ~20 snapshots/s (min ${Math.min(...rates)}, avg ${rate.toFixed(1)})`);
  const avgSnap = cs.reduce((a, c) => a + c.snapBytes / Math.max(1, c.snapsSinceMark), 0) / n;
  metrics[`snapshot size (${n} players)`] = Math.round(avgSnap) + ' B';
  metrics[`downstream per client (${n} players)`] = (avgSnap * rate / 1024).toFixed(1) + ' KB/s';
  ok(cs.every((c) => c.lastSnap!.p.length === n && c.lastSnap!.al === n), `[${n} players] every snapshot carries all ${n} players, alive=${n}`);
  ok(cs.every((c) => c.sawSp === 0), `[${n} players] living players never receive other players' health (no spectator data)`);
  return { room, cs };
}

async function main() {
  console.log(`starting servers on ${TEST_PORT} (test hooks) and ${PROD_PORT} (production mode)…`);
  const srv = await startServer(TEST_PORT, true);
  const prod = await startServer(PROD_PORT, false);
  const all: Client[] = [];
  try {
    // ---- 1. 4 / 8 / 12 real clients
    const s4 = await scale(4); all.push(...s4.cs);
    const s8 = await scale(8); all.push(...s8.cs);
    const s12 = await scale(12); all.push(...s12.cs);
    // server load: 3 rooms in play at once (4 + 8 + 12 = 24 real connections), measured over 5 s
    const t0 = cpuTicks(srv.pid!), w0 = Date.now();
    await sleep(5000);
    const cpu = (cpuTicks(srv.pid!) - t0) / 100 / ((Date.now() - w0) / 1000); // clock ticks (1/100 s) -> share of one core
    metrics['server CPU, 3 rooms / 24 players in play'] = (cpu * 100).toFixed(1) + '% of one core (Node, test machine)';
    ok(cpu < 0.5, `server handles 3 simultaneous matches (24 players) at ${(cpu * 100).toFixed(1)}% of one core`);

    // ---- 2. late join + full room
    const late = new Client(TEST_PORT, s12.room, 'Late', '', 10); await late.open();
    const rj = await late.any((m) => m.t === 'reject', 4000, 'reject');
    ok(rj.reason === 'started', 'late join into a running match is rejected (reason "started")');
    const fullRoom = `full-${uid()}`;
    const twelve = await clients(TEST_PORT, fullRoom, 12, 1, 'F'); all.push(...twelve);
    const extra = new Client(TEST_PORT, fullRoom, 'Thirteen', '', 1); await extra.open();
    const rf = await extra.any((m) => m.t === 'reject', 4000, 'reject');
    ok(rf.reason === 'full', 'a 13th player is refused by a full room (reason "full")');
    for (const c of twelve) c.close();

    // 12-player match played to the end: players drop one by one, places 12..2, one winner everywhere
    {
      const cs = s12.cs, order = [...cs].sort(() => Math.random() - 0.5), last = order.pop()!;
      const ends = cs.map((c) => c.next((m) => m.t === 'end', 15000, 'end'));
      const places: number[] = [];
      for (const c of order) {
        const e = c.next((m) => m.t === 'elim', 3000, 'elim'); c.send({ t: 'dbg', c: 'kill' });
        places.push((await e).place); await sleep(60);
      }
      ok(places.join(',') === '12,11,10,9,8,7,6,5,4,3,2', `12-player match: eliminations get places ${places.join(',')}`);
      const ev = await Promise.all(ends);
      ok(ev.every((e) => e.win.length === 1 && e.win[0] === last.id && e.n === 12 && e.r.length === 12), `12-player match: all 12 clients get the same LAST SURVIVOR (${last.name}) and 12 result rows`);
      ok(cs.filter((c) => c !== last).every((c) => c.sawSp > 0), '12-player match: every eliminated player switched to spectator data');
    }

    // ---- 3. safe zone: same zone on every client, shrinking, damage outside
    // (own room: the scale rooms above keep running and their zones close on their own)
    const cs8 = await clients(TEST_PORT, `zone-${uid()}`, 8, 10, 'Z'); all.push(...cs8);
    await startPrivate(cs8);
    const z0 = await Promise.all(cs8.map((c) => c.any((m) => m.t === 'zone', 4000, 'zone')));
    ok(z0.every((z) => JSON.stringify(z) === JSON.stringify(z0[0])) && z0[0].i === 0, `zone phase ${z0[0].i}: identical zone message on all 8 clients`);
    ok(z0[0].a[2] >= 80, `the first safe zone covers the whole map (r=${z0[0].a[2]})`);
    const nextZ = cs8.map((c) => c.next((m) => m.t === 'zone' && m.i === z0[0].i + 1, 5000, 'next zone'));
    cs8[0].send({ t: 'dbg', c: 'zone' });
    const z1 = await Promise.all(nextZ);
    ok(z1.every((z) => JSON.stringify(z) === JSON.stringify(z1[0])), `zone phase ${z1[0].i}: identical on all 8 clients after the shrink`);
    const [ax, az, ar] = z1[0].a, [bx, bz, br] = z1[0].b;
    ok(br < ar && Math.hypot(bx - ax, bz - az) + br <= ar + 0.01, `next circle (r=${br}) lies inside the current one (r=${ar})`);
    ok(z1[0].t1 > z1[0].t0 && z1[0].dps > 0, `zone timing comes from the server (t0 ${z1[0].t0} < t1 ${z1[0].t1}, ${z1[0].dps} dmg/s)`);
    // advance to a small circle and stand outside it
    for (let k = 0; k < 3; k++) {
      const w = cs8[0].next((m) => m.t === 'zone', 5000, 'zone'); cs8[0].send({ t: 'dbg', c: 'zone' }); await w;
    }
    await sleep(150);
    const zc = cs8[1].keep.zone, cx = zc.a[0], cz = zc.a[1];
    const far = [cx > 0 ? -70 : 70, cz > 0 ? -70 : 70];
    const victim = cs8[1];
    await tp(victim, far[0], world.groundBelow(far[0], 60, far[1]), far[1]);
    const hp0 = victim.lastSnap!.y[0];
    await sleep(1500);
    const hp1 = victim.lastSnap!.y[0];
    ok(hp1 < hp0, `standing outside the safe zone drains health (${hp0} -> ${hp1} in 1.5 s at ${zc.dps}/s)`);
    const later = cs8.find((c) => c !== victim && c !== cs8[0])!;
    ok(later.sawSp === 0, 'other living players still get no health data about the damaged player');
    const zel = victim.next((m) => m.t === 'elim', 5000, 'zone elimination');
    victim.send({ t: 'dbg', c: 'hp', v: 3 });
    const ze = await zel;
    ok(ze.cause === 1 && ze.by === 0 && ze.place === 8, `the zone eliminates a player who stays outside (cause zone, place ${ze.place}/8)`);
    await sleep(150);
    ok(cs8.every((c) => c.events.some((e) => e[0] === 'k' && e[1] === 0 && e[2] === victim.id && e[5] === 1)), 'every client got the zone elimination in the kill feed');

    // ---- 4. simultaneous pickup of the same item
    const race = await clients(TEST_PORT, `race-${uid()}`, 3, 5, 'R'); all.push(...race);
    await startPrivate(race);
    const [x0, g0, zz0] = duelSpot(7, 3);
    await tp(race[1], x0, g0, zz0); await tp(race[2], x0 + 0.4, g0, zz0);
    const dropped = race[0].next((m) => m.t === 'snap' && m.ev.some((e: any[]) => e[0] === 'L'), 3000, 'item drop');
    race[0].send({ t: 'dbg', c: 'item', k: K_WEAPON, s: 2, r: 4, q: 1, x: x0 + 0.2, y: g0, z: zz0 });
    const ev = (await dropped).ev.find((e: any[]) => e[0] === 'L'); const itemId = ev[1];
    await sleep(120);
    const notes = race.slice(1).map((c) => c.next((m) => m.t === 'note', 1500, 'note').catch(() => null));
    const invs = race.slice(1).map((c) => c.next((m) => m.t === 'inv' && m.inv.sl.some((s: any) => s && s[0] === 2), 1500, 'inv').catch(() => null));
    race[1].send({ t: 'pk', id: itemId }); race[2].send({ t: 'pk', id: itemId }); // same instant
    const [i1, i2] = await Promise.all(invs); const [n1, n2] = await Promise.all(notes);
    const got = [i1, i2].filter(Boolean).length;
    ok(got === 1, `two players grab the same legendary item at the same time: exactly one gets it (${got})`);
    const loser = i1 ? n2 : n1;
    ok(loser?.k === 'gone', `the other player is told it is gone (note "${loser?.k}")`);
    await sleep(200);
    const removed = race.map((c) => c.events.filter((e) => e[0] === 'R' && e[1] === itemId).length);
    ok(removed.every((n) => n === 1), `every client saw the item removed exactly once (${removed.join(',')})`);
    for (const c of race) c.close();

    // ---- 5. real gunfire elimination, spectating, winner, rematch
    const duel = await clients(TEST_PORT, `duel-${uid()}`, 3, 4, 'D'); all.push(...duel);
    await startPrivate(duel);
    const [ax0, ag0, az0, ax1, ag1, az1] = duelSpot(7, 0);
    await tp(duel[0], ax0, ag0, az0); await tp(duel[1], ax1, ag1, az1);
    await tp(duel[2], ax0, ag0, az0 + 3); // out of the line of fire
    const hits: Msg[] = []; duel[0].ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.t === 'hit') hits.push(m); });
    const r1 = await shootUntilDead(duel[0], duel[1]);
    ok(r1.elim.by === duel[0].id && r1.elim.cause === 0 && r1.elim.place === 3, `D2 eliminated by D1's shots (${r1.shots} shots, place ${r1.elim.place}/3)`);
    ok(hits.length >= 3 && hits.some((h) => h.kill), `the shooter got hit confirmations (${hits.length}) incl. the kill`);
    await sleep(200);
    const feed = duel.map((c) => c.events.some((e) => e[0] === 'k' && e[1] === duel[0].id && e[2] === duel[1].id && e[5] === 0));
    ok(feed.every(Boolean), 'all 3 clients got the kill feed event D1 -> D2');
    ok(duel[0].lastSnap!.al === 2 && duel.every((c) => (c.entry(duel[1].id)![6] & F_ALIVE) === 0), 'alive count is 2 and D2 is marked dead everywhere');
    // spectator
    const sp0 = duel[1].sawSp; await sleep(500);
    ok(duel[1].sawSp > sp0 && Array.isArray(duel[1].lastSnap!.sp), 'the eliminated player receives spectator data (health of survivors)');
    ok(duel[0].sawSp === 0 && duel[2].sawSp === 0, 'survivors still receive no spectator data');
    const hpBefore = duel[2].lastSnap!.y[0];
    for (let k = 0; k < 3; k++) { duel[1].send({ t: 's', d: [0, 0, 1], rt: duel[1].lastSnap!.st }); duel[1].send({ t: 'pk', id: 1 }); await sleep(100); }
    ok(duel[2].lastSnap!.y[0] === hpBefore && duel[1].events.filter((e) => e[0] === 'f' && e[1] === duel[1].id).length === 0, 'a spectator cannot shoot or pick up anything');
    // winner
    await tp(duel[2], ax1, ag1, az1);
    const ends = duel.map((c) => c.next((m) => m.t === 'end', 20000, 'end'));
    const r2 = await shootUntilDead(duel[0], duel[2]);
    ok(r2.elim.place === 2, `D3 eliminated by D1 (place ${r2.elim.place}/3)`);
    const end = await Promise.all(ends);
    ok(end.every((e) => e.win.length === 1 && e.win[0] === duel[0].id), 'match ends automatically with D1 as the LAST SURVIVOR on every client');
    const rows = end[0].r as any[][];
    const row = (id: number) => rows.find((r) => r[0] === id)!;
    ok(row(duel[0].id)[2] === 1 && row(duel[0].id)[3] === 2 && row(duel[2].id)[2] === 2 && row(duel[1].id)[2] === 3, `results: D1 #1 with 2 kills, D3 #2, D2 #3 (dmg ${row(duel[0].id)[4]}, acc ${row(duel[0].id)[6]}%)`);
    // rematch: everyone asks for another round -> back to the lobby early -> new match with fresh state
    const lobs = duel.map((c) => c.next((m) => m.t === 'lobby' && m.st === 'lobby', 6000, 'lobby after end'));
    for (const c of duel) c.send({ t: 'again' });
    await Promise.all(lobs);
    ok(true, 'after the results, all players returned to the room lobby (play again)');
    const st2 = await startPrivate(duel);
    ok(st2.every((s) => s.n === 3), 'a new match started in the same room with the same 3 players');
    await sleep(300);
    ok(duel.every((c) => (c.me()![6] & F_ALIVE) !== 0) && duel[0].lastSnap!.al === 3, 'everyone is alive again in the new match (fresh state)');
    const inv2 = duel[1].keep.inv.inv;
    ok(inv2.sl[0] && !inv2.sl[1] && inv2.h.every((h: number) => h === 0), 'inventories were reset for the new match');

    // ---- 6. disconnect + reconnect, timeout, leave
    const rc = await clients(TEST_PORT, `rc-${uid()}`, 3, 10, 'C'); all.push(...rc);
    await startPrivate(rc);
    const oldId = rc[1].id, tok = rc[1].token;
    rc[1].kill(); // network drop
    await rc[0].next((m) => m.t === 'snap' && ((m.p.find((q: number[]) => q[0] === oldId)?.[6] ?? 0) & F_DC) !== 0, 3000, 'dc flag');
    ok(((rc[0].entry(oldId)![6]) & F_ALIVE) !== 0, 'a dropped player keeps their body (alive, marked disconnected) during the grace period');
    const back = new Client(TEST_PORT, rc[1].room, 'C2', tok, 10); await back.open(); all.push(back);
    const w = await back.any((m) => m.t === 'welcome', 3000, 'welcome');
    const s2 = await back.any((m) => m.t === 'start', 3000, 'start (resync)');
    await back.any((m) => m.t === 'inv', 3000, 'inv'); await back.any((m) => m.t === 'loot', 3000, 'loot'); await back.any((m) => m.t === 'zone', 3000, 'zone');
    ok(w.id === oldId && w.st !== 'lobby', `reconnect with the saved token resumes the same player (id ${w.id}) mid-match`);
    ok(s2.n === 3, 'the reconnected client got the full match state (start, loot, inventory, zone)');
    await back.next((m) => m.t === 'snap' && ((m.p.find((q: number[]) => q[0] === oldId)?.[6] ?? F_DC) & F_DC) === 0, 3000, 'no dc flag');
    ok(true, 'other players see the reconnected player as connected again');
    // a player who stays away longer than the grace period is eliminated (cause 2 = left)
    const goneId = rc[2].id; rc[2].kill();
    await rc[0].next((m) => m.t === 'snap' && m.ev.some((e: any[]) => e[0] === 'k' && e[2] === goneId && e[5] === 2), 8000, 'timeout elimination');
    ok(true, 'a player who does not come back within the grace period is eliminated (left)');
    // leaving on purpose eliminates at once and decides the match
    const endRc = rc[0].next((m) => m.t === 'end', 5000, 'end');
    back.send({ t: 'leave' });
    const e2 = await endRc;
    ok(e2.win.length === 1 && e2.win[0] === rc[0].id, 'when the second-to-last player leaves, the remaining player wins');
    // a stolen/foreign token does not take over a player in another room
    const thief = new Client(TEST_PORT, `other-${uid()}`, 'Thief', tok, 10); await thief.open(); all.push(thief);
    const tw = await thief.any((m) => m.t === 'welcome', 3000, 'welcome');
    ok(tw.st === 'lobby' && !thief.msgs.some((m) => m.t === 'start'), 'a token from one room means nothing in another room');

    // ---- 7. room isolation: two matches at once
    const A = await clients(TEST_PORT, `isoA-${uid()}`, 2, 10, 'A'); const B = await clients(TEST_PORT, `isoB-${uid()}`, 2, 10, 'B'); all.push(...A, ...B);
    await startPrivate(A);
    await sleep(300);
    ok(B.every((c) => !c.msgs.some((m) => m.t === 'start') && c.snaps === 0), 'starting a match in room A does not touch room B (still in its lobby, no snapshots)');
    await startPrivate(B);
    const killA = A[1].id; A[1].send({ t: 'dbg', c: 'kill' });
    await A[0].next((m) => m.t === 'end', 5000, 'end A');
    await sleep(300);
    ok(B.every((c) => c.snaps > 0 && c.lastSnap!.ph === 'play' && c.lastSnap!.al === 2 && !c.msgs.some((m) => m.t === 'end')), 'the match in room A ended; room B keeps playing (2 alive)');
    ok(B.every((c) => !c.events.some((e) => e[0] === 'k') && !c.msgs.some((m) => m.t === 'elim' || m.t === 'end')), `no kill/elimination from room A (player ${killA}) leaked into room B`);

    // ---- 8. matchmaking (/mm) over the public rooms
    const mm1 = await getJSON(TEST_PORT, '/mm');
    ok(mm1.room === 'pub-1' && mm1.busy === false, `/mm sends the first player to ${mm1.room}`);
    const pub = await clients(TEST_PORT, 'pub-1', 2, 10, 'Q'); all.push(...pub);
    const cd = await pub[0].any((m) => m.t === 'lobby' && m.st === 'countdown', 3000, 'auto countdown');
    ok(cd.st === 'countdown' && cd.host === 0, 'a public room starts its countdown on its own once 2 players wait (no host)');
    const mm2 = await getJSON(TEST_PORT, '/mm');
    ok(mm2.room === 'pub-1', '/mm keeps filling the waiting room first');
    pub[0].send({ t: 'dbg', c: 'go' });
    await pub[0].next((m) => m.t === 'start', 5000, 'start');
    const mm3 = await getJSON(TEST_PORT, '/mm');
    ok(mm3.room === 'pub-2', `once pub-1 is playing, /mm sends new players to ${mm3.room}`);

    // ---- 9. production-mode server: browser cannot drive the match
    const pr = await clients(PROD_PORT, `prod-${uid()}`, 2, 1, 'X'); all.push(...pr);
    await pr[1].any((m) => m.t === 'lobby' && m.pl.length === 2, 3000, 'lobby');
    pr[1].send({ t: 'go' }); // not the host
    pr[1].send({ t: 'dbg', c: 'go' }); pr[0].send({ t: 'dbg', c: 'go' }); // test hooks are off
    await sleep(800);
    ok(!pr.some((c) => c.msgs.some((m) => m.t === 'start' || (m.t === 'lobby' && m.st === 'countdown'))), 'production server ignores debug commands and non-host start requests');
    pr[0].ws.send('{not json'); pr[0].send({ t: 's', d: new Array(300).fill(0.1), rt: 0 }); pr[0].send({ t: 'pk', id: 'x' });
    await sleep(200);
    ok(!pr[0].closed && pr[0].ws.readyState === 1, 'malformed / oversized-but-valid messages are ignored without crashing the room');
    pr[0].ws.send('x'.repeat(20 * 1024));
    await sleep(400);
    ok(pr[0].closed, 'a message above the 16 KB limit closes that socket only');
    // start for real (host) and try to cheat movement
    const ps = pr.slice(1);
    const st1 = await (async () => { const host = new Client(PROD_PORT, pr[0].room, 'X1b', '', 1); await host.open(); all.push(host); return host; })();
    await st1.any((m) => m.t === 'lobby' && m.pl.length === 2, 3000, 'lobby');
    const lobbyNow = st1.keep.lobby;
    const hostC = lobbyNow.host === st1.id ? st1 : ps[0];
    const others = [st1, ps[0]].filter((c) => c !== hostC);
    const starts = [hostC, ...others].map((c) => c.next((m) => m.t === 'start', 15000, 'start'));
    hostC.send({ t: 'go' });
    const [sh] = await Promise.all(starts);
    await hostC.next((m) => m.t === 'snap' && m.ph === 'play', 12000, 'play');
    const corr = hostC.next((m) => m.t === 'corr', 3000, 'corr').catch(() => null);
    hostC.send({ t: 'i', x: sh.x + 25, y: sh.y, z: sh.z, yaw: 0, pitch: 0, c: 0 }); // 25 m teleport in one step
    const cm = await corr;
    ok(!!cm && Math.hypot(cm.x - sh.x, cm.z - sh.z) < 2, 'a speed-hack / teleport input is refused and corrected by the server');
    const corr2 = hostC.next((m) => m.t === 'corr', 3000, 'corr').catch(() => null);
    hostC.send({ t: 'i', x: sh.x, y: sh.y + 12, z: sh.z, yaw: 0, pitch: 0, c: 0 }); // fly
    ok(!!(await corr2), 'a fly / wall-clip input is refused and corrected by the server');

    const health = await getJSON(TEST_PORT, '/health');
    metrics['rooms alive on the test server'] = health.rooms; metrics['players connected'] = health.players;
  } finally {
    for (const c of all) c.close();
    srv.kill(); prod.kill();
  }
  console.log('\nmetrics:'); for (const [k, v] of Object.entries(metrics)) console.log(`  ${k}: ${v}`);
  console.log(`\n${passes} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('FAIL (crash)', e); process.exit(1); });
