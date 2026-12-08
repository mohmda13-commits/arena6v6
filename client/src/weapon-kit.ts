// Shared art kit for weapons, hands and soldiers.
// Everything is drawn with ONE "palette" material per outfit: each part's colour, roughness, metalness and
// emissive come from a 32x1 palette texture looked up through the `uv1` attribute, while `uv` carries a
// box-projected tiling detail normal map. That lets every static part of a weapon (or a whole soldier)
// merge into a single geometry = a single draw call, without losing material variety.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

// ------------------------------------------------------------------ palette
/** Palette slots. Values are indices into the palette texture. */
export const PAL = {
  gunmetal: 0, steel: 1, poly: 2, polyGray: 3, tan: 4, tanDark: 5, rubber: 6, brass: 7, hull: 8, lens: 9,
  dotRed: 10, dotGreen: 11, accent: 12, glow: 13, glove: 14, gloveLeather: 15, sleeve: 16, sleeveDark: 17, skin: 18,
  pants: 19, vest: 20, webbing: 21, helmet: 22, boots: 23, pads: 24, pack: 25, strap: 26, steelWorn: 27, mask: 28,
  anodized: 29, olive: 30, white: 31,
} as const;
const PAL_N = 32;
// [base colour, (unused legacy colour), roughness, metalness, emissive?] — outfit colours override some slots
type Entry = [number, number, number, number, number?];
const ENTRIES: Entry[] = [
  [0x3a3f46, 0x3a3f46, 0.42, 0.65], // gunmetal
  [0x5b6067, 0x5b6067, 0.28, 0.9], // steel
  [0x232528, 0x232528, 0.7, 0.0], // poly
  [0x3d4248, 0x3d4248, 0.66, 0.0], // polyGray
  [0x9f8762, 0x9f8762, 0.74, 0.0], // tan
  [0x6c5a40, 0x6c5a40, 0.78, 0.0], // tanDark
  [0x121314, 0x121314, 0.92, 0.0], // rubber
  [0xc09245, 0xc09245, 0.3, 1.0], // brass
  [0xa3261d, 0xa3261d, 0.5, 0.0], // shotgun hull
  [0x152a36, 0x152a36, 0.08, 0.4], // dark lens (opaque, 3rd person)
  [0xff2a14, 0xff2a14, 0.4, 0.0, 0xff2a14], // red dot
  [0x7dff5a, 0x7dff5a, 0.4, 0.0, 0x6dff4a], // tritium / fibre optic
  [0x2f86ff, 0xff4a30, 0.42, 0.15], // team accent
  [0x8fdcff, 0xffb070, 0.3, 0.0, 1], // team glow (emissive = colour)
  [0x2b2723, 0x2b2723, 0.86, 0.0], // glove fabric
  [0x463b30, 0x463b30, 0.6, 0.0], // glove leather / knuckle pad
  [0x34425a, 0x5e3a32, 0.95, 0.0], // sleeve (team tinted)
  [0x283246, 0x472b25, 0.95, 0.0], // sleeve dark
  [0xb98565, 0xb98565, 0.7, 0.0], // skin
  [0x2b3546, 0x45302a, 0.92, 0.0], // pants
  [0x2d4f80, 0x8a3527, 0.85, 0.0], // vest
  [0x4a4d45, 0x4d4840, 0.92, 0.0], // webbing / pouches
  [0x3b66a8, 0xb0402f, 0.55, 0.05], // helmet
  [0x2a2420, 0x2a2420, 0.8, 0.0], // boots
  [0x1f2125, 0x1f2125, 0.55, 0.0], // knee pads
  [0x3d4038, 0x3f3a33, 0.9, 0.0], // backpack
  [0x18191b, 0x18191b, 0.85, 0.0], // straps
  [0x777d85, 0x777d85, 0.35, 0.9], // worn steel
  [0x232528, 0x232528, 0.92, 0.0], // face mask
  [0x454b53, 0x454b53, 0.4, 0.6], // anodized (second metal shade)
  [0x4b5038, 0x4b5038, 0.85, 0.0], // olive
  [0xd8d8d0, 0xd8d8d0, 0.6, 0.0], // white marking
];

