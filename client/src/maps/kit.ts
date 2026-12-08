// Shared toolkit for the map visuals: quality presets, deterministic randomness, canvas helpers,
// sky dome and deep disposal of GPU resources.
import * as THREE from 'three';
import type { Quality } from '../game-api';
import type { MapTheme } from '../../../shared/maps/types';

export type { Quality };
export interface KitCtx { quality: Quality; renderer: THREE.WebGLRenderer; maxAniso: number }

/** per-quality presets */
export interface QualityPreset {
  /** albedo / normal array texture size (0 = no normal maps), decal + foliage atlas sizes */
  tex: number; nrm: number; decal: number; foliage: number;
  /** detail meshes are hidden beyond this distance (m) */
  detail: number;
  /** half extent of the shadow box around the focus, shadow map size */
  shadowExt: number; shadowMap: number;
  /** small props cast shadows */
  detailShadows: boolean;
  /** inner terrain grid step (m) on uneven ground */
  terrainStep: number;
  /** clutter density multiplier */
  clutter: number;
  lambert: boolean;
}
export const PRESETS: Record<Quality, QualityPreset> = {
  low: { tex: 256, nrm: 0, decal: 512, foliage: 256, detail: 35, shadowExt: 35, shadowMap: 1024, detailShadows: false, terrainStep: 2, clutter: 0.5, lambert: true },
  medium: { tex: 512, nrm: 256, decal: 512, foliage: 512, detail: 60, shadowExt: 40, shadowMap: 1024, detailShadows: false, terrainStep: 2, clutter: 0.8, lambert: false },
  high: { tex: 512, nrm: 512, decal: 1024, foliage: 512, detail: 90, shadowExt: 50, shadowMap: 2048, detailShadows: true, terrainStep: 1, clutter: 1, lambert: false },
  ultra: { tex: 1024, nrm: 512, decal: 1024, foliage: 1024, detail: Infinity, shadowExt: 60, shadowMap: 4096, detailShadows: true, terrainStep: 1, clutter: 1.3, lambert: false },
};

/** Deterministic PRNG so every player sees the same town. */
export function rng(seed = 1) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
/** stable hash of a position (+ salt) in [0, 1) */
export function hash(x: number, z: number, salt = 0) {
  let h = Math.imul(Math.round(x * 100) | 0, 73856093) ^ Math.imul(Math.round(z * 100) | 0, 19349663) ^ Math.imul(salt | 0, 83492791);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export function canvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas'); c.width = c.height = size;
  return [c, c.getContext('2d', { willReadFrequently: true })!];
}

/** gradient sky with sun glow; the band at the horizon blends into the fog colour (no seam) */
export function skyDome(theme: MapTheme) {
  const sun = new THREE.Vector3(...theme.sunDir).normalize();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      sun: { value: sun }, top: { value: new THREE.Color(theme.skyTop) }, hor: { value: new THREE.Color(theme.skyHorizon) },
      low: { value: new THREE.Color(theme.skyGround) }, sunCol: { value: new THREE.Color(theme.sunColor) }, fogC: { value: new THREE.Color(theme.fog) },
    },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position.z = gl_Position.w; }',
    fragmentShader: `uniform vec3 sun, top, hor, low, sunCol, fogC; varying vec3 vDir;
      void main(){ vec3 d = normalize(vDir); float h = d.y;
        vec3 c = h > 0.0 ? mix(hor, top, pow(clamp(h, 0.0, 1.0), 0.6)) : mix(hor, low, clamp(-h * 4.0, 0.0, 1.0));
        c = mix(fogC, c, smoothstep(-0.02, 0.09, h));
        float s = max(dot(d, sun), 0.0);
        c += sunCol * (pow(s, 1200.0) * 6.0 + pow(s, 12.0) * 0.22 + pow(s, 3.0) * 0.05);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(420, 32, 16), mat);
  m.frustumCulled = false; m.renderOrder = -1; m.matrixAutoUpdate = false; m.updateMatrix();
  return m;
}

/** Frees every geometry, material and texture under an object (incl. shadow maps) and detaches it. */
export function disposeDeep(root: THREE.Object3D) {
  const texs = new Set<THREE.Texture>();
  root.traverse((o: any) => {
    o.geometry?.dispose?.();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      for (const k of Object.keys(m)) { const v = (m as any)[k]; if (v && v.isTexture) texs.add(v); }
      if (m.uniforms) for (const u of Object.values<any>(m.uniforms)) if (u?.value?.isTexture) texs.add(u.value);
      if (m.userData?.textures) for (const t of m.userData.textures as THREE.Texture[]) texs.add(t);
      m.dispose();
    }
    if (o.isLight && o.shadow?.map) { o.shadow.map.depthTexture?.dispose(); o.shadow.map.dispose(); o.shadow.map = null; o.shadow.mapPass?.dispose(); o.shadow.mapPass = null; }
    if (o.isInstancedMesh) o.dispose?.();
  });
  texs.forEach((t) => t.dispose());
  root.removeFromParent();
}
