// Dev-only third-person character viewer: /characters.html?view=...
//   view=turn (default): blue + red players, front / side / back (&w= weapon, &stance=, &pitch=)
//   view=stances: one row per weapon x stances (stand, walk, sprint, crouch, aim up, aim down, slide, dead) (&w= one weapon only)
//   view=far: the real map (souq) with players at &d= metres (default 25), lit like the game (&q= quality)
//   view=outfits: all 8 outfits side by side
//   view=one: a single player close up (&team=4|3 &w= &stance= &speed= &pitch= &ry= &cam=x,y,z &at=x,y,z &fov=)
// Same tone mapping and light rig as the game. window.__ready once rendered; window.__stats has triangles per player.
import * as THREE from 'three';
import { Character } from './characters';
import { getMap } from '../../shared/maps';
import { loadMap } from './maps';
import { design } from './weapon-models';
import { terrainHeight } from '../../shared/physics';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) && Number.isFinite(parseFloat(q.get(k)!)) ? parseFloat(q.get(k)!) : d);
const vec = (k: string, d: number[]) => { const p = (q.get(k) ?? '').split(',').map(Number); return d.map((x, i) => (q.has(k) && Number.isFinite(p[i]) ? p[i] : x)); };
const view = q.get('view') ?? 'turn';
const canvas = document.getElementById('c') as HTMLCanvasElement, info = document.getElementById('i') as HTMLElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(1);
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(num('fov', 40), 1, 0.05, 600);
const def = getMap('souq'), th = def.theme;
renderer.toneMappingExposure = th.exposure;
const DT = 1 / 60;
type Spec = { team: number; w: number; speed: number; stance: number; pitch: number; alive: boolean; x: number; z: number; ry: number; label?: string };
const specs: Spec[] = [], chars: Character[] = [];

function studio() {
  scene.background = new THREE.Color(0xb9c6d4);
  const fc = document.createElement('canvas'); fc.width = fc.height = 256; const f = fc.getContext('2d')!;
  f.fillStyle = '#9a9286'; f.fillRect(0, 0, 256, 256); f.strokeStyle = '#857d71'; f.lineWidth = 3; f.strokeRect(0, 0, 256, 256);
  const ft = new THREE.CanvasTexture(fc); ft.wrapS = ft.wrapT = THREE.RepeatWrapping; ft.repeat.set(60, 60); ft.colorSpace = THREE.SRGBColorSpace; ft.anisotropy = 8;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), new THREE.MeshStandardMaterial({ map: ft, roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  scene.add(new THREE.HemisphereLight(th.hemiSky, th.hemiGround, th.hemiIntensity), new THREE.AmbientLight(0xd4dae4, 0.22));
  const sun = new THREE.DirectionalLight(th.sunColor, th.sunIntensity);
  const dir = new THREE.Vector3(...th.sunDir).normalize();
  sun.position.copy(dir).multiplyScalar(20); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 1, far: 50 }); sun.shadow.bias = -0.0003;
  scene.add(sun);
}

const team = num('team', 4) | 0, W0 = num('w', 0) | 0, ST = num('stance', 0) | 0, P0 = num('pitch', 0);
if (view === 'turn') {
  const n = [['front', 0], ['side', -Math.PI / 2], ['back', Math.PI]] as const;
  [4, 3].forEach((t, ti) => n.forEach(([lbl, ry], i) => specs.push({ team: t, w: W0, speed: num('speed', 0), stance: ST, pitch: P0, alive: true, x: (ti * 3 + i - 2.5) * 1.05, z: 0, ry: ry + Math.PI, label: `${t === 4 ? 'blue' : 'red'} ${lbl}` })));
  camera.position.set(0, 1.1, 8.2); camera.lookAt(0, 0.92, 0); camera.fov = num('fov', 30); camera.updateProjectionMatrix();
} else if (view === 'stances') {
  const S: [string, number, number, number, boolean][] = [['stand', 0, 0, 0, true], ['walk', 3, 0, 0, true], ['sprint', 7.4, 0, 0, true], ['crouch', 0, 1, 0, true], ['aim up', 0, 0, 0.6, true], ['aim down', 0, 0, -0.55, true], ['slide', 6, 2, 0, true], ['dead', 0, 0, 0, false]];
  const ws = q.has('w') ? [W0] : [0, 1, 2, 3], ry = num('ry', Math.PI / 2 + 0.45);
  ws.forEach((w, wi) => S.forEach(([lbl, speed, stance, pitch, alive], i) =>
    specs.push({ team: q.has('team') ? team : i % 2 ? 3 : 4, w, speed, stance, pitch, alive, x: (i - 3.5) * 1.3 + (alive ? 0 : 0.5), z: -wi * 2.4, ry, label: lbl })));
  const far = ws.length > 1;
  camera.fov = 32; camera.updateProjectionMatrix();
  camera.position.set(0, far ? 7.5 : 2.2, far ? 15 : 10.5); camera.lookAt(0, far ? 0.0 : 0.75, far ? -3.6 : 0);
} else if (view === 'outfits') {
  for (let o = 0; o < 8; o++) specs.push({ team: o, w: o % 4, speed: 0, stance: 0, pitch: 0, alive: true, x: (o - 3.5) * 1.05, z: 0, ry: Math.PI + 0.5, label: `outfit ${o}` });
  camera.fov = 30; camera.updateProjectionMatrix(); camera.position.set(0, 1.2, 10.5); camera.lookAt(0, 0.92, 0);
} else if (view === 'one') {
  specs.push({ team, w: W0, speed: num('speed', 0), stance: ST, pitch: P0, alive: q.get('dead') !== '1', x: 0, z: 0, ry: num('ry', Math.PI + 0.5) });
  const c = vec('cam', [0, 1.3, 3]), a = vec('at', [0, 1.0, 0]);
  camera.position.set(c[0], c[1], c[2]); camera.lookAt(a[0], a[1], a[2]);
}

