// Cloudflare runtime test: runs the real Worker + Durable Object (server/src/worker.ts) in workerd through
// `wrangler dev --local`, then drives a full battle royale round with real WebSocket test clients
// (production rules: no test hooks, real-time countdowns). Nothing is deployed and no account is used.
// Run: npx tsx tests/cf-worker.test.ts            (needs dist/ from `npm run build` for the static assets)
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client, clients, startPrivate, getJSON, sleep, uid } from './lib/client';
import { F_ALIVE, F_DC } from '../shared/br';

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
    ok(page.ok && html.includes('LAST SURVIVOR'), 'the Worker serves the game page from the static assets');
    const mm = await getJSON(PORT, '/mm');
    ok(mm.room === 'pub-1' && mm.busy === false && mm.rooms.length === 6, `/mm fans out to the 6 public room Durable Objects and picks ${mm.room}`);

    const room = `cf-${uid()}`;
    const cs = await clients(PORT, room, 4, 1, 'W'); all.push(...cs);
    ok(new Set(cs.map((c) => c.id)).size === 4, 'four separate WebSocket clients joined one Durable Object room');
    const other = await clients(PORT, `cf2-${uid()}`, 2, 1, 'V'); all.push(...other);
    const st = await startPrivate(cs);
    ok(st.every((s) => s.n === 4), 'host started the match: countdown, start points, GO (real-time, no test hooks)');
    for (const c of cs) c.snapsSinceMark = 0;
    await sleep(2000);
    const rates = cs.map((c) => c.snapsSinceMark / 2);
    ok(Math.min(...rates) >= 15, `snapshots stream at ~20 Hz from the Durable Object (min ${Math.min(...rates)}/s)`);
    ok(other.every((c) => c.snaps === 0 && !c.msgs.some((m) => m.t === 'start')), 'a second room (another Durable Object) is untouched by the first');

    const late = new Client(PORT, room, 'Late', '', 1); await late.open(); all.push(late);
    ok((await late.any((m) => m.t === 'reject', 4000, 'reject')).reason === 'started', 'late join is rejected while the match runs');

    // network drop + reconnect with the session token
    const id2 = cs[1].id, tok = cs[1].token; cs[1].kill();
    await cs[0].next((m) => m.t === 'snap' && ((m.p.find((q: number[]) => q[0] === id2)?.[6] ?? 0) & F_DC) !== 0, 4000, 'dc flag');
    const back = new Client(PORT, room, 'W2', tok, 1); await back.open(); all.push(back);
    const w = await back.any((m) => m.t === 'welcome', 4000, 'welcome');
    await back.any((m) => m.t === 'start', 4000, 'resync');
    ok(w.id === id2 && ((cs[0].entry(id2)?.[6] ?? 0) & F_ALIVE) !== 0, 'a dropped player reconnects to the same body with the saved token');

    // players leave one by one -> last survivor
    const ends = [cs[0].next((m) => m.t === 'end', 8000, 'end')];
    for (const c of [back, cs[2], cs[3]]) { c.send({ t: 'leave' }); await sleep(150); }
    const end = await ends[0];
    ok(end.win.length === 1 && end.win[0] === cs[0].id && end.r.length === 4, 'when everyone else has left, the remaining player is the LAST SURVIVOR (4 result rows)');
    const lob = cs[0].next((m) => m.t === 'lobby' && m.st === 'lobby', 8000, 'lobby');
    cs[0].send({ t: 'again' });
    await lob;
    ok(true, 'play again returns the room to its lobby');
  } finally {
    for (const c of all) c.close();
    wr.kill('SIGINT'); await sleep(500); if (!wr.killed) wr.kill('SIGKILL');
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* */ }
  }
  console.log(`\n${passes} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('FAIL (crash)', e); process.exit(1); });
