// HUD layout on real device profiles (Playwright emulation, production bundle): lobby (two teams), in-match HUD,
// scoreboard, death screen, results. Checks that key controls are inside the screen and do not overlap, and saves screenshots.
// Run: npm run build && npx tsx tests/browser-layout.ts <outDir>
import { spawn, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client, sleep, uid } from './lib/client';

const require = createRequire(import.meta.url);
let pw: any; try { pw = require('playwright'); } catch { pw = require(execSync('npm root -g').toString().trim() + '/playwright'); }
const { chromium, devices } = pw;
const OUT = resolve(process.argv[2] || 'test-shots'); mkdirSync(OUT, { recursive: true });
const PORT = 9600 + Math.floor(Math.random() * 200), BASE = `http://127.0.0.1:${PORT}`;
let fails = 0, passes = 0;
const ok = (c: boolean, msg: string) => { if (c) passes++; else fails++; console.log((c ? 'PASS ' : 'FAIL ') + msg); return c; };

const PROFILES: { name: string; opts: any; portrait?: boolean; en?: boolean }[] = [
  { name: 'iphone-se-landscape', opts: devices['iPhone SE landscape'] },
  { name: 'iphone-15-pro-max-landscape', opts: devices['iPhone 15 Pro Max landscape'] ?? devices['iPhone 14 Pro Max landscape'] },
  { name: 'pixel-7-landscape', opts: devices['Pixel 7 landscape'] },
  { name: 'ipad-landscape', opts: devices['iPad (gen 7) landscape'] ?? devices['iPad Pro 11 landscape'] },
  { name: 'desktop-1920', opts: { viewport: { width: 1920, height: 1080 } } },
  { name: 'desktop-1366', opts: { viewport: { width: 1366, height: 768 } } },
  { name: 'iphone-13-portrait', opts: devices['iPhone 13'], portrait: true },
  // English UI (left-to-right)
  { name: 'en-pixel-7-landscape', opts: devices['Pixel 7 landscape'], en: true },
  { name: 'en-desktop-1366', opts: { viewport: { width: 1366, height: 768 } }, en: true },
];
const KEY = ['mmwrap', 'score', 'tr', 'vit', 'wpn', 'tfire', 'tfire2', 'tjump', 'treload', 'tcrouch', 'tads', 'tswap', 'joy'];
const EXTRA = 10; // separate test connections so the room is full (12): lobby list and results table at full size
// (the 12th joins only after the lobby checks: a full room starts its countdown on its own)

