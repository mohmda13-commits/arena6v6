// Real multi-client online tests: separate WebSocket clients against the Node game server, which runs the same
// authoritative Game class as the Cloudflare Durable Object. Nothing here is a bot in the game: these are test
// clients that connect like browsers do, and they only exist while this script runs.
// Run: npx tsx tests/online.test.ts
//   spawns `ARENA_TEST=1 tsx server/dev-node.ts` (test hooks + ?ts= time scale) and a production-mode server
//   (no test hooks) on free ports, runs every scenario, prints PASS/FAIL lines and a metrics summary.
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { Client, clients, startPrivate, getJSON, sleep, uid, type Msg } from './lib/client';
import { World } from '../shared/physics';
import { getMap } from '../shared/maps';
import { EYE_H } from '../shared/constants';
import { TDM, F_ALIVE, F_DC, F_PROT } from '../shared/tdm';

const TEST_PORT = 8890 + Math.floor(Math.random() * 50), PROD_PORT = TEST_PORT + 100;
let fails = 0, passes = 0;
const ok = (c: boolean, msg: string) => { if (c) passes++; else fails++; console.log((c ? 'PASS ' : 'FAIL ') + msg); return c; };
const metrics: Record<string, string | number> = {};


// ------------------------------------------------------------------ geometry helpers (shared map data)
const def = getMap('souq');
const world = new World(def);
/** two standable open-ground points `d` metres apart with a clear line of sight (eye to chest, both ways) */
function duelSpot(d = 8, skip = 0): [number, number, number, number, number, number] {
  let found = 0;
  const h = world.half - 4;
  for (let x = -h; x <= h - d; x += 1.5) for (let z = -h; z <= h; z += 1.5) {
    const g = world.groundBelow(x, 30, z), x2 = x + d, g2 = world.groundBelow(x2, 30, z);
    if (Math.abs(g - g2) > 0.02 || world.collidesAt(x, g + 0.05, z) || world.collidesAt(x2, g2 + 0.05, z)) continue;
    let clear = true;
    for (const hh of [0.3, 1.0, 1.7, 2.2]) if (world.raycast(x, g + hh, z, 1, 0, 0, d + 0.5) < d + 0.5) clear = false;
    if (!clear) continue;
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
/** shoot `target` with the current weapon until it dies (aims at the chest from the shooter's eye) */
async function shootUntilDead(shooter: Client, target: Client, ms = 15000) {
  const t0 = Date.now();
  let shots = 0;
  const died = target.next((m) => m.t === 'died', ms, 'died');
  let done = false; died.then(() => { done = true; }, () => { done = true; });
  while (!done && Date.now() - t0 < ms) {
    const a = shooter.me(), b = shooter.entry(target.id);
    if (a && b) {
      const ox = a[1], oy = a[2] + EYE_H, oz = a[3], dx = b[1] - ox, dy = b[2] + 1.2 - oy, dz = b[3] - oz, l = Math.hypot(dx, dy, dz);
      shooter.send({ t: 's', d: [dx / l, dy / l, dz / l], rt: shooter.lastSnap!.st }); shots++;
    }
    await sleep(190);
  }
  return { died: await died, shots };
}
const teamOf = (c: Client) => c.keep.start?.tm as number;
const CLS_MAX = 3;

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
  ok(ids.size === n, `[${n} players] every client got its own player id`);
  const lob = await cs[n - 1].any((m) => m.t === 'lobby' && m.pl.length === n, 4000, 'lobby');
  const lt = [0, 1].map((t) => lob.pl.filter((p: any) => p.tm === t).length);
  ok(lob.host === cs[0].id && Math.abs(lt[0] - lt[1]) <= 1, `[${n} players] lobby lists all ${n} real players in two teams (${lt[0]} v ${lt[1]}), first one hosts`);
  const st = await startPrivate(cs);
  ok(st.every((s) => s.pl.length === n && s.lim === TDM.SCORE_LIMIT), `[${n} players] everyone received start with the full roster`);
  const teams = cs.map(teamOf), t0 = teams.filter((t) => t === 0).length;
  ok(Math.abs(t0 - (n - t0)) <= 1 && cs.every((c, i) => c.keep.start.pl.find((r: any[]) => r[0] === c.id)[2] === teams[i]), `[${n} players] balanced teams ${t0} v ${n - t0}, same team on every client`);
  const sp = await Promise.all(cs.map((c) => c.any((m) => m.t === 'spawn', 4000, 'spawn')));
  ok(sp.every((s, i) => Math.sign(s.x) === (teams[i] === 0 ? -1 : 1)), `[${n} players] every team starts on its own side of the map`);
  let minD = 1e9;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) minD = Math.min(minD, Math.hypot(sp[i].x - sp[j].x, sp[i].z - sp[j].z));
  ok(minD > 1, `[${n} players] nobody shares a start point (closest pair ${minD.toFixed(1)} m)`);
  for (const c of cs) { c.snapsSinceMark = 0; c.snapBytes = 0; }
  await sleep(2000);
  const rates = cs.map((c) => c.snapsSinceMark / 2);
  const rate = rates.reduce((a, b) => a + b, 0) / n;
  ok(Math.min(...rates) >= 16, `[${n} players] every client receives ~20 snapshots/s (min ${Math.min(...rates)}, avg ${rate.toFixed(1)})`);
  const avgSnap = cs.reduce((a, c) => a + c.snapBytes / Math.max(1, c.snapsSinceMark), 0) / n;
  metrics[`snapshot size (${n} players)`] = Math.round(avgSnap) + ' B';
  metrics[`downstream per client (${n} players)`] = (avgSnap * rate / 1024).toFixed(1) + ' KB/s';
  ok(cs.every((c) => c.lastSnap!.p.length === n && c.lastSnap!.p.every((q: number[]) => q[6] & F_ALIVE) && c.lastSnap!.hp === 100), `[${n} players] every snapshot carries all ${n} players alive and your own health`);
  return { room, cs };
}

