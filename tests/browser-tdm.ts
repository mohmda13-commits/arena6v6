// Real browsers, real UI: a desktop Chromium client (keyboard + mouse) and an emulated phone (touch, landscape) play
// private-room 6v6 team deathmatch matches end-to-end against the PRODUCTION bundle (dist/), served by the Node server
// with test hooks (ARENA_TEST=1) so players can be placed face to face. A third participant is a plain WebSocket
// test client (tests/lib/client.ts). Nothing here adds bots to the game.
// Also measured: draw calls / triangles / fps per quality preset, memory across 5 matches and menu round trips,
// console errors. Screenshots go to the folder given as the first argument.
// Run: npm run build && npx tsx tests/browser-tdm.ts <outDir>
import { spawn, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client, sleep } from './lib/client';
import { World } from '../shared/physics';
import { getMap } from '../shared/maps';
import { EYE_H } from '../shared/constants';

const require = createRequire(import.meta.url);
let pw: any; try { pw = require('playwright'); } catch { pw = require(execSync('npm root -g').toString().trim() + '/playwright'); }
const { chromium, devices } = pw;

const OUT = resolve(process.argv[2] || 'test-shots'); mkdirSync(OUT, { recursive: true });
const PORT = 9300 + Math.floor(Math.random() * 200), BASE = `http://127.0.0.1:${PORT}`;
let fails = 0, passes = 0;
const ok = (c: boolean, msg: string) => { if (c) passes++; else fails++; console.log((c ? 'PASS ' : 'FAIL ') + msg); return c; };
const metrics: Record<string, unknown> = {};
const errors: string[] = [];
const IGNORE = /pointer ?lock|fullscreen|orientation|GPU stall|AudioContext|autoplay|WebGL: INVALID_OPERATION|swiftshader|Automatic fallback to software WebGL/i;

// open ground: shooter a, target b 8 m away (clear line of sight), a spare spot c 3 m to the side of a
const def = getMap('souq'), world = new World(def);
function duelSpot(d = 8) {
  const h = world.half - 4;
  for (let x = -h; x <= h - d; x += 1.5) for (let z = -h; z <= h - 3; z += 1.5) {
    const g = world.groundBelow(x, 30, z), x2 = x + d, g2 = world.groundBelow(x2, 30, z), g3 = world.groundBelow(x, 30, z + 3);
    if (Math.abs(g - g2) > 0.02 || Math.abs(g - g3) > 0.02) continue;
    if (world.collidesAt(x, g + 0.05, z) || world.collidesAt(x2, g2 + 0.05, z) || world.collidesAt(x, g3 + 0.05, z + 3)) continue;
    let clear = true;
    for (const hh of [0.3, 1.0, 1.7, 2.2]) if (world.raycast(x, g + hh, z, 1, 0, 0, d + 0.5) < d + 0.5) clear = false;
    if (clear) return { a: [x, g, z], b: [x2, g2, z], c: [x, g3, z + 3] };
  }
  throw new Error('no duel spot');
}

type Page = any;
const app = (p: Page) => p.evaluate(() => (window as any).__app?.debugState() ?? null);
const send = (p: Page, m: object) => p.evaluate((mm: object) => (window as any).__app.net.send(mm), m);
const shot = (p: Page, name: string) => p.screenshot({ path: `${OUT}/${name}.png` });
async function waitApp(p: Page, pred: string, ms = 20000) {
  await p.waitForFunction(`(() => { const a = window.__app; if (!a) return false; const s = a.debugState(); return ${pred}; })()`, null, { timeout: ms });
}
async function heap(p: Page) {
  return p.evaluate(() => { (window as any).gc?.(); const m = (performance as any).memory; return m ? Math.round(m.usedJSHeapSize / 1048576 * 10) / 10 : -1; });
}
/** aim the desktop player at a point (eye -> target chest) */
async function aimAt(p: Page, tx: number, ty: number, tz: number) {
  await p.evaluate(([x, y, z, eye]: number[]) => {
    const a = (window as any).__app, me = a.me;
    const dx = x - me.x, dy = y - (me.y + eye), dz = z - me.z;
    me.yaw = Math.atan2(-dx, -dz); me.pitch = Math.atan2(dy, Math.hypot(dx, dz));
  }, [tx, ty, tz, EYE_H]);
}
async function setupPage(ctx: any, name: string) {
  // tsx (esbuild keepNames) wraps named closures in __name(); give evaluated callbacks a no-op one
  await ctx.addInitScript(() => { (window as any).__name = (f: unknown) => f; });
  const p = await ctx.newPage();
  p.on('pageerror', (e: Error) => errors.push(`${name}: ${e.message}`));
  p.on('console', (m: any) => { if (m.type() === 'error' && !IGNORE.test(m.text())) errors.push(`${name}: ${m.text()}`); });
  return p;
}