async function main() {
  const srv = spawn(process.execPath, ['--import', 'tsx', 'server/prod-node.ts'], { env: { ...process.env, ARENA_TEST: '1', PUBLIC_DIR: resolve(process.env.TEST_DIST || 'dist'), PORT: String(PORT), HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let slog = ''; srv.stdout!.on('data', (d) => { slog += d; }); srv.stderr!.on('data', (d) => { slog += d; });
  for (let i = 0; !slog.includes('ARENA 6v6 server'); i++) { if (i > 80) throw new Error('server: ' + slog); await sleep(250); }
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const errors: string[] = [];
  try {
    for (const P of PROFILES) {
      const room = `lay${uid()}`;
      const host = new Client(PORT, room, 'Host'); await host.open(); await host.any((m) => m.t === 'welcome', 4000, 'welcome');
      const extra: Client[] = [];
      const addExtra = async (i: number) => { const c = new Client(PORT, room, `Player ${i + 3} long name`.slice(0, 16)); await c.open(); extra.push(c); };
      for (let i = 0; i < EXTRA - 1; i++) await addExtra(i);
      const ctx = await browser.newContext({ ...P.opts, deviceScaleFactor: Math.min(2, P.opts.deviceScaleFactor ?? 1) });
      await ctx.addInitScript(() => { (window as any).__name = (f: unknown) => f; }); // tsx keepNames helper
      if (P.en) await ctx.addInitScript(() => { try { localStorage.setItem('arena.br.settings.v1', JSON.stringify({ lang: 'en' })); } catch { /* */ } });
      const p = await ctx.newPage();
      p.on('pageerror', (e: Error) => errors.push(`${P.name}: ${e.message}`));
      await p.goto(`${BASE}/?room=${room}&intro=0`);
      await p.waitForSelector('[data-act="join-invite"]', { timeout: 30000 });
      if (P.opts.hasTouch) await p.tap('[data-act="join-invite"]'); else await p.click('[data-act="join-invite"]');
      await p.waitForFunction(() => (window as any).__app?.debugState().view === 'lobby' && (window as any).__app.myId > 0, null, { timeout: 20000 });
      await p.waitForFunction(() => document.querySelectorAll('#lobby .lpl li:not(.free)').length === 11, null, { timeout: 10000 });
      await p.waitForTimeout(900); await p.screenshot({ path: `${OUT}/L-${P.name}-1-lobby.png` });
      const lob = await p.evaluate(() => {
        const card = document.querySelector('#lobby .lcard') as HTMLElement, r = card.getBoundingClientRect();
        const list = (document.querySelector('#lobby .lteams') as HTMLElement).getBoundingClientRect();
        const rowH = (document.querySelector('#lobby .lpl li') as HTMLElement).getBoundingClientRect().height;
        const onScreen = (sel: string) => { const e = document.querySelector(sel) as HTMLElement | null; if (!e) return false; const q = e.getBoundingClientRect(); return q.height > 8 && q.top >= Math.max(-1, r.top - 1) && q.bottom <= Math.min(innerHeight, r.bottom) + 1 && q.left >= Math.max(-1, r.left - 1) && q.right <= Math.min(innerWidth, r.right) + 1; };
        return { w: r.width, vw: innerWidth, listH: list.height, rowH, leave: onScreen('#lobby [data-act="leave"]'), status: onScreen('#lobby .wait, #lobby .cd, #lobby .btn-start'), invite: onScreen('#lobby [data-act="copy"]') };
      });
      ok(lob.w > 0 && lob.w <= lob.vw + 1, `${P.name}: lobby card fits the screen width (${Math.round(lob.w)}/${lob.vw})`);
      ok(lob.listH >= Math.min(3 * lob.rowH, 80), `${P.name}: lobby team lists visible with 11 of 12 players (${Math.round(lob.listH)} px, row ${Math.round(lob.rowH)} px)`);
      ok(lob.leave && lob.status && lob.invite, `${P.name}: lobby Leave, status and Copy-link are on screen without scrolling (leave ${lob.leave}, status ${lob.status}, copy ${lob.invite})`);
      await addExtra(EXTRA - 1); // room now full (12): its countdown starts by itself; the host's start is a no-op or skips the wait
      host.send({ t: 'go' });
      await p.waitForFunction(() => (window as any).__app?.debugState().phase === 'play', null, { timeout: 25000 });
      await p.waitForTimeout(1500);
      await p.screenshot({ path: `${OUT}/L-${P.name}-2-play.png` });
      const rects = await p.evaluate((ids: string[]) => {
        const out: Record<string, { x: number; y: number; w: number; h: number }> = {};
        for (const id of ids) {
          const e = document.getElementById(id); if (!e) continue;
          const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || e.closest('.hidden')) continue;
          const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue;
          out[id] = { x: r.left, y: r.top, w: r.width, h: r.height };
        }
        return { out, vw: innerWidth, vh: innerHeight, rotate: !!document.getElementById('rotate') && getComputedStyle(document.getElementById('rotate')!).display !== 'none' };
      }, KEY);
      if (P.portrait) {
        ok(rects.rotate, `${P.name}: portrait shows the "rotate your phone" hint`);
      } else {
        const inside = Object.entries(rects.out).filter(([, r]) => r.x < -1 || r.y < -1 || r.x + r.w > rects.vw + 1 || r.y + r.h > rects.vh + 1).map(([k]) => k);
        ok(inside.length === 0, `${P.name}: all HUD controls inside the screen${inside.length ? ' (outside: ' + inside.join(',') + ')' : ''} [${Object.keys(rects.out).join(',')}]`);
        const ov: string[] = []; const es = Object.entries(rects.out);
        for (let i = 0; i < es.length; i++) for (let j = i + 1; j < es.length; j++) {
          const [a, ra] = es[i], [b, rb] = es[j];
          const ix = Math.min(ra.x + ra.w, rb.x + rb.w) - Math.max(ra.x, rb.x), iy = Math.min(ra.y + ra.h, rb.y + rb.h) - Math.max(ra.y, rb.y);
          if (ix > 4 && iy > 4) ov.push(`${a}/${b}`);
        }
        ok(ov.length === 0, `${P.name}: no overlapping HUD controls${ov.length ? ' (' + ov.join(', ') + ')' : ''}`);
        if (P.opts.hasTouch) ok(!!rects.out.tfire && !!rects.out.tjump, `${P.name}: touch fire and jump buttons are shown`);
      }
      const hpText = await p.evaluate(() => { const e = document.querySelector('#vit .hp em') as HTMLElement; const r = e.getBoundingClientRect(), row = (document.querySelector('#vit .hp') as HTMLElement).getBoundingClientRect(); return { t: e.textContent, h: r.height, rowH: row.height }; });
      ok(hpText.t === '100' && hpText.h >= 10 && hpText.rowH >= hpText.h - 1, `${P.name}: health number readable, not clipped (${hpText.t}, ${Math.round(hpText.h)} px in a ${Math.round(hpText.rowH)} px row)`);
      // scoreboard (both teams, 12 rows) fits the screen
      await p.evaluate(() => { (window as any).__app.boardToggle = true; });
      await p.waitForTimeout(300); await p.screenshot({ path: `${OUT}/L-${P.name}-3-board.png` });
      const bd = await p.evaluate(() => { const r = (document.querySelector('#board') as HTMLElement).getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom, vw: innerWidth, vh: innerHeight, rows: document.querySelectorAll('#board tr').length }; });
      ok(bd.x >= -1 && bd.y >= -1 && bd.r <= bd.vw + 1 && bd.b <= bd.vh + 1 && bd.rows >= 12, `${P.name}: scoreboard fits the screen (${bd.rows} rows incl. headers)`);
      await p.evaluate(() => { (window as any).__app.boardToggle = false; });
      // death screen: killed -> respawn countdown + loadout picker at the bottom
      await p.evaluate(() => (window as any).__app.net.send({ t: 'dbg', c: 'kill' }));
      await p.waitForFunction(() => (window as any).__app?.debugState().view === 'dead', null, { timeout: 10000 });
      await p.waitForTimeout(900); await p.screenshot({ path: `${OUT}/L-${P.name}-4-death.png` });
      const dc = await p.evaluate(() => { const e = document.querySelector('#death .dcard') as HTMLElement | null; if (!e) return null; const r = e.getBoundingClientRect(); const cb = [...document.querySelectorAll('#death .cb')].map((b) => b.getBoundingClientRect()); return { x: r.left, y: r.top, r: r.right, b: r.bottom, vw: innerWidth, vh: innerHeight, cbs: cb.length, cbMin: Math.min(...cb.map((q) => q.height)) }; });
      ok(!!dc && dc.x >= -1 && dc.y >= -1 && dc.r <= dc.vw + 1 && dc.b <= dc.vh + 1 && dc.cbs === 4 && dc.cbMin >= 28, `${P.name}: death card with 4 loadout buttons on screen (button height ${dc ? Math.round(dc.cbMin) : '-'} px)`);
      await p.waitForFunction(() => (window as any).__app?.debugState().view === 'play', null, { timeout: 10000 });
      host.send({ t: 'dbg', c: 'end' });
      await p.waitForFunction(() => (window as any).__app?.debugState().view === 'end', null, { timeout: 15000 });
      await p.waitForTimeout(1600); await p.screenshot({ path: `${OUT}/L-${P.name}-5-results.png` });
      const res = await p.evaluate(() => {
        const b = document.querySelector('#endscr [data-act="again"]') as HTMLElement | null; if (!b) return null;
        const r = b.getBoundingClientRect(), t = (document.querySelector('#endscr .etable') as HTMLElement).getBoundingClientRect();
        const rows = [...document.querySelectorAll('#endscr .etable tr')].filter((tr) => !tr.querySelector('th')).map((tr) => tr.getBoundingClientRect());
        const visible = rows.filter((q) => q.top >= t.top - 1 && q.bottom <= t.bottom + 1).length;
        const note = (document.querySelector('#endscr .enote') as HTMLElement).getBoundingClientRect(), btns = (document.querySelector('#endscr .ebtn') as HTMLElement).getBoundingClientRect();
        const noteClash = Math.min(note.bottom, btns.bottom) - Math.max(note.top, btns.top) > 2 && Math.min(note.right, btns.right) - Math.max(note.left, btns.left) > 2;
        return { y: r.top, h: r.height, vh: innerHeight, rows: rows.length, visible, noteClash };
      });
      ok(!!res && res.y >= 0 && res.y + res.h <= res.vh + 1, `${P.name}: results screen "play again" button on screen without scrolling`);
      ok(!!res && res.rows === 12 && res.visible >= Math.min(4, res.rows), `${P.name}: results table shows ${res?.visible}/${res?.rows} rows at once (rest scrolls)`);
      ok(!!res && !res.noteClash, `${P.name}: results footer does not overlap the buttons`);
      host.close(); for (const c of extra) c.close(); await ctx.close();
    }
  } finally { await browser.close(); srv.kill(); }
  ok(errors.length === 0, `no page errors (${errors.length})${errors.length ? '\n  ' + errors.slice(0, 8).join('\n  ') : ''}`);
  console.log(`\n${passes} passed, ${fails} failed  (screenshots: ${OUT})`);
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('FAIL (crash)', e); process.exit(1); });
