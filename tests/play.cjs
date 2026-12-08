// Browser check of the in-match client via play.html: every map, desktop + mobile, movement, HUD, pause, dispose.
const { chromium } = require(require('child_process').execSync('npm root -g').toString().trim() + '/playwright');
const out = process.argv[2] || '.'; const BASE = process.env.URL || 'http://127.0.0.1:5173';
const maps = (process.env.MAPS || 'desert,industrial,forest').split(',');
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const res = [];
  for (const map of maps) for (const dev of ['desktop', 'mobile']) {
    const ctx = await b.newContext(dev === 'mobile' ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 720 } });
    const p = await ctx.newPage(); const errs = [];
    p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
    await p.goto(`${BASE}/play.html?mode=bots&map=${map}&bots=11&q=${dev === 'mobile' ? 'low' : 'medium'}`);
    await p.waitForFunction(() => window.__app && window.__app.alive && !document.querySelector('#loadmap:not(.hidden)'), null, { timeout: 60000 });
    await p.waitForTimeout(800);
    await p.screenshot({ path: `${out}/${map}-${dev}-pre.png` });
    const ev = (fn, a) => p.evaluate(fn, a);
    // movement: sprint forward 1.2s, measure speed ramp, then crouch, slide
    const s0 = await ev(() => ({ x: __app.me.x, z: __app.me.z }));
    await ev(() => { __app.input.keys.add('KeyW'); __app.input.keys.add('ShiftLeft'); });
    await p.waitForTimeout(150); const v1 = await ev(() => Math.hypot(__app.vx, __app.vz));
    await p.waitForTimeout(900); const v2 = await ev(() => ({ v: Math.hypot(__app.vx, __app.vz), run: __app.runT }));
    await ev(() => { __app.input.crouchPressed = true; }); await p.waitForTimeout(120);
    const sl = await ev(() => ({ st: __app.stance, v: Math.hypot(__app.vx, __app.vz) }));
    await p.waitForTimeout(900);
    const after = await ev(() => ({ st: __app.stance, v: Math.hypot(__app.vx, __app.vz) }));
    await ev(() => { __app.input.keys.clear(); }); await p.waitForTimeout(500);
    const st0 = await ev(() => __app.stance);
    await ev(() => { __app.input.crouchPressed = true; }); await p.waitForTimeout(300); const stC = await ev(() => __app.stance);
    await ev(() => { __app.input.crouchPressed = true; }); await p.waitForTimeout(300); const stS = await ev(() => __app.stance);
    const stood = st0 === 0 && stC === 1 && stS === 0 ? 0 : -1;
    const s1 = await ev(() => ({ x: __app.me.x, z: __app.me.z }));
    // jump & land
    await ev(() => { __app.input.jumpPressed = true; }); const air = await p.waitForFunction(() => !__app.me.onGround, null, { timeout: 3000 }).then(() => true, () => false); await p.waitForFunction(() => __app.me.onGround, null, { timeout: 4000 }).catch(() => {});
    const ground = await ev(() => __app.me.onGround);
    // wait for match play and fire
    await p.waitForFunction(() => __app.phase === 'play', null, { timeout: 15000 });
    const m0 = await ev(() => __app.mags[0]);
    await ev(() => { __app.input.fire = true; }); await p.waitForTimeout(400); await ev(() => { __app.input.fire = false; });
    const m1 = await ev(() => __app.mags[0]);
    await ev(() => __app.hud.onSlot(1)); await p.waitForTimeout(500); const slot = await ev(() => __app.slot);
    await ev(() => { __app.hud.hitMarker(false, true); __app.hud.xp(100, 'إقصاء BOT Viper', '<small>PRECISION</small>HEADSHOT'); __app.hud.feed('Tester', 0, 'BOT Viper', 1, true, 'ar', true); __app.hud.event('<span class="tb">Sam</span> انضم', 'join'); });
    await p.waitForTimeout(250);
    await p.screenshot({ path: `${out}/${map}-${dev}-play.png` });
    const info = await ev(() => ({ calls: __app.renderer.info.render.calls, tris: __app.renderer.info.render.triangles, tex: __app.renderer.info.memory.textures, geo: __app.renderer.info.memory.geometries, fps: document.querySelector('#info').textContent }));
    // pause menu + leave (dispose)
    await ev(() => __app.hud.onPause(true)); await p.waitForTimeout(200);
    await p.screenshot({ path: `${out}/${map}-${dev}-pause.png` });
    await ev(() => __app.hud.onLeave()); await p.waitForTimeout(300);
    const left = await ev(() => ({ left: !!document.getElementById('left'), hud: document.getElementById('hud').innerHTML.length }));
    const r = { map, dev, accel: +v1.toFixed(2), sprint: +v2.v.toFixed(2), runT: +v2.run.toFixed(2), slide: sl, afterSlide: after, crouchToggle: stood === 0, moved: +Math.hypot(s1.x - s0.x, s1.z - s0.z).toFixed(1), jumped: air && ground, fired: m0 - m1, slot, ...info, left, errs };
    console.log(JSON.stringify(r)); res.push(r);
    await ctx.close();
  }
  await b.close();
})();
