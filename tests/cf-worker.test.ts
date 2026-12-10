// Cloudflare runtime test: runs the real Worker + Durable Object (server/src/worker.ts) in workerd through
// `wrangler dev --local`, then drives a full team deathmatch round with real WebSocket test clients
// (production rules: no test hooks, real-time countdowns). Nothing is deployed and no account is used.
// Run: npx tsx tests/cf-worker.test.ts            (needs dist/ from `npm run build` for the static assets)
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client, clients, startPrivate, getJSON, sleep, uid } from './lib/client';
import { TDM, F_ALIVE, F_DC } from '../shared/tdm';

const PORT = 8700 + Math.floor(Math.random() * 80);
let fails = 0, passes = 0;
const ok = (c: boolean, msg: string) => { if (c) passes++; else fails++; console.log((c ? 'PASS ' : 'FAIL ') + msg); return c; };

async function main() {
  // same Worker, bindings and migrations as wrangler.toml, minus the [build] step (the test must not rebuild the client)
  const root = resolve('.');
  const dir = mkdtempSync(join(tmpdir(), 'arena-cf-'));
  const cfg = join(dir, 'wrangler.toml');
  writeFileSync(cfg, `name = "arena6v6-test"\nmain = "${root}/server/src/worker.ts"\ncompatibility_date = "2025-04-01"\n` +
    `[assets]\ndirectory = "${root}/dist"\nbinding = "ASSETS"\nnot_found_handling = "single-page-application"\n` +
    `[[durable_objects.bindings]]\nname = "MATCH"\nclass_name = "MatchRoom"\n[[migrations]]\ntag = "v1"\nnew_sqlite_classes = ["MatchRoom"]\n`);
  const wr = spawn('npx', ['wrangler', 'dev', '-c', cfg, '--local', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', join(dir, 'state'), '--show-interactive-dev-session=false'],
    { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } });
  let log = '';
  wr.stdout!.on('data', (d) => { log += d; }); wr.stderr!.on('data', (d) => { log += d; });
  const all: Client[] = [];
  try {
    const t0 = Date.now();
    while (!/Ready on/i.test(log)) { if (Date.now() - t0 > 60000) throw new Error('wrangler dev did not start:\n' + log); await sleep(250); }
    console.log(`workerd ready on :${PORT} after ${((Date.now() - t0) / 1000).toFixed(1)} s`);

    const page = await fetch(`http://127.0.0.1:${PORT}/`); const html = await page.text();
    ok(page.ok && html.includes('ARENA 6v6'), 'the Worker serves the game page from the static assets');
    const mm = await getJSON(PORT, '/mm');
    ok(mm.room === 'pub-1' && mm.busy === false && mm.rooms.length === 6, `/mm fans out to the 6 public room Durable Objects and picks ${mm.room}`);

    const room = `cf-${uid()}`;
    const cs = await clients(PORT, room, 4, 1, 'W'); all.push(...cs);
    ok(new Set(cs.map((c) => c.id)).size === 4, 'four separate WebSocket clients joined one Durable Object room');
    const other = await clients(PORT, `cf2-${uid()}`, 2, 1, 'V'); all.push(...other);
    ok(cs[0].keep.lobby?.bots === true, 'a private room fills the teams with bots by default (the host can switch them off)');
    const st = await startPrivate(cs, false);
    const team = (c: Client) => c.keep.start.tm as number;
    ok(st.every((s) => s.pl.length === 4) && cs.filter((c) => team(c) === 0).length === 2, 'host switched bots off and started: countdown, 2 v 2 people only, start points, GO (real-time, no test hooks)');
    for (const c of cs) c.snapsSinceMark = 0;
    await sleep(2000);
    const rates = cs.map((c) => c.snapsSinceMark / 2);
    ok(Math.min(...rates) >= 15, `snapshots stream at ~20 Hz from the Durable Object (min ${Math.min(...rates)}/s)`);
    ok(other.every((c) => c.snaps === 0 && !c.msgs.some((m) => m.t === 'start')), 'a second room (another Durable Object) is untouched by the first');

    const late = new Client(PORT, room, 'Late', '', 1); await late.open(); all.push(late);
    await late.any((m) => m.t === 'spawn', 4000, 'spawn');
    ok(late.keep.welcome.st === 'play' && late.keep.start.pl.length === 5, 'a late player joins the running match (join in progress)');

    // network drop + reconnect with the session token
    const id2 = cs[1].id, tok = cs[1].token; cs[1].kill();
    await cs[0].next((m) => m.t === 'snap' && ((m.p.find((q: number[]) => q[0] === id2)?.[6] ?? 0) & F_DC) !== 0, 4000, 'dc flag');
    const back = new Client(PORT, room, 'W2', tok, 1); await back.open(); all.push(back);
    const w = await back.any((m) => m.t === 'welcome', 4000, 'welcome');
    await back.any((m) => m.t === 'start', 4000, 'resync');
    await back.any((m) => m.t === 'spawn', 5000, 'spawn');
    await sleep(200);
    ok(w.id === id2 && back.keep.start.tm === team(cs[1]) && ((cs[0].entry(id2)?.[6] ?? 0) & F_ALIVE) !== 0, 'a dropped player reconnects as the same player on the same team');

    // one whole team leaves -> forfeit after the grace period -> results -> play again
    const t1 = [...cs.filter((c) => c !== cs[1]), back, late].filter((c) => team(c) === 1);
    const stay = [cs[0], cs[2], cs[3], back, late].find((c) => team(c) === 0)!;
    const endP = stay.next((m) => m.t === 'end', TDM.FORFEIT_MS + 15000, 'end');
    for (const c of t1) { c.send({ t: 'leave' }); await sleep(100); }
    console.log(`  (waiting up to ${TDM.FORFEIT_MS / 1000} s for the forfeit…)`);
    const end = await endP;
    ok(end.why === 'forfeit' && end.win === 0 && end.r.length >= 2, `a team with nobody left loses by forfeit (${end.r.length} result rows)`);
    const lob = stay.next((m) => m.t === 'lobby' && m.st === 'lobby', 20000, 'lobby');
    for (const c of [cs[0], cs[2], cs[3], back, late]) c.send({ t: 'again' });
    await lob;
    ok(true, 'play again returns the room to its lobby');

    // ---- bots in the real Durable Object: one person + 11 bots, a second person takes a bot's place
    const solo = await clients(PORT, `cfb-${uid()}`, 1, 1, 'S'); all.push(...solo);
    const sst = await startPrivate(solo);
    const botsIn = sst[0].pl.filter((r: any[]) => r[7] === 1);
    ok(sst[0].pl.length === 12 && botsIn.length === 11, `one player starts a 6 v 6 match alone: 11 bots fill the teams (${sst[0].pl.length} in the roster)`);
    const p0 = new Map<number, number[]>(); for (const q of solo[0].lastSnap!.p) p0.set(q[0], q);
    await sleep(4000);
    const movedB = solo[0].lastSnap!.p.filter((q: number[]) => { const a = p0.get(q[0]); return a && q[0] !== solo[0].id && Math.hypot(q[1] - a[1], q[3] - a[3]) > 2; }).length;
    ok(solo[0].lastSnap!.p.length === 12 && movedB >= 8, `bots move around the map in the Durable Object (${movedB}/11 moved more than 2 m in 4 s)`);
    const joiner = new Client(PORT, solo[0].room, 'Joiner', '', 1); await joiner.open(); all.push(joiner);
    await joiner.any((m) => m.t === 'spawn', 5000, 'spawn');
    await sleep(300);
    const jr = joiner.keep.start.pl as any[][];
    ok(jr.length === 12 && jr.filter((r) => r[7] === 1).length === 10, `a person joining takes a bot's place (12 in the match, ${jr.filter((r) => r[7] === 1).length} bots)`);
  } catch (e) {
    console.log("--- wrangler log (tail) ---\n" + log.split("\n").filter((l) => !/workers\.cloudflare\.com|agent-proxy/.test(l)).slice(-40).join("\n"));
    throw e;
  } finally {
    for (const c of all) c.close();
    wr.kill('SIGINT'); await sleep(500); if (!wr.killed) wr.kill('SIGKILL');
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* */ }
  }
  console.log(`\n${passes} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('FAIL (crash)', e); process.exit(1); });
