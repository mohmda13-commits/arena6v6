// Shared toolkit for map visuals: procedural PBR textures, merged box meshes, sky, lights, disposal.
// Every map module (desert.ts, industrial.ts, forest.ts) builds on this and returns a MapVisual.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Box, MapDef, MapTheme } from '../../../shared/maps/types';

export type Quality = 'low' | 'medium' | 'high';
export interface MapVisual {
  group: THREE.Group;
  /** optional per-frame hook (e.g. swaying foliage, blinking lights) */
  update?(dt: number, camera: THREE.Camera): void;
}
export type MapBuildFn = (def: MapDef, ctx: KitCtx) => MapVisual | Promise<MapVisual>;
export interface KitCtx { quality: Quality; renderer: THREE.WebGLRenderer; maxAniso: number }

// ---------------------------------------------------------------- textures
export type Painter = (g: CanvasRenderingContext2D, s: number, rnd: () => number) => void;
export interface PBRSet { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap?: THREE.Texture }

/** Deterministic PRNG so maps look the same for every player. */
export function rng(seed = 1) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

export function canvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas'); c.width = c.height = size; return [c, c.getContext('2d', { willReadFrequently: true })!];
}
export function noise(g: CanvasRenderingContext2D, s: number, amt: number, n: number, rnd: () => number, dark = 0, light = 255) {
  for (let i = 0; i < n; i++) {
    const v = rnd() < 0.5 ? dark : light;
    g.fillStyle = `rgba(${v},${v},${v},${rnd() * amt})`;
    g.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 2, 1 + rnd() * 2);
  }
}
export function blotches(g: CanvasRenderingContext2D, s: number, color: string, n: number, rmin: number, rmax: number, rnd: () => number) {
  g.fillStyle = color;
  for (let i = 0; i < n; i++) { g.beginPath(); g.ellipse(rnd() * s, rnd() * s, rmin + rnd() * (rmax - rmin), rmin + rnd() * (rmax - rmin) * 0.6, rnd() * 3, 0, 7); g.fill(); }
}

/** Sobel normal map from the luminance of a canvas (strength ~1..4). */
export function normalFrom(src: HTMLCanvasElement, strength = 2): HTMLCanvasElement {
  const s = src.width, d = src.getContext('2d')!.getImageData(0, 0, s, s).data;
  const [c, g] = canvas(s), out = g.createImageData(s, s), o = out.data;
  const L = (x: number, y: number) => { x = (x + s) % s; y = (y + s) % s; const i = (y * s + x) * 4; return (d[i] + d[i + 1] + d[i + 2]) / 765; };
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const dx = (L(x + 1, y - 1) + 2 * L(x + 1, y) + L(x + 1, y + 1)) - (L(x - 1, y - 1) + 2 * L(x - 1, y) + L(x - 1, y + 1));
    const dy = (L(x - 1, y + 1) + 2 * L(x, y + 1) + L(x + 1, y + 1)) - (L(x - 1, y - 1) + 2 * L(x, y - 1) + L(x + 1, y - 1));
    let nx = -dx * strength, ny = -dy * strength, nz = 1; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const i = (y * s + x) * 4; o[i] = (nx * 0.5 + 0.5) * 255; o[i + 1] = (ny * 0.5 + 0.5) * 255; o[i + 2] = (nz * 0.5 + 0.5) * 255; o[i + 3] = 255;
  }
  g.putImageData(out, 0, 0); return c;
}

/** Paint a texture once, derive normal (and optional roughness) maps; wraps & sets sharp filtering. */
export function pbr(ctx: KitCtx, painter: Painter, opts: { size?: number; seed?: number; normal?: number; rough?: Painter } = {}): PBRSet {
  const size = ctx.quality === 'low' ? Math.min(256, opts.size ?? 512) : (opts.size ?? 512);
  const [c, g] = canvas(size); const rnd = rng(opts.seed ?? 7);
  painter(g, size, rnd);
  const fin = (cv: HTMLCanvasElement, color: boolean) => {
    const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = ctx.maxAniso;
    if (color) t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; return t;
  };
  const set: PBRSet = { map: fin(c, true), normalMap: fin(normalFrom(c, opts.normal ?? 2), false) };
  if (opts.rough && ctx.quality !== 'low') { const [rc, rg] = canvas(size); opts.rough(rg, size, rng((opts.seed ?? 7) + 99)); set.roughnessMap = fin(rc, false); }
  return set;
}

