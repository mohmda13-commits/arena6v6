// Weapon models for menu showcases (weapon.ts createWeaponModel), with a simple stand-in if it throws.
import * as THREE from 'three';
import { createWeaponModel } from '../weapon';

export function makeWeapon(idx: number, team = 0): THREE.Group {
  try { return createWeaponModel(idx, team); } catch (e) { console.warn('createWeaponModel failed', e); }
  return fallback(idx);
}

function fallback(idx: number) {
  const g = new THREE.Group();
  const len = [1, 0.75, 1.3, 1.05, 0.45][idx] ?? 1;
  const dark = new THREE.MeshStandardMaterial({ color: 0x262a30, metalness: 0.7, roughness: 0.4 });
  const add = (geo: THREE.BufferGeometry, x: number, y: number, z: number) => { const m = new THREE.Mesh(geo, dark); m.position.set(x, y, z); g.add(m); };
  add(new THREE.BoxGeometry(0.07, 0.12, len * 0.6), 0, 0, 0);
  add(new THREE.CylinderGeometry(0.018, 0.018, len * 0.45, 10).rotateX(Math.PI / 2), 0, 0.02, -len * 0.5);
  add(new THREE.BoxGeometry(0.05, 0.16, 0.06), 0, -0.12, 0.05);
  add(new THREE.BoxGeometry(0.06, 0.1, 0.22), 0, -0.01, len * 0.38);
  return g;
}

/** Scale/center a model so its longest dimension equals `size`. */
export function fitModel(g: THREE.Object3D, size = 1) {
  const box = new THREE.Box3().setFromObject(g), s = new THREE.Vector3(), c = new THREE.Vector3();
  box.getSize(s); box.getCenter(c);
  const k = size / Math.max(s.x, s.y, s.z, 1e-3);
  g.scale.multiplyScalar(k); g.position.sub(c.multiplyScalar(k));
  const wrap = new THREE.Group(); wrap.add(g); return wrap;
}

/** Dispose a weapon model: geometry + materials only (its textures are shared caches owned by weapon.ts). */
export function disposeWeapon(o: THREE.Object3D) {
  o.removeFromParent();
  o.traverse((n) => {
    const m = n as THREE.Mesh; if (!m.isMesh) return;
    m.geometry.dispose();
    for (const x of Array.isArray(m.material) ? m.material : [m.material]) x.dispose();
  });
}
