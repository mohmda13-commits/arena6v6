// Original angular stencil-style glyphs for the "ARENA / 6 V 6" wordmark, as polygons (cap height = 1).
// Outer polygons are counter-clockwise (y up); holes may use either winding.
import * as THREE from 'three';

type Pt = [number, number];
export interface Glyph { w: number; outer: Pt[]; holes?: Pt[][] }

export const GLYPHS: Record<string, Glyph> = {
  A: { w: 0.84, outer: [[0, 0], [0.22, 0], [0.275, 0.2], [0.565, 0.2], [0.62, 0], [0.84, 0], [0.55, 1], [0.29, 1]], holes: [[[0.325, 0.36], [0.515, 0.36], [0.42, 0.7]]] },
  R: { w: 0.8, outer: [[0, 0], [0.2, 0], [0.2, 0.38], [0.4, 0.38], [0.58, 0], [0.8, 0], [0.6, 0.42], [0.7, 0.48], [0.76, 0.58], [0.76, 0.86], [0.62, 1], [0, 1]], holes: [[[0.2, 0.55], [0.5, 0.55], [0.56, 0.6], [0.56, 0.78], [0.5, 0.83], [0.2, 0.83]]] },
  E: { w: 0.7, outer: [[0.08, 0], [0.7, 0], [0.7, 0.18], [0.2, 0.18], [0.2, 0.41], [0.6, 0.41], [0.6, 0.59], [0.2, 0.59], [0.2, 0.82], [0.7, 0.82], [0.7, 1], [0, 1], [0, 0.08]] },
  N: { w: 0.8, outer: [[0, 0], [0.2, 0], [0.2, 0.62], [0.6, 0], [0.8, 0], [0.8, 1], [0.6, 1], [0.6, 0.38], [0.2, 1], [0, 1]] },
  L: { w: 0.62, outer: [[0.08, 0], [0.62, 0], [0.62, 0.18], [0.2, 0.18], [0.2, 1], [0, 1], [0, 0.08]] },
  S: { w: 0.72, outer: [[0, 0], [0.58, 0], [0.72, 0.14], [0.72, 0.45], [0.58, 0.59], [0.2, 0.59], [0.2, 0.82], [0.7, 0.82], [0.7, 1], [0.14, 1], [0, 0.86], [0, 0.55], [0.14, 0.41], [0.52, 0.41], [0.52, 0.18], [0, 0.18]] },
  T: { w: 0.72, outer: [[0.26, 0], [0.46, 0], [0.46, 0.82], [0.72, 0.82], [0.72, 0.92], [0.64, 1], [0, 1], [0, 0.82], [0.26, 0.82]] },
  U: { w: 0.76, outer: [[0.14, 0], [0.62, 0], [0.76, 0.14], [0.76, 1], [0.56, 1], [0.56, 0.18], [0.2, 0.18], [0.2, 1], [0, 1], [0, 0.14]] },
  V: { w: 0.8, outer: [[0.29, 0], [0.51, 0], [0.8, 1], [0.6, 1], [0.4, 0.3], [0.2, 1], [0, 1]] },
  I: { w: 0.2, outer: [[0, 0], [0.2, 0], [0.2, 1], [0, 1]] },
  '6': { w: 0.74, outer: [[0.14, 0], [0.6, 0], [0.74, 0.14], [0.74, 0.46], [0.6, 0.6], [0.2, 0.6], [0.2, 0.82], [0.7, 0.82], [0.7, 1], [0.14, 1], [0, 0.86], [0, 0.14]], holes: [[[0.2, 0.17], [0.54, 0.17], [0.54, 0.43], [0.2, 0.43]]] },
  O: { w: 0.78, outer: [[0.14, 0], [0.64, 0], [0.78, 0.14], [0.78, 0.86], [0.64, 1], [0.14, 1], [0, 0.86], [0, 0.14]], holes: [[[0.2, 0.18], [0.58, 0.18], [0.58, 0.82], [0.2, 0.82]]] },
};

/** width of a word space, in cap heights */
export const SPACE_W = 0.34;
const charW = (c: string) => GLYPHS[c]?.w ?? SPACE_W;

/** Letter spacing that makes `chars` exactly `width` wide (used to justify the second logo line). */
export function fitSpacing(chars: string[], width: number) {
  const sum = chars.reduce((a, c) => a + charW(c), 0);
  return chars.length > 1 ? (width - sum) / (chars.length - 1) : 0;
}

function toShape(g: Glyph) {
  const s = new THREE.Shape(g.outer.map(([x, y]) => new THREE.Vector2(x, y)));
  for (const h of g.holes ?? []) s.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))));
  return s;
}

/** Extruded glyph geometry centered on its own width (x), baseline at y=0, front face at z=+depth/2. */
export function glyphGeometry(ch: string, depth = 0.32, bevel = 0.035) {
  const g = GLYPHS[ch];
  const geo = new THREE.ExtrudeGeometry(toShape(g), { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 2, curveSegments: 2 });
  geo.translate(-g.w / 2, 0, -depth / 2);
  geo.computeVertexNormals();
  return { geo, w: g.w };
}

/** Lay out a line of text (spaces allowed): returns the x center of every char (spaces included), plus total width. */
export function layout(chars: string[], spacing = 0.1) {
  const xs: number[] = []; let x = 0;
  for (const c of chars) { const w = charW(c); xs.push(x + w / 2); x += w + spacing; }
  return { xs, width: Math.max(0, x - spacing) };
}

/** Soft round sprite texture for particles/glows. */
export function dotTexture(size = 64) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d')!, r = size / 2;
  const gr = g.createRadialGradient(r, r, 0, r, r, r);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/** Vertical soft beam texture (for light shafts / sweep): bright center column fading to the sides and bottom. */
export function beamTexture(w = 64, h = 256, symmetric = false) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  const gx = g.createLinearGradient(0, 0, w, 0);
  gx.addColorStop(0, 'rgba(255,255,255,0)'); gx.addColorStop(0.5, 'rgba(255,255,255,1)'); gx.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gx; g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'destination-in';
  const gy = g.createLinearGradient(0, 0, 0, h);
  if (symmetric) { gy.addColorStop(0, 'rgba(0,0,0,0)'); gy.addColorStop(0.5, 'rgba(0,0,0,1)'); gy.addColorStop(1, 'rgba(0,0,0,0)'); }
  else { gy.addColorStop(0, 'rgba(0,0,0,0.9)'); gy.addColorStop(0.7, 'rgba(0,0,0,0.35)'); gy.addColorStop(1, 'rgba(0,0,0,0)'); }
  g.fillStyle = gy; g.fillRect(0, 0, w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/** Dispose every geometry/material/texture under an object. */
export function disposeTree(o: THREE.Object3D) {
  o.traverse((n) => {
    const m = n as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (mat) for (const x of Array.isArray(mat) ? mat : [mat]) {
      for (const v of Object.values(x)) if (v && (v as THREE.Texture).isTexture) (v as THREE.Texture).dispose();
      x.dispose();
    }
  });
}

/** Menu-scene render resolution per quality ('auto' should be resolved by the caller; 'ultra' renders like 'high'). */
export function pixelRatioFor(quality: string) {
  const dpr = window.devicePixelRatio || 1;
  return Math.min(dpr, quality === 'low' ? 1 : quality === 'high' || quality === 'ultra' ? 2 : 1.5);
}
