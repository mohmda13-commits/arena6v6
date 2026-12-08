// Two real browser clients (desktop + mobile) join the same online room through the menu shell; screenshots + console errors.
import { createRequire } from 'module';
import { execSync } from 'child_process';
const require = createRequire(import.meta.url);
const { chromium } = require(execSync('npm root -g').toString().trim() + '/playwright');
const URL = process.env.URL || 'http://127.0.0.1:8787';
const out = process.argv[2] || '.';
const room = 'bt' + Date.now().toString(36);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errors = [];
async function player(name, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...opts });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(name + ': ' + e.message));
  page.on('console', (m) => m.type() === 'error' && !/pointer ?lock|fullscreen/i.test(m.text()) && errors.push(name + ': ' + m.text()));
  await page.goto(`${URL}/?intro=0&room=${room}&map=desert`);
  await page.waitForFunction(() => window.__ui, null, { timeout: 30000 });
  await page.evaluate((n) => { window.__ui.profile.setName?.(n); }, name);
  await page.evaluate((r) => window.__ui.start({ mode: 'online', room: r, map: 'desert' }), room);
  await page.waitForFunction(() => window.__app && window.__app.alive && window.__app.map, null, { timeout: 60000 });
  return page;
}
const a = await player('Alpha');
const b = await player('Bravo', { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
await a.waitForTimeout(1500);
await a.evaluate(() => { const app = window.__app; app.input.keys.add('KeyW'); });
await a.waitForTimeout(1000);
await a.evaluate(() => { const app = window.__app; app.input.keys.delete('KeyW'); app.me.yaw += 0.6; });
await a.waitForTimeout(600);
const st = await a.evaluate(() => { const app = window.__app; return { id: app.myId, team: app.myTeam, map: app.mapDef.id, remotes: app.remotes.size, roster: app.roster.size, pos: [+app.me.x.toFixed(1), +app.me.z.toFixed(1)], calls: app.renderer.info.render.calls, tris: app.renderer.info.render.triangles }; });
const stb = await b.evaluate(() => { const app = window.__app; return { id: app.myId, team: app.myTeam, map: app.mapDef.id, remotes: app.remotes.size, humans: [...app.roster.values()].filter((r) => !r.bot).map((r) => r.name) }; });
const seen = await b.evaluate((id) => { const r = window.__app.remotes.get(id); return r ? [+r.x.toFixed(1), +r.z.toFixed(1)] : null; }, st.id);
console.log('A', JSON.stringify(st));
console.log('B', JSON.stringify(stb), 'B sees A at', JSON.stringify(seen));
const pass = st.map === 'desert' && stb.map === 'desert' && st.team !== stb.team && stb.humans.length === 2 && st.roster === 12 && seen && Math.hypot(seen[0] - st.pos[0], seen[1] - st.pos[1]) < 1.5;
await a.screenshot({ path: out + '/b-desktop.png' });
await b.screenshot({ path: out + '/b-mobile.png' });
// leave match -> back to menu
await a.evaluate(() => window.__app.onExit());
await a.waitForTimeout(800);
const menu = await a.evaluate(() => ({ app: !!window.__app, menu: !!document.querySelector('#ui:not(.ingame)') }));
await a.screenshot({ path: out + '/b-menu-after.png' });
console.log('after leave', JSON.stringify(menu));
console.log('errors:', errors.length ? errors : 'none');
console.log(pass && !menu.app && !errors.length ? 'BROWSER PASS' : 'BROWSER FAIL');
await browser.close();
