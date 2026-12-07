// Dev-only map viewer: /preview.html?map=desert&q=medium&cam=x,y,z,yaw,pitch&boxes=1
// Exposes window.__preview.setCam(x,y,z,yaw,pitch) for screenshot scripts; window.__ready = true once built.
import * as THREE from 'three';
import { getMap } from '../../shared/maps';
import { loadMap } from './maps';

const q = new URLSearchParams(location.search);
const def = getMap(q.get('map'));
const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(75, 1, 0.05, 600);
const cam = (q.get('cam') ?? `0,2,${def.half - 3},0,-0.05`).split(',').map(Number);
const st = { x: cam[0], y: cam[1], z: cam[2], yaw: cam[3], pitch: cam[4] };
function resize() { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();
const keys = new Set<string>();
addEventListener('keydown', (e) => keys.add(e.code)); addEventListener('keyup', (e) => keys.delete(e.code));
canvas.addEventListener('click', () => canvas.requestPointerLock());
addEventListener('mousemove', (e) => { if (document.pointerLockElement) { st.yaw -= e.movementX * 0.002; st.pitch -= e.movementY * 0.002; } });
(async () => {
  const t0 = performance.now();
  const map = await loadMap(def, scene, renderer, (q.get('q') as any) ?? 'medium');
  if (q.get('boxes')) {
    const g = new THREE.Group();
    for (const b of def.boxes) {
      const geo = new THREE.BoxGeometry(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
      const m = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0xff00ff }));
      m.position.set((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2); g.add(m);
    }
    scene.add(g);
  }
  const buildMs = Math.round(performance.now() - t0);
  (window as any).__preview = { setCam: (x: number, y: number, z: number, yaw: number, pitch: number) => Object.assign(st, { x, y, z, yaw, pitch }), renderer };
  let last = performance.now(), frames = 0, fpsT = last, fps = 0;
  const loop = () => {
    requestAnimationFrame(loop);
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
    const sp = (keys.has('ShiftLeft') ? 20 : 8) * dt, s = Math.sin(st.yaw), c = Math.cos(st.yaw);
    if (keys.has('KeyW')) { st.x -= s * sp; st.z -= c * sp; } if (keys.has('KeyS')) { st.x += s * sp; st.z += c * sp; }
    if (keys.has('KeyA')) { st.x -= c * sp; st.z += s * sp; } if (keys.has('KeyD')) { st.x += c * sp; st.z -= s * sp; }
    if (keys.has('KeyE')) st.y += sp; if (keys.has('KeyQ')) st.y -= sp;
    camera.position.set(st.x, st.y, st.z); camera.rotation.set(st.pitch, st.yaw, 0, 'YXZ');
    map.update?.(dt, camera);
    renderer.render(scene, camera);
    frames++; if (now - fpsT > 1000) { fps = frames; frames = 0; fpsT = now; }
    (document.getElementById('i') as HTMLElement).textContent = `${def.id} build ${buildMs}ms | ${fps} fps | calls ${renderer.info.render.calls} tris ${renderer.info.render.triangles} | boxes ${def.boxes.length} | ${st.x.toFixed(1)},${st.y.toFixed(1)},${st.z.toFixed(1)}`;
  };
  loop();
  (window as any).__ready = true;
})();