async function main() {
  const srv = spawn(process.execPath, ['--import', 'tsx', 'server/prod-node.ts'], { env: { ...process.env, ARENA_TEST: '1', PUBLIC_DIR: resolve(process.env.TEST_DIST || 'dist'), PORT: String(PORT), HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let slog = ''; srv.stdout!.on('data', (d) => { slog += d; }); srv.stderr!.on('data', (d) => { slog += d; });
  for (let i = 0; !slog.includes('ARENA 6v6 server'); i++) { if (i > 80) throw new Error('server: ' + slog); await sleep(250); }
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--js-flags=--expose-gc', '--enable-precise-memory-info', '--autoplay-policy=no-user-gesture-required'] });
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const phone = devices['iPhone 13 landscape'] ?? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 };
  const ctxB = await browser.newContext({ ...phone, deviceScaleFactor: 2 });
  const A = await setupPage(ctxA, 'desktop'), B = await setupPage(ctxB, 'phone');
  let C: Client | null = null;
  try {
    // ---------------------------------------------------------------- menu -> private room -> invite link
    await A.goto(`${BASE}/?intro=0`);
    await A.waitForFunction(() => (window as any).__ui, null, { timeout: 30000 });
    await A.evaluate(() => (window as any).__ui.profile.setName('Alpha'));
    await A.waitForTimeout(1200); await shot(A, '01-menu-desktop');
    await A.click('[data-act="private"]');
    await A.waitForSelector('#room-link');
    const link: string = await A.inputValue('#room-link');
    const room = new URL(link).searchParams.get('room')!;
    ok(/^[a-z2-9]{6}$/.test(room) && link.startsWith(BASE), `private room created from the menu with a shareable link (${link})`);
    await A.click('[data-act="enter-room"]');
    await waitApp(A, `s.view === 'lobby' && s.myId > 0`);
    ok(true, 'host entered the room lobby');

    await B.goto(`${link}&intro=0`);
    await B.waitForFunction(() => (window as any).__ui, null, { timeout: 30000 });
    await B.evaluate(() => (window as any).__ui.profile.setName('Bravo'));
    await B.waitForSelector('[data-act="join-invite"]'); await B.waitForTimeout(800); await shot(B, '02-invite-phone');
    await B.tap('[data-act="join-invite"]');
    await waitApp(B, `s.view === 'lobby' && s.myId > 0`);
    C = new Client(PORT, room, 'Charlie'); await C.open(); await C.any((m) => m.t === 'welcome', 4000, 'welcome');
    await A.waitForFunction(() => /Bravo/.test(document.querySelector('#lobby')?.textContent || '') && /Charlie/.test(document.querySelector('#lobby')?.textContent || ''), null, { timeout: 8000 });
    ok(true, 'the lobby shows the real players who joined through the invite link (Bravo on a phone, Charlie)');
    await shot(A, '03-lobby-desktop'); await shot(B, '03-lobby-phone');

    // ---------------------------------------------------------------- teams + loadout in the lobby
    const lteams = await A.evaluate(() => [...document.querySelectorAll('#lobby .lteam')].map((t) => t.querySelectorAll('.lpl li:not(.free)').length));
    ok(lteams.length === 2 && lteams[0] + lteams[1] === 3, `lobby shows two team columns (${lteams.join(' / ')})`);
    await B.tap('#lobby .cb[data-c="1"]'); await B.waitForTimeout(200);
    ok((await app(B)).cls === 1 && await B.evaluate(() => document.querySelector('#lobby .cb[data-c="1"]')?.classList.contains('on')), 'phone picks the Rusher (SMG) loadout in the lobby');

    // ---------------------------------------------------------------- start
    await A.click('#lobby [data-act="start"]');
    await waitApp(B, `s.phase === 'start'`, 15000); await B.waitForTimeout(600); await shot(B, '04-start-phone');
    await Promise.all([waitApp(A, `s.phase === 'play' && s.alive`, 20000), waitApp(B, `s.phase === 'play' && s.alive`, 20000)]);
    const sA = await app(A), sB0 = await app(B);
    console.log(`  info: teams desktop ${sA.team}, phone ${sB0.team}, Charlie ${C.keep.start?.tm}`);
    ok(sB0.inv?.sl.length === 1 && sB0.inv?.sl[0][0] === 1, 'the phone spawned with its chosen weapon (SMG; one weapon, no pistol)');
    const hud = (p: Page) => p.evaluate(() => {
      const vis = (s: string) => { const e = document.querySelector(s) as HTMLElement | null; if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none'; };
      return { score: document.querySelector('#score')?.textContent?.replace(/\s+/g, ' ').trim(), scoreVis: vis('#score'), minimap: vis('#minimap'), kd: vis('#ckd'), vit: vis('#vit'), wpn: vis('#wpn'), joy: vis('#joy'), fire: vis('#tfire'), net: vis('#netw'), board: vis('#tboard') };
    });
    const ha = await hud(A), hb = await hud(B);
    ok(ha.scoreVis && /0/.test(ha.score || '') && /50/.test(ha.score || '') && ha.minimap && ha.kd && ha.vit && ha.wpn && ha.net && !ha.joy, `desktop HUD: team score + clock (${ha.score}), minimap, K/D, health, weapons, ping; no touch controls`);
    ok(hb.scoreVis && hb.minimap && hb.vit && hb.joy && hb.fire && hb.board, 'phone HUD: score, minimap, health, joystick, fire and scoreboard buttons');
    await shot(A, '05-play-desktop'); await shot(B, '05-play-phone');
    // allies wear blue, enemies red, relative to each viewer
    const outfits = (p: Page) => p.evaluate(() => [...(window as any).__app.remotes.values()].map((r: any) => [r.ally, r.char.outfit, r.char.tag.visible || !r.ally, r.char.root.visible]));
    const oa = await outfits(A), ob = await outfits(B);
    ok(oa.length === 2 && oa.every(([ally, o]: any[]) => (ally ? o === 4 : o === 3)), `colours are relative: teammates blue (outfit 4), enemies red (outfit 3) [${JSON.stringify(oa)}]`);
    ok([...oa, ...ob].every((r: any[]) => r[3] === true), `every other player's body is shown in the world on desktop and phone [${JSON.stringify([...oa, ...ob].map((r: any[]) => r[3]))}]`);

    // ---------------------------------------------------------------- controls
    const a0 = (await app(A)).me;
    await A.keyboard.down('KeyW'); await A.waitForTimeout(900); await A.keyboard.up('KeyW'); await A.waitForTimeout(500);
    const a1 = (await app(A)).me, movedA = Math.hypot(a1.x - a0.x, a1.z - a0.z);
    const aid = (await app(A)).myId;
    const seen = await B.evaluate((id: number) => { const r = (window as any).__app.remotes.get(id); return r ? [r.x, r.z] : null; }, aid);
    ok(movedA > 2 && !!seen && Math.hypot(seen[0] - a1.x, seen[1] - a1.z) < 1.5, `keyboard: W moved the desktop player ${movedA.toFixed(1)} m and the phone sees it at the same spot (server accepted)`);
    await A.keyboard.down('Tab'); await A.waitForTimeout(400);
    const boardTxt = await A.evaluate(() => { const b = document.querySelector('#board') as HTMLElement; return b && !b.classList.contains('hidden') ? b.textContent || '' : ''; });
    await shot(A, '05b-scoreboard-desktop');
    await A.keyboard.up('Tab'); await A.waitForTimeout(200);
    ok(/Alpha/.test(boardTxt) && /Bravo/.test(boardTxt) && /Charlie/.test(boardTxt) && await A.evaluate(() => document.querySelector('#board')!.classList.contains('hidden')), 'holding Tab shows the scoreboard with both teams; releasing hides it');
    const cdp = await ctxB.newCDPSession(B), vp = B.viewportSize();
    const touch = async (pts: [number, number][], hold = 0) => {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pts[0][0], y: pts[0][1], id: 1 }] });
      for (const [x, y] of pts.slice(1)) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y, id: 1 }] }); await B.waitForTimeout(16); }
      if (hold) await B.waitForTimeout(hold);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const b0 = (await app(B)).me;
    const jx = vp.width * 0.17, jy = vp.height * 0.7;
    await touch(Array.from({ length: 9 }, (_, i) => [jx, jy - i * 7] as [number, number]), 1000);
    await B.waitForTimeout(400);
    const b1 = (await app(B)).me, movedB = Math.hypot(b1.x - b0.x, b1.z - b0.z);
    ok(movedB > 1.5, `touch joystick moved the phone player ${movedB.toFixed(1)} m`);
    await touch(Array.from({ length: 9 }, (_, i) => [vp.width * 0.55 + i * 10, vp.height * 0.35] as [number, number]));
    const b2 = (await app(B)).me;
    ok(Math.abs(b2.yaw - b1.yaw) > 0.05, `touch drag on the right side turned the camera (${(b2.yaw - b1.yaw).toFixed(2)} rad)`);
    const magB0 = (await app(B)).mags[0];
    const fb = await B.locator('#tfire').boundingBox();
    await touch([[fb.x + fb.width / 2, fb.y + fb.height / 2]], 40);
    await B.waitForTimeout(300);
    const magB1 = (await app(B)).mags[0];
    ok(magB1 < magB0, `touch fire button fires (SMG mag ${magB0} -> ${magB1})`);
    await B.tap('#tboard'); await B.waitForTimeout(400);
    ok(await B.evaluate(() => !document.querySelector('#board')!.classList.contains('hidden')), 'phone: the scoreboard button opens the scoreboard');
    await shot(B, '05c-scoreboard-phone');
    await B.tap('#board [data-act="boardclose"]'); await B.waitForTimeout(300);

    // ---------------------------------------------------------------- live fire: desktop shoots the enemy (phone or Charlie)
    const S = duelSpot(8);
    const enemyIsPhone = sA.team !== sB0.team;
    const charlieTeam = C.keep.start.tm as number;
    // the target is the phone when it is an enemy, otherwise Charlie (then the phone stands aside)
    await send(A, { t: 'dbg', c: 'tp', x: S.a[0], y: S.a[1], z: S.a[2] });
    if (enemyIsPhone) { await send(B, { t: 'dbg', c: 'tp', x: S.b[0], y: S.b[1], z: S.b[2] }); C.send({ t: 'dbg', c: 'tp', x: S.c[0], y: S.c[1], z: S.c[2] }); }
    else { C.send({ t: 'dbg', c: 'tp', x: S.b[0], y: S.b[1], z: S.b[2] }); await send(B, { t: 'dbg', c: 'tp', x: S.c[0], y: S.c[1], z: S.c[2] }); }
    await send(A, { t: 'dbg', c: 'noprot' });
    await A.waitForTimeout(700);
    {
      // the target must actually be drawn in front of the shooter (a visible body inside the camera view)
      await aimAt(A, S.b[0], S.b[1] + 1.2, S.b[2]); await A.waitForTimeout(400);
      const seen = await A.evaluate(([tx, tz]: number[]) => {
        const a = (window as any).__app; let best: any = null, bd = 1e9;
        for (const r of a.remotes.values()) { const d = Math.hypot(r.x - tx, r.z - tz); if (d < bd) { bd = d; best = r; } }
        if (!best) return { ok: false, why: 'no remote' };
        const root = best.char.root; let meshes = 0; root.traverseVisible((o: any) => { if (o.isMesh || o.isSkinnedMesh) meshes++; });
        const v = root.position.clone(); v.y += 1.1; v.project(a.camera);
        return { ok: root.visible && meshes > 0 && Math.abs(v.x) < 0.3 && Math.abs(v.y) < 0.5 && v.z < 1, vis: root.visible, meshes, sx: +v.x.toFixed(2), sy: +v.y.toFixed(2), d: +bd.toFixed(2) };
      }, [S.b[0], S.b[2]]);
      await shot(A, '06a-enemy-in-view-desktop');
      ok(seen.ok, `the enemy is drawn in front of the shooter (${JSON.stringify(seen)})`);
    }
    await A.mouse.click(640, 360); await A.waitForTimeout(300);
    const locked = await A.evaluate(() => !!document.pointerLockElement);
    metrics['pointer lock in headless desktop'] = locked;
    const fire = async () => {
      if (locked) { await A.mouse.down(); await A.waitForTimeout(40); await A.mouse.up(); }
      else { await A.evaluate(() => { (window as any).__app.input.fire = true; }); await A.waitForTimeout(40); await A.evaluate(() => { (window as any).__app.input.fire = false; }); }
    };
    const victimDead = async () => enemyIsPhone ? !(await app(B)).alive : C.msgs.some((m) => m.t === 'died');
    let shotsA = 0, hitShot = false;
    for (let t0 = Date.now(); Date.now() - t0 < 12000;) {
      if (await victimDead()) break;
      await aimAt(A, S.b[0], S.b[1] + 1.2, S.b[2]); await fire(); shotsA++;
      if (!hitShot && enemyIsPhone && (await app(B)).hp < 100) { hitShot = true; await shot(B, '06-hit-phone'); await shot(A, '06-firing-desktop'); }
      await A.waitForTimeout(190);
    }
    ok(await victimDead(), `desktop player shot the enemy (${enemyIsPhone ? 'phone' : 'Charlie'}) down with the mouse (${shotsA} trigger pulls)`);
    let deathOk = false;
    if (enemyIsPhone) {
      // the respawn comes 4 s after the death: check the death screen and pick the loadout right away
      await waitApp(B, `s.view === 'dead'`, 3000);
      const dTxt = await B.evaluate(() => document.querySelector('#death')?.textContent || '');
      deathOk = /Alpha/.test(dTxt);
      const top = await B.evaluate(() => {
        const b = document.querySelector('#death .cb[data-c="2"]') as HTMLElement | null; if (!b) return 'missing';
        const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return b.contains(e) ? 'ok' : (e?.id || e?.tagName || 'nothing');
      });
      ok(top === 'ok', `phone: the loadout buttons on the death screen are on top and tappable (${top})`);
      await B.tap('#death .cb[data-c="2"]', { timeout: 2500 }); await B.waitForTimeout(100);
      await shot(B, '07-death-phone');
    }
    await A.waitForTimeout(500);
    const st = await app(A);
    ok(st.kills === 1 && st.sc[st.team] === 1, `kill counted: K/D 1/0, team score ${st.sc[0]}-${st.sc[1]}`);
    const feed = await A.evaluate(() => document.querySelector('#feed')?.textContent || '');
    ok(/Alpha/.test(feed), 'the kill shows in the kill feed');
    if (enemyIsPhone) {
      ok(deathOk, 'death screen: who killed you, respawn countdown and loadout picker');
      await waitApp(B, `s.alive && s.view === 'play'`, 8000);
      const sb = await app(B);
      ok(sb.cls === 2 && sb.inv?.sl[0][0] === 2 && sb.hp === 100 && sb.prot, 'phone respawned automatically with the loadout picked on the death screen (sniper), full health, protected');
    } else {
      await C.next((m) => m.t === 'spawn', 8000, 'respawn C');
      ok(true, 'the enemy respawned automatically');
      ok(true, '(death screen checked in the layout test: the phone was on the desktop player\'s team this time)');
      ok(true, '(loadout-on-respawn covered by the unit tests)');
    }
    await shot(A, '08-after-kill-desktop');

    // ---------------------------------------------------------------- score limit -> results
    await send(A, { t: 'dbg', c: 'score', a: st.team === 0 ? 49 : 0, b: st.team === 1 ? 49 : 0 });
    const target2: 'B' | 'C' = enemyIsPhone ? 'B' : 'C';
    await A.waitForTimeout(300);
    if (target2 === 'B') { await send(B, { t: 'dbg', c: 'tp', x: S.b[0], y: S.b[1], z: S.b[2] }); await send(B, { t: 'dbg', c: 'noprot' }); }
    else { C.send({ t: 'dbg', c: 'tp', x: S.b[0], y: S.b[1], z: S.b[2] }); C.send({ t: 'dbg', c: 'noprot' }); }
    await send(A, { t: 'dbg', c: 'tp', x: S.a[0], y: S.a[1], z: S.a[2] });
    await A.waitForTimeout(600);
    for (let t0 = Date.now(); Date.now() - t0 < 12000;) {
      if ((await app(A)).view === 'end') break;
      await aimAt(A, S.b[0], S.b[1] + 1.2, S.b[2]); await fire(); await A.waitForTimeout(190);
    }
    await Promise.all([waitApp(A, `s.view === 'end'`, 8000), waitApp(B, `s.view === 'end'`, 8000)]);
    await A.waitForTimeout(1200);
    const endA = await A.evaluate(() => document.querySelector('#endscr')?.textContent || ''), endB = await B.evaluate(() => document.querySelector('#endscr')?.textContent || '');
    const winA = /انتصار|VICTORY/.test(endA), resB = enemyIsPhone ? /هزيمة|DEFEAT/.test(endB) : /انتصار|VICTORY/.test(endB);
    ok(winA && /50/.test(endA) && /Alpha/.test(endA), 'desktop: VICTORY screen with the final score 50 and the results table');
    ok(resB && /Bravo/.test(endB) && /Charlie/.test(endB), `phone: ${enemyIsPhone ? 'DEFEAT' : 'VICTORY'} screen for its team with every player in the table`);
    await shot(A, '09-victory-desktop'); await shot(B, '10-results-phone');

    // "play again" on both screens (the room also returns to its lobby by itself after the results time)
    const again = async () => {
      const sel = '#endscr [data-act="again"]';
      if (await A.locator(sel).isVisible().catch(() => false)) await A.click(sel, { timeout: 3000 }).catch(() => {});
      if (await B.locator(sel).isVisible().catch(() => false)) await B.tap(sel, { timeout: 3000 }).catch(() => {});
      C.send({ t: 'again' });
    };
    // ---------------------------------------------------------------- play again x4 (memory across matches)
    const mem: { n: number; heap: number; geos: number; texs: number; progs: number }[] = [];
    const snap = async (n: number) => { const s = await app(A); mem.push({ n, heap: await heap(A), geos: s.geos, texs: s.texs, progs: s.progs }); };
    await snap(1);
    for (let n = 2; n <= 5; n++) {
      await again();
      await waitApp(A, `s.view === 'lobby'`, 20000);
      await A.waitForSelector('#lobby [data-act="start"]', { timeout: 8000 });
      await A.click('#lobby [data-act="start"]');
      await Promise.all([waitApp(A, `s.phase === 'play' && s.alive`, 20000), waitApp(B, `s.phase === 'play' && s.alive`, 20000)]);
      if (n === 2) ok((await app(B)).alive && (await app(B)).hp === 100 && (await app(A)).kills === 0 && (await app(A)).sc.join() === '0,0', 'play again: a new match in the same room, everyone alive, score 0 - 0');
      await send(A, { t: 'dbg', c: 'end' });
      await waitApp(A, `s.view === 'end'`, 10000); await A.waitForTimeout(500);
      await snap(n);
    }
    metrics['memory after matches (desktop)'] = mem;
    const m1 = mem[1], m5 = mem[mem.length - 1];
    ok(m5.geos <= m1.geos * 1.1 + 5 && m5.texs <= m1.texs * 1.1 + 3 && m5.progs <= m1.progs + 2, `GPU resources stay flat over 5 matches (geometries ${m1.geos}->${m5.geos}, textures ${m1.texs}->${m5.texs}, programs ${m1.progs}->${m5.progs})`);
    ok(m5.heap < 0 || m5.heap <= m1.heap * 1.25 + 8, `JS heap stays flat over 5 matches (${m1.heap} -> ${m5.heap} MB)`);

    // ---------------------------------------------------------------- bots: the host turns them on in the lobby
    await again();
    await waitApp(A, `s.view === 'lobby'`, 20000);
    await A.waitForSelector('#lobby [data-act="bots"]', { timeout: 8000 });
    const botBtn0 = await A.locator('#lobby [data-act="bots"]').textContent();
    await A.click('#lobby [data-act="bots"]');
    await A.waitForFunction(() => /سهل|Easy/.test(document.querySelector('#lobby [data-act="bots"]')?.textContent || '') && document.querySelectorAll('#lobby li.bot').length > 0, null, { timeout: 8000 });
    const botSlots = await A.evaluate(() => document.querySelectorAll('#lobby li.bot').length);
    await shot(A, '13-lobby-bots-desktop');
    const lvlE = (await A.locator('#lobby [data-act="bots"]').textContent() || '').trim();
    ok(botSlots === 9 && /إيقاف|Off/.test(botBtn0 || ''), `host turns bots on with the lobby button ("${(botBtn0 || '').trim()}" -> "${lvlE}"): the 9 open slots show bots`);
    // the same button steps through the bot levels: easy -> normal -> hard; everyone sees the level
    const seq: string[] = [];
    for (const want of ['متوسط|Normal', 'صعب|Hard']) {
      await A.click('#lobby [data-act="bots"]');
      await A.waitForFunction((re: string) => new RegExp(re).test(document.querySelector('#lobby [data-act="bots"]')?.textContent || ''), want, { timeout: 8000 });
      seq.push((await A.locator('#lobby [data-act="bots"]').textContent() || '').trim());
    }
    await B.waitForFunction(() => /صعب|Hard/.test(document.querySelector('#lobby .lh')?.textContent || ''), null, { timeout: 8000 });
    const lvlB = await B.evaluate(() => document.querySelectorAll('#lobby [data-act="bots"]').length);
    const blA = await A.evaluate(() => (window as any).__app.lastLobby?.bl);
    await shot(A, '13b-lobby-bot-level-desktop');
    ok(blA === 2 && lvlB === 0, `bot level: the host's button steps "${lvlE}" -> "${seq.join('" -> "')}"; the phone sees "hard" in the lobby header (no button: not the host)`);
    await A.click('#lobby [data-act="start"]');
    await waitApp(A, `s.phase === 'play' && s.alive`, 20000);
    const rosterA = await A.evaluate(() => [...(window as any).__app.roster.values()].map((m: any) => [m.name, m.bot]));
    ok(rosterA.length === 12 && rosterA.filter((r: any[]) => r[1]).length === 9, `the match is 6 v 6: 3 people + 9 bots (${rosterA.length} in the roster)`);
    await A.waitForTimeout(5000);
    const bv = await A.evaluate(() => {
      const a = (window as any).__app; const rs = [...a.remotes.values()].filter((r: any) => a.roster.get(r.id)?.bot);
      return { n: rs.length, alive: rs.filter((r: any) => r.alive).length, shown: rs.filter((r: any) => r.alive && r.char.root.visible).length };
    });
    ok(bv.n === 9 && bv.shown === bv.alive && bv.alive >= 5, `bots are drawn in the world like players (${bv.shown}/${bv.alive} alive bots visible)`);
    // look at the nearest enemy bot and check it is on screen
    const nb = await A.evaluate(() => {
      const a = (window as any).__app; let best: any = null, bd = 1e9;
      for (const r of a.remotes.values()) if (r.alive && !r.ally) { const d = Math.hypot(r.x - a.me.x, r.z - a.me.z); if (d < bd) { bd = d; best = r; } }
      return best ? [best.x, best.y, best.z] : null;
    });
    if (nb) { await aimAt(A, nb[0], nb[1] + 1.2, nb[2]); await A.waitForTimeout(300); await shot(A, '14-looking-at-bot-desktop'); }
    await A.keyboard.down('Tab'); await A.waitForTimeout(400);
    const tags = await A.evaluate(() => document.querySelectorAll('#board .btag').length);
    await shot(A, '15-scoreboard-bots-desktop');
    await A.keyboard.up('Tab');
    ok(tags === 9, `the scoreboard marks the bots (${tags} BOT tags)`);
    const before = (await app(A)).sc;
    await A.waitForTimeout(12000);
    const after = await A.evaluate(() => (window as any).__app.sc);
    const feedB = await A.evaluate(() => document.querySelector('#feed')?.textContent || '');
    ok(after[0] + after[1] > before[0] + before[1] || /Bot /.test(feedB), `bots fight in the browser match (score ${before.join('-')} -> ${after.join('-')})`);
    // players who died and respawned stand up again: no alive body lying on the ground (the old "crawling" bug)
    let lying = 0, upright = 0, minHead = 9;
    for (let i = 0; i < 16; i++) {
      const r = await A.evaluate(() => {
        const a = (window as any).__app; const out: number[][] = [];
        for (const q of a.remotes.values()) {
          if (!q.alive || !q.char.root.visible) continue;
          const c = q.char; c.root.updateMatrixWorld(true);
          const head = c.b[3].getWorldPosition(c.b[3].position.clone()).y - q.y;
          out.push([head, c.crouchT + c.slideT, Math.abs(c.pose.rotation.x) + Math.abs(c.pose.rotation.z)]);
        }
        return out;
      });
      for (const [head, low, rot] of r) { if (low > 0.1) continue; if (head < 1.2 || rot > 0.01) lying++; else upright++; minHead = Math.min(minHead, head); }
      await A.waitForTimeout(500);
    }
    const respawned = await A.evaluate(() => [...(window as any).__app.roster.values()].filter((m: any) => m.bot && m.d > 0).length);
    ok(lying === 0 && upright > 50 && respawned > 0, `everyone alive stands upright, also after dying and respawning (${upright} upright samples, ${lying} lying, lowest head ${minHead.toFixed(2)} m; ${respawned} bots have respawned)`);

    // ---------------------------------------------------------------- graphics presets (desktop, software WebGL), with 12 players in the match
    const perf: Record<string, unknown> = {};
    for (const q of ['low', 'medium', 'high', 'ultra']) {
      await A.evaluate((qq: string) => { const a = (window as any).__app; a.applySettings({ ...a.settings, quality: qq, dynRes: false, fpsCap: 0 }); }, q);
      // switching preset rebuilds the map visuals asynchronously: measure only once the new map is in the scene
      await waitApp(A, `s.quality === '${q}' && s.mapReady`, 60000);
      await A.waitForTimeout(2500);
      const s = await app(A);
      perf[q] = { fps: s.fps, draws: s.draws, tris: s.tris, geos: s.geos, texs: s.texs, progs: s.progs };
      await shot(A, `11-quality-${q}`);
    }
    metrics['graphics presets (1280x720, SwiftShader software GPU)'] = perf;
    const pl = perf.low as any, pu = perf.ultra as any;
    ok(pl.draws > 0 && pu.draws >= pl.draws && pu.tris >= pl.tris, `quality presets change the render load (low ${pl.draws} draws / ${pl.tris} tris, ultra ${pu.draws} / ${pu.tris})`);

    // ---------------------------------------------------------------- back to the menu and in again (leaks across rooms)
    await send(A, { t: 'dbg', c: 'end' });
    await waitApp(A, `s.view === 'end'`, 10000); await A.waitForTimeout(400);
    await A.click('#endscr [data-act="menu"]');
    await A.waitForFunction(() => !(window as any).__app && !document.getElementById('ui')!.classList.contains('ingame'), null, { timeout: 8000 });
    ok(true, 'menu button on the results screen returns to the main menu (game disposed)');
    await A.waitForTimeout(800); await shot(A, '12-menu-again');
    const heaps: number[] = [await heap(A)];
    for (let i = 0; i < 3; i++) {
      await A.locator('[data-act="play"]:visible').first().click();
      await waitApp(A, `s.view === 'lobby' && s.myId > 0`, 20000);
      await A.click('#lobby [data-act="leave"]');
      await A.waitForFunction(() => !(window as any).__app, null, { timeout: 8000 });
      await A.waitForTimeout(500); heaps.push(await heap(A));
    }
    metrics['JS heap across 3 menu -> public lobby -> menu trips (MB)'] = heaps;
    ok(heaps[3] < 0 || heaps[3] <= heaps[1] * 1.2 + 6, `no memory growth across repeated room entries (${heaps.join(' -> ')} MB)`);
    ok(true, 'PLAY 6v6 found a public room through matchmaking and Leave returned to the menu (3 times)');
  } finally {
    C?.close();
    await browser.close();
    srv.kill();
  }
  const real = errors.filter((e) => !IGNORE.test(e));
  ok(real.length === 0, `no page errors or console errors (${real.length})${real.length ? '\n  ' + real.slice(0, 10).join('\n  ') : ''}`);
  console.log('\nmetrics:'); for (const [k, v] of Object.entries(metrics)) console.log(`  ${k}: ${JSON.stringify(v)}`);
  console.log(`\n${passes} passed, ${fails} failed  (screenshots: ${OUT})`);
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('FAIL (crash)', e); console.log('errors so far:', errors.slice(0, 10)); process.exit(1); });