(async () => {
  if (view === 'far') {
    const map = await loadMap(def, scene, renderer, (q.get('q') as any) ?? 'high');
    // default: west end of the north shop alley, looking east along it
    const d = num('d', 25), cam = vec('cam', [-30, 0, -31]), yaw = num('yaw', -Math.PI / 2);
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = -fz, rz = fx; // forward, right
    const ground = (x: number, z: number) => terrainHeight(def, x, z);
    camera.fov = num('fov', 70); camera.position.set(cam[0], ground(cam[0], cam[2]) + 1.62, cam[2]); camera.rotation.set(0, yaw, 0, 'YXZ'); camera.updateMatrixWorld();
    ([[4, -1.5, 0, 0, 0], [3, -0.5, 2, 1, 0], [4, 0.5, 1, 2, 0], [3, 1.5, 0, 3, Math.PI]] as const).forEach(([t, o, stance, w, back], i) => {
      const x = cam[0] + fx * d + rx * o * 1.2, z = cam[2] + fz * d + rz * o * 1.2;
      specs.push({ team: t, w, speed: 0, stance, pitch: 0, alive: true, x, z, ry: yaw + back + (i % 2 ? 0.5 : -0.4) + Math.PI });
    });
    map.setFocus(cam[0] + fx * d, cam[2] + fz * d);
    for (const s of specs) (s as any).y = ground(s.x, s.z);
    (window as any).__map = map;
    (window as any).__tick = () => map.update(DT, camera);
  } else studio();
  for (const s of specs) {
    const c = new Character(s.team, s.label ?? (s.team === 4 ? 'Ally' : 'Enemy'));
    c.setWeapon(s.w); c.root.position.set(s.x, (s as any).y ?? 0, s.z); c.root.rotation.y = s.ry; scene.add(c.root); chars.push(c);
  }
  const simT = num('t', 1.4);
  const fall = num('fall', 1); // death fall direction for repeatable shots (1 backward, -1 forward)
  for (let t = 0; t < simT; t += DT) chars.forEach((c, i) => { const s = specs[i]; c.update(DT, s.speed, s.pitch, s.alive || t < 0.05, s.stance); if (c.deadT >= 0) (c as any).fallDir = fall; if (view === 'far') c.tag.visible = s.team === 4; });
  const resize = () => { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
  addEventListener('resize', resize); resize();
  (window as any).__tick?.();
  renderer.render(scene, camera);
  const tris = chars.map((c) => { let n = 0; c.root.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) n += (o as THREE.Mesh).geometry.attributes.position.count / 3; }); return n; });
  // per-player draw calls: render with and without the players
  const calls = renderer.info.render.calls; chars.forEach((c) => (c.root.visible = false)); renderer.render(scene, camera);
  const perChar = (calls - renderer.info.render.calls) / Math.max(1, chars.length); chars.forEach((c, i) => (c.root.visible = specs[i].alive || c.deadT < 2.6)); renderer.render(scene, camera);
  const gunTris = [0, 1, 2, 3].map((w) => { const d = design(w); let n = 0; for (const k of ['body', 'glass', 'mag', 'mov', 'stk'] as const) { const g = d[k].build(); if (!(k === 'mag' && d.id === 'shotgun')) n += (g.attributes.position?.count ?? 0) / 3; g.dispose(); } return n; });
  (window as any).__stats = { tris, perChar, gunTris, body: tris[0] - gunTris[specs[0]?.w ?? 0] };
  info.textContent = `${view} | players ${chars.length} | triangles per player ${[...new Set(tris)].join(' / ')} (body ${tris[0] - gunTris[specs[0]?.w ?? 0]}, guns ${gunTris.join(' / ')}) | draw calls per player ${perChar} (incl. shadow + tag)`;
  (window as any).__chars = chars; (window as any).__ready = true;
  if (q.get('anim') === '1') {
    let last = performance.now();
    const loop = () => { requestAnimationFrame(loop); const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now; chars.forEach((c, i) => { const s = specs[i]; c.update(dt, s.speed, s.pitch, s.alive, s.stance); }); (window as any).__tick?.(); renderer.render(scene, camera); };
    loop();
  }
})().catch((e) => { info.textContent = String(e?.stack ?? e); (window as any).__error = String(e?.stack ?? e); });