export function material(ctx: KitCtx, set: PBRSet | null, p: { color?: number; roughness?: number; metalness?: number; normalScale?: number; vertexColors?: boolean; side?: THREE.Side; transparent?: boolean; alphaTest?: number } = {}) {
  if (ctx.quality === 'low') return new THREE.MeshLambertMaterial({ map: set?.map ?? null, color: p.color ?? 0xffffff, vertexColors: p.vertexColors, side: p.side, transparent: p.transparent, alphaTest: p.alphaTest });
  return new THREE.MeshStandardMaterial({
    map: set?.map ?? null, normalMap: set?.normalMap ?? null, roughnessMap: set?.roughnessMap ?? null,
    normalScale: new THREE.Vector2(p.normalScale ?? 1, p.normalScale ?? 1),
    color: p.color ?? 0xffffff, roughness: p.roughness ?? 0.85, metalness: p.metalness ?? 0, vertexColors: p.vertexColors, side: p.side, transparent: p.transparent, alphaTest: p.alphaTest,
  });
}

// ---- common painters (maps can define their own)
export const P = {
  concrete: (base = '#9a9890'): Painter => (g, s, r) => {
    g.fillStyle = base; g.fillRect(0, 0, s, s); noise(g, s, 0.14, s * 40, r); blotches(g, s, 'rgba(50,45,40,.06)', 10, s / 12, s / 5, r);
    g.strokeStyle = 'rgba(40,40,40,.35)'; g.lineWidth = s / 128; g.strokeRect(1, 1, s - 2, s - 2);
  },
  plaster: (base = '#d9b98c'): Painter => (g, s, r) => {
    g.fillStyle = base; g.fillRect(0, 0, s, s); blotches(g, s, 'rgba(120,80,40,.08)', 30, s / 20, s / 6, r); blotches(g, s, 'rgba(255,240,210,.08)', 20, s / 25, s / 8, r); noise(g, s, 0.12, s * 50, r);
    g.strokeStyle = 'rgba(90,60,30,.25)'; g.lineWidth = 1; for (let i = 0; i < 5; i++) { g.beginPath(); let x = r() * s, y = r() * s; g.moveTo(x, y); for (let k = 0; k < 6; k++) { x += (r() - 0.5) * s / 10; y += r() * s / 12; g.lineTo(x, y); } g.stroke(); }
  },
  metalSheet: (base = '#c8c8c8', ribs = 10): Painter => (g, s, r) => {
    for (let x = 0; x < s; x++) { const v = Math.round(200 + Math.sin((x / s) * Math.PI * 2 * ribs) * 45); g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(x, 0, 1, s); }
    g.globalCompositeOperation = 'multiply'; g.fillStyle = base; g.fillRect(0, 0, s, s); g.globalCompositeOperation = 'source-over';
    noise(g, s, 0.1, s * 20, r); g.fillStyle = 'rgba(110,60,25,.2)'; for (let i = 0; i < 40; i++) g.fillRect(r() * s, r() * s, 2 + r() * 6, 6 + r() * s / 8);
  },
  planks: (base = '#9a6d3c', n = 6): Painter => (g, s, r) => {
    g.fillStyle = base; g.fillRect(0, 0, s, s); const h = s / n;
    for (let i = 0; i < n; i++) { g.fillStyle = `rgba(${60 + r() * 50},${35 + r() * 20},10,.25)`; g.fillRect(0, i * h, s, h - 2); g.fillStyle = 'rgba(30,15,5,.65)'; g.fillRect(0, i * h + h - 2, s, 2);
      g.strokeStyle = 'rgba(60,30,10,.18)'; for (let k = 0; k < 4; k++) { g.beginPath(); g.moveTo(0, i * h + r() * h); g.bezierCurveTo(s / 3, i * h + r() * h, (2 * s) / 3, i * h + r() * h, s, i * h + r() * h); g.stroke(); } }
    noise(g, s, 0.1, s * 20, r);
  },
  ground: (base: string, spots: string, n = 40): Painter => (g, s, r) => {
    g.fillStyle = base; g.fillRect(0, 0, s, s); blotches(g, s, spots, n, s / 30, s / 8, r); noise(g, s, 0.2, s * 120, r);
  },
  bricks: (base = '#8f5a44', mortar = '#bfb3a3'): Painter => (g, s, r) => {
    g.fillStyle = mortar; g.fillRect(0, 0, s, s); const bh = s / 12, bw = s / 4;
    for (let y = 0; y < 12; y++) for (let x = -1; x < 5; x++) { const ox = (y % 2) * bw / 2; const t = r() * 30 - 15; g.fillStyle = shade(base, t); g.fillRect(x * bw + ox + 2, y * bh + 2, bw - 4, bh - 4); }
    noise(g, s, 0.12, s * 30, r);
  },
};
export function shade(hex: string, amt: number) {
  const n = parseInt(hex.slice(1), 16), c = (v: number) => Math.max(0, Math.min(255, v + amt));
  return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`;
}

// ---------------------------------------------------------------- geometry
/** Box geometry with world-scaled UVs (uvScale meters per texture repeat) and a vertex color. */
export function boxGeo(b: Box, uvScale: number, color = 0xffffff, uvMode: 'world' | 'face' = 'world') {
  const w = b.max[0] - b.min[0], h = b.max[1] - b.min[1], d = b.max[2] - b.min[2];
  const geo = new THREE.BoxGeometry(w, h, d);
  if (uvMode === 'world') {
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    const dims: [number, number][] = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) { const i = f * 4 + k; uv.setXY(i, uv.getX(i) * dims[f][0] / uvScale, uv.getY(i) * dims[f][1] / uvScale); }
  }
  geo.translate((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
  return withColor(geo, color);
}
export function withColor(geo: THREE.BufferGeometry, color: number) {
  const n = geo.attributes.position.count, ca = new Float32Array(n * 3), c = new THREE.Color(color);
  for (let i = 0; i < n; i++) c.toArray(ca, i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(ca, 3)); return geo;
}

/** Collects geometries per material and merges them into one mesh each (minimal draw calls). */
export class Batcher {
  private bins = new Map<THREE.Material, THREE.BufferGeometry[]>();
  add(mat: THREE.Material, geo: THREE.BufferGeometry) {
    if (!geo.attributes.color) withColor(geo, 0xffffff);
    if (geo.index) geo = geo.toNonIndexed();
    if (!this.bins.has(mat)) this.bins.set(mat, []); this.bins.get(mat)!.push(geo);
  }
  flush(parent: THREE.Object3D, shadows = true) {
    for (const [mat, geos] of this.bins) {
      // keep only attributes common to all (position, normal, uv, color)
      for (const g of geos) for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k);
      const merged = mergeGeometries(geos); geos.forEach((g) => g.dispose());
      if (!merged) continue;
      const m = new THREE.Mesh(merged, mat); m.castShadow = shadows; m.receiveShadow = true; parent.add(m);
    }
    this.bins.clear();
  }
}

/** InstancedMesh helper for repeated props (trees, rocks, barrels...). */
export function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], shadows = true) {
  const im = new THREE.InstancedMesh(geo, mat, mats.length);
  mats.forEach((m, i) => im.setMatrixAt(i, m)); im.instanceMatrix.needsUpdate = true; im.castShadow = shadows; im.receiveShadow = true; im.computeBoundingSphere();
  return im;
}
export function trs(x: number, y: number, z: number, ry = 0, sx = 1, sy = sx, sz = sx) {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(sx, sy, sz));
}

/** Draws all non-custom collision boxes with materials chosen per box.mat. */
export function drawBoxes(def: MapDef, parent: THREE.Object3D, pick: (b: Box) => { mat: THREE.Material; uv: number; color?: number; uvMode?: 'world' | 'face' } | null) {
  const bat = new Batcher();
  for (const b of def.boxes) { if (b.custom) continue; const p = pick(b); if (!p) continue; bat.add(p.mat, boxGeo(b, p.uv, b.color ?? p.color ?? 0xffffff, p.uvMode)); }
  bat.flush(parent);
}

// ---------------------------------------------------------------- environment
export function skyDome(theme: MapTheme) {
  const sun = new THREE.Vector3(...theme.sunDir).normalize();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { sun: { value: sun }, top: { value: new THREE.Color(theme.skyTop) }, hor: { value: new THREE.Color(theme.skyHorizon) }, low: { value: new THREE.Color(theme.skyGround) }, sunCol: { value: new THREE.Color(theme.sunColor) } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position.z = gl_Position.w; }',
    fragmentShader: `uniform vec3 sun, top, hor, low, sunCol; varying vec3 vDir;
      void main(){ float h = clamp(vDir.y, -0.2, 1.0);
        vec3 c = h > 0.0 ? mix(hor, top, pow(h, 0.55)) : mix(hor, low, -h*5.0);
        float s = max(dot(normalize(vDir), sun), 0.0);
        c += sunCol * (pow(s, 900.0) * 4.0 + pow(s, 10.0) * 0.28);
        gl_FragColor = vec4(c, 1.0); }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(400, 24, 12), mat); m.frustumCulled = false; m.renderOrder = -1; return m;
}

