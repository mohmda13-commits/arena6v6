// Dev-only weapon/character preview: /weapons.html?w=0&ads=1 ...
// Viewmodel params: w (0..3), team, ads, run, move, crouch, slide, land, air=1, look=x,y (rad/frame), t (settle seconds),
//   reload=0..1 (reload progress snapshot), fire=sec (time after a shot), switch=1 (mid-swap snapshot at 0.25), anim=1 (keep animating),
//   xh=0 hides the centre crosshair. Live controls: click = fire, R = reload, 1-4 = weapon, right mouse = ADS.
// Other modes: chars=1 (4 soldiers in different stances/teams, &dead=1 adds a dying one, &w= weapon), showcase=1 (createWeaponModel x4;
//   &only=i shows one weapon close up, &yaw= &pitch= rotate it, &cam=x,y,z &at=x,y,z place the camera),
//   sil=1 (white right-side silhouettes of every weapon, fitted like the HUD icons, in window.__sil: used to trace ui/weapon-icons.ts).
// Sets window.__ready = true once the first frame is rendered; window.__vm exposes the Viewmodel.
import * as THREE from 'three';
import { Viewmodel, createWeaponModel, type VMState } from './weapon';
import { Character } from './characters';
import { WEAPONS } from '../../shared/weapons';
import { studioEnv } from './weapon-kit';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) ? parseFloat(q.get(k)!) : d);
const canvas = document.getElementById('c') as HTMLCanvasElement;
const info = document.getElementById('i') as HTMLElement;
if (q.get('xh') === '0' || q.has('chars') || q.has('showcase')) (document.getElementById('xh') as HTMLElement).style.display = 'none';
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.autoClear = false; renderer.info.autoReset = false;

// ---------------------------------------------------------------- backdrop
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(75, 1, 0.05, 300);
camera.position.set(0, 1.62, 0);
{
  const c = document.createElement('canvas'); c.width = 8; c.height = 256; const g = c.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, '#5f87b8'); gr.addColorStop(0.5, '#b9c9d8'); gr.addColorStop(0.52, '#8b8478'); gr.addColorStop(1, '#4a4540');
  g.fillStyle = gr; g.fillRect(0, 0, 8, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; scene.background = t;
  const fc = document.createElement('canvas'); fc.width = fc.height = 256; const f = fc.getContext('2d')!;
  f.fillStyle = '#7d776d'; f.fillRect(0, 0, 256, 256); f.strokeStyle = '#5d584f'; f.lineWidth = 3; f.strokeRect(0, 0, 256, 256);
  f.strokeStyle = '#6b665c'; f.lineWidth = 1; f.beginPath(); f.moveTo(128, 0); f.lineTo(128, 256); f.moveTo(0, 128); f.lineTo(256, 128); f.stroke();
  const ft = new THREE.CanvasTexture(fc); ft.wrapS = ft.wrapT = THREE.RepeatWrapping; ft.repeat.set(40, 40); ft.colorSpace = THREE.SRGBColorSpace; ft.anisotropy = 8;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), new THREE.MeshStandardMaterial({ map: ft, roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const crate = new THREE.MeshStandardMaterial({ color: 0x8a6d47, roughness: 0.8 }), wall = new THREE.MeshStandardMaterial({ color: 0x9a988f, roughness: 0.9 });
  for (const [x, z, w, h, d, m] of [[-4, -9, 2, 2, 2, crate], [5, -14, 3, 1.4, 1.5, crate], [0, -24, 18, 4, 1, wall], [-9, -16, 1, 3, 8, wall], [3.5, -7, 1.1, 1.1, 1.1, crate]] as const) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, h / 2, z); b.castShadow = b.receiveShadow = true; scene.add(b);
  }
  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x5a4a3a, 1.2));
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.6); sun.position.set(6, 10, 4); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 40 }); scene.add(sun);
  scene.environment = studioEnv(); scene.environmentIntensity = 0.5;
}
function resize() { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); vm?.resize(innerWidth / innerHeight); }
addEventListener('resize', resize);

const NW = WEAPONS.length, W = Math.max(0, Math.min(NW - 1, num('w', 0) | 0)), team = num('team', 0) | 0;
let vm: Viewmodel | null = null;
const chars: Character[] = [];
let mode: 'vm' | 'chars' | 'showcase' = q.has('showcase') || q.has('sil') ? 'showcase' : q.has('chars') ? 'chars' : 'vm';
const DT = 1 / 60;
const look = (q.get('look') ?? '0,0').split(',').map(Number);
const st: VMState = { move: num('move', num('run', 0) > 0 ? 1 : 0), run: num('run', 0), ads: num('ads', 0), air: q.get('air') === '1', lookX: look[0] || 0, lookY: look[1] || 0, visible: true, crouch: num('crouch', 0), slide: num('slide', 0), land: num('land', 0) };
let live = q.get('anim') === '1';
const charSpecs: { team: number; speed: number; stance: number; pitch: number; alive: boolean; x: number; ry: number }[] = [];

