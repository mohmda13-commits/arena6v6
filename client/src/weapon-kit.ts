// Shared art kit for weapons, hands and soldiers.
// Everything is drawn with ONE "palette" material per outfit: each part's colour, roughness, metalness and
// emissive come from a PAL_N x 1 palette texture looked up through `uv1.x`, while `uv` carries a box-projected
// tiling detail normal map. That lets every static part of a weapon (or a whole soldier) merge into a single
// geometry = a single draw call, without losing material variety.
// Wood slots also get a procedural grain in the shader: the palette's ORM red channel is the grain mask, `uv1.y`
// carries the growth-layer coordinate and `uv.x` runs along the length of the piece (see Geo.add, GRAIN_GLSL).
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
  wood: 32, woodDark: 33, walnut: 34, blued: 35, stamped: 36, bore: 37, bakelite: 38,
} as const;
const PAL_N = 48; // texture width (room to grow); slots past ENTRIES.length are unused
/** Slots that get the procedural wood grain (value = grain strength 0..1). */
const GRAIN: Partial<Record<number, number>> = { [PAL.wood]: 1, [PAL.woodDark]: 0.9, [PAL.walnut]: 1 };
// [base colour, (unused legacy colour), roughness, metalness, emissive?] — outfit colours override some slots
type Entry = [number, number, number, number, number?];
const ENTRIES: Entry[] = [
  [0x6c7196, 0x6c7196, 0.34, 0.4], // gunmetal (darker lavender steel: collars, rings, mounts)
  [0xc3c6e0, 0xc3c6e0, 0.24, 0.4], // steel (bright highlight steel: triggers, handles, bolts)
  [0x2e3036, 0x2e3036, 0.55, 0.0], // poly (charcoal grips)
  [0x44474f, 0x44474f, 0.55, 0.0], // polyGray
  [0x9f8762, 0x9f8762, 0.74, 0.0], // tan
  [0x6c5a40, 0x6c5a40, 0.78, 0.0], // tanDark
  [0x25272c, 0x25272c, 0.8, 0.0], // rubber (charcoal pads)
  [0xe8b04e, 0xe8b04e, 0.28, 0.6], // brass
  [0xa3261d, 0xa3261d, 0.5, 0.0], // shotgun hull
  [0x1f3d6e, 0x1f3d6e, 0.08, 0.3], // dark blue lens (opaque, 3rd person)
  [0xff2a14, 0xff2a14, 0.4, 0.0, 0xff2a14], // red dot
  [0x7dff5a, 0x7dff5a, 0.4, 0.0, 0x6dff4a], // tritium / fibre optic
  [0x4fd8ff, 0x4fd8ff, 0.4, 0.05], // team accent (bright trims)
  [0x8fe8ff, 0x8fe8ff, 0.3, 0.0, 1], // team glow (emissive = colour)
  [0x2c2f36, 0x2c2f36, 0.72, 0.0], // glove (charcoal)
  [0x474c56, 0x474c56, 0.58, 0.0], // glove knuckle pad / cuff (light charcoal)
  [0x3f5fd8, 0x3f5fd8, 0.8, 0.0], // sleeve (team colour, bright)
  [0x2c44a8, 0x2c44a8, 0.8, 0.0], // sleeve dark (team cuff / bracer)
  [0xe0a27c, 0xe0a27c, 0.62, 0.0], // skin
  [0x27306a, 0x27306a, 0.84, 0.0], // trousers (dark team shade)
  [0x3f5fd8, 0x3f5fd8, 0.48, 0.04], // armour (team colour)
  [0x30333a, 0x30333a, 0.8, 0.0], // undersuit / pouches (charcoal)
  [0x4a6ce6, 0x4a6ce6, 0.4, 0.05], // helmet + pauldrons (team colour, lighter)
  [0x2b2e34, 0x2b2e34, 0.7, 0.0], // boots (charcoal)
  [0xd4d8e0, 0xd4d8e0, 0.6, 0.0], // pads / collar (light neutral)
  [0xcfd5e2, 0xcfd5e2, 0.62, 0.0], // back pack (light neutral)
  [0x1f2126, 0x1f2126, 0.75, 0.0], // straps / belt (dark charcoal)
  [0xa6aacb, 0xa6aacb, 0.3, 0.4], // worn steel
  [0x172033, 0x172033, 0.14, 0.0], // visor (glossy dark glass)
  [0x5d6185, 0x5d6185, 0.36, 0.38], // anodized (second metal shade)
  [0x8a909c, 0x8a909c, 0.7, 0.0], // olive (now a mid neutral grey)
  [0xeef0f3, 0xeef0f3, 0.55, 0.0], // white (light neutral trims, soles)
  [0xc56a2c, 0xc56a2c, 0.42, 0.0], // wood: saturated orange furniture (painted grain in the shader)
  [0x9a4c1c, 0x9a4c1c, 0.46, 0.0], // dark wood
  [0xbf6228, 0xbf6228, 0.42, 0.0], // walnut slot: deeper orange (sniper stock)
  [0x8e93b5, 0x8e93b5, 0.3, 0.35], // blued slot: main light lavender steel
  [0x9ea3c4, 0x9ea3c4, 0.34, 0.32], // stamped slot: lighter steel panels / covers
  [0x15161c, 0x15161c, 0.8, 0.0], // bore / ports / slots (near black)
  [0x34363d, 0x34363d, 0.5, 0.0], // bakelite slot: charcoal pistol grips
];

