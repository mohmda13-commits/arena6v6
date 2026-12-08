// Dev-only map viewer: /preview.html?map=sarab&q=high&cam=x,y,z,yaw,pitch&boxes=1
// WASD/QE + mouse (click to lock), Shift = fast. Mirrors the game's renderer setup and LoadedMap calls.
// Screenshot scripts: window.__ready once built; window.__preview.shot(x,y,z,yaw,pitch) renders synchronously and
// returns renderer.info numbers; window.__preview.stats has the build time.
import * as THREE from 'three';
import { getMap } from '../../shared/maps';
import { QUALITIES, type Quality } from './game-api';
import { lastBuildStats, loadMap } from './maps';

const q = new URLSearchParams(location.search);
const def = getMap(q.get('map'));
const quality: Quality = (QUALITIES as readonly string[]).includes(q.get('q') ?? '') ? (q.get('q') as Quality) : 'high';
const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, quality === 'low' ? 1 : 2));
renderer.shadowMap.enabled = quality !== 'low';
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(75, 1, 0.05, 600);
const cam = (q.get('cam') ?? `0,1.7,${def.half - 3},0,-0.05`).split(',').map(Number);
const st = { x: cam[0], y: cam[1], z: cam[2], yaw: cam[3] ?? 0, pitch: cam[4] ?? 0 };
function resize() { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();
const keys = new Set<string>();
addEventListener('keydown', (e) => keys.add(e.code)); addEventListener('keyup', (e) => keys.delete(e.code));
canvas.addEventListener('click', () => canvas.requestPointerLock());
addEventListener('mousemove', (e) => { if (document.pointerLockElement) { st.yaw -= e.movementX * 0.002; st.pitch -= e.movementY * 0.002; } });
const info = document.getElementById('i') as HTMLElement;

(async () => {
  const t0 = performance.now();
  let map = await loadMap(def, scene, renderer, quality);
  const buildMs = Math.round(performance.now() - t0);
  renderer.toneMappingExposure = def.theme.exposure;
  if (q.get('boxes')) {
    const g = new THREE.Group(), lm = new THREE.LineBasicMaterial({ color: 0xff00ff, depthTest: q.get('boxes') !== '2' });
    for (const b of def.boxes) {
      const geo = new THREE.BoxGeometry(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
      const m = new THREE.LineSegments(new THREE.EdgesGeometry(geo), lm); geo.dispose();
      m.position.set((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2); g.add(m);
    }
    scene.add(g);
  }
  const frame = (dt: number) => {
    camera.position.set(st.x, st.y, st.z); camera.rotation.set(st.pitch, st.yaw, 0, 'YXZ'); camera.updateMatrixWorld();
    map.update(dt, camera);
    map.setFocus(camera.position.x, camera.position.z);
    renderer.render(scene, camera);
  };
  const stats = { buildMs, quality, boxes: def.boxes.length, ...lastBuildStats };
  const mem = () => ({ geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, programs: renderer.info.programs?.length ?? 0 });
  (window as any).__preview = {
    renderer, scene, camera, stats, get map() { return map; },
    /** dispose + rebuild (leak check): memory after the first build, after dispose, after the rebuild */
    reload: async () => {
      frame(0.016); const a = mem();
      map.dispose(); renderer.render(scene, camera); const b = mem();
      const t = performance.now(); map = await loadMap(def, scene, renderer, quality); const ms = Math.round(performance.now() - t);
      frame(0.016); return { before: a, afterDispose: b, afterReload: mem(), rebuildMs: ms };
    },
    setCam: (x: number, y: number, z: number, yaw: number, pitch: number) => Object.assign(st, { x, y, z, yaw, pitch }),
    shot: (x: number, y: number, z: number, yaw: number, pitch: number) => {
      Object.assign(st, { x, y, z, yaw, pitch }); frame(0.016); frame(0.016);
      return { calls: renderer.info.render.calls, tris: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures };
    },
  };
  let last = performance.now(), frames = 0, fpsT = last, fps = 0;
  const loop = () => {
    requestAnimationFrame(loop);
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
    const sp = (keys.has('ShiftLeft') ? 20 : 6) * dt, s = Math.sin(st.yaw), c = Math.cos(st.yaw);
    if (keys.has('KeyW')) { st.x -= s * sp; st.z -= c * sp; } if (keys.has('KeyS')) { st.x += s * sp; st.z += c * sp; }
    if (keys.has('KeyA')) { st.x -= c * sp; st.z += s * sp; } if (keys.has('KeyD')) { st.x += c * sp; st.z -= s * sp; }
    if (keys.has('KeyE')) st.y += sp; if (keys.has('KeyQ')) st.y -= sp;
    frame(dt);
    frames++; if (now - fpsT > 1000) { fps = frames; frames = 0; fpsT = now; }
    info.textContent = `${def.id} q=${quality} build ${buildMs}ms | ${fps} fps | calls ${renderer.info.render.calls} tris ${renderer.info.render.triangles} | ${st.x.toFixed(1)},${st.y.toFixed(1)},${st.z.toFixed(1)} yaw ${st.yaw.toFixed(2)} pitch ${st.pitch.toFixed(2)}`;
  };
  if (!q.get('static')) loop(); else frame(0.016);
  (window as any).__ready = true;
})().catch((e) => { info.textContent = String(e?.stack ?? e); (window as any).__error = String(e?.stack ?? e); });