if (mode === 'vm') {
  vm = new Viewmodel(team);
  vm.setWeapon(W, false);
  const feel = (vm as any).model.feel; // dev tuning overrides: hip=x,y,z  hiprot=x,y,z  adsz=  scale=
  if (q.has('hip')) feel.hip = q.get('hip')!.split(',').map(Number);
  if (q.has('hiprot')) feel.hipRot = q.get('hiprot')!.split(',').map(Number);
  if (q.has('adsz')) feel.ads = num('adsz', feel.ads);
  if (q.has('scale')) { feel.scale = num('scale', feel.scale); (vm as any).holder.scale.setScalar(feel.scale); }
  resize();
  const land = st.land!; st.land = 0;
  for (let t = 0; t < num('t', 1.2); t += DT) vm.update(DT, st);
  if (land) { st.land = land; for (let t = 0; t < 0.05; t += DT) vm.update(DT, st); }
  let snap = false;
  if (q.has('reload')) { const ms = WEAPONS[W].reloadMs; vm.reload(ms); for (let t = 0; t < (ms / 1000) * num('reload', 0.5); t += DT) vm.update(DT, st); snap = true; }
  if (q.has('fire')) { vm.fire(W); for (let t = DT; t < num('fire', 0.03); t += DT) vm.update(DT, st); vm.update(Math.min(DT, num('fire', 0.03)), st); snap = true; }
  if (q.has('switch')) { vm.setWeapon((W + 1) % NW, true); for (let t = 0; t < 0.38 * num('switch', 0.25); t += DT) vm.update(DT, st); snap = true; }
  if (!snap && !q.has('anim')) live = false;
  st.lookX = st.lookY = 0;
  if (q.has('cam')) { // inspection camera inside the viewmodel scene: cam=x,y,z (looks at the gun)
    const c = q.get('cam')!.split(',').map(Number); vm.camera.position.set(c[0], c[1], c[2]);
    vm.camera.lookAt(c[3] ?? 0.06, c[4] ?? -0.1, c[5] ?? -0.2); if (c[6]) { vm.camera.fov = c[6]; vm.camera.updateProjectionMatrix(); }
  }
  // live controls
  let cur = W;
  addEventListener('keydown', (e) => {
    if (e.code === 'KeyR') vm!.reload(WEAPONS[cur].reloadMs);
    const n = parseInt(e.key); if (n >= 1 && n <= NW) { cur = n - 1; vm!.setWeapon(cur, true); }
    live = true;
  });
  addEventListener('contextmenu', (e) => e.preventDefault());
  addEventListener('mousedown', (e) => { live = true; if (e.button === 2) adsTarget = 1; else vm!.fire(cur); });
  addEventListener('mouseup', (e) => { if (e.button === 2) adsTarget = 0; });
} else if (mode === 'chars') {
  camera.position.set(0, 1.35, 4.3); camera.lookAt(0, 0.85, 0); camera.fov = 50; camera.updateProjectionMatrix();
  const specs = [
    { team: 0, speed: 0, stance: 0, pitch: 0, alive: true, x: -2.4, ry: -0.5 },
    { team: 1, speed: 7.4, stance: 0, pitch: 0.1, alive: true, x: -0.8, ry: -Math.PI / 2 + 0.25 },
    { team: 0, speed: 0, stance: 1, pitch: -0.15, alive: true, x: 0.8, ry: 0.6 },
    { team: 1, speed: 6, stance: 2, pitch: 0, alive: true, x: 2.4, ry: Math.PI / 2 + 0.2 },
  ];
  if (q.get('dead') === '1') specs.push({ team: 0, speed: 0, stance: 0, pitch: 0, alive: false, x: 0, ry: 0.3 });
  if (q.has('back')) for (const s of specs) s.ry += Math.PI;
  specs.forEach((s, i) => {
    const c = new Character(s.team, ['Viper', 'Rook', 'Nomad', 'Ghost', 'Ash'][i]);
    c.setWeapon(q.has('w') ? W : i % NW);
    c.root.position.set(s.x, 0, s.alive ? 0 : -1.4); c.root.rotation.y = s.ry; scene.add(c.root); chars.push(c); charSpecs.push(s);
  });
  resize();
  const simT = num('t', 0.9);
  for (let t = 0; t < simT; t += DT) chars.forEach((c, i) => { const s = charSpecs[i]; c.update(DT, s.speed, s.pitch, s.alive || t < 0.05, s.stance); });
} else {
  camera.position.set(0, 1.25, 2.6); camera.lookAt(0, 1.0, 0); camera.fov = 45; camera.updateProjectionMatrix();
  scene.environmentIntensity = 1;
  const only = q.has('only') ? num('only', 0) | 0 : -1;
  if (only >= 0) {
    const v = (k: string, d: number[]) => { const p = (q.get(k) ?? '').split(',').map(Number); return d.map((x, i) => (q.has(k) && Number.isFinite(p[i]) ? p[i] : x)); };
    const c = v('cam', [0, 1.12, 1.25]), a = v('at', [0, 1.0, 0]);
    camera.position.set(c[0], c[1], c[2]); camera.lookAt(a[0], a[1], a[2]); camera.fov = num('fov', 45); camera.updateProjectionMatrix();
  }
  for (let i = 0; i < NW; i++) {
    if (only >= 0 && i !== only) continue;
    const m = createWeaponModel(i, num('team', i % 2));
    m.position.set(((i % 2) - 0.5) * 1.2, i < 2 ? 1.32 : 0.72, 0); m.rotation.y = -Math.PI / 2 + 0.35; m.rotation.x = 0.05;
    if (only >= 0) { m.position.set(0, 1.0, 0); m.rotation.y = num('yaw', -Math.PI / 2 + 0.25); m.rotation.x = num('pitch', 0.04); }
    m.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true; });
    scene.add(m);
  }
  resize();
}

