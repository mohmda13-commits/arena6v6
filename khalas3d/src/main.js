import * as THREE from 'three';
import { load, W, G, H, HALF, LIMIT, clamp, lerp, smooth, damp, normalAt, roadDist, rockAmp } from './core.js';
import { Terrain } from './terrain.js';
import { Sky, TIMES } from './sky.js';
import { Flora } from './flora.js';
import { Village } from './village.js';
import { Car } from './car.js';
import { Bird } from './bird.js';
import { Sound } from './audio.js';
import { UI } from './ui.js';

const ui = new UI(), canvas = document.getElementById('view');
const coarse = matchMedia('(pointer: coarse)').matches;
const Q = { range: coarse ? 70 : 80, shadow: 2048, shadowR: 62, treeNear: coarse ? 170 : 230, rockR: coarse ? 210 : 260, grassR: coarse ? 75 : 95, houseNear: 900 };

async function boot() {
  let r; try { r = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true, powerPreference: 'high-performance' }); } catch (e) { return ui.fail('هذا المتصفح ما يدعم الرسم ثلاثي الأبعاد (WebGL 2). جرّب متصفح أحدث.'); }
  r.toneMapping = THREE.ACESFilmicToneMapping; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.info.autoReset = false;
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); ui.fail('توقف الرسم لأن الجهاز احتاج الذاكرة.', true); });
  await load((p, t) => ui.progress(p, t));
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(58, 1, .3, 90000), nap = () => new Promise(f => setTimeout(f, 0));
  ui.progress(.9, 'زراعة الأشجار'); await nap(); const sky = new Sky(scene, r, Q), ter = new Terrain(scene, Q), flora = new Flora(scene, r, Q);
  ui.progress(.94, 'بناء البيوت والطريق'); await nap(); const vil = new Village(scene, Q);
  ui.progress(.97, 'تجهيز الونيت والعصفور'); await nap(); const car = new Car(scene, flora, vil), bird = new Bird(scene), snd = new Sound();

  // ------------------------------------------------------------ state
  let mode = 'car', view = { car: 0, bird: 0 }, camYaw = 0, camPitch = 0, offY = 0, offP = 0, idle = 9, last = 0, acc = 0, playing = false, scale = 1, edge = 0; const eye = new THREE.Vector3(), look = new THREE.Vector3(), tmp = new THREE.Vector3(), sol = [], dir = new THREE.Vector3();
  const maxPR = Math.min(devicePixelRatio || 1, coarse ? 1.75 : 2); let pr = Math.min(maxPR, coarse ? 1.5 : 2), slow = 0, n = 0, sum = 0, cap = maxPR, low = false, calm = 0;
  const size = () => { const w = innerWidth, h = innerHeight; r.setPixelRatio(pr); r.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); }; addEventListener('resize', size); size();
  const place = p => ({ x: p.p[0] - HALF, z: p.p[1] - HALF }), roadPts = vil.paved.flatMap(q => q.pts.map((p, i) => ({ x: p[0], z: p[1], q: q.pts, i })));

  function free(x, z) { if (Math.max(Math.abs(x), Math.abs(z)) > LIMIT - 20 || rockAmp(x, z) > .12 || normalAt(x, z, tmp, 3).y < .97) return false; sol.length = 0; flora.solids(x, z, 5, sol); vil.solids(x, z, 7, sol); return !sol.length; }
  function goto(x, z, face = true) {                 // land the current ride near a point, looking at it
    x = clamp(x, -LIMIT + 60, LIMIT - 60); z = clamp(z, -LIMIT + 60, LIMIT - 60);
    if (mode === 'bird') { const d = 95, y = H(x, z); bird.place(x - d * .5, Math.max(H(x - d * .5, z + d * .86) + 22, y + 34), z + d * .86, Math.atan2(.5, -.86)); }
    else {
      let best = null; for (const p of roadPts) { const d = Math.hypot(p.x - x, p.z - z); if (d < 420 && d > 14 && (!best || d < best.d)) best = { ...p, d }; }
      if (best) { const a = best.q[Math.max(0, best.i - 1)], b = best.q[Math.min(best.q.length - 1, best.i + 1)]; let dx = b[0] - a[0], dz = b[1] - a[1]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l; const back = Math.min(60, best.d); let s = 1; if (face) s = Math.random() < .5 ? 1 : 1; const k = clamp(best.i - s * Math.round(back / 4), 1, best.q.length - 2), p = best.q[k]; car.place(p[0] - dz * 1.8, p[1] + dx * 1.8, Math.atan2(dx, dz)); }
      else { let px = x, pz = z; for (let i = 0; i < 400; i++) { const a = i * 2.399963, d = 16 + i * .9; px = x + Math.cos(a) * d; pz = z + Math.sin(a) * d; if (free(px, pz)) break; } car.place(px, pz, Math.atan2(x - px, z - pz)); }
    }
    snap();
  }
  function snap() { const yaw = mode === 'car' ? Math.atan2(car.fwd ? car.fwd.x : 0, car.fwd ? car.fwd.z : 1) : bird.yaw; camYaw = yaw; camPitch = 0; offY = offP = 0; eye.set(1e9, 0, 0); flora.last.set(1e9, 0, 0); flora.lastS.set(1e9, 0, 0); acc = 0; }
  function setMode(m, move = true) {
    if (m === mode && move) return; if (move) { if (m === 'bird') { const f = car.fwd; bird.place(car.pos.x, car.pos.y + 3.2, car.pos.z, Math.atan2(f.x, f.z)); bird.kick = 1.1; } else { const x = bird.pos.x, z = bird.pos.z; if (free(x, z)) car.place(x, z, bird.yaw); else { mode = 'car'; goto(x, z, false); } } }
    mode = m; car.g.visible = true; bird.g.visible = m === 'bird'; ui.mode(m); snap();
  }
  function setTime(k) { sky.set(k); ui.time(k); car.head = k === 'dusk' || k === 'dawn'; }

  Object.assign(ui.on, {
    start(m) { snd.start(); setMode(m, false); if (m === 'bird') { const f = car.fwd; bird.place(car.pos.x, car.pos.y + 16, car.pos.z, Math.atan2(f.x, f.z)); snap(); } playing = true; },
    mode: m => setMode(m), time: setTime, goto(x, z) { goto(x, z); }, view() { view[mode] = (view[mode] + 1) % 3; eye.set(1e9, 0, 0); return ['قريبة', 'بعيدة', mode === 'car' ? 'من جوا' : 'عين العصفور'][view[mode]]; },
    sound: () => { snd.start(); return snd.toggle(); }, drag(dx, dy) { offY -= dx * .0052; offP = clamp(offP + dy * .004, -.5, 1.25); idle = 0; }, reset() { if (mode === 'car') { car.place(car.pos.x, car.pos.z, Math.atan2(car.fwd.x, car.fwd.z)); snap(); } }, chirp() { snd.start(); if (snd.on) snd.chirp(1); }, pause(v) { playing = !v; snd.hush(v); last = 0; },
  });

  // ------------------------------------------------------------ camera
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  function camera(dt) {
    idle += dt; const spd = mode === 'car' ? Math.abs(car.speed) : bird.sp; if (idle > 2.2 && spd > 3 && !ui.dragging) { offY = damp(wrap(offY), 0, 1.6, dt); offP = damp(offP, 0, 1.6, dt); }
    const v = view[mode]; let fov = 58, near = .4, roll = 0; car.glass.visible = !(mode === 'car' && v === 2);
    if (mode === 'car') {
      const f = car.fwd, rev = car.speed < -2.5 && !offY; camYaw += wrap(Math.atan2(f.x, f.z) - camYaw) * (1 - Math.exp(-dt * lerp(2.6, 5.5, smooth(2, 25, spd))));
      if (v === 2) { const q = car.q; eye.set(.38, .62, -.02).applyQuaternion(q).add(car.pos); look.set(Math.sin(offY) * 10 + .38, .42 - offP * 6, Math.cos(offY) * 10).applyQuaternion(q).add(car.pos); near = .12; cam.up.set(0, 1, 0).applyQuaternion(q).lerp(tmp.set(0, 1, 0), .3).normalize(); fov = 66; }
      else { const D = v ? 13.5 : 7.4, hgt = v ? 4.6 : 2.35, a = camYaw + offY, p = clamp(Math.atan2(hgt, D) + offP, -.05, 1.45), R = Math.hypot(D, hgt); tmp.set(car.pos.x - Math.sin(a) * Math.cos(p) * R, car.pos.y + .55 + Math.sin(p) * R, car.pos.z - Math.cos(a) * Math.cos(p) * R); follow(tmp, dt, 14, .75); look.set(car.pos.x, car.pos.y + 1.05, car.pos.z); cam.up.set(0, 1, 0); fov = 54 + smooth(8, 42, spd) * 14; }
    } else {
      camYaw += wrap(bird.yaw - camYaw) * (1 - Math.exp(-dt * 4.2)); camPitch = damp(camPitch, bird.landed ? 0 : bird.pitch, 3.2, dt);
      if (v === 2) { eye.copy(bird.pos).addScaledVector(bird.fwd, .24); eye.y += .1; const p = bird.pitch - offP, a = bird.yaw + offY; look.set(eye.x + Math.sin(a) * Math.cos(p), eye.y + Math.sin(p) - .06, eye.z + Math.cos(a) * Math.cos(p)); roll = -bird.roll * .7; near = .12; fov = 74; }
      else { const D = v ? 4.6 : 1.95, a = camYaw + offY, p = clamp((v ? .26 : .20) - camPitch * .72 + offP, -1.2, 1.45); tmp.set(bird.pos.x - Math.sin(a) * Math.cos(p) * D, bird.pos.y + Math.sin(p) * D, bird.pos.z - Math.cos(a) * Math.cos(p) * D); follow(tmp, dt, 16, .22); look.copy(bird.pos); look.y += .16 * (v ? 2 : 1); roll = -bird.roll * .22; near = clamp((cam.position.y - H(cam.position.x, cam.position.z)) * .06, .12, v ? 1.6 : .9); fov = 56 + smooth(14, 50, spd) * 16; }
      cam.up.set(0, 1, 0);
    }
    cam.position.copy(eye); cam.lookAt(look); if (roll) cam.rotateZ(roll); const F = innerWidth < innerHeight ? fov * 1.22 : fov; if (Math.abs(cam.fov - F) > .05 || cam.near !== near) { cam.fov = damp(cam.fov, F, 4, dt || 1); cam.near = near; cam.updateProjectionMatrix(); } cam.updateMatrixWorld();
  }
  function follow(t, dt, k, clr) { t.y = Math.max(t.y, H(t.x, t.z) + clr); if (eye.x > 1e8) eye.copy(t); else { const base = mode === 'car' ? car.v : bird.v; eye.addScaledVector(base, dt); eye.lerp(t, 1 - Math.exp(-k * dt)); } eye.y = Math.max(eye.y, H(eye.x, eye.z) + clr); }

  // ------------------------------------------------------------ frame
  function advance(dt) {
    const I = ui.input(mode); acc = Math.min(acc + dt, .1); const h = 1 / 120; if (mode === 'bird') { sol.length = 0; vil.solids(bird.pos.x, bird.pos.z, 14, sol); flora.solids(bird.pos.x, bird.pos.z, 8, sol); for (const s of sol) if (!s.L && s.top - s.y > 1.6 && s.r < .5) s.crown = (s.r - .16) / .022 * .42; }
    while (acc >= h) { mode === 'car' ? car.step(h, I) : bird.step(h, I, sol); acc -= h; } if (mode === 'car') car.sync(dt); else { bird.sync(dt); if (car.v.lengthSq() > .02 || car.on < 3) { car.step(h, { gas: 0, brake: 1, steer: 0, hand: 1 }); car.sync(dt); } }
  }
  function draw(dt) {
    G.uTime.value += dt; camera(dt); const p = mode === 'car' ? car.pos : bird.pos, agl = Math.max(0, p.y - H(p.x, p.z)); if (mode === 'bird') bird.g.visible = view.bird !== 2; dir.set(look.x - eye.x, 0, look.z - eye.z).normalize();
    const lead = sky.q.shadowR * .55; sky.follow(tmp.copy(p).addScaledVector(dir, mode === 'car' ? lead : Math.min(lead, 6 + agl * .8)), mode === 'car' ? 0 : agl); flora.uSR.value = vil.uSR.value = sky.sun.shadow.camera.right * .85; ter.update(cam); flora.update(cam); vil.update(cam); r.info.reset(); r.render(scene, cam);
  }
  function frame(t) {
    requestAnimationFrame(frame); if (window.khalas && window.khalas.hold) return; if (!last) { last = t; return; } const raw = t - last; last = t; const dt = Math.min(raw / 1000, .05); if (playing) advance(dt); draw(playing ? dt : dt * .3); if (playing) { snd.update(dt, mode, car, bird); hud(dt); tune(raw); }
  }
  function tune(ms) {                     // keep it smooth: trade resolution first, then draw distance of small things
    if (ms > 250 || document.hidden) return; sum += ms; if (++n < 45) return; const a = sum / n; n = sum = 0;
    if (a > 23) { calm = 0; if (++slow < 2) return; slow = 0; cap = Math.max(.8, pr * .97); if (pr > .85) { pr = Math.max(.8, pr * .86); size(); } else if (!low) { low = true; Q.treeNear = 110; Q.grassR = 45; Q.rockR = 130; Q.houseNear = 600; flora.uR.value = 110; vil.uNear.value = 600; sky.sun.shadow.mapSize.set(1024, 1024); if (sky.sun.shadow.map) { sky.sun.shadow.map.dispose(); sky.sun.shadow.map = null; } flora.last.set(1e9, 0, 0); flora.lastS.set(1e9, 0, 0); } }
    else { slow = 0; if (a < 17.6 && pr < cap - .05 && ++calm > 6) { calm = 0; pr = Math.min(cap, pr * 1.08); size(); } }
  }
  let ht = 0; function hud(dt) {
    const p = mode === 'car' ? car.pos : bird.pos, yaw = mode === 'car' ? Math.atan2(car.fwd.x, car.fwd.z) : bird.yaw; ht += dt; const occl = ht > .25; if (occl) ht = 0;
    ui.hud({ mode, speed: Math.abs(mode === 'car' ? car.speed : bird.sp) * 3.6, alt: p.y + 600, agl: Math.max(0, p.y - H(p.x, p.z)), x: p.x, z: p.z, yaw, landed: bird.landed, stuck: mode === 'car' && car.stuck > .4 }, dt); ui.labels(cam, W.meta.places, occl ? (a, b) => { for (let i = 1; i < 26; i++) { const t = i / 26; if (H(lerp(a.x, b.x, t), lerp(a.z, b.z, t)) > lerp(a.y, b.y, t) + 2) return true; } return false; } : null);
    const e = Math.max(Math.abs(p.x), Math.abs(p.z)) > LIMIT - 4; if (e && !edge) ui.toast('هذا طرف المنطقة المصوّرة'); edge = e;
  }
  document.addEventListener('visibilitychange', () => { last = 0; snd.hush(document.hidden || !playing); });

  // ------------------------------------------------------------ opening shot: on the road by the blue sign, driving into the village
  const s = vil.signAt[1]; car.place(s.rx - s.dx * 34 - s.dz * 1.8, s.rz - s.dz * 34 + s.dx * 1.8, Math.atan2(s.dx, s.dz)); for (let i = 0; i < 90; i++) car.step(1 / 120, { gas: 0, brake: 0, steer: 0, hand: 0 }); car.sync(0); bird.g.visible = false; setTime('asr'); ui.world(W, place, vil); snap(); offY = .5; camera(0); draw(0);
  const hot = window.claude && window.claude.hot; if (hot && hot.snapshot) hot.snapshot(() => { const p = mode === 'car' ? car.pos : bird.pos; return { x: p.x, z: p.z, time: sky.key }; }); const was = hot && hot.data; if (was && Number.isFinite(was.x) && Number.isFinite(was.z)) { if (TIMES[was.time]) setTime(was.time); goto(was.x, was.z); }
  ui.progress(1, ''); ui.ready(); requestAnimationFrame(frame);
  window.khalas = { hold: false, THREE, W, G, H, r, scene, cam, sky, ter, flora, vil, car, bird, ui, snd, Q, setMode, setTime, goto, view, advance, draw, hud, stop() { playing = false; }, play() { playing = true; }, get pr() { return pr; }, cam3(x, y, z, a, b, c, f = 50, nr = .3) { cam.fov = f; cam.near = nr; cam.updateProjectionMatrix(); cam.up.set(0, 1, 0); cam.position.set(x, y, z); cam.lookAt(a, b, c); cam.updateMatrixWorld(); const agl = Math.max(0, y - H(x, z)); sky.follow(tmp.set(a, b, c), Math.min(agl, 200)); flora.uSR.value = vil.uSR.value = sky.sun.shadow.camera.right * .85; ter.update(cam); flora.update(cam, true); vil.update(cam); r.info.reset(); r.render(scene, cam); return [r.info.render.triangles, r.info.render.calls]; } }; window.ready = performance.now();
}
boot().catch(e => { console.error(e); ui.fail('ما قدرت أكمّل التحميل. تأكد من الاتصال وحاول مرة ثانية.', true); });
