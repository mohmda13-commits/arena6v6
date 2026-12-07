// Screenshots of menu, each weapon (hip + ADS), sniper scope and HUD feedback.
const { chromium } = require(require('child_process').execSync('npm root -g').toString().trim() + '/playwright');
const out = process.argv[2] || '.'; const URL = process.env.URL || 'http://127.0.0.1:8787/?room=vis' + Date.now();
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } }); const errs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await p.goto(URL); await p.waitForTimeout(500);
  await p.screenshot({ path: out + '/v-menu.png' });
  await p.click('.wcard[data-w="0"]'); await p.click('#play'); await p.waitForTimeout(2500);
  const set = (fn, arg) => p.evaluate(fn, arg);
  await set(() => { __app.me.yaw = Math.PI + 0.35; __app.me.pitch = 0.02; });
  await p.waitForTimeout(400); await p.screenshot({ path: out + '/v-ar-hip.png' });
  await set(() => { __app.input.ads = true; }); await p.waitForTimeout(700); await p.screenshot({ path: out + '/v-ar-ads.png' });
  await set(() => { __app.input.ads = false; __app.input.fire = true; }); await p.waitForTimeout(90); await p.screenshot({ path: out + '/v-ar-fire.png' }); await set(() => { __app.input.fire = false; });
  await set(() => { __app.input.reloadPressed = true; }); await p.waitForTimeout(800); await p.screenshot({ path: out + '/v-reload.png' }); await p.waitForTimeout(1500);
  await set(() => { __app.input.swapTo = 1; }); await p.waitForTimeout(700); await p.screenshot({ path: out + '/v-pistol.png' });
  // fake feedback to view HUD effects
  await set(() => { __app.hud.hitMarker(false, true); __app.hud.xp(100, 'إقصاء BOT Viper • رأس', '<small>STREAK</small>DOUBLE KILL + HEADSHOT'); __app.hud.damageFrom(1.2); });
  await p.waitForTimeout(250); await p.screenshot({ path: out + '/v-feedback.png' });
  const st = await set(() => ({ slot: __app.slot, w: __app.wIdx, mags: __app.mags, res: __app.res, roster: __app.roster.size }));
  // other primaries via loadout swap on spawn message (local only for visuals)
  for (const [w, name] of [[1, 'smg'], [2, 'sniper'], [3, 'shotgun']]) {
    await set((w) => { __app.prim = w; __app.slot = 0; __app.vm.setWeapon(w, false); }, w);
    await set(() => { __app.input.ads = false; }); await p.waitForTimeout(500); await p.screenshot({ path: out + `/v-${name}.png` });
    if (name === 'sniper') { await set(() => { __app.input.ads = true; }); await p.waitForTimeout(800); await p.screenshot({ path: out + '/v-scope.png' }); await set(() => { __app.input.ads = false; }); }
  }
  await p.keyboard.down('Tab'); await p.waitForTimeout(200); await p.screenshot({ path: out + '/v-board.png' }); await p.keyboard.up('Tab');
  console.log(JSON.stringify(st), 'errors:', errs);
  await b.close();
})();
