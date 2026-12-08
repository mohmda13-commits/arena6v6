// Real browsers, real UI: a desktop Chromium client (keyboard + mouse) and an emulated phone (touch, landscape) play
// private-room battle royale matches end-to-end against the PRODUCTION bundle (dist/), served by the Node server
// with test hooks (ARENA_TEST=1) so players can be placed face to face. A third participant is a plain WebSocket
// test client (tests/lib/client.ts). Nothing here adds bots to the game.
// Also measured: draw calls / triangles / fps per quality preset, memory across 5 matches and menu round trips,
// console errors. Screenshots go to the folder given as the first argument.
// Run: npm run build && npx tsx tests/browser-br.ts <outDir>
import { spawn, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client, sleep } from './lib/client';
import { World, terrainHeight } from '../shared/physics';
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

// open ground spot with a clear line of sight (same search as the online test)
const def = getMap('sarab'), world = new World(def);
function duelSpot(d = 7) {
  for (let x = -60; x <= 60; x += 4) for (let z = -60; z <= 60; z += 4) {
    const t = terrainHeight(def, x, z), g = world.groundBelow(x, 60, z), x2 = x + d, t2 = terrainHeight(def, x2, z), g2 = world.groundBelow(x2, 60, z);
    if (Math.abs(g - t) > 0.01 || Math.abs(g2 - t2) > 0.01 || Math.abs(g - g2) > 0.3) continue;
    if (world.raycast(x, g + 0.5, z, 0, 1, 0, 4) < 4 || world.raycast(x2, g2 + 0.5, z, 0, 1, 0, 4) < 4) continue;
    if (world.raycast(x, g + 0.5, z + 3, 0, 1, 0, 4) < 4 || Math.abs(world.groundBelow(x, 60, z + 3) - terrainHeight(def, x, z + 3)) > 0.01) continue;
    const oy = g + EYE_H, ty = g2 + 1.2, L = Math.hypot(d, ty - oy);
    if (world.raycast(x, oy, z, d / L, (ty - oy) / L, 0, L) < L - 0.05) continue;
    return { a: [x, g, z], b: [x2, g2, z], c: [x, world.groundBelow(x, 60, z + 3), z + 3] };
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
  for (let i = 0; !slog.includes('LAST SURVIVOR server'); i++) { if (i > 80) throw new Error('server: ' + slog); await sleep(250); }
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

    // ---------------------------------------------------------------- start
    await A.click('#lobby [data-act="start"]');
    await waitApp(B, `s.phase === 'start'`, 15000); await B.waitForTimeout(600); await shot(B, '04-start-phone');
    await Promise.all([waitApp(A, `s.phase === 'play'`, 20000), waitApp(B, `s.phase === 'play'`, 20000)]);
    const hud = (p: Page) => p.evaluate(() => {
      const vis = (s: string) => { const e = document.querySelector(s) as HTMLElement | null; if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
      return { alive: document.querySelector('#calive')?.textContent?.trim(), minimap: vis('#minimap'), compass: vis('#compass'), vit: vis('#vit'), wpn: vis('#wpn'), zinfo: vis('#zinfo'), joy: vis('#joy'), fire: vis('#tfire'), net: vis('#netw') };
    });
    const ha = await hud(A), hb = await hud(B);
    ok(!!ha.alive?.includes('3') && ha.minimap && ha.compass && ha.vit && ha.wpn && ha.zinfo && ha.net && !ha.joy, `desktop HUD: alive ${ha.alive}, minimap, compass, health/armor, weapons, zone timer, ping; no touch controls`);
    ok(hb.minimap && hb.vit && hb.joy && hb.fire, 'phone HUD: minimap, health, joystick and fire button visible');
    await shot(A, '05-play-desktop'); await shot(B, '05-play-phone');

    // ---------------------------------------------------------------- controls
    const a0 = (await app(A)).me;
    await A.keyboard.down('KeyW'); await A.waitForTimeout(900); await A.keyboard.up('KeyW'); await A.waitForTimeout(500);
    const a1 = (await app(A)).me, movedA = Math.hypot(a1.x - a0.x, a1.z - a0.z);
    const aid = (await app(A)).myId, bid = (await app(B)).myId;
    const seen = await B.evaluate((id: number) => { const r = (window as any).__app.remotes.get(id); return r ? [r.x, r.z] : null; }, aid);
    ok(movedA > 2 && !!seen && Math.hypot(seen[0] - a1.x, seen[1] - a1.z) < 1.5, `keyboard: W moved the desktop player ${movedA.toFixed(1)} m and the phone sees it at the same spot (server accepted)`);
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
    await touch([[fb.x + fb.width / 2, fb.y + fb.height / 2]], 80);
    await B.waitForTimeout(300);
    ok((await app(B)).mags[0] === magB0 - 1, 'touch fire button fires one round (pistol mag ' + magB0 + ' -> ' + (await app(B)).mags[0] + ')');

    // ---------------------------------------------------------------- live-fire elimination (desktop mouse) + spectate
    const S = duelSpot(7);
    await send(A, { t: 'dbg', c: 'tp', x: S.a[0], y: S.a[1], z: S.a[2] });
    await send(B, { t: 'dbg', c: 'tp', x: S.b[0], y: S.b[1], z: S.b[2] });
    C.send({ t: 'dbg', c: 'tp', x: S.c[0], y: S.c[1], z: S.c[2] });
    await A.waitForTimeout(700);
    await A.mouse.click(640, 360); await A.waitForTimeout(300); // first click asks for pointer lock
    const locked = await A.evaluate(() => !!document.pointerLockElement);
    metrics['pointer lock in headless desktop'] = locked;
    const fire = async () => {
      if (locked) { await A.mouse.down(); await A.waitForTimeout(40); await A.mouse.up(); }
      else { await A.evaluate(() => { (window as any).__app.input.fire = true; }); await A.waitForTimeout(40); await A.evaluate(() => { (window as any).__app.input.fire = false; }); }
    };
    const hpB0 = (await app(B)).hp; let shotsA = 0, hitShot = false;
    for (let t0 = Date.now(); Date.now() - t0 < 12000;) {
      const sb = await B.evaluate(() => (window as any).__app.debugState());
      if (!sb.alive) break;
      await aimAt(A, S.b[0], S.b[1] + 1.2, S.b[2]); await fire(); shotsA++;
      if (!hitShot && sb.hp < hpB0) { hitShot = true; await shot(B, '06-hit-phone'); await shot(A, '06-firing-desktop'); }
      await A.waitForTimeout(190);
    }
    const sB = await app(B);
    ok(!sB.alive && sB.view === 'dead', `desktop player shot the phone player down with the mouse (${shotsA} trigger pulls)`);
    await B.waitForTimeout(700); await shot(B, '07-eliminated-phone');
    const elimTxt = await B.evaluate(() => document.querySelector('#elim')?.textContent || '');
    ok(/Alpha/.test(elimTxt) && /3/.test(elimTxt), 'elimination card shows who eliminated you and your place (#3)');
    await B.tap('#elim [data-act="spectate"]');
    await waitApp(B, `s.view === 'spec'`, 5000);
    const spec1 = await B.evaluate(() => (window as any).__app.specId);
    await B.tap('#spec [data-act="next"]'); await B.waitForTimeout(400);
    const spec2 = await B.evaluate(() => (window as any).__app.specId);
    ok(spec1 > 0 && spec2 > 0 && spec1 !== spec2, `spectator mode follows survivors and switches between them (${spec1} -> ${spec2})`);
    await shot(B, '08-spectate-phone');
    ok((await app(A)).aliveN === 2 && (await A.evaluate(() => document.querySelector('#calive')?.textContent?.trim())).includes('2'), 'alive counter dropped to 2 on the survivor HUD');

    // second kill -> LAST SURVIVOR
    C.send({ t: 'dbg', c: 'tp', x: S.b[0], y: S.b[1], z: S.b[2] }); await A.waitForTimeout(500);
    const cElim = C.next((m) => m.t === 'elim', 15000, 'elim C');
    let doneC = false; cElim.then(() => { doneC = true; }, () => { doneC = true; });
    for (let t0 = Date.now(); !doneC && Date.now() - t0 < 12000;) { await aimAt(A, S.b[0], S.b[1] + 1.2, S.b[2]); await fire(); await A.waitForTimeout(190); }
    await cElim;
    await Promise.all([waitApp(A, `s.view === 'end'`, 8000), waitApp(B, `s.view === 'end'`, 8000)]);
    await A.waitForTimeout(1200);
    const endA = await A.evaluate(() => document.querySelector('#endscr')?.textContent || ''), endB = await B.evaluate(() => document.querySelector('#endscr')?.textContent || '');
    ok(/LAST SURVIVOR/.test(endA) && /Alpha/.test(endA) && (await app(A)).kills === 2, 'winner screen: LAST SURVIVOR with the winner name, 2 kills');
    ok(/Alpha/.test(endB) && /Bravo/.test(endB), 'the eliminated spectator sees the same winner and the full results table');
    await shot(A, '09-victory-desktop'); await shot(B, '10-results-phone');

    // ---------------------------------------------------------------- play again x4 (memory across matches)
    const mem: { n: number; heap: number; geos: number; texs: number; progs: number }[] = [];
    const snap = async (n: number) => { const s = await app(A); mem.push({ n, heap: await heap(A), geos: s.geos, texs: s.texs, progs: s.progs }); };
    await snap(1);
    for (let n = 2; n <= 5; n++) {
      await A.click('#endscr [data-act="again"]'); await B.tap('#endscr [data-act="again"]'); C.send({ t: 'again' });
      await waitApp(A, `s.view === 'lobby'`, 20000);
      await A.waitForSelector('#lobby [data-act="start"]', { timeout: 8000 });
      await A.click('#lobby [data-act="start"]');
      await Promise.all([waitApp(A, `s.phase === 'play' && s.alive`, 20000), waitApp(B, `s.phase === 'play' && s.alive`, 20000)]);
      if (n === 2) ok((await app(B)).alive && (await app(B)).hp === 100 && (await app(A)).kills === 0, 'play again: a new match in the same room, everyone alive with fresh stats');
      await send(B, { t: 'dbg', c: 'kill' }); C.send({ t: 'dbg', c: 'kill' });
      await waitApp(A, `s.view === 'end'`, 10000); await A.waitForTimeout(500);
      await snap(n);
    }
    metrics['memory after matches (desktop)'] = mem;
    const m1 = mem[1], m5 = mem[mem.length - 1];
    ok(m5.geos <= m1.geos * 1.1 + 5 && m5.texs <= m1.texs * 1.1 + 3 && m5.progs <= m1.progs + 2, `GPU resources stay flat over 5 matches (geometries ${m1.geos}->${m5.geos}, textures ${m1.texs}->${m5.texs}, programs ${m1.progs}->${m5.progs})`);
    ok(m5.heap < 0 || m5.heap <= m1.heap * 1.25 + 8, `JS heap stays flat over 5 matches (${m1.heap} -> ${m5.heap} MB)`);

    // ---------------------------------------------------------------- graphics presets (desktop, software WebGL)
    await A.click('#endscr [data-act="again"]'); await B.tap('#endscr [data-act="again"]'); C.send({ t: 'again' });
    await waitApp(A, `s.view === 'lobby'`, 20000); await A.click('#lobby [data-act="start"]');
    await waitApp(A, `s.phase === 'play' && s.alive`, 20000);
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
    await send(B, { t: 'dbg', c: 'kill' }); C.send({ t: 'dbg', c: 'kill' });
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
    ok(true, 'PLAY BATTLE ROYALE found a public room through matchmaking and Leave returned to the menu (3 times)');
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