/** Player outfits (team colours are picked by relation). Per outfit: palette slot -> colour. Muted, readable, never neon. */
const OUTFIT: Partial<Record<number, number>>[] = [
  { [PAL.accent]: 0xd08a2a, [PAL.glow]: 0xffb070, [PAL.sleeve]: 0x6e6450, [PAL.sleeveDark]: 0x5a523f, [PAL.pants]: 0x5a5040, [PAL.vest]: 0x8a7552, [PAL.helmet]: 0x9c8a64, [PAL.pack]: 0x6a5e46 }, // desert
  { [PAL.accent]: 0x5fb0ff, [PAL.glow]: 0x8fdcff, [PAL.sleeve]: 0x3d4249, [PAL.sleeveDark]: 0x30353b, [PAL.pants]: 0x30343a, [PAL.vest]: 0x4a4f57, [PAL.helmet]: 0x5a6068, [PAL.pack]: 0x3a3e44 }, // urban
  { [PAL.accent]: 0x9fd04a, [PAL.glow]: 0xc8ff8a, [PAL.sleeve]: 0x3a4632, [PAL.sleeveDark]: 0x2e3828, [PAL.pants]: 0x2f3a2a, [PAL.vest]: 0x3f5236, [PAL.helmet]: 0x4b5e3c, [PAL.pack]: 0x3d4635 }, // forest
  { [PAL.accent]: 0xff5a3a, [PAL.glow]: 0xffb08a, [PAL.sleeve]: 0x4e2c28, [PAL.sleeveDark]: 0x3e2420, [PAL.pants]: 0x3a2622, [PAL.vest]: 0x7a2e26, [PAL.helmet]: 0x8a3a2e, [PAL.pack]: 0x4a3430 }, // crimson
  { [PAL.accent]: 0x3c9dff, [PAL.glow]: 0x8fd0ff, [PAL.sleeve]: 0x2c3a52, [PAL.sleeveDark]: 0x232f44, [PAL.pants]: 0x232c3c, [PAL.vest]: 0x2d4a78, [PAL.helmet]: 0x3b5f9a, [PAL.pack]: 0x2e3848 }, // navy
  { [PAL.accent]: 0xb25cff, [PAL.glow]: 0xd0a0ff, [PAL.sleeve]: 0x222428, [PAL.sleeveDark]: 0x1b1d20, [PAL.pants]: 0x1c1e21, [PAL.vest]: 0x26282c, [PAL.helmet]: 0x2e3136, [PAL.pack]: 0x26282b }, // black ops
  { [PAL.accent]: 0x2fbfa0, [PAL.glow]: 0x8ff0dc, [PAL.sleeve]: 0x8f8672, [PAL.sleeveDark]: 0x77705f, [PAL.pants]: 0x6e6656, [PAL.vest]: 0xb8ad94, [PAL.helmet]: 0xcfc6b0, [PAL.pack]: 0x8a8270 }, // sand white
  { [PAL.accent]: 0xffd04a, [PAL.glow]: 0xffe7a0, [PAL.sleeve]: 0x5e4630, [PAL.sleeveDark]: 0x4c3826, [PAL.pants]: 0x48382a, [PAL.vest]: 0x8a5a2a, [PAL.helmet]: 0x9a6a36, [PAL.pack]: 0x5a4632 }, // rust
];
export const OUTFIT_COUNT = OUTFIT.length;

const palCache: { map: THREE.DataTexture; orm: THREE.DataTexture; emi: THREE.DataTexture }[] = [];
/** Cached palette textures for an outfit 0..OUTFIT_COUNT-1 (shared; never dispose). */
export function paletteTextures(outfit: number) {
  outfit = ((outfit | 0) % OUTFIT_COUNT + OUTFIT_COUNT) % OUTFIT_COUNT;
  if (palCache[outfit]) return palCache[outfit];
  const col = new Uint8Array(PAL_N * 4), orm = new Uint8Array(PAL_N * 4), emi = new Uint8Array(PAL_N * 4);
  ENTRIES.forEach((e, i) => {
    const c = OUTFIT[outfit][i] ?? e[0];
    col.set([(c >> 16) & 255, (c >> 8) & 255, c & 255, 255], i * 4);
    orm.set([255, Math.round(e[2] * 255), Math.round(e[3] * 255), 255], i * 4);
    const em = e[4] === undefined ? 0 : e[4] === 1 ? c : e[4];
    emi.set([(em >> 16) & 255, (em >> 8) & 255, em & 255, 255], i * 4);
  });
  const mk = (d: Uint8Array, srgb: boolean) => {
    const t = new THREE.DataTexture(d, PAL_N, 1, THREE.RGBAFormat);
    t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; t.channel = 1;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t;
  };
  return (palCache[outfit] = { map: mk(col, true), orm: mk(orm, false), emi: mk(emi, true) });
}