async function main() {
  console.log(`starting servers on ${TEST_PORT} (test hooks) and ${PROD_PORT} (production mode)…`);
  const srv = await startServer(TEST_PORT, true);
  const prod = await startServer(PROD_PORT, false);
  const all: Client[] = [];
  try {
    // ---- 1. 2 / 6 / 12 real clients (1v1, 3v3, 6v6)
    const s2 = await scale(2); all.push(...s2.cs);
    const s6 = await scale(6); all.push(...s6.cs);
    const s12 = await scale(12); all.push(...s12.cs);
    const t0 = cpuTicks(srv.pid!), w0 = Date.now();
    await sleep(5000);
    const cpu = (cpuTicks(srv.pid!) - t0) / 100 / ((Date.now() - w0) / 1000);
    metrics['server CPU, 3 rooms / 20 players in play'] = (cpu * 100).toFixed(1) + '% of one core (Node, test machine)';
    ok(cpu < 0.5, `server handles 3 simultaneous matches (20 players) at ${(cpu * 100).toFixed(1)}% of one core`);

    // ---- 2. full room, join in progress
    const x13 = new Client(TEST_PORT, s12.room, 'Thirteen', '', 10); await x13.open();
    ok((await x13.any((m) => m.t === 'reject', 4000, 'reject')).reason === 'full', 'a 13th player is refused by a full 6v6 room (reason "full")');
    const jip = new Client(TEST_PORT, s6.room, 'Joiner', '', 10); await jip.open(); all.push(jip);
    const jw = await jip.any((m) => m.t === 'welcome', 4000, 'welcome');
    const js = await jip.any((m) => m.t === 'start', 4000, 'start');
    await jip.any((m) => m.t === 'spawn', 4000, 'spawn'); await jip.any((m) => m.t === 'inv', 4000, 'inv');
    ok(jw.st === 'play' && js.pl.length === 7, 'join in progress: a 7th player drops straight into the running 3v3 (start, spawn, loadout)');
    await s6.cs[0].next((m) => m.t === 'snap' && m.ev.some((e: any[]) => e[0] === 'j' && e[1] === jip.id), 3000, 'join event');
    ok(true, 'the players already in the match get a join event with the new player and team');
    ok([0, 1].map((t) => [...s6.cs, jip].filter((c) => teamOf(c) === t).length).sort().join() === '3,4', 'the joiner went to a team so the teams stay within one player');

    // ---- 3. real gunfire across teams: hits, kill feed, team score, death, respawn
    const duel = await clients(TEST_PORT, `duel-${uid()}`, 4, 4, 'D'); all.push(...duel);
    await startPrivate(duel);
    const A = duel.find((c) => teamOf(c) === 0)!, B = duel.find((c) => teamOf(c) === 1)!;
    const mate = duel.find((c) => c !== A && teamOf(c) === 0)!;
    const [ax0, ag0, az0, ax1, ag1, az1] = duelSpot(8, 0);
    await tp(A, ax0, ag0, az0); await tp(B, ax1, ag1, az1); await tp(mate, (ax0 + ax1) / 2, ag0, az0); // teammate in the line of fire
    A.send({ t: 'dbg', c: 'noprot' }); await sleep(100);
    const hits: Msg[] = []; A.ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.t === 'hit') hits.push(m); });
    const r1 = await shootUntilDead(A, B);
    ok(r1.died.by === A.id && r1.died.cause === 0, `B killed by A's shots (${r1.shots} shots) through a teammate standing in the line of fire`);
    ok((mate.lastSnap!.hp) === 100, 'no friendly fire: the teammate in between took no damage');
    ok(hits.length >= 2 && hits.some((h) => h.kill), `the shooter got hit confirmations (${hits.length}) incl. the kill`);
    await sleep(200);
    ok(duel.every((c) => c.events.some((e) => e[0] === 'k' && e[1] === A.id && e[2] === B.id && e[5] === 0)), 'all 4 clients got the kill feed event');
    ok(duel.every((c) => c.lastSnap!.sc[0] === 1 && c.lastSnap!.sc[1] === 0), 'team score 1 - 0 on every client');
    const sp = await B.next((m) => m.t === 'spawn', 5000, 'respawn');
    await sleep(150);
    ok(!!sp && (B.me()![6] & F_ALIVE) !== 0 && (B.me()![6] & F_PROT) !== 0 && B.lastSnap!.hp === 100, 'B respawns automatically with full health and spawn protection');
    ok(duel.every((c) => c.events.some((e) => e[0] === 's' && e[1] === B.id)), 'every client got the respawn event');
    // score limit: next kill wins the match
    A.send({ t: 'dbg', c: 'score', a: TDM.SCORE_LIMIT - 1, b: 3 });
    await tp(B, ax1, ag1, az1); await tp(mate, ax0, ag0, az0 + 3); A.send({ t: 'dbg', c: 'noprot' }); await sleep(100);
    const ends = duel.map((c) => c.next((m) => m.t === 'end', 20000, 'end'));
    await shootUntilDead(A, B);
    const end = await Promise.all(ends);
    ok(end.every((e) => e.win === 0 && e.why === 'score' && e.sc[0] === TDM.SCORE_LIMIT && e.r.length === 4), `score limit ${TDM.SCORE_LIMIT}: every client gets the same result (team 0 wins)`);
    ok(end[0].mvp === A.id && end[0].r[0][0] === A.id, 'A is the MVP and tops the results');
    const lobs = duel.map((c) => c.next((m) => m.t === 'lobby' && m.st === 'lobby', 6000, 'lobby after end'));
    for (const c of duel) c.send({ t: 'again' });
    await Promise.all(lobs);
    ok(true, 'after the results, all players returned to the room lobby (play again)');
    const st2 = await startPrivate(duel);
    ok(st2.every((s) => s.sc[0] === 0 && s.sc[1] === 0 && s.pl.length === 4), 'a new match started in the same room with a fresh score');

    // ---- 4. disconnect + reconnect, timeout
    const rc = await clients(TEST_PORT, `rc-${uid()}`, 4, 10, 'C'); all.push(...rc);
    await startPrivate(rc);
    const oldId = rc[1].id, tok = rc[1].token;
    rc[1].kill(); // network drop
    await rc[0].next((m) => m.t === 'snap' && ((m.p.find((q: number[]) => q[0] === oldId)?.[6] ?? 0) & F_DC) !== 0, 3000, 'dc flag');
    ok((rc[0].entry(oldId)![6] & F_ALIVE) === 0, 'a dropped player leaves the arena (no free kills) but keeps the slot');
    const back = new Client(TEST_PORT, rc[1].room, 'C2', tok, 10); await back.open(); all.push(back);
    const w = await back.any((m) => m.t === 'welcome', 3000, 'welcome');
    const s2b = await back.any((m) => m.t === 'start', 3000, 'start (resync)');
    await back.any((m) => m.t === 'spawn', 4000, 'spawn');
    ok(w.id === oldId && w.st === 'play' && s2b.tm === teamOf(rc[1]), `reconnect with the saved token: same player (id ${w.id}), same team, back in the fight`);
    await back.next((m) => m.t === 'snap' && ((m.p.find((q: number[]) => q[0] === oldId)?.[6] ?? F_DC) & F_DC) === 0, 3000, 'no dc flag');
    ok(true, 'other players see the reconnected player as connected again');
    const goneId = rc[2].id; rc[2].kill();
    await rc[0].next((m) => m.t === 'snap' && m.ev.some((e: any[]) => e[0] === 'x' && e[1] === goneId), 8000, 'timeout leave');
    ok(true, `a player who does not come back within ${TDM.RECONNECT_MS / 1000} s is removed from the match`);
    const thief = new Client(TEST_PORT, `other-${uid()}`, 'Thief', tok, 10); await thief.open(); all.push(thief);
    const tw = await thief.any((m) => m.t === 'welcome', 3000, 'welcome');
    ok(tw.st === 'lobby' && !thief.msgs.some((m) => m.t === 'start'), 'a token from one room means nothing in another room');

    // ---- 5. room isolation: two matches at once
    const RA = await clients(TEST_PORT, `isoA-${uid()}`, 2, 10, 'A'); const RB = await clients(TEST_PORT, `isoB-${uid()}`, 2, 10, 'B'); all.push(...RA, ...RB);
    await startPrivate(RA);
    await sleep(300);
    ok(RB.every((c) => !c.msgs.some((m) => m.t === 'start') && c.snaps === 0), 'starting a match in room A does not touch room B');
    await startPrivate(RB);
    RA[0].send({ t: 'dbg', c: 'end' });
    await RA[0].next((m) => m.t === 'end', 5000, 'end A');
    await sleep(300);
    ok(RB.every((c) => c.lastSnap!.ph === 'play' && !c.msgs.some((m) => m.t === 'end')), 'the match in room A ended; room B keeps playing');

    // ---- 6. matchmaking (/mm) over the public rooms
    const mm1 = await getJSON(TEST_PORT, '/mm');
    ok(mm1.room === 'pub-1' && mm1.busy === false, `/mm sends the first player to ${mm1.room}`);
    const pub = await clients(TEST_PORT, 'pub-1', 2, 10, 'Q'); all.push(...pub);
    const cd = await pub[0].any((m) => m.t === 'lobby' && m.st === 'countdown', 3000, 'auto countdown');
    ok(cd.st === 'countdown' && cd.host === 0, 'a public room starts its countdown on its own once 2 players wait (no host)');
    pub[0].send({ t: 'dbg', c: 'go' });
    await pub[0].next((m) => m.t === 'start', 5000, 'start');
    const mm2 = await getJSON(TEST_PORT, '/mm');
    ok(mm2.room === 'pub-1', '/mm sends new players into the running public match (join in progress, it has free slots)');
    const pj = new Client(TEST_PORT, mm2.room, 'Q3', '', 10); await pj.open(); all.push(pj);
    ok((await pj.any((m) => m.t === 'welcome', 3000, 'welcome')).st !== 'lobby' && !!(await pj.any((m) => m.t === 'spawn', 3000, 'spawn')), 'the matchmade player joins the public match in progress');

    // ---- 7. production-mode server: browser cannot drive the match
    const pr = await clients(PROD_PORT, `prod-${uid()}`, 2, 1, 'X'); all.push(...pr);
    await pr[1].any((m) => m.t === 'lobby' && m.pl.length === 2, 3000, 'lobby');
    pr[1].send({ t: 'go' }); pr[1].send({ t: 'dbg', c: 'go' }); pr[0].send({ t: 'dbg', c: 'go' });
    await sleep(800);
    ok(!pr.some((c) => c.msgs.some((m) => m.t === 'start' || (m.t === 'lobby' && m.st === 'countdown'))), 'production server ignores debug commands and non-host start requests');
    pr[0].ws.send('{not json'); pr[0].send({ t: 's', d: new Array(300).fill(0.1), rt: 0 }); pr[0].send({ t: 'team', tm: 'x' }); pr[0].send({ t: 'cls', c: 99 });
    await sleep(200);
    ok(!pr[0].closed && pr[0].ws.readyState === 1, 'malformed / out-of-range messages are ignored without crashing the room');
    const starts = pr.map((c) => c.next((m) => m.t === 'start', 15000, 'start'));
    pr[0].send({ t: 'go' });
    await Promise.all(starts);
    const sh = await pr[0].any((m) => m.t === 'spawn', 3000, 'spawn');
    const iv = await pr[0].any((m) => m.t === 'inv', 3000, 'inv');
    ok(iv.inv.cls === CLS_MAX, `an out-of-range class is clamped (cls ${iv.inv.cls})`);
    await pr[0].next((m) => m.t === 'snap' && m.ph === 'play', 12000, 'play');
    const corr = pr[0].next((m) => m.t === 'corr', 3000, 'corr').catch(() => null);
    pr[0].send({ t: 'i', x: sh.x + 25, y: sh.y, z: sh.z, yaw: 0, pitch: 0, c: 0 });
    const cm = await corr;
    ok(!!cm && Math.hypot(cm.x - sh.x, cm.z - sh.z) < 2, 'a speed-hack / teleport input is refused and corrected by the server');
    const corr2 = pr[0].next((m) => m.t === 'corr', 3000, 'corr').catch(() => null);
    pr[0].send({ t: 'i', x: sh.x, y: sh.y + 12, z: sh.z, yaw: 0, pitch: 0, c: 0 });
    ok(!!(await corr2), 'a fly input is refused and corrected by the server');
    pr[1].ws.send('x'.repeat(20 * 1024));
    await sleep(400);
    ok(pr[1].closed, 'a message above the 16 KB limit closes that socket only');

    // ---- 8. bots on the production server: one person gets a full 6 v 6, bots fight, a second person replaces one
    const solo = await clients(PROD_PORT, `bots-${uid()}`, 1, 1, 'S'); all.push(...solo);
    const sst = await startPrivate(solo);
    ok(sst[0].pl.length === 12 && sst[0].pl.filter((r: any[]) => r[7] === 1).length === 11, 'production server: one person starts 6 v 6 with 11 bots');
    const k0 = solo[0].events.filter((e) => e[0] === 'k').length;
    const pos0 = new Map<number, number[]>(); for (const q of solo[0].lastSnap!.p) pos0.set(q[0], q);
    await sleep(15000);
    const kills = solo[0].events.filter((e) => e[0] === 'k').length - k0, botShots = solo[0].events.filter((e) => e[0] === 'f' && e[1] !== solo[0].id).length;
    const movedN = solo[0].lastSnap!.p.filter((q: number[]) => { const a = pos0.get(q[0]); return a && q[0] !== solo[0].id && Math.hypot(q[1] - a[1], q[3] - a[3]) > 3; }).length;
    ok(movedN >= 6 && botShots > 20, `bots roam and shoot in real time (${movedN} of 11 moved > 3 m, ${botShots} shots seen by the client)`);
    console.log(`  info: kills in 15 s of a real-time bot match: ${kills}`);
    metrics['bot match: kills in the first 15 s (real time)'] = kills;
    const j2 = new Client(PROD_PORT, solo[0].room, 'Joiner', '', 1); await j2.open(); all.push(j2);
    await j2.any((m) => m.t === 'spawn', 5000, 'spawn');
    ok((j2.keep.start.pl as any[][]).filter((r) => r[7] === 1).length === 10, 'a second person joining the bot match takes a bot\'s place');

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
