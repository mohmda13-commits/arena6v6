// Map visuals entry point: builds the town for a MapDef, sets up fog, sky and lights, and exposes the
// per-frame hooks (detail distance culling, flag/light animation, texel-snapped sun shadow focus).
import * as THREE from 'three';
import type { MapDef } from '../../../shared/maps/types';
import { disposeDeep, PRESETS, skyDome, type KitCtx, type Quality } from './kit';
import { buildTown } from './town';

export type { Quality };

export interface LoadedMap {
  group: THREE.Group;
  sun: THREE.DirectionalLight;
  /** per frame: LOD detail visibility by camera distance, tiny animations (blinking light, flags). Cheap, no allocations. */
  update(dt: number, camera: THREE.Camera): void;
  /** recentre the sun shadow frustum on the player (box ±~35–60 m by quality), texel-snapped so shadows don't shimmer. Called every frame. */
  setFocus(x: number, z: number): void;
  /** free every GPU resource and remove from the scene (matches repeat; no leaks) */
  dispose(): void;
}

/** timings of the most recent build (ms) and mesh/triangle totals, for the dev viewer */
export const lastBuildStats = { texMs: 0, geoMs: 0, totalMs: 0, meshes: 0, tris: 0 };

export async function loadMap(def: MapDef, scene: THREE.Scene, renderer: THREE.WebGLRenderer, quality: Quality): Promise<LoadedMap> {
  const t0 = performance.now(), q = PRESETS[quality] ?? PRESETS.medium;
  const ctx: KitCtx = { quality, renderer, maxAniso: Math.min(quality === 'low' ? 2 : 8, renderer.capabilities.getMaxAnisotropy()) };
  const town = await buildTown(def, ctx, q);
  const { group, cull, time, blink } = town, th = def.theme;

  const sky = skyDome(th); group.add(sky);
  const hemi = new THREE.HemisphereLight(th.hemiSky, th.hemiGround, th.hemiIntensity);
  const sun = new THREE.DirectionalLight(th.sunColor, th.sunIntensity);
  const dir = new THREE.Vector3(...th.sunDir).normalize();
  const ext = q.shadowExt, D = 150, texel = (2 * ext) / q.shadowMap;
  sun.castShadow = quality !== 'low';
  sun.shadow.mapSize.set(q.shadowMap, q.shadowMap);
  const sc = sun.shadow.camera;
  sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.near = 1; sc.far = D + 90; sc.updateProjectionMatrix();
  sun.shadow.bias = -0.0002; sun.shadow.normalBias = texel * 1.1;
  // a little neutral fill so interiors and shade read without going murky (the hemisphere's ground tint is strong)
  const fill = new THREE.AmbientLight(0xd4dae4, 0.22);
  group.add(hemi, fill, sun, sun.target);
  const fog = new THREE.Fog(th.fog, th.fogNear, th.fogFar);
  scene.fog = fog;
  scene.add(group);

  // light-space axes (match the shadow camera's lookAt basis) for texel snapping
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize();
  const up = new THREE.Vector3().crossVectors(dir, right).normalize();
  const setFocus = (x: number, z: number) => {
    const r = x * right.x + z * right.z, u = x * up.x + z * up.z, d = x * dir.x + z * dir.z;
    const rs = Math.round(r / texel) * texel, us = Math.round(u / texel) * texel;
    const tx = right.x * rs + up.x * us + dir.x * d, ty = right.y * rs + up.y * us + dir.y * d, tz = right.z * rs + up.z * us + dir.z * d;
    sun.target.position.set(tx, ty, tz); sun.position.set(tx + dir.x * D, ty + dir.y * D, tz + dir.z * D);
    sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
  };
  setFocus(0, 0);
  Object.assign(lastBuildStats, town.stats, { totalMs: performance.now() - t0 });

  const D2 = q.detail === Infinity ? Infinity : q.detail * q.detail;
  let t = 0, lastBlink = -1;
  const update = (dt: number, camera: THREE.Camera) => {
    const e = camera.matrixWorld.elements, px = e[12], pz = e[14];
    for (let i = 0; i < cull.length; i++) {
      const c = cull[i], dx = Math.max(c.x0 - px, 0, px - c.x1), dz = Math.max(c.z0 - pz, 0, pz - c.z1);
      c.o.visible = dx * dx + dz * dz < D2;
    }
    t += dt; time.value = t;
    const on = t % 1.6 < 0.35 ? 1 : 0;
    if (on !== lastBlink) { lastBlink = on; for (let i = 0; i < blink.length; i++) blink[i].visible = on === 1; }
    sky.position.set(px, 0, pz); sky.updateMatrix();
  };
  return {
    group, sun, update, setFocus,
    dispose: () => { disposeDeep(group); if (scene.fog === fog) scene.fog = null; },
  };
}