// ------------------------------------------------------------------ detail textures
function rng(seed: number) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function normalFrom(src: HTMLCanvasElement, strength: number) {
  const s = src.width, d = src.getContext('2d')!.getImageData(0, 0, s, s).data;
  const c = document.createElement('canvas'); c.width = c.height = s;
  const g = c.getContext('2d')!, out = g.createImageData(s, s), o = out.data;
  const L = (x: number, y: number) => { x = (x + s) % s; y = (y + s) % s; return d[(y * s + x) * 4] / 255; };
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const dx = (L(x + 1, y - 1) + 2 * L(x + 1, y) + L(x + 1, y + 1)) - (L(x - 1, y - 1) + 2 * L(x - 1, y) + L(x - 1, y + 1));
    const dy = (L(x - 1, y + 1) + 2 * L(x, y + 1) + L(x + 1, y + 1)) - (L(x - 1, y - 1) + 2 * L(x, y - 1) + L(x + 1, y - 1));
    let nx = -dx * strength, ny = -dy * strength, nz = 1; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const i = (y * s + x) * 4; o[i] = (nx * 0.5 + 0.5) * 255; o[i + 1] = (ny * 0.5 + 0.5) * 255; o[i + 2] = (nz * 0.5 + 0.5) * 255; o[i + 3] = 255;
  }
  g.putImageData(out, 0, 0); return c;
}
const detailCache = new Map<string, THREE.Texture>();
/** Tiling detail normal map: 'hard' = stippled polymer / brushed metal, 'cloth' = woven fabric. Cached, shared. */
export function detailNormal(kind: 'hard' | 'cloth') {
  let t = detailCache.get(kind); if (t) return t;
  const S = 128, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d')!, r = rng(kind === 'hard' ? 11 : 23);
  g.fillStyle = '#808080'; g.fillRect(0, 0, S, S);
  if (kind === 'hard') {
    for (let i = 0; i < 2600; i++) { const v = r() < 0.5 ? 90 : 170; g.fillStyle = `rgba(${v},${v},${v},${r() * 0.3})`; g.fillRect(r() * S, r() * S, 1 + r() * 1.5, 1 + r() * 1.5); }
    g.lineWidth = 0.6;
    for (let i = 0; i < 26; i++) { // fine scratches
      const x = r() * S, y = r() * S, a = r() * 6.28, l = 4 + r() * 18; g.strokeStyle = `rgba(${r() < 0.5 ? 40 : 220},${r() < 0.5 ? 40 : 220},128,0.5)`;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
  } else {
    for (let y = 0; y < S; y += 4) for (let x = 0; x < S; x += 4) {
      const v = ((x + y) >> 2) % 2 ? 150 : 100; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(x, y, 4, 2);
      g.fillStyle = `rgb(${250 - v},${250 - v},${250 - v})`; g.fillRect(x, y + 2, 4, 2);
    }
    for (let i = 0; i < 1500; i++) { const v = r() < 0.5 ? 40 : 220; g.fillStyle = `rgba(${v},${v},${v},${r() * 0.25})`; g.fillRect(r() * S, r() * S, 2, 2); }
  }
  t = new THREE.CanvasTexture(normalFrom(c, kind === 'hard' ? 0.9 : 2.0));
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.channel = 0;
  detailCache.set(kind, t); return t;
}

/**
 * A new palette material (cheap: textures are cached and shared, so disposing the material is enough).
 * `cloth` switches to the fabric detail normal map (characters).
 */
export function paletteMaterial(outfit: number, opts: { cloth?: boolean; normalScale?: number; envIntensity?: number; emissive?: number } = {}) {
  const p = paletteTextures(outfit);
  return new THREE.MeshStandardMaterial({
    color: 0xffffff, map: p.map, roughnessMap: p.orm, metalnessMap: p.orm, roughness: 1, metalness: 1,
    emissive: 0xffffff, emissiveMap: p.emi, emissiveIntensity: opts.emissive ?? 2.2,
    normalMap: detailNormal(opts.cloth ? 'cloth' : 'hard'), normalScale: new THREE.Vector2(opts.normalScale ?? 0.35, opts.normalScale ?? 0.35),
    envMapIntensity: opts.envIntensity ?? 1,
  });
}

/** Studio-like equirect environment (bright softboxes for metal highlights). Cached, shared. */
let envTex: THREE.Texture | null = null;
export function studioEnv() {
  if (envTex) return envTex;
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const g = c.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, 0, 128);
  gr.addColorStop(0, '#c9d6e6'); gr.addColorStop(0.45, '#8d9aab'); gr.addColorStop(0.52, '#5d564c'); gr.addColorStop(1, '#2a2621');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 128);
  g.fillStyle = '#ffffff'; g.fillRect(40, 18, 46, 20); g.fillRect(150, 10, 70, 14);
  g.fillStyle = '#ffe9cc'; g.fillRect(200, 40, 30, 18);
  g.fillStyle = '#9fc6ff'; g.fillRect(100, 44, 30, 10);
  envTex = new THREE.CanvasTexture(c); envTex.mapping = THREE.EquirectangularReflectionMapping; envTex.colorSpace = THREE.SRGBColorSpace;
  return envTex;
}

