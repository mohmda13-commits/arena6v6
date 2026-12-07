// Two independent browser clients play in the same room; screenshots + console errors.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require(process.env.NODE_PATH_PW || '/opt/node22/lib/node_modules/playwright')); }
const URL = process.env.URL || 'http://127.0.0.1:8787';
const out = process.argv[2] || '.';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errors = [];
async function player(name, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...opts });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(name + ': ' + e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(name + ': ' + m.text()));
  await page.goto(URL + '/?room=browsertest');
  await page.fill('#name', name);
  await page.click('#play');
  return page;
}
const a = await player('Alpha');
await a.waitForTimeout(1500);
await a.screenshot({ path: out + '/menu-check.png' }).catch(() => {});
const b = await player('Bravo', { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
await a.waitForTimeout(2500);
// Alpha walks forward + fires
await a.evaluate(() => { const app = window.__app; app.input.keys.add('KeyW'); app.input.fire = true; });
await a.waitForTimeout(1200);
await a.evaluate(() => { const app = window.__app; app.input.fire = false; app.input.keys.delete('KeyW'); app.me.yaw += 0.6; });
await a.waitForTimeout(400);
const st = await a.evaluate(() => { const app = window.__app; return { id: app.myId, team: app.myTeam, remotes: app.remotes.size, roster: app.roster.size, ammo: app.ammo, pos: [app.me.x, app.me.z], calls: app.renderer.info.render.calls, tris: app.renderer.info.render.triangles }; });
const stb = await b.evaluate(() => { const app = window.__app; return { id: app.myId, team: app.myTeam, remotes: app.remotes.size, humans: [...app.roster.values()].filter((r) => !r.bot).map((r) => r.name) }; });
console.log('A', JSON.stringify(st));
console.log('B', JSON.stringify(stb));
await a.screenshot({ path: out + '/desktop.png' });
await b.screenshot({ path: out + '/mobile.png' });
await a.keyboard.down('Tab'); await a.waitForTimeout(200); await a.screenshot({ path: out + '/scoreboard.png' }); await a.keyboard.up('Tab');
console.log('errors:', errors.length ? errors : 'none');
await browser.close();