/**
 * Player outfits (team colours are picked by relation: 4 = ally blue, 3 = enemy red). Per outfit: palette slot -> colour.
 * Stylized: one bright, saturated team colour on the armour, helmet and sleeves, a dark shade of it on the trousers, a
 * light neutral pack, and an accent / glow that stays readable against the team colour.
 */
const fit = (team: number, light: number, dark: number, pants: number, accent: number, glow: number, pack = 0xd2d6de): Partial<Record<number, number>> =>
  ({ [PAL.vest]: team, [PAL.sleeve]: team, [PAL.helmet]: light, [PAL.sleeveDark]: dark, [PAL.pants]: pants, [PAL.accent]: accent, [PAL.glow]: glow, [PAL.pack]: pack });
const OUTFIT: Partial<Record<number, number>>[] = [
  fit(0xe6842c, 0xf0963c, 0xb5611c, 0x5a3a24, 0xffd84a, 0xffe39a, 0xdcd5ca), // 0 orange
  fit(0x1fa6b4, 0x2cb8c6, 0x167a86, 0x1f4a52, 0x9cf7ff, 0xb8fbff, 0xcfd9dc), // 1 teal
  fit(0x48ad4c, 0x58bf5c, 0x34823a, 0x284a2c, 0xd6ff5a, 0xe6ff9a, 0xd2dacd), // 2 green
  fit(0xd8453f, 0xe4564e, 0xa8302c, 0x5e2424, 0xffb43a, 0xffcf7a, 0xddd5d1), // 3 red (enemies)
  fit(0x3f5fd8, 0x4a6ce6, 0x2c44a8, 0x27306a, 0x4fd8ff, 0x8fe8ff, 0xcfd5e2), // 4 blue (allies)
  fit(0x8a4fd8, 0x9a60e6, 0x6538a8, 0x38245e, 0xff7ad8, 0xffb0ec, 0xd7d1e1), // 5 purple
  fit(0xdfe4ea, 0xeef1f4, 0xa9b2be, 0x4a5462, 0x2fd0b0, 0x8ff7e0, 0x8a94a2), // 6 arctic white
  fit(0xe8b828, 0xf2c63a, 0xb88a18, 0x4c3e22, 0xff6a3a, 0xffb08a, 0xd9d4c8), // 7 yellow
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
    orm.set([Math.round((GRAIN[i] ?? 0) * 255), Math.round(e[2] * 255), Math.round(e[3] * 255), 255], i * 4); // r = wood grain mask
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
  const m = new THREE.MeshStandardMaterial({
    color: 0xffffff, map: p.map, roughnessMap: p.orm, metalnessMap: p.orm, roughness: 1, metalness: 1,
    emissive: 0xffffff, emissiveMap: p.emi, emissiveIntensity: opts.emissive ?? 2.2,
    normalMap: detailNormal(opts.cloth ? 'cloth' : 'hard'), normalScale: new THREE.Vector2(opts.normalScale ?? 0.35, opts.normalScale ?? 0.35),
    envMapIntensity: opts.envIntensity ?? 1,
  });
  m.onBeforeCompile = woodGrain;
  return m;
}