let perChar = 0, adsTarget = st.ads, last = performance.now(), frames = 0;
function frame() {
  requestAnimationFrame(frame);
  const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now;
  renderer.clear(); renderer.info.reset();
  if (mode === 'showcase') scene.children.forEach((o) => { if (o.name.startsWith('weapon-')) o.rotation.y += live ? dt * 0.4 : 0; });
  if (mode === 'chars' && live) chars.forEach((c, i) => { const s = charSpecs[i]; c.update(dt, s.speed, s.pitch, s.alive, s.stance); });
  renderer.render(scene, camera);
  const worldCalls = renderer.info.render.calls;
  if (mode === 'chars' && frames === 1) { // per-character draw calls (incl. shadow pass)
    chars.forEach((c) => (c.root.visible = false)); renderer.info.reset(); renderer.clear(); renderer.render(scene, camera);
    perChar = (worldCalls - renderer.info.render.calls) / chars.length; chars.forEach((c) => (c.root.visible = true));
    renderer.clear(); renderer.render(scene, camera);
  }
  let vmCalls = 0;
  if (vm) {
    if (live) { st.ads += (adsTarget - st.ads) * Math.min(1, dt * 12); vm.update(dt, st); }
    renderer.info.reset(); renderer.clearDepth(); renderer.render(vm.scene, vm.camera); vmCalls = renderer.info.render.calls;
  }
  info.textContent = mode === 'vm' ? `viewmodel ${WEAPONS[W].name} | vm draw calls ${vmCalls} | world ${worldCalls}`
    : mode === 'chars' ? `characters ${chars.length} | draw calls per character ${perChar} (incl. shadow + tag) | scene ${worldCalls}` : `showcase | draw calls ${worldCalls}`;
  if (++frames === 3) (window as any).__ready = true;
}
if (q.has('sil')) { // muzzle to the right, 112 x 34 inside the 120 x 40 icon viewBox, 10 px per unit
  const PX = 10, VW = 120, VH = 40, w = VW * PX, h = VH * PX, buf = new Uint8Array(w * h * 4);
  const rt = new THREE.WebGLRenderTarget(w, h, { samples: 4 }), sc = new THREE.Scene(), out: Record<string, { w: number; h: number; a: string }> = {};
  sc.overrideMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
  for (let i = 0; i < NW; i++) {
    const m = createWeaponModel(i, 0); sc.add(m); m.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(m), sz = bb.getSize(new THREE.Vector3()), c = bb.getCenter(new THREE.Vector3());
    const k = Math.min(112 / sz.z, 34 / sz.y), hw = VW / 2 / k, hh = VH / 2 / k;
    const cam = new THREE.OrthographicCamera(-hw, hw, hh, -hh, 0.01, 10); cam.position.set(c.x + 3, c.y, c.z); cam.lookAt(c);
    renderer.setRenderTarget(rt); renderer.clear(); renderer.render(sc, cam); renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
    let bin = '';
    for (let y = h - 1; y >= 0; y--) for (let x = 0; x < w; x++) bin += String.fromCharCode(buf[(y * w + x) * 4]); // top row first
    out[WEAPONS[i].id] = { w, h, a: btoa(bin) };
    sc.remove(m);
  }
  renderer.setRenderTarget(null); rt.dispose();
  (window as any).__sil = out;
}
(window as any).__vm = vm; (window as any).__chars = chars; (window as any).__renderer = renderer;
frame();