/** Applies a map theme: sky, fog, hemisphere + shadowed sun. Returns the sun light. */
export function applyTheme(scene: THREE.Scene, group: THREE.Group, def: MapDef, ctx: KitCtx) {
  const t = def.theme;
  scene.fog = new THREE.Fog(t.fog, t.fogNear, t.fogFar);
  group.add(skyDome(t));
  group.add(new THREE.HemisphereLight(t.hemiSky, t.hemiGround, t.hemiIntensity));
  const sun = new THREE.DirectionalLight(t.sunColor, t.sunIntensity);
  const dir = new THREE.Vector3(...t.sunDir).normalize();
  sun.position.copy(dir).multiplyScalar(def.half * 2.2); sun.castShadow = true;
  const sc = sun.shadow.camera, e = def.half + 8; sc.left = sc.bottom = -e; sc.right = sc.top = e; sc.near = 5; sc.far = def.half * 5;
  const size = ctx.quality === 'low' ? 1024 : ctx.quality === 'medium' ? 2048 : 4096;
  sun.shadow.mapSize.set(size, size); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.035;
  group.add(sun, sun.target);
  ctx.renderer.toneMappingExposure = t.exposure;
  return sun;
}

/** Large ground plane with a tiling PBR set (extends beyond the playable area). */
export function groundPlane(ctx: KitCtx, set: PBRSet, tile: number, size = 260, color = 0xffffff) {
  for (const t of [set.map, set.normalMap, set.roughnessMap]) t?.repeat.set(size / tile, size / tile);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), material(ctx, set, { color, roughness: 0.95 }));
  m.rotation.x = -Math.PI / 2; m.receiveShadow = true; return m;
}

/** Frees every geometry, material and texture under an object. */
export function disposeDeep(root: THREE.Object3D) {
  const texs = new Set<THREE.Texture>();
  root.traverse((o: any) => {
    o.geometry?.dispose?.();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) { for (const k of Object.keys(m)) { const v = (m as any)[k]; if (v && v.isTexture) texs.add(v); } if (m.uniforms) for (const u of Object.values<any>(m.uniforms)) if (u?.value?.isTexture) texs.add(u.value); m.dispose(); }
    if (o.isLight && o.shadow?.map) { o.shadow.map.dispose(); o.shadow.map = null; }
    if (o.isInstancedMesh) o.dispose?.();
  });
  texs.forEach((t) => t.dispose());
  root.removeFromParent();
}