// Procedural wood grain (fragment only, no extra texture), stylized "painted" look: a few long, bold dark streaks
// along the piece that swell and pinch (flame figure), warped by value noise; they fade out with fwidth() before
// they would alias (distant third-person guns).
const GRAIN_GLSL = /* glsl */ `
float wgH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float wgN(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wgH(i), wgH(i + vec2(1.0, 0.0)), f.x), mix(wgH(i + vec2(0.0, 1.0)), wgH(i + vec2(1.0, 1.0)), f.x), f.y);
}`;
const GRAIN_APPLY = /* glsl */ `
float wgNS = 1.0; // detail normal strength (painted wood is smooth)
#if defined( USE_MAP ) && defined( USE_ROUGHNESSMAP ) && defined( USE_NORMALMAP )
{
  float wk = texture2D( roughnessMap, vRoughnessMapUv ).r;
  if ( wk > 0.01 ) {
    float L = vMapUv.y, A = vNormalMapUv.x; // L: across the growth layers, A: along the piece (both 14 units / m)
    float n1 = wgN( vec2( A * 0.35, L * 0.5 ) ), n2 = wgN( vec2( A * 1.1, L * 1.4 + 3.0 ) );
    float s = L * 2.4 + n1 * 2.2 + n2 * 0.5; // ~3 cm per streak, gently waving along the piece
    float id = floor( s ), t = fract( s );
    float wv = wgN( vec2( A * 1.3 + id * 7.31, id * 3.17 ) );
    float hw = 0.02 + 0.36 * wv * wv; // streak half width: swells and pinches out along the piece
    float fw = fwidth( s ), e = clamp( fw * 0.75, 0.02, 0.5 );
    float streak = ( 1.0 - smoothstep( hw - e, hw + e, abs( t - 0.5 ) ) ) * ( 1.0 - smoothstep( 0.3, 0.7, fw ) );
    float broad = wgN( vec2( A * 0.25, L * 0.6 + 7.0 ) );
    vec3 wc = diffuseColor.rgb * ( 0.9 + 0.2 * broad );
    wc = mix( wc, diffuseColor.rgb * vec3( 0.46, 0.38, 0.26 ), streak * ( 0.8 + 0.2 * n2 ) ); // dark streak ~ #8a4418 on #c56a2c
    diffuseColor.rgb = mix( diffuseColor.rgb, wc, wk );
    wgNS = 1.0 - 0.9 * wk;
  }
}
#endif`;
function woodGrain(sh: { fragmentShader: string }) {
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', '#include <common>\n' + GRAIN_GLSL)
    .replace('#include <map_fragment>', '#include <map_fragment>\n' + GRAIN_APPLY)
    .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('mapN.xy *= normalScale;', 'mapN.xy *= normalScale * wgNS;'));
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
    // box projection chosen per triangle (no stretched seams on smooth-shaded parts); wood keeps u along the
    // barrel axis on every face and stores its growth-layer coordinate in uv1.y (slightly tilted layers, per-part offset)
    const wood = GRAIN[pal] !== undefined, off = wood ? (this.parts.length * 0.618) % 1 * 9 : 0;
    for (let t = 0; t + 2 < n; t += 3) {
      const fx = Math.abs(nor.getX(t) + nor.getX(t + 1) + nor.getX(t + 2)), fy = Math.abs(nor.getY(t) + nor.getY(t + 1) + nor.getY(t + 2)), fz = Math.abs(nor.getZ(t) + nor.getZ(t + 1) + nor.getZ(t + 2));
      for (let i = t; i < t + 3; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        if (fx >= fy && fx >= fz) { uv[i * 2] = z * k; uv[i * 2 + 1] = y * k; } else if (fy >= fz) { uv[i * 2] = wood ? z * k : x * k; uv[i * 2 + 1] = wood ? x * k : z * k; } else { uv[i * 2] = x * k; uv[i * 2 + 1] = y * k; }
        uv1[i * 2] = u1; uv1[i * 2 + 1] = wood ? (y * 0.93 + x * 0.37) * k + off : 0.5;
      }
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

/**
 * Creased normals (in place, non-indexed geometry): smooth across edges flatter than `angle`, hard elsewhere, so
 * multi-step bevels and gently curved profiles shade round while real corners stay crisp. Area weighted.
 */
export function crease(g: THREE.BufferGeometry, angle = 0.9) {
  const pos = g.attributes.position.array as ArrayLike<number>, nv = pos.length / 3, nf = nv / 3, fn = new Float64Array(nf * 3), cd = Math.cos(angle);
  for (let f = 0; f < nf; f++) {
    const o = f * 9, ux = pos[o + 3] - pos[o], uy = pos[o + 4] - pos[o + 1], uz = pos[o + 5] - pos[o + 2], vx = pos[o + 6] - pos[o], vy = pos[o + 7] - pos[o + 1], vz = pos[o + 8] - pos[o + 2];
    fn[f * 3] = uy * vz - uz * vy; fn[f * 3 + 1] = uz * vx - ux * vz; fn[f * 3 + 2] = ux * vy - uy * vx;
  }
  const unit = (f: number) => { const l = Math.hypot(fn[f * 3], fn[f * 3 + 1], fn[f * 3 + 2]) || 1; return [fn[f * 3] / l, fn[f * 3 + 1] / l, fn[f * 3 + 2] / l]; };
  const un = Array.from({ length: nf }, (_, f) => unit(f));
  const buckets = new Map<string, number[]>();
  for (let i = 0; i < nv; i++) {
    const k = `${Math.round(pos[i * 3] * 2e5)},${Math.round(pos[i * 3 + 1] * 2e5)},${Math.round(pos[i * 3 + 2] * 2e5)}`;
    let b = buckets.get(k); if (!b) buckets.set(k, (b = [])); b.push(i);
  }
  const out = new Float32Array(nv * 3);
  for (const b of buckets.values()) for (const i of b) {
    const f = (i / 3) | 0, a = un[f]; let x = 0, y = 0, z = 0;
    for (const j of b) { const fj = (j / 3) | 0, c = un[fj]; if (a[0] * c[0] + a[1] * c[1] + a[2] * c[2] >= cd) { x += fn[fj * 3]; y += fn[fj * 3 + 1]; z += fn[fj * 3 + 2]; } }
    const l = Math.hypot(x, y, z) || 1; out[i * 3] = x / l; out[i * 3 + 1] = y / l; out[i * 3 + 2] = z / l;
  }
  g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
  return g;
}

// ------------------------------------------------------------------ shape helpers (gun space: x right, y up, barrel toward -Z)
export type P2 = [number, number][];
const shape = (pts: P2) => new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
const path = (pts: P2) => new THREE.Path(pts.map(([x, y]) => new THREE.Vector2(x, y)));

/** Side profile (f = forward distance, y = up) extruded across X with a true-size bevel (`seg` bevel segments). */
export function side(pts: P2, width: number, bevel = 0.004, holes?: P2[], seg = 2) {
  const sh = shape(pts); if (holes) for (const h of holes) sh.holes.push(path(h));
  const b = Math.min(bevel, width * 0.3), depth = Math.max(0.0005, width - 2 * b);
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: b > 0, bevelThickness: b, bevelSize: holes ? b * 0.5 : b, bevelOffset: holes ? 0 : -b, bevelSegments: seg, curveSegments: 6 });
  g.translate(0, 0, -width / 2 + b); g.rotateY(Math.PI / 2);
  return crease(g);
}
/** Cross-section (x, y) extruded along the barrel axis from forward distance f0 to f0+len. */
export function sect(pts: P2, len: number, f0: number, bevel = 0.003, holes?: P2[]) {
  const sh = shape(pts); if (holes) for (const h of holes) sh.holes.push(path(h));
  const b = Math.min(bevel, len * 0.3), depth = Math.max(0.0005, len - 2 * b);
  // (negative bevelOffset breaks hole triangulation, so shapes with holes grow by the bevel instead)
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: b > 0, bevelThickness: b, bevelSize: holes ? b * 0.5 : b, bevelOffset: holes ? 0 : -b, bevelSegments: 1, curveSegments: 10 });
  g.translate(0, 0, -(f0 + len) + b);
  return crease(g);
}
/** Rounded rectangle / octagon cross-section points centred on (cx, cy). */
export function rrect(w: number, h: number, c: number, cx = 0, cy = 0): P2 {
  const x = w / 2, y = h / 2;
  return [[cx - x + c, cy - y], [cx + x - c, cy - y], [cx + x, cy - y + c], [cx + x, cy + y - c], [cx + x - c, cy + y], [cx - x + c, cy + y], [cx - x, cy + y - c], [cx - x, cy - y + c]];
}
/**
 * Rounded-rectangle section (CCW), `seg` points per corner: bottom width w / corner radius rb, top width wt / radius rt.
 * Same `seg` => same point count, so sections can be lofted into each other.
 */