// ------------------------------------------------------------------ geometry builder
const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3();
/** Matrix shorthand: translate + XYZ rotation (+ uniform/vec scale). Returns a shared scratch matrix: use immediately. */
export function at(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  return _m.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz));
}

/** Collects parts (each tagged with a palette slot and optional bone) and merges them into one geometry. */
export class Geo {
  parts: THREE.BufferGeometry[] = [];
  constructor(public uvScale = 14) {}
  get empty() { return this.parts.length === 0; }
  add(src: THREE.BufferGeometry, pal: number, m?: THREE.Matrix4, bone = -1) {
    const g = src.index ? src.toNonIndexed() : src;
    if (g !== src) src.dispose();
    if (m) g.applyMatrix4(m);
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    g.clearGroups();
    const pos = g.attributes.position as THREE.BufferAttribute, nor = g.attributes.normal as THREE.BufferAttribute, n = pos.count;
    const uv = new Float32Array(n * 2), uv1 = new Float32Array(n * 2), u1 = (pal + 0.5) / PAL_N, k = this.uvScale;
    for (let i = 0; i < n; i++) {
      const ax = Math.abs(nor.getX(i)), ay = Math.abs(nor.getY(i)), az = Math.abs(nor.getZ(i));
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      if (ax >= ay && ax >= az) { uv[i * 2] = z * k; uv[i * 2 + 1] = y * k; } else if (ay >= az) { uv[i * 2] = x * k; uv[i * 2 + 1] = z * k; } else { uv[i * 2] = x * k; uv[i * 2 + 1] = y * k; }
      uv1[i * 2] = u1; uv1[i * 2 + 1] = 0.5;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
    if (bone >= 0) {
      const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) { si[i * 4] = bone; sw[i * 4] = 1; }
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    }
    this.parts.push(g); return this;
  }
  /** Append another builder's parts (optionally transformed, optionally reassigning bone). */
  addGeo(o: Geo, m?: THREE.Matrix4, bone = -1) {
    for (const p of o.parts) {
      const g = p.clone(); if (m) g.applyMatrix4(m);
      if (bone >= 0) {
        const n = g.attributes.position.count, si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
        for (let i = 0; i < n; i++) { si[i * 4] = bone; sw[i * 4] = 1; }
        g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
      }
      this.parts.push(g);
    }
    return this;
  }
  /** Shift every part (used to re-pivot animated parts). */
  translate(x: number, y: number, z: number) { for (const p of this.parts) p.translate(x, y, z); return this; }
  build() {
    const g = this.parts.length ? mergeGeometries(this.parts, false)! : new THREE.BufferGeometry();
    for (const p of this.parts) p.dispose();
    this.parts = [];
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

// ------------------------------------------------------------------ shape helpers (gun space: x right, y up, barrel toward -Z)
export type P2 = [number, number][];
const shape = (pts: P2) => new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
const path = (pts: P2) => new THREE.Path(pts.map(([x, y]) => new THREE.Vector2(x, y)));

/** Side profile (f = forward distance, y = up) extruded across X with a true-size bevel. */
export function side(pts: P2, width: number, bevel = 0.004, holes?: P2[]) {
  const sh = shape(pts); if (holes) for (const h of holes) sh.holes.push(path(h));
  const b = Math.min(bevel, width * 0.3), depth = Math.max(0.0005, width - 2 * b);
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: b > 0, bevelThickness: b, bevelSize: holes ? b * 0.5 : b, bevelOffset: holes ? 0 : -b, bevelSegments: 2, curveSegments: 6 });
  g.translate(0, 0, -width / 2 + b); g.rotateY(Math.PI / 2);
  return g;
}
/** Cross-section (x, y) extruded along the barrel axis from forward distance f0 to f0+len. */
export function sect(pts: P2, len: number, f0: number, bevel = 0.003, holes?: P2[]) {
  const sh = shape(pts); if (holes) for (const h of holes) sh.holes.push(path(h));
  const b = Math.min(bevel, len * 0.3), depth = Math.max(0.0005, len - 2 * b);
  // (negative bevelOffset breaks hole triangulation, so shapes with holes grow by the bevel instead)
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: b > 0, bevelThickness: b, bevelSize: holes ? b * 0.5 : b, bevelOffset: holes ? 0 : -b, bevelSegments: 1, curveSegments: 10 });
  g.translate(0, 0, -(f0 + len) + b);
  return g;
}
/** Rounded rectangle / octagon cross-section points centred on (cx, cy). */
export function rrect(w: number, h: number, c: number, cx = 0, cy = 0): P2 {
  const x = w / 2, y = h / 2;
  return [[cx - x + c, cy - y], [cx + x - c, cy - y], [cx + x, cy - y + c], [cx + x, cy + y - c], [cx + x - c, cy + y], [cx - x + c, cy + y], [cx - x, cy + y - c], [cx - x, cy - y + c]];
}
export function circle(r: number, n = 16, cx = 0, cy = 0): P2 {
  const o: P2 = []; for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; o.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); } return o;
}
/** Cylinder along the barrel axis: radius r at the back (f0), r2 at the front. */
export function cyl(r: number, len: number, f0: number, y = 0, seg = 12, r2 = r, x = 0) {
  const g = new THREE.CylinderGeometry(r, r2, len, seg); g.rotateX(Math.PI / 2); g.translate(x, y, -(f0 + len / 2)); return g;
}
/** Vertical cylinder (turrets, knobs). */
export function vcyl(r: number, h: number, x: number, y: number, f: number, seg = 12) {
  const g = new THREE.CylinderGeometry(r, r, h, seg); g.translate(x, y, -f); return g;
}
/** Lathe profile [radius, forward] revolved around the barrel axis at height y. */
export function lathe(pts: P2, y = 0, seg = 16) {
  const g = new THREE.LatheGeometry(pts.map(([r, f]) => new THREE.Vector2(Math.max(r, 0.0001), f)), seg);
  g.rotateX(-Math.PI / 2); g.translate(0, y, 0); return g;
}
/** Box centred at (x, y, forward f). */
export function box(w: number, h: number, d: number, x: number, y: number, f: number) { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, -f); return g; }
/** Rounded box centred at (x, y, forward f). */
export function rbox(w: number, h: number, d: number, r: number, x: number, y: number, f: number, seg = 2) {
  const g = new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4)); g.translate(x, y, -f); return g;
}
/** Picatinny rail with teeth along the top, from f0 to f0+len at height y. */
export function rail(geo: Geo, len: number, f0: number, y: number, w = 0.021, pal: number = PAL.gunmetal) {
  geo.add(box(w, 0.005, len, 0, y + 0.0025, f0 + len / 2), pal);
  for (let f = f0 + 0.004; f < f0 + len - 0.003; f += 0.01) geo.add(box(w + 0.002, 0.004, 0.0052, 0, y + 0.007, f), pal);
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
/** Tapered cylinder / capsule between two points (limbs, sleeves, straps). */
export function limb(a: THREE.Vector3, b: THREE.Vector3, r1: number, r2: number, seg = 8, capsule = false) {
  _a.subVectors(b, a); const len = _a.length();
  const g = capsule ? new THREE.CapsuleGeometry(Math.max(r1, r2), Math.max(0.001, len), 3, seg) : new THREE.CylinderGeometry(r2, r1, len, seg, 1);
  _q.setFromUnitVectors(_up, _a.normalize()); _b.addVectors(a, b).multiplyScalar(0.5);
  g.applyMatrix4(_m.compose(_b, _q, _s.set(1, 1, 1)));
  return g;
}
export { RoundedBoxGeometry };