export function rsect(w: number, h: number, rb: number, rt: number, cx = 0, cy = 0, seg = 3, wt = w): P2 {
  const o: P2 = [], y0 = cy - h / 2, y1 = cy + h / 2;
  const corner = (ox: number, oy: number, r: number, a0: number) => {
    for (let i = 0; i < seg; i++) { const a = a0 + (i / (seg - 1)) * Math.PI / 2; o.push([ox + Math.cos(a) * r, oy + Math.sin(a) * r]); }
  };
  corner(cx + w / 2 - rb, y0 + rb, rb, -Math.PI / 2);
  corner(cx + wt / 2 - rt, y1 - rt, rt, 0);
  corner(cx - wt / 2 + rt, y1 - rt, rt, Math.PI / 2);
  corner(cx - w / 2 + rb, y0 + rb, rb, Math.PI);
  return o;
}
/** Scale a section about (cx, cy). */
export function scaleSect(pts: P2, sx: number, sy = sx, cx = 0, cy = 0): P2 { return pts.map(([x, y]) => [cx + (x - cx) * sx, cy + (y - cy) * sy]); }
/**
 * Loft (skin) through cross-sections [forward distance, CCW (x, y) points], all with the same point count, in
 * increasing forward order. Smooth-shaded sides (rounded wood, tubes), flat caps at both ends (`caps` = false: open).
 */
export function loft(secs: [number, P2][], caps = true) {
  const N = secs[0][1].length, S = secs.length, pos = new Float32Array(S * N * 3), idx: number[] = [];
  let o = 0;
  for (const [f, pts] of secs) for (const [x, y] of pts) { pos[o++] = x; pos[o++] = y; pos[o++] = -f; }
  for (let s = 0; s < S - 1; s++) for (let i = 0; i < N; i++) {
    const a = s * N + i, b = s * N + ((i + 1) % N), c = a + N, d = b + N;
    idx.push(a, c, b, b, c, d);
  }
  const sides = new THREE.BufferGeometry();
  sides.setAttribute('position', new THREE.BufferAttribute(pos, 3)); sides.setIndex(idx); sides.computeVertexNormals();
  const parts = [sides.toNonIndexed()]; sides.dispose();
  if (caps) for (const [si, dir] of [[0, 1], [S - 1, -1]] as const) {
    const [f, pts] = secs[si], v2 = pts.map(([x, y]) => new THREE.Vector2(x, y));
    const tris = THREE.ShapeUtils.triangulateShape(v2, []), cp: number[] = [], cn: number[] = [];
    for (const t of tris) {
      const [p, q, r] = t.map((i) => pts[i]);
      const area = (q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1]);
      const tri = area * dir > 0 ? [p, q, r] : [p, r, q];
      for (const [x, y] of tri) { cp.push(x, y, -f); cn.push(0, 0, dir); }
    }
    const cg = new THREE.BufferGeometry();
    cg.setAttribute('position', new THREE.Float32BufferAttribute(cp, 3)); cg.setAttribute('normal', new THREE.Float32BufferAttribute(cn, 3));
    parts.push(cg);
  }
  const g = parts.length > 1 ? mergeGeometries(parts, false)! : parts[0];
  if (g !== parts[0]) for (const p of parts) p.dispose();
  return g;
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
