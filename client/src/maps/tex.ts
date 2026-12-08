// Procedural textures for the town: every surface type is one layer of a WebGL2 texture array
// (albedo in RGB, roughness in A) with a matching normal-map array, so all static geometry shares one
// material. Also builds the sign text atlas (inside the array), the RGBA decal atlas and foliage.
// All painters are deterministic (seeded) and tile seamlessly.
import * as THREE from 'three';
import type { MapDef } from '../../../shared/maps/types';
import { canvas, rng, type KitCtx } from './kit';

type G = CanvasRenderingContext2D;
type R = () => number;
export type Painter = (g: G, s: number, r: R, k: PaintKit) => void;

// ------------------------------------------------------------------ layer table
export const L = {
  plaster: 0, plaster2: 1, paint: 2, wallpaper: 3, woodfloor: 4, tile: 5, tile2: 6, carpet: 7, concrete: 8, roof: 9,
  corrugated: 10, planks: 11, crate: 12, container: 13, steel: 14, grating: 15, hay: 16, soil: 17, sandbag: 18, fabric: 19,
  rust: 20, signs: 21, misc: 22, rock: 23, bark: 24, asphalt: 25, sand: 26, gravel: 27, paving: 28, brick: 29,
  ceiling: 30, dirt: 31, stone: 32, palm: 33,
} as const;
export type Layer = (typeof L)[keyof typeof L];
/** meters per texture repeat for world-mapped surfaces */
export const S: Record<number, number> = {
  [L.plaster]: 3, [L.plaster2]: 3, [L.paint]: 2.6, [L.wallpaper]: 1.6, [L.woodfloor]: 2.4, [L.tile]: 2, [L.tile2]: 2, [L.carpet]: 2.5,
  [L.concrete]: 3, [L.roof]: 4, [L.corrugated]: 2, [L.planks]: 2, [L.container]: 2.4, [L.steel]: 1.6, [L.grating]: 1.2, [L.hay]: 1.2,
  [L.soil]: 2, [L.sandbag]: 1, [L.fabric]: 1.2, [L.rust]: 1.6, [L.rock]: 3, [L.bark]: 1.4, [L.asphalt]: 5, [L.sand]: 6, [L.gravel]: 4,
  [L.paving]: 2.4, [L.brick]: 1.6, [L.ceiling]: 3, [L.dirt]: 5, [L.stone]: 2.4, [L.palm]: 1.2, [L.crate]: 1, [L.signs]: 1, [L.misc]: 1,
};

// misc atlas: 4 x 4 cells
export const MISC = { glass: 0, louver: 1, slats: 2, tire: 3, carFront: 4, carRear: 5, clock: 6, vent: 7, doorWood: 8, doorMetal: 9, contDoor: 10, pump: 11, goods: 12, rug: 13, board: 14, rim: 15 } as const;
/** uv rect [u0, v0, u1, v1] of a misc cell (inset to avoid bleeding) */
export function miscUV(i: number, inset = 0.006): [number, number, number, number] {
  const cx = i % 4, cy = Math.floor(i / 4);
  return [cx / 4 + inset, 1 - (cy + 1) / 4 + inset, (cx + 1) / 4 - inset, 1 - cy / 4 - inset];
}
// decal atlas: 4 x 4 cells
export const DEC = { crackA: 0, crackB: 1, oil: 2, sand: 3, blob: 4, blobRect: 5, scorch: 6, streak: 7, graffA: 8, graffB: 9, graffC: 10, poster: 11, holes: 12, litter: 13, line: 14, stencil: 15 } as const;
export function decUV(i: number, inset = 0.004): [number, number, number, number] {
  const cx = i % 4, cy = Math.floor(i / 4);
  return [cx / 4 + inset, 1 - (cy + 1) / 4 + inset, (cx + 1) / 4 - inset, 1 - cy / 4 - inset];
}
/** the painted band of the road-line decal (so a quad's full width is paint) */
export function lineUV(): [number, number, number, number] {
  const [u0, v0, u1, v1] = decUV(DEC.line), dv = v1 - v0;
  return [u0, v0 + dv * 0.31, u1, v0 + dv * 0.69];
}
// foliage atlas: left half palm frond, right top acacia clump, right bottom dry frond / grass
export const FOL = { frond: [0, 0, 0.5, 1], clump: [0.5, 0.5, 1, 1], dry: [0.5, 0, 1, 0.5] } as Record<string, [number, number, number, number]>;

// ------------------------------------------------------------------ helpers
export interface PaintKit {
  /** tileable fbm noise canvases: big blotches, medium, fine */
  nz: HTMLCanvasElement[];
  over(g: G, s: number, src: HTMLCanvasElement, reps: number, alpha: number, op: GlobalCompositeOperation, ox?: number, oy?: number): void;
}
const smooth = (t: number) => t * t * (3 - 2 * t);
function fbmCanvas(size: number, period: number, oct: number, seed: number, gain = 0.5): HTMLCanvasElement {
  const r = rng(seed), acc = new Float32Array(size * size);
  let amp = 1;
  for (let o = 0; o < oct; o++) {
    const P = period << o, lat = new Float32Array(P * P);
    for (let i = 0; i < lat.length; i++) lat[i] = r();
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * P, iy = Math.floor(fy), ty = smooth(fy - iy), y0 = (iy % P) * P, y1 = ((iy + 1) % P) * P;
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * P, ix = Math.floor(fx), tx = smooth(fx - ix), x0 = ix % P, x1 = (ix + 1) % P;
        const a = lat[y0 + x0] + (lat[y0 + x1] - lat[y0 + x0]) * tx, b = lat[y1 + x0] + (lat[y1 + x1] - lat[y1 + x0]) * tx;
        acc[y * size + x] += (a + (b - a) * ty) * amp;
      }
    }
    amp *= gain;
  }
  let mn = Infinity, mx = -Infinity; for (const v of acc) { if (v < mn) mn = v; if (v > mx) mx = v; }
  const [c, g] = canvas(size), img = g.createImageData(size, size), d = img.data;
  for (let i = 0; i < acc.length; i++) { const v = Math.round(((acc[i] - mn) / (mx - mn)) * 255); d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; }
  g.putImageData(img, 0, 0); return c;
}
function makeKit(): PaintKit {
  const nz = [fbmCanvas(128, 3, 4, 11), fbmCanvas(128, 6, 4, 12), fbmCanvas(128, 16, 3, 13, 0.6)];
  return {
    nz,
    over(g, s, src, reps, alpha, op, ox = 0, oy = 0) {
      const p = g.createPattern(src, 'repeat')!; const k = s / (src.width * reps);
      p.setTransform(new DOMMatrix().translate(ox * s, oy * s).scale(k));
      g.save(); g.globalAlpha = alpha; g.globalCompositeOperation = op; g.fillStyle = p; g.fillRect(0, 0, s, s); g.restore();
    },
  };
}
function fill(g: G, s: number, c: string) { g.fillStyle = c; g.fillRect(0, 0, s, s); }
/** call fn at (x,y) and its wrapped copies near the edges (keeps the tile seamless) */
function wrap(s: number, x: number, y: number, m: number, fn: (x: number, y: number) => void) {
  for (const dx of [-s, 0, s]) for (const dy of [-s, 0, s]) { const X = x + dx, Y = y + dy; if (X > -m && X < s + m && Y > -m && Y < s + m) fn(X, Y); }
}
function blobs(g: G, s: number, color: string, n: number, rmin: number, rmax: number, r: R) {
  g.fillStyle = color;
  for (let i = 0; i < n; i++) {
    const rx = rmin + r() * (rmax - rmin), ry = rx * (0.45 + r() * 0.55), a = r() * 3;
    wrap(s, r() * s, r() * s, rx, (x, y) => { g.beginPath(); g.ellipse(x, y, rx, ry, a, 0, 7); g.fill(); });
  }
}
function softBlobs(g: G, s: number, rgb: string, n: number, rmin: number, rmax: number, amax: number, r: R) {
  for (let i = 0; i < n; i++) {
    const rad = rmin + r() * (rmax - rmin), a = amax * (0.4 + r() * 0.6);
    wrap(s, r() * s, r() * s, rad, (x, y) => {
      const gr = g.createRadialGradient(x, y, 0, x, y, rad); gr.addColorStop(0, `rgba(${rgb},${a})`); gr.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    });
  }
}
function cracks(g: G, s: number, n: number, color: string, r: R, len = 10, w = 1) {
  g.strokeStyle = color; g.lineCap = 'round'; g.lineJoin = 'round';
  for (let i = 0; i < n; i++) {
    let x = r() * s, y = r() * s, a = r() * 6.28; g.lineWidth = (0.6 + r() * 1.1) * w * (s / 512);
    const pts: [number, number][] = [[x, y]];
    for (let k = 0; k < len; k++) { a += (r() - 0.5) * 1.3; const st = (s / 40) * (0.4 + r()); x += Math.cos(a) * st; y += Math.sin(a) * st; pts.push([x, y]); }
    wrap(s, pts[0][0], pts[0][1], s, (ox, oy) => {
      const dx = ox - pts[0][0], dy = oy - pts[0][1];
      g.beginPath(); g.moveTo(pts[0][0] + dx, pts[0][1] + dy); for (const [px, py] of pts) g.lineTo(px + dx, py + dy); g.stroke();
    });
  }
}
/** vertical streaks running down from random points (canvas y down) */
function streaks(g: G, s: number, n: number, color: (a: number) => string, r: R, maxLen = 0.6, wMax = 4) {
  for (let i = 0; i < n; i++) {
    const x = r() * s, w = (1 + r() * wMax) * (s / 512), len = s * (0.08 + r() * maxLen), y0 = r() * s, a = 0.25 + r() * 0.5;
    for (const oy of [0, -s]) {
      const gr = g.createLinearGradient(0, y0 + oy, 0, y0 + oy + len); gr.addColorStop(0, color(a)); gr.addColorStop(1, color(0));
      g.fillStyle = gr; g.fillRect(x, y0 + oy, w, len);
      if (x + w > s) g.fillRect(x - s, y0 + oy, w, len);
    }
  }
}
function speck(g: G, s: number, n: number, col: (r: R) => string, rmin: number, rmax: number, r: R) {
  for (let i = 0; i < n; i++) {
    const rad = (rmin + r() * r() * (rmax - rmin)) * (s / 512); g.fillStyle = col(r);
    wrap(s, r() * s, r() * s, rad + 1, (x, y) => { g.beginPath(); g.ellipse(x, y, rad, rad * (0.6 + r() * 0.4), r() * 3, 0, 7); g.fill(); });
  }
}
const cl = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
const rgbS = (r: number, g: number, b: number, a = 1) => `rgba(${cl(r)},${cl(g)},${cl(b)},${a})`;
const hexS = (h: number) => '#' + h.toString(16).padStart(6, '0');
function hexMix(a: number, b: number, t: number) {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255, br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return rgbS(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t);
}

/** irregular patch where the render fell off, exposing concrete blocks */
function exposedBlocks(g: G, s: number, r: R, bw: number, bh: number) {
  const cx = r() * s, cy = r() * s, rw = s * (0.06 + r() * 0.1), rh = rw * (0.5 + r() * 0.6);
  wrap(s, cx, cy, rw * 1.4, (px, py) => {
    g.save(); g.beginPath();
    for (let k = 0; k <= 18; k++) { const t = (k / 18) * Math.PI * 2, rr = 0.65 + r() * 0.35; g.lineTo(px + Math.cos(t) * rw * rr, py + Math.sin(t) * rh * rr); }
    g.closePath();
    g.strokeStyle = 'rgba(255,250,240,.55)'; g.lineWidth = 3 * (s / 512); g.stroke();
    g.fillStyle = '#9d978c'; g.fill(); g.clip();
    for (let y = py - rh - bh, row = 0; y < py + rh + bh; y += bh, row++) for (let x = px - rw - bw - (row % 2) * bw / 2; x < px + rw + bw; x += bw) {
      const t = (r() - 0.5) * 22; g.fillStyle = rgbS(165 + t, 160 + t, 150 + t); g.fillRect(x + 1.5, y + 1.5, bw - 3, bh - 3);
    }
    g.restore();
    g.strokeStyle = 'rgba(60,50,40,.35)'; g.lineWidth = 1.5 * (s / 512); g.stroke();
  });
}

// ------------------------------------------------------------------ painters
const P: Record<number, Painter> = {};
P[L.plaster] = (g, s, r, k) => {
  fill(g, s, '#efe9dd');
  k.over(g, s, k.nz[0], 1, 0.22, 'multiply'); k.over(g, s, k.nz[1], 2, 0.18, 'overlay'); k.over(g, s, k.nz[2], 3, 0.12, 'multiply');
  softBlobs(g, s, '130,100,65', 10, s / 12, s / 4, 0.12, r);
  softBlobs(g, s, '255,253,245', 8, s / 14, s / 5, 0.18, r);
  for (let i = 0; i < 2; i++) exposedBlocks(g, s, r, s / 7.5, s / 15);
  streaks(g, s, 14, (a) => `rgba(95,80,60,${a * 0.28})`, r, 0.45, 10);
  cracks(g, s, 7, 'rgba(70,55,40,.5)', r, 9);
  speck(g, s, s / 3, (r) => (r() < 0.5 ? 'rgba(90,75,55,.25)' : 'rgba(255,255,250,.35)'), 0.6, 2.2, r);
};
P[L.plaster2] = (g, s, r, k) => {
  fill(g, s, '#ece5d6');
  k.over(g, s, k.nz[1], 2, 0.28, 'multiply'); k.over(g, s, k.nz[2], 4, 0.2, 'overlay');
  // stucco spray dots
  speck(g, s, s * 3, (r) => (r() < 0.5 ? 'rgba(110,95,75,.16)' : 'rgba(255,252,245,.3)'), 0.8, 3, r);
  // peeling paint revealing an older bluish coat + bare plaster
  for (let i = 0; i < 5; i++) {
    const x = r() * s, y = r() * s, rad = s * (0.03 + r() * 0.07);
    wrap(s, x, y, rad * 1.3, (px, py) => {
      g.beginPath(); for (let q = 0; q <= 14; q++) { const t = (q / 14) * Math.PI * 2, rr = 0.55 + r() * 0.45; g.lineTo(px + Math.cos(t) * rad * rr, py + Math.sin(t) * rad * rr * 0.8); }
      g.closePath(); g.fillStyle = r() < 0.5 ? '#c9d2d0' : '#cfc3ad'; g.fill(); g.strokeStyle = 'rgba(80,65,50,.35)'; g.lineWidth = 1.2 * (s / 512); g.stroke();
    });
  }
  streaks(g, s, 10, (a) => `rgba(90,75,55,${a * 0.25})`, r, 0.4, 8);
  cracks(g, s, 5, 'rgba(70,55,40,.45)', r, 8);
};
P[L.paint] = (g, s, r, k) => {
  fill(g, s, '#f1ede6');
  k.over(g, s, k.nz[0], 1, 0.12, 'multiply'); k.over(g, s, k.nz[1], 2, 0.1, 'overlay');
  // roller marks
  for (let i = 0; i < 24; i++) { const x = r() * s, w = s * (0.05 + r() * 0.06); g.fillStyle = `rgba(${r() < 0.5 ? '255,255,255' : '120,110,100'},${0.025 + r() * 0.03})`; g.fillRect(x, 0, w, s); if (x + w > s) g.fillRect(x - s, 0, w, s); }
  // water stain rings
  for (let i = 0; i < 2; i++) {
    const x = r() * s, y = r() * s, rad = s * (0.08 + r() * 0.1);
    wrap(s, x, y, rad, (px, py) => { const gr = g.createRadialGradient(px, py, rad * 0.5, px, py, rad); gr.addColorStop(0, 'rgba(160,120,70,.05)'); gr.addColorStop(0.85, 'rgba(150,105,55,.22)'); gr.addColorStop(1, 'rgba(150,105,55,0)'); g.fillStyle = gr; g.fillRect(px - rad, py - rad, rad * 2, rad * 2); });
  }
  speck(g, s, 40, () => 'rgba(60,50,45,.45)', 0.8, 1.6, r); // nail holes
  softBlobs(g, s, '90,80,70', 6, s / 20, s / 8, 0.1, r);
  cracks(g, s, 3, 'rgba(90,80,70,.35)', r, 7, 0.7);
};
P[L.wallpaper] = (g, s, r, k) => {
  fill(g, s, '#efe4cc');
  const n = 8, w = s / n;
  for (let i = 0; i < n; i++) { g.fillStyle = i % 2 ? 'rgba(170,140,95,.16)' : 'rgba(255,250,235,.12)'; g.fillRect(i * w, 0, w, s); g.fillStyle = 'rgba(150,115,70,.25)'; g.fillRect(i * w + w * 0.47, 0, w * 0.06, s); }
  // damask dots
  g.fillStyle = 'rgba(150,110,70,.11)';
  for (let i = 0; i < n; i++) for (let j = 0; j < 8; j++) { const x = i * w + w / 2, y = j * (s / 8) + ((i % 2) * s) / 16; g.beginPath(); g.ellipse(x, y, w * 0.13, w * 0.21, 0, 0, 7); g.fill(); }
  k.over(g, s, k.nz[0], 1, 0.2, 'multiply'); k.over(g, s, k.nz[2], 2, 0.12, 'overlay');
  // seams + peeling strip
  for (let i = 0; i < 2; i++) { const x = (i + 0.5) * (s / 2); g.fillStyle = 'rgba(90,70,45,.35)'; g.fillRect(x, 0, 1.5 * (s / 512), s); }
  for (let i = 0; i < 2; i++) {
    const x = r() * s, y = r() * s, ww = s * (0.04 + r() * 0.06), hh = s * (0.1 + r() * 0.2);
    wrap(s, x, y, hh, (px, py) => { g.fillStyle = '#c9bfab'; g.beginPath(); g.moveTo(px, py); g.lineTo(px + ww, py + hh * 0.1); g.lineTo(px + ww * 0.8, py + hh); g.lineTo(px - ww * 0.2, py + hh * 0.8); g.closePath(); g.fill(); g.strokeStyle = 'rgba(80,60,40,.4)'; g.lineWidth = 1; g.stroke(); });
  }
  streaks(g, s, 8, (a) => `rgba(120,90,50,${a * 0.3})`, r, 0.5, 14);
};
P[L.woodfloor] = (g, s, r, k) => {
  const rows = 12, h = s / rows;
  for (let i = 0; i < rows; i++) {
    let x = -r() * s * 0.5;
    while (x < s) {
      const len = s * (0.3 + r() * 0.45), t = (r() - 0.5) * 34;
      g.fillStyle = rgbS(150 + t, 108 + t * 0.8, 68 + t * 0.6); g.fillRect(x, i * h, len, h);
      if (x + len > s) g.fillRect(x - s, i * h, len, h);
      g.strokeStyle = 'rgba(80,50,25,.18)'; g.lineWidth = 1;
      for (let q = 0; q < 3; q++) { const yy = i * h + r() * h; g.beginPath(); g.moveTo(x, yy); g.bezierCurveTo(x + len / 3, yy + (r() - 0.5) * 4, x + (2 * len) / 3, yy + (r() - 0.5) * 4, x + len, yy); g.stroke(); }
      g.fillStyle = 'rgba(40,25,12,.6)'; g.fillRect(x, i * h, 1.5, h); if (x < 0) g.fillRect(x + s, i * h, 1.5, h);
      x += len;
    }
    g.fillStyle = 'rgba(35,20,10,.7)'; g.fillRect(0, i * h, s, 1.5 * (s / 512));
  }
  k.over(g, s, k.nz[0], 1, 0.25, 'multiply'); k.over(g, s, k.nz[1], 2, 0.12, 'overlay');
  softBlobs(g, s, '230,220,200', 5, s / 10, s / 4, 0.12, r); // dust
  speck(g, s, s / 2, () => 'rgba(60,45,30,.25)', 0.6, 1.8, r);
};
function tiles(g: G, s: number, r: R, n: number, base: [number, number, number], grout: string, terr: boolean) {
  fill(g, s, grout); const w = s / n, gw = Math.max(1.5, s / 256);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const t = (r() - 0.5) * 18, broken = r() < 0.06;
    g.fillStyle = broken ? rgbS(base[0] * 0.75, base[1] * 0.72, base[2] * 0.7) : rgbS(base[0] + t, base[1] + t, base[2] + t);
    g.fillRect(i * w + gw, j * w + gw, w - 2 * gw, w - 2 * gw);
    if (terr) { for (let q = 0; q < w * 0.9; q++) { const v = r() < 0.5 ? 90 + r() * 60 : 220 + r() * 30; g.fillStyle = rgbS(v, v * 0.97, v * 0.93, 0.6); g.fillRect(i * w + gw + r() * (w - 3 * gw), j * w + gw + r() * (w - 3 * gw), 1 + r() * 2.5, 1 + r() * 2); } }
    // bevel highlight
    g.fillStyle = 'rgba(255,255,255,.12)'; g.fillRect(i * w + gw, j * w + gw, w - 2 * gw, gw);
    g.fillStyle = 'rgba(0,0,0,.08)'; g.fillRect(i * w + gw, j * w + w - 2 * gw, w - 2 * gw, gw);
    if (broken) { g.strokeStyle = 'rgba(50,40,30,.6)'; g.lineWidth = 1; g.beginPath(); g.moveTo(i * w + r() * w, j * w); g.lineTo(i * w + r() * w, j * w + w * 0.5); g.lineTo(i * w + w, j * w + r() * w); g.stroke(); }
  }
}
P[L.tile] = (g, s, r, k) => { tiles(g, s, r, 8, [222, 216, 204], '#8d857a', false); k.over(g, s, k.nz[0], 1, 0.22, 'multiply'); softBlobs(g, s, '110,90,65', 6, s / 10, s / 4, 0.15, r); };
P[L.tile2] = (g, s, r, k) => { tiles(g, s, r, 4, [210, 204, 192], '#7d766c', true); k.over(g, s, k.nz[0], 1, 0.2, 'multiply'); softBlobs(g, s, '110,90,65', 5, s / 10, s / 4, 0.14, r); };
P[L.carpet] = (g, s, r, k) => {
  fill(g, s, '#d8d0c4');
  k.over(g, s, k.nz[2], 6, 0.35, 'overlay'); k.over(g, s, k.nz[1], 3, 0.25, 'multiply');
  // simple repeating diamond pattern
  g.strokeStyle = 'rgba(120,90,70,.22)'; g.lineWidth = s / 110; const n = 6, c = s / n;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const x = i * c + c / 2, y = j * c + c / 2; g.beginPath(); g.moveTo(x, y - c * 0.35); g.lineTo(x + c * 0.35, y); g.lineTo(x, y + c * 0.35); g.lineTo(x - c * 0.35, y); g.closePath(); g.stroke(); }
  softBlobs(g, s, '80,55,35', 8, s / 14, s / 6, 0.22, r);
  speck(g, s, s * 2, (r) => (r() < 0.5 ? 'rgba(0,0,0,.08)' : 'rgba(255,255,255,.08)'), 0.6, 1.4, r);
};
P[L.concrete] = (g, s, r, k) => {
  fill(g, s, '#b4b0a7');
  k.over(g, s, k.nz[0], 1, 0.3, 'multiply'); k.over(g, s, k.nz[1], 2, 0.2, 'overlay');
  speck(g, s, s * 2.5, (r) => { const v = 90 + r() * 140; return rgbS(v, v * 0.98, v * 0.94, 0.35); }, 0.6, 1.8, r);
  softBlobs(g, s, '70,60,50', 8, s / 14, s / 5, 0.12, r);
  g.fillStyle = 'rgba(60,55,50,.18)'; g.fillRect(0, s * 0.5, s, 1.5 * (s / 512)); // formwork line
  streaks(g, s, 10, (a) => `rgba(60,55,45,${a * 0.3})`, r, 0.4, 8);
  cracks(g, s, 4, 'rgba(50,45,40,.45)', r, 10);
};
P[L.roof] = (g, s, r, k) => {
  fill(g, s, '#6e6a64');
  k.over(g, s, k.nz[0], 1, 0.3, 'multiply'); k.over(g, s, k.nz[2], 4, 0.3, 'overlay');
  speck(g, s, s * 7, (r) => { const v = 80 + r() * 120; return rgbS(v + 8, v, v - 8, 0.8); }, 0.8, 2.4, r); // gravel
  // membrane seams and repaired patches
  g.fillStyle = 'rgba(30,28,26,.35)'; for (const y of [0.33, 0.83]) g.fillRect(0, y * s, s, 2 * (s / 512));
  for (let i = 0; i < 1; i++) { const x = r() * s * 0.8, y = r() * s * 0.8, w = s * (0.1 + r() * 0.15), h = s * (0.08 + r() * 0.1); g.fillStyle = 'rgba(40,38,36,.2)'; g.fillRect(x, y, w, h); g.strokeStyle = 'rgba(20,20,20,.4)'; g.strokeRect(x, y, w, h); }
  softBlobs(g, s, '200,190,170', 8, s / 10, s / 4, 0.18, r); // dust
};
P[L.corrugated] = (g, s, r, k) => {
  const ribs = 16;
  for (let x = 0; x < s; x++) { const f = ((x / s) * ribs) % 1, v = 205 + Math.sin(f * Math.PI * 2) * 40; g.fillStyle = rgbS(v, v, v); g.fillRect(x, 0, 1, s); }
  k.over(g, s, k.nz[0], 1, 0.25, 'multiply');
  g.fillStyle = 'rgba(40,40,40,.5)'; g.fillRect(0, s * 0.5 - 2, s, 3); g.fillStyle = 'rgba(255,255,255,.2)'; g.fillRect(0, s * 0.5 + 1, s, 1);
  for (let i = 0; i < ribs; i++) { g.fillStyle = 'rgba(30,30,30,.6)'; const x = ((i + 0.75) / ribs) * s; g.fillRect(x - 1, s * 0.5 - 8, 3, 3); g.fillRect(x - 1, s * 0.02, 3, 3); }
  streaks(g, s, 50, (a) => `rgba(120,60,25,${a * 0.55})`, r, 0.6, 4);
  streaks(g, s, 20, (a) => `rgba(25,22,20,${a * 0.4})`, r, 0.5, 6);
  softBlobs(g, s, '130,70,30', 6, s / 18, s / 7, 0.25, r);
};
P[L.planks] = (g, s, r, k) => {
  fill(g, s, '#e2d2bb');
  const n = 10, w = s / n;
  for (let i = 0; i < n; i++) {
    const t = (r() - 0.5) * 40; g.fillStyle = rgbS(212 + t, 196 + t, 172 + t); g.fillRect(i * w, 0, w, s);
    g.strokeStyle = 'rgba(80,60,40,.2)'; g.lineWidth = 1;
    for (let q = 0; q < 6; q++) { let x = i * w + r() * w; g.beginPath(); g.moveTo(x, 0); for (let y = 0; y <= s; y += s / 12) { x += (r() - 0.5) * 2; g.lineTo(Math.max(i * w + 1, Math.min(i * w + w - 1, x)), y); } g.stroke(); }
    if (r() < 0.5) { g.fillStyle = 'rgba(70,45,25,.45)'; g.beginPath(); g.ellipse(i * w + w * (0.3 + r() * 0.4), r() * s, 2 + r() * 2, 4 + r() * 5, 0, 0, 7); g.fill(); }
    g.fillStyle = 'rgba(30,20,12,.8)'; g.fillRect(i * w, 0, 2 * (s / 512), s);
    g.fillStyle = 'rgba(30,25,20,.8)'; for (const y of [0.1, 0.6]) { g.fillRect(i * w + w * 0.3, y * s, 2, 2); g.fillRect(i * w + w * 0.7, y * s, 2, 2); }
  }
  // peeling paint (light) + weathered grey
  k.over(g, s, k.nz[1], 2, 0.3, 'multiply');
  softBlobs(g, s, '120,110,100', 8, s / 16, s / 6, 0.2, r);
  streaks(g, s, 14, (a) => `rgba(60,45,30,${a * 0.3})`, r, 0.5, 5);
};
P[L.crate] = (g, s, r) => {
  const n = 5, h = s / n;
  for (let i = 0; i < n; i++) {
    const t = r() * 30 - 15; g.fillStyle = rgbS(176 + t, 136 + t, 88 + t * 0.6); g.fillRect(0, i * h, s, h);
    g.strokeStyle = 'rgba(90,55,25,.22)'; for (let q = 0; q < 5; q++) { g.beginPath(); const y = i * h + r() * h; g.moveTo(0, y); g.bezierCurveTo(s / 3, y + (r() - 0.5) * 8, (2 * s) / 3, y + (r() - 0.5) * 8, s, y + (r() - 0.5) * 6); g.stroke(); }
    g.fillStyle = 'rgba(40,22,8,.7)'; g.fillRect(0, i * h + h - 2, s, 2);
  }
  const b = s * 0.11;
  const bat = (x: number, y: number, w: number, hh: number) => { g.fillStyle = 'rgb(150,110,64)'; g.fillRect(x, y, w, hh); g.strokeStyle = 'rgba(40,22,8,.8)'; g.lineWidth = 2; g.strokeRect(x + 1, y + 1, w - 2, hh - 2); };
  bat(0, 0, s, b); bat(0, s - b, s, b); bat(0, 0, b, s); bat(s - b, 0, b, s);
  g.save(); g.translate(s / 2, s / 2); g.rotate(-Math.PI / 4); g.fillStyle = 'rgb(160,118,68)'; g.fillRect(-s * 0.62, -b / 2, s * 1.24, b); g.strokeStyle = 'rgba(40,22,8,.7)'; g.strokeRect(-s * 0.62, -b / 2, s * 1.24, b); g.restore();
  bat(0, 0, s, b); bat(0, s - b, s, b);
  g.fillStyle = 'rgba(25,20,15,.85)'; for (const [x, y] of [[b / 2, b / 2], [s - b / 2, b / 2], [b / 2, s - b / 2], [s - b / 2, s - b / 2]]) { g.beginPath(); g.arc(x, y, s / 130, 0, 7); g.fill(); }
  g.fillStyle = 'rgba(30,25,20,.5)'; g.font = `bold ${s / 12}px monospace`; g.textAlign = 'center'; g.fillText(`${TAG[0].slice(0, 3)}-07`, s / 2, s * 0.64);
};
P[L.container] = (g, s, r, k) => {
  const ribs = 10;
  for (let x = 0; x < s; x++) { const f = ((x / s) * ribs) % 1, v = f < 0.36 ? 228 : f < 0.5 ? 172 : f < 0.86 ? 208 : 246; g.fillStyle = rgbS(v, v, v); g.fillRect(x, 0, 1, s); }
  k.over(g, s, k.nz[0], 1, 0.18, 'multiply');
  streaks(g, s, 60, (a) => `rgba(125,58,22,${a})`, r, 0.45, 3);
  streaks(g, s, 22, (a) => `rgba(30,22,18,${a * 0.6})`, r, 0.7, 5);
  for (let i = 0; i < 80; i++) { g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,.18)' : 'rgba(110,50,20,.45)'; g.fillRect(r() * s, r() * s, 1 + r() * 4, 1 + r() * 3); }
  softBlobs(g, s, '120,55,20', 6, s / 20, s / 8, 0.3, r);
};
P[L.steel] = (g, s, r, k) => {
  fill(g, s, '#dedad4');
  k.over(g, s, k.nz[0], 1, 0.15, 'multiply'); k.over(g, s, k.nz[2], 3, 0.1, 'overlay');
  g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 1; for (let i = 0; i < 50; i++) { const x = r() * s, y = r() * s, a = r() * 6.28, l = 4 + r() * s / 12; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); }
  speck(g, s, 40, (r) => `rgba(115,55,22,${0.25 + r() * 0.35})`, 1, 6, r);
  streaks(g, s, 16, (a) => `rgba(110,55,22,${a * 0.45})`, r, 0.35, 3);
};
P[L.grating] = (g, s, r, k) => {
  fill(g, s, '#8c8b88');
  const n = 12, c = s / n;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    g.save(); g.translate(i * c + c / 2, j * c + c / 2); g.rotate((i + j) % 2 ? 0.785 : -0.785);
    g.fillStyle = '#b9b7b2'; g.fillRect(-c * 0.33, -c * 0.07, c * 0.66, c * 0.14); g.fillStyle = '#55534f'; g.fillRect(-c * 0.33, c * 0.07, c * 0.66, c * 0.05); g.restore();
  }
  k.over(g, s, k.nz[0], 1, 0.25, 'multiply');
  softBlobs(g, s, '110,60,25', 8, s / 18, s / 7, 0.25, r);
};
P[L.hay] = (g, s, r, k) => {
  fill(g, s, '#c7a861');
  for (let i = 0; i < s * 5; i++) {
    const x = r() * s, y = r() * s, a = (r() - 0.5) * 1.2 + (r() < 0.5 ? 0 : Math.PI / 2), l = s * (0.02 + r() * 0.06), v = r();
    g.strokeStyle = v < 0.3 ? 'rgba(120,90,40,.5)' : v < 0.7 ? 'rgba(225,200,130,.55)' : 'rgba(180,150,80,.5)'; g.lineWidth = 0.8 + r() * 1.2;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  k.over(g, s, k.nz[1], 2, 0.25, 'multiply');
};
P[L.soil] = (g, s, r, k) => {
  fill(g, s, '#7d6446');
  k.over(g, s, k.nz[1], 2, 0.4, 'multiply'); k.over(g, s, k.nz[2], 4, 0.3, 'overlay');
  speck(g, s, s * 2, (r) => { const v = 70 + r() * 90; return rgbS(v * 1.15, v, v * 0.75, 0.7); }, 1, 4, r);
  for (let i = 0; i < 8; i++) { g.strokeStyle = 'rgba(40,30,20,.25)'; g.lineWidth = s / 60; const x = (i / 8) * s; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, s); g.stroke(); }
};
P[L.sandbag] = (g, s, r, k) => {
  fill(g, s, '#b8a37c');
  for (let y = 0; y < s; y += 3) { g.fillStyle = `rgba(80,65,40,${0.05 + r() * 0.06})`; g.fillRect(0, y, s, 1); }
  for (let x = 0; x < s; x += 3) { g.fillStyle = `rgba(255,245,220,${0.04 + r() * 0.05})`; g.fillRect(x, 0, 1, s); }
  k.over(g, s, k.nz[1], 2, 0.3, 'multiply');
  g.strokeStyle = 'rgba(70,55,35,.6)'; g.lineWidth = s / 128; g.setLineDash([s / 40, s / 60]); g.strokeRect(s * 0.06, s * 0.08, s * 0.88, s * 0.84); g.setLineDash([]);
  softBlobs(g, s, '90,70,45', 5, s / 10, s / 4, 0.2, r);
};
P[L.fabric] = (g, s, r, k) => {
  fill(g, s, '#e8e2d8');
  for (let y = 0; y < s; y += 2) { g.fillStyle = `rgba(0,0,0,${0.03 + r() * 0.03})`; g.fillRect(0, y, s, 1); }
  for (let x = 0; x < s; x += 2) { g.fillStyle = `rgba(0,0,0,${0.02 + r() * 0.02})`; g.fillRect(x, 0, 1, s); }
  k.over(g, s, k.nz[0], 1, 0.22, 'multiply');
  softBlobs(g, s, '100,80,55', 6, s / 14, s / 6, 0.2, r);
};
P[L.rust] = (g, s, r, k) => {
  fill(g, s, '#5e4535');
  k.over(g, s, k.nz[0], 1, 0.5, 'multiply'); k.over(g, s, k.nz[1], 2, 0.45, 'overlay');
  blobs(g, s, 'rgba(150,72,30,.45)', 26, s / 30, s / 8, r);
  blobs(g, s, 'rgba(30,24,20,.55)', 22, s / 30, s / 7, r);
  speck(g, s, s, (r) => (r() < 0.5 ? 'rgba(190,100,45,.5)' : 'rgba(20,16,14,.5)'), 1, 4, r);
  streaks(g, s, 30, (a) => `rgba(160,80,30,${a * 0.5})`, r, 0.4, 4);
};
P[L.rock] = (g, s, r, k) => {
  fill(g, s, '#b59a7c');
  // strata
  for (let y = 0; y < s; y += 2) { const v = Math.sin((y / s) * Math.PI * 2 * 7 + Math.sin((y / s) * Math.PI * 2 * 3) * 1.5); g.fillStyle = v > 0 ? `rgba(255,235,210,${v * 0.12})` : `rgba(90,60,40,${-v * 0.14})`; g.fillRect(0, y, s, 2); }
  k.over(g, s, k.nz[0], 1, 0.35, 'multiply'); k.over(g, s, k.nz[1], 2, 0.3, 'overlay'); k.over(g, s, k.nz[2], 4, 0.25, 'overlay');
  cracks(g, s, 8, 'rgba(60,40,28,.5)', r, 8, 1.3);
  speck(g, s, s / 2, (r) => (r() < 0.5 ? 'rgba(120,125,90,.35)' : 'rgba(60,45,35,.4)'), 1, 5, r); // lichen / pits
};
P[L.bark] = (g, s, r, k) => {
  fill(g, s, '#6e5a48');
  for (let i = 0; i < 60; i++) { const x = r() * s, w = 2 + r() * 6; g.fillStyle = `rgba(${r() < 0.5 ? '35,25,18' : '150,130,105'},${0.25 + r() * 0.3})`; g.fillRect(x, 0, w, s); if (x + w > s) g.fillRect(x - s, 0, w, s); }
  k.over(g, s, k.nz[1], 2, 0.4, 'overlay');
  for (let i = 0; i < 40; i++) { g.fillStyle = 'rgba(30,22,16,.5)'; const x = r() * s, y = r() * s; g.fillRect(x, y, 2 + r() * 8, 1.5); }
};
P[L.palm] = (g, s, r) => {
  fill(g, s, '#9c8364');
  const rows = 6, rh = s / rows, cols = 4, cw = s / cols;
  for (let i = -1; i <= rows; i++) for (let c = -1; c <= cols; c++) {
    const x = c * cw + (i % 2 ? cw / 2 : 0), y = i * rh;
    const gr = g.createLinearGradient(0, y, 0, y + rh); gr.addColorStop(0, '#6f5a42'); gr.addColorStop(0.55, '#b09878'); gr.addColorStop(1, '#836b50');
    g.fillStyle = gr; g.beginPath(); g.moveTo(x, y); g.lineTo(x + cw / 2, y + rh * 0.55); g.lineTo(x, y + rh * 1.1); g.lineTo(x - cw / 2, y + rh * 0.55); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(55,40,28,.55)'; g.lineWidth = 1.5; g.stroke();
  }
  for (let i = 0; i < s * 2; i++) { g.strokeStyle = `rgba(${r() < 0.5 ? '60,45,30' : '200,175,140'},.15)`; const x = r() * s, y = r() * s; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 4, y + 3 + r() * 6); g.stroke(); }
};
P[L.asphalt] = (g, s, r, k) => {
  fill(g, s, '#5d5c5a');
  k.over(g, s, k.nz[0], 1, 0.3, 'multiply'); k.over(g, s, k.nz[1], 2, 0.25, 'overlay');
  speck(g, s, s * 9, (r) => { const v = 60 + r() * 130; return rgbS(v, v, v - 4, 0.55); }, 0.6, 1.8, r);
  softBlobs(g, s, '200,185,155', 8, s / 10, s / 4, 0.18, r); // sand dust
  cracks(g, s, 10, 'rgba(25,25,25,.7)', r, 12, 1.4);
};
P[L.sand] = (g, s, r, k) => {
  fill(g, s, '#e2c69c'); // low-frequency variation comes from the shader's non-repeating noise
  k.over(g, s, k.nz[0], 1, 0.06, 'multiply'); k.over(g, s, k.nz[1], 2, 0.1, 'overlay'); k.over(g, s, k.nz[2], 4, 0.08, 'overlay');
  // wind ripples: periodic sine bands (integer frequencies keep the tile seamless)
  const N = 34, step = s / N;
  for (let i = 0; i < N; i++) {
    const y0 = i * step + r() * step * 0.4, k1 = 1 + Math.floor(r() * 2), k2 = 3 + Math.floor(r() * 3), a1 = step * (0.15 + r() * 0.3), p1 = r() * 6, p2 = r() * 6;
    const yAt = (x: number) => y0 + Math.sin((x / s) * Math.PI * 2 * k1 + p1) * a1 + Math.sin((x / s) * Math.PI * 2 * k2 + p2) * step * 0.1;
    for (const [off, col, lw] of [[-step * 0.14, 'rgba(255,246,228,.12)', step * 0.2], [step * 0.14, 'rgba(150,105,60,.08)', step * 0.14]] as const) {
      g.strokeStyle = col; g.lineWidth = lw; g.beginPath();
      for (let x = 0; x <= s; x += s / 48) { const y = yAt(x) + off; x === 0 ? g.moveTo(x, y) : g.lineTo(x, y); }
      g.stroke();
      if (y0 > s - step * 2) { g.beginPath(); for (let x = 0; x <= s; x += s / 48) { const y = yAt(x) + off - s; x === 0 ? g.moveTo(x, y) : g.lineTo(x, y); } g.stroke(); }
    }
  }
  speck(g, s, s / 5, (r) => { const v = 110 + r() * 80; return rgbS(v, v * 0.82, v * 0.62, 0.85); }, 0.8, 3.5, r);
};
P[L.gravel] = (g, s, r, k) => {
  fill(g, s, '#b3a189');
  k.over(g, s, k.nz[1], 2, 0.15, 'multiply');
  // dried mud cracks
  cracks(g, s, 14, 'rgba(70,55,40,.45)', r, 7, 1.2);
  for (let i = 0; i < s * 0.9; i++) {
    const x = r() * s, y = r() * s, rad = (1.5 + r() * r() * 6) * (s / 512), v = 95 + r() * 75, tint = r();
    wrap(s, x, y, rad + 2, (X, Y) => {
      g.fillStyle = 'rgba(40,30,20,.18)'; g.beginPath(); g.ellipse(X + rad * 0.2, Y + rad * 0.25, rad, rad * 0.8, 0, 0, 7); g.fill();
      g.fillStyle = rgbS(v * (tint < 0.3 ? 0.9 : 1.02), v * 0.9, v * (tint < 0.3 ? 0.92 : 0.74)); g.beginPath(); g.ellipse(X, Y, rad, rad * (0.6 + r() * 0.3), r() * 3, 0, 7); g.fill();
      g.fillStyle = 'rgba(255,245,225,.1)'; g.beginPath(); g.ellipse(X - rad * 0.3, Y - rad * 0.3, rad * 0.4, rad * 0.3, 0, 0, 7); g.fill();
    });
  }
};
P[L.paving] = (g, s, r, k) => {
  fill(g, s, '#a59c8b');
  const n = 6, w = s / n, h = s / (n * 2);
  for (let j = 0; j < n * 2; j++) for (let i = -1; i < n + 1; i++) {
    const x = i * w + (j % 2) * (w / 2), y = j * h, t = (r() - 0.5) * 26;
    g.fillStyle = rgbS(196 + t, 186 + t, 168 + t); g.fillRect(x + 2, y + 2, w - 4, h - 4);
  }
  k.over(g, s, k.nz[0], 1, 0.28, 'multiply'); k.over(g, s, k.nz[2], 3, 0.18, 'overlay');
  softBlobs(g, s, '210,190,150', 6, s / 10, s / 4, 0.2, r);
  cracks(g, s, 3, 'rgba(60,50,40,.4)', r, 6);
};
P[L.brick] = (g, s, r, k) => {
  fill(g, s, '#b7ab98'); const rows = 16, bh = s / rows, bw = s / 4;
  for (let y = 0; y < rows; y++) for (let x = -1; x < 5; x++) { const ox = (y % 2) * bw / 2, t = r() * 34 - 17; g.fillStyle = rgbS(168 + t, 98 + t * 0.7, 72 + t * 0.5); g.fillRect(x * bw + ox + 2, y * bh + 2, bw - 4, bh - 3); }
  k.over(g, s, k.nz[0], 1, 0.25, 'multiply'); k.over(g, s, k.nz[2], 3, 0.2, 'overlay');
  softBlobs(g, s, '240,235,220', 5, s / 12, s / 5, 0.2, r); // efflorescence
};
P[L.ceiling] = (g, s, r, k) => {
  fill(g, s, '#ebe7de');
  k.over(g, s, k.nz[0], 1, 0.1, 'multiply'); k.over(g, s, k.nz[2], 3, 0.06, 'overlay');
  // one faint, irregular water stain (cluster of overlapping soft blobs)
  const sx = r() * s, sy = r() * s;
  for (let i = 0; i < 9; i++) {
    const x = sx + (r() - 0.5) * s * 0.3, y = sy + (r() - 0.5) * s * 0.3, rad = s * (0.03 + r() * 0.06);
    wrap(s, x, y, rad, (px, py) => { const gr = g.createRadialGradient(px, py, 0, px, py, rad); gr.addColorStop(0, 'rgba(150,118,76,.07)'); gr.addColorStop(0.8, 'rgba(140,105,62,.09)'); gr.addColorStop(1, 'rgba(140,105,62,0)'); g.fillStyle = gr; g.fillRect(px - rad, py - rad, rad * 2, rad * 2); });
  }
  cracks(g, s, 3, 'rgba(90,80,70,.28)', r, 9, 0.8);
  softBlobs(g, s, '60,55,50', 4, s / 16, s / 7, 0.04, r);
};
P[L.dirt] = (g, s, r, k) => {
  fill(g, s, '#a88a66');
  k.over(g, s, k.nz[0], 1, 0.3, 'multiply'); k.over(g, s, k.nz[1], 2, 0.25, 'overlay');
  // ruts along u
  for (const y of [0.3, 0.7]) { const gr = g.createLinearGradient(0, (y - 0.08) * s, 0, (y + 0.08) * s); gr.addColorStop(0, 'rgba(90,70,45,0)'); gr.addColorStop(0.5, 'rgba(90,70,45,.35)'); gr.addColorStop(1, 'rgba(90,70,45,0)'); g.fillStyle = gr; g.fillRect(0, (y - 0.08) * s, s, 0.16 * s); }
  speck(g, s, s / 2, (r) => { const v = 100 + r() * 90; return rgbS(v, v * 0.85, v * 0.66, 0.8); }, 0.8, 3, r);
};
P[L.stone] = (g, s, r, k) => {
  fill(g, s, '#8f8678'); const rows = 4, bh = s / rows;
  for (let y = 0; y < rows; y++) { let x = -r() * s * 0.3; while (x < s) { const w = s * (0.22 + r() * 0.2), t = (r() - 0.5) * 24; g.fillStyle = rgbS(206 + t, 192 + t, 168 + t); g.fillRect(x + 3, y * bh + 3, w - 6, bh - 6); if (x + w > s) g.fillRect(x - s + 3, y * bh + 3, w - 6, bh - 6); x += w; } }
  k.over(g, s, k.nz[0], 1, 0.25, 'multiply'); k.over(g, s, k.nz[2], 3, 0.25, 'overlay');
  softBlobs(g, s, '90,75,55', 6, s / 12, s / 5, 0.15, r);
};

// ------------------------------------------------------------------ misc atlas (4 x 4 cells)
function paintMisc(g: G, s: number, r: R) {
  const c = s / 4;
  const cell = (i: number, fn: (x: number, y: number) => void) => { const x = (i % 4) * c, y = Math.floor(i / 4) * c; g.save(); g.beginPath(); g.rect(x, y, c, c); g.clip(); fn(x, y); g.restore(); };
  // glass: dark with a soft reflection band and grime
  cell(MISC.glass, (x, y) => {
    const gr = g.createLinearGradient(x, y, x + c, y + c); gr.addColorStop(0, '#26323a'); gr.addColorStop(0.45, '#4d6170'); gr.addColorStop(0.52, '#7d93a0'); gr.addColorStop(0.6, '#3a4a55'); gr.addColorStop(1, '#1d262c');
    g.fillStyle = gr; g.fillRect(x, y, c, c);
    for (let i = 0; i < 18; i++) { g.fillStyle = `rgba(170,150,120,${0.05 + r() * 0.1})`; g.beginPath(); g.ellipse(x + r() * c, y + c * (0.5 + r() * 0.5), c * 0.2, c * 0.08, 0, 0, 7); g.fill(); }
  });
  // louvered shutter
  cell(MISC.louver, (x, y) => {
    g.fillStyle = '#d8d2c6'; g.fillRect(x, y, c, c);
    for (let k = 0; k < 14; k++) { const yy = y + c * 0.06 + (k * c * 0.88) / 14, gr = g.createLinearGradient(0, yy, 0, yy + c / 16); gr.addColorStop(0, '#f2eee6'); gr.addColorStop(0.7, '#b9b2a6'); gr.addColorStop(1, '#6d675e'); g.fillStyle = gr; g.fillRect(x + c * 0.08, yy, c * 0.84, c / 16); }
    g.strokeStyle = '#8a8378'; g.lineWidth = c * 0.06; g.strokeRect(x + c * 0.04, y + c * 0.03, c * 0.92, c * 0.94);
  });
  // rollup slats
  cell(MISC.slats, (x, y) => {
    for (let k = 0; k < c; k++) { const f = (k / (c / 12)) % 1; const v = f < 0.12 ? 110 : f < 0.22 ? 236 : 200 - f * 40; g.fillStyle = rgbS(v, v, v - 4); g.fillRect(x, y + k, c, 1); }
    for (let i = 0; i < 16; i++) { g.fillStyle = `rgba(110,55,25,${0.2 + r() * 0.3})`; g.fillRect(x + r() * c, y + r() * c, 2 + r() * 3, c * (0.05 + r() * 0.3)); }
  });
  // tire tread + sidewall band
  cell(MISC.tire, (x, y) => {
    g.fillStyle = '#2a2927'; g.fillRect(x, y, c, c);
    for (let k = 0; k < 10; k++) { g.fillStyle = '#1a1918'; const yy = y + (k / 10) * c; g.fillRect(x, yy, c * 0.45, c * 0.04); g.fillRect(x + c * 0.55, yy + c * 0.05, c * 0.45, c * 0.04); }
    g.fillStyle = 'rgba(160,140,110,.25)'; g.fillRect(x, y, c, c); // dust
  });
  // car front: grille + headlights
  cell(MISC.carFront, (x, y) => {
    g.fillStyle = '#3a3c3e'; g.fillRect(x, y, c, c);
    g.fillStyle = '#1c1d1e'; g.fillRect(x + c * 0.28, y + c * 0.35, c * 0.44, c * 0.3);
    for (let k = 0; k < 5; k++) { g.fillStyle = '#5c5f62'; g.fillRect(x + c * 0.28, y + c * (0.38 + k * 0.055), c * 0.44, c * 0.02); }
    for (const hx of [0.04, 0.74]) { g.fillStyle = '#c9cdc8'; g.fillRect(x + c * hx, y + c * 0.36, c * 0.22, c * 0.2); g.fillStyle = 'rgba(255,255,240,.6)'; g.fillRect(x + c * (hx + 0.03), y + c * 0.39, c * 0.08, c * 0.07); }
  });
  cell(MISC.carRear, (x, y) => {
    g.fillStyle = '#3a3c3e'; g.fillRect(x, y, c, c);
    for (const hx of [0.04, 0.76]) { g.fillStyle = '#8e2018'; g.fillRect(x + c * hx, y + c * 0.36, c * 0.2, c * 0.18); g.fillStyle = '#d88a2a'; g.fillRect(x + c * hx, y + c * 0.54, c * 0.2, c * 0.05); }
    g.fillStyle = '#e8e2d0'; g.fillRect(x + c * 0.36, y + c * 0.55, c * 0.28, c * 0.14); g.fillStyle = '#222'; g.font = `bold ${c * 0.09}px monospace`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('S 4417', x + c / 2, y + c * 0.62);
  });
  // clock face
  cell(MISC.clock, (x, y) => {
    g.fillStyle = '#3a342c'; g.fillRect(x, y, c, c);
    const cx = x + c / 2, cy = y + c / 2, R0 = c * 0.47;
    g.fillStyle = '#e9e1cc'; g.beginPath(); g.arc(cx, cy, R0, 0, 7); g.fill(); g.strokeStyle = '#2b2620'; g.lineWidth = c * 0.03; g.stroke();
    for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; g.lineWidth = i % 3 ? c * 0.012 : c * 0.03; g.beginPath(); g.moveTo(cx + Math.sin(a) * R0 * 0.78, cy - Math.cos(a) * R0 * 0.78); g.lineTo(cx + Math.sin(a) * R0 * 0.9, cy - Math.cos(a) * R0 * 0.9); g.stroke(); }
    g.lineCap = 'round'; g.lineWidth = c * 0.035; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.sin(2.9) * R0 * 0.5, cy - Math.cos(2.9) * R0 * 0.5); g.stroke(); // stopped at ~5:32
    g.lineWidth = c * 0.022; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.sin(3.35) * R0 * 0.75, cy - Math.cos(3.35) * R0 * 0.75); g.stroke();
    g.strokeStyle = 'rgba(40,30,20,.5)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(cx - R0 * 0.3, cy - R0 * 0.6); g.lineTo(cx + R0 * 0.1, cy - R0 * 0.1); g.lineTo(cx + R0 * 0.5, cy + R0 * 0.2); g.stroke(); // crack
    const gr = g.createRadialGradient(cx, cy, 0, cx, cy, R0); gr.addColorStop(0, 'rgba(120,90,50,0)'); gr.addColorStop(1, 'rgba(120,90,50,.35)'); g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, R0, 0, 7); g.fill();
  });
  // vent grille / AC fan
  cell(MISC.vent, (x, y) => {
    g.fillStyle = '#9fa19f'; g.fillRect(x, y, c, c);
    g.fillStyle = '#2c2e2e'; g.beginPath(); g.arc(x + c / 2, y + c / 2, c * 0.42, 0, 7); g.fill();
    g.strokeStyle = '#8a8c8a'; g.lineWidth = c * 0.02; for (let k = 1; k < 6; k++) { g.beginPath(); g.arc(x + c / 2, y + c / 2, c * 0.07 * k, 0, 7); g.stroke(); }
    for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; g.beginPath(); g.moveTo(x + c / 2, y + c / 2); g.lineTo(x + c / 2 + Math.cos(a) * c * 0.42, y + c / 2 + Math.sin(a) * c * 0.42); g.stroke(); }
    streaksIn(g, x, y, c, r);
  });
  // wood door
  cell(MISC.doorWood, (x, y) => {
    g.fillStyle = '#b48b5e'; g.fillRect(x, y, c, c);
    g.strokeStyle = 'rgba(70,45,22,.3)'; g.lineWidth = 1; for (let k = 0; k < 14; k++) { const xx = x + r() * c; g.beginPath(); g.moveTo(xx, y); g.lineTo(xx + (r() - 0.5) * 6, y + c); g.stroke(); }
    for (const [px, py, pw, ph] of [[0.15, 0.08, 0.7, 0.36], [0.15, 0.54, 0.7, 0.38]]) { g.fillStyle = 'rgba(60,38,18,.35)'; g.fillRect(x + c * px, y + c * py, c * pw, c * ph); g.fillStyle = 'rgba(255,230,190,.15)'; g.fillRect(x + c * (px + 0.03), y + c * (py + 0.03), c * (pw - 0.06), c * (ph - 0.06)); }
    g.fillStyle = '#c8b27a'; g.fillRect(x + c * 0.82, y + c * 0.5, c * 0.06, c * 0.04);
  });
  // metal door
  cell(MISC.doorMetal, (x, y) => {
    g.fillStyle = '#c4c2bc'; g.fillRect(x, y, c, c);
    g.strokeStyle = 'rgba(60,60,60,.4)'; g.lineWidth = c * 0.015; g.strokeRect(x + c * 0.1, y + c * 0.06, c * 0.8, c * 0.88);
    g.fillStyle = '#5a5c5c'; g.fillRect(x + c * 0.78, y + c * 0.5, c * 0.08, c * 0.03);
    streaksIn(g, x, y, c, r);
  });
  // container doors (bars + lock rods)
  cell(MISC.contDoor, (x, y) => {
    for (let k = 0; k < c; k++) { const f = ((k / c) * 6) % 1, v = f < 0.4 ? 222 : f < 0.5 ? 170 : f < 0.9 ? 205 : 240; g.fillStyle = rgbS(v, v, v); g.fillRect(x + k, y, 1, c); }
    g.fillStyle = '#6a6c6c'; g.fillRect(x + c * 0.495, y, c * 0.01, c);
    for (const rx of [0.18, 0.36, 0.64, 0.82]) { g.fillStyle = '#4c4e4e'; g.fillRect(x + c * rx, y, c * 0.025, c); g.fillStyle = '#3a3c3c'; g.fillRect(x + c * (rx - 0.02), y + c * 0.48, c * 0.065, c * 0.08); }
    streaksIn(g, x, y, c, r);
  });
  // fuel pump face: price display + logo
  cell(MISC.pump, (x, y) => {
    g.fillStyle = '#e4e0d6'; g.fillRect(x, y, c, c);
    g.fillStyle = '#b8361f'; g.fillRect(x, y, c, c * 0.18);
    g.fillStyle = '#1e2322'; g.fillRect(x + c * 0.12, y + c * 0.26, c * 0.76, c * 0.3);
    g.fillStyle = '#9fbf7a'; g.font = `bold ${c * 0.11}px monospace`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('00.00', x + c / 2, y + c * 0.34); g.fillText('-- --', x + c / 2, y + c * 0.48);
    g.fillStyle = '#2f2f2f'; for (let k = 0; k < 3; k++) g.fillRect(x + c * (0.18 + k * 0.24), y + c * 0.66, c * 0.16, c * 0.1);
    g.fillStyle = '#f2efe6'; g.font = `bold ${c * 0.1}px sans-serif`; g.fillText('FUEL', x + c / 2, y + c * 0.09);
    streaksIn(g, x, y, c, r);
  });
  // goods: shelf items (boxes, cans, bottles) seen from the front
  cell(MISC.goods, (x, y) => {
    g.fillStyle = '#3a342c'; g.fillRect(x, y, c, c);
    const rows = 2, rh = c / rows;
    for (let j = 0; j < rows; j++) { let xx = x; while (xx < x + c) { const w = c * (0.05 + r() * 0.12), h = rh * (0.45 + r() * 0.5), hue = r(); g.fillStyle = hue < 0.2 ? '#b8452e' : hue < 0.4 ? '#2f6a8a' : hue < 0.55 ? '#d8b04a' : hue < 0.7 ? '#e8e2d2' : hue < 0.85 ? '#4c7a3e' : '#8a6a4a'; g.fillRect(xx, y + j * rh + rh - h, w - 1, h); g.fillStyle = 'rgba(255,255,255,.25)'; g.fillRect(xx + 1, y + j * rh + rh - h + h * 0.3, w - 3, h * 0.15); xx += w; } }
  });
  // rug
  cell(MISC.rug, (x, y) => {
    g.fillStyle = '#8a2e26'; g.fillRect(x, y, c, c); g.strokeStyle = '#d8b46a'; g.lineWidth = c * 0.04; g.strokeRect(x + c * 0.08, y + c * 0.08, c * 0.84, c * 0.84);
    g.strokeStyle = '#25324a'; g.lineWidth = c * 0.05; g.strokeRect(x + c * 0.16, y + c * 0.16, c * 0.68, c * 0.68);
    g.fillStyle = '#d8b46a'; g.beginPath(); g.moveTo(x + c / 2, y + c * 0.25); g.lineTo(x + c * 0.75, y + c / 2); g.lineTo(x + c / 2, y + c * 0.75); g.lineTo(x + c * 0.25, y + c / 2); g.closePath(); g.fill();
    g.fillStyle = '#8a2e26'; g.beginPath(); g.arc(x + c / 2, y + c / 2, c * 0.1, 0, 7); g.fill();
    for (let k = 0; k < c * 3; k++) { g.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '255,240,210'},.07)`; g.fillRect(x + r() * c, y + r() * c, 2, 2); }
  });
  // notice board / posters
  cell(MISC.board, (x, y) => {
    g.fillStyle = '#8a6a48'; g.fillRect(x, y, c, c);
    for (let k = 0; k < 5; k++) { const w = c * (0.25 + r() * 0.2), h = c * (0.25 + r() * 0.2), px = x + r() * (c - w), py = y + r() * (c - h); g.fillStyle = ['#e8e0cc', '#d8c8a0', '#c9d6dc', '#e0c0b0'][k % 4]; g.fillRect(px, py, w, h); g.fillStyle = 'rgba(40,40,40,.5)'; for (let q = 0; q < 5; q++) g.fillRect(px + w * 0.1, py + h * (0.15 + q * 0.15), w * (0.4 + r() * 0.4), h * 0.05); }
  });
  // wheel rim
  cell(MISC.rim, (x, y) => {
    g.fillStyle = '#242322'; g.fillRect(x, y, c, c);
    const cx = x + c / 2, cy = y + c / 2;
    g.fillStyle = '#8e8f8c'; g.beginPath(); g.arc(cx, cy, c * 0.32, 0, 7); g.fill();
    g.fillStyle = '#5a5b59'; for (let k = 0; k < 5; k++) { const a = (k / 5) * Math.PI * 2; g.beginPath(); g.arc(cx + Math.cos(a) * c * 0.18, cy + Math.sin(a) * c * 0.18, c * 0.06, 0, 7); g.fill(); }
    g.fillStyle = '#b4b5b1'; g.beginPath(); g.arc(cx, cy, c * 0.07, 0, 7); g.fill();
    g.fillStyle = 'rgba(120,70,30,.35)'; g.beginPath(); g.arc(cx, cy, c * 0.32, 0, 7); g.fill();
  });
}
function streaksIn(g: G, x: number, y: number, c: number, r: R) {
  for (let i = 0; i < 10; i++) { const xx = x + r() * c, len = c * (0.2 + r() * 0.6), gr = g.createLinearGradient(0, y, 0, y + len); gr.addColorStop(0, 'rgba(110,60,25,.4)'); gr.addColorStop(1, 'rgba(110,60,25,0)'); g.fillStyle = gr; g.fillRect(xx, y, 1 + r() * 3, len); }
}

// ------------------------------------------------------------------ sign atlas
export interface SignSpec { key: string; text: string; ar?: string; w: number; h: number; color: number; style?: 'panel' | 'motel' | 'price' | 'street' | 'light' }
export const AR: Record<string, string> = {
  'TOWN HALL': 'دار البلدية', 'SARAB FUEL': 'وقود سراب', 'AUTO REPAIR': 'تصليح سيارات', MARKET: 'سوق', PHARMACY: 'صيدلية', HARDWARE: 'أدوات وعدد',
  DINER: 'مطعم', 'SARAB LOGISTICS': 'سراب للنقل', 'DEPOT 2': 'مستودع ٢', DEPOT: 'مستودع', MOTEL: 'نُزُل',
  // old market (souq)
  SPICES: 'بهارات', TEXTILES: 'أقمشة', COPPER: 'نحاسيات', LAMPS: 'فوانيس', BAKERY: 'مخبز', PERFUME: 'عطور', POTTERY: 'فخار',
  'TEA HOUSE': 'مقهى الشاي', KHAN: 'خان', GRAIN: 'حبوب', WORKSHOP: 'ورشة', GOLD: 'ذهب', CARPETS: 'سجاد', 'SPICE MILL': 'مطحنة',
  DATES: 'تمور', SWEETS: 'حلويات', HERBS: 'عطارة', LEATHER: 'جلود', COFFEE: 'قهوة', CARAVAN: 'القافلة', STORES: 'مخازن',
  GARAGE: 'كراج', BRASS: 'نحاس', 'OLD SOUQ': 'السوق القديم',
};
/** short place name painted by the stencil and graffiti decals: [latin, arabic] per map id */
const MAP_TAG: Record<string, [string, string]> = { sarab: ['SARAB', 'سراب'], souq: ['SOUQ', 'السوق'] };
let TAG: [string, string] = ['SARAB', 'سراب'];
const EN_FONT = '"Arial Narrow", "Liberation Sans Narrow", Arial, "Liberation Sans", Helvetica, sans-serif';
const AR_FONT = '"Geeza Pro", "Noto Naskh Arabic", "Noto Sans Arabic", Tahoma, Arial, "DejaVu Sans", sans-serif';
function fitText(g: G, text: string, font: string, maxW: number, maxH: number, weight = 'bold') {
  let px = Math.max(4, Math.floor(maxH)); g.font = `${weight} ${px}px ${font}`;
  const w = g.measureText(text).width; if (w > maxW) { px = Math.max(4, Math.floor((px * maxW) / w)); g.font = `${weight} ${px}px ${font}`; }
  return px;
}
function paintSign(g: G, x: number, y: number, w: number, h: number, sp: SignSpec, r: R) {
  g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
  const base = sp.color;
  // faded paint: mix toward a sun-bleached grey
  g.fillStyle = hexMix(base, 0xcfc6b4, 0.28); g.fillRect(x, y, w, h);
  const light = ((base >> 16) & 255) + ((base >> 8) & 255) + (base & 255) > 520;
  const ink = light ? '#2a2622' : '#f1ead8';
  if (sp.style === 'street') { g.strokeStyle = '#e8e4d8'; g.lineWidth = h * 0.06; g.strokeRect(x + h * 0.08, y + h * 0.08, w - h * 0.16, h - h * 0.16); }
  else { g.strokeStyle = light ? 'rgba(40,35,30,.5)' : 'rgba(245,238,220,.7)'; g.lineWidth = Math.max(1.5, h * 0.045); g.strokeRect(x + h * 0.09, y + h * 0.09, w - h * 0.18, h - h * 0.18); }
  g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle';
  const pad = h * 0.18, iw = w - pad * 2, ih = h - pad * 2, aspect = w / h;
  const drawText = (t: string, cx: number, cy: number, mw: number, mh: number, font: string, condensed: boolean) => {
    fitText(g, t, font, condensed ? mw / 0.82 : mw, mh);
    // faded letters: draw char by char with random alpha so some letters are nearly gone
    if (condensed) { g.save(); g.translate(cx, cy); g.scale(0.82, 1); g.shadowColor = 'rgba(0,0,0,.25)'; g.shadowOffsetY = mh * 0.04; g.fillText(t, 0, 0); g.restore(); }
    else { g.shadowColor = 'rgba(0,0,0,.25)'; g.fillText(t, cx, cy); g.shadowColor = 'transparent'; }
  };
  if (sp.style === 'price') {
    drawText(sp.text, x + w / 2, y + h * 0.14, iw, h * 0.16, EN_FONT, true);
    const rows = ['91  1.85', '95  1.98', 'DSL 1.72'];
    rows.forEach((t, i) => { g.fillStyle = '#1d1f1e'; g.fillRect(x + w * 0.12, y + h * (0.27 + i * 0.2), w * 0.76, h * 0.16); g.fillStyle = '#e6c25a'; fitText(g, t, 'monospace', w * 0.7, h * 0.13); g.fillText(t, x + w / 2, y + h * (0.35 + i * 0.2)); });
    if (sp.ar) { g.fillStyle = ink; fitText(g, sp.ar, AR_FONT, iw, h * 0.1); g.fillText(sp.ar, x + w / 2, y + h * 0.9); }
  } else if (sp.ar && aspect >= 6.5) {
    drawText(sp.text, x + pad + iw * 0.31, y + h / 2, iw * 0.6, ih * 0.92, EN_FONT, true);
    g.fillStyle = ink; fitText(g, sp.ar, AR_FONT, iw * 0.33, ih * 0.95); g.fillText(sp.ar, x + pad + iw * 0.82, y + h / 2 + ih * 0.04);
    g.fillRect(x + pad + iw * 0.635, y + h * 0.25, Math.max(1, h * 0.03), h * 0.5);
  } else if (sp.ar) {
    drawText(sp.text, x + w / 2, y + pad + ih * 0.3, iw, ih * 0.6, EN_FONT, true);
    g.fillStyle = ink; fitText(g, sp.ar, AR_FONT, iw * 0.8, ih * 0.36); g.fillText(sp.ar, x + w / 2, y + pad + ih * 0.8);
  } else drawText(sp.text, x + w / 2, y + h / 2, iw, ih * 0.85, EN_FONT, true);
  g.shadowColor = 'transparent';
  // weathering: chipped paint, rust from the bolts, sun bleach, dirt at the bottom
  for (let i = 0; i < (w * h) / 900; i++) { const px = x + r() * w, py = y + r() * h, rad = 1 + r() * Math.max(2, h * 0.05); g.fillStyle = r() < 0.55 ? 'rgba(200,192,176,.55)' : 'rgba(120,70,35,.45)'; g.beginPath(); g.ellipse(px, py, rad, rad * (0.4 + r() * 0.6), r() * 3, 0, 7); g.fill(); }
  for (const bx of [x + h * 0.05, x + w - h * 0.05]) {
    const gr = g.createLinearGradient(0, y + h * 0.1, 0, y + h); gr.addColorStop(0, 'rgba(120,55,20,.6)'); gr.addColorStop(1, 'rgba(120,55,20,0)');
    g.fillStyle = gr; g.fillRect(bx - h * 0.02, y + h * 0.1, h * 0.04, h * 0.85);
    g.fillStyle = '#3a3530'; g.beginPath(); g.arc(bx, y + h * 0.1, Math.max(1, h * 0.025), 0, 7); g.fill();
  }
  const gr = g.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, 'rgba(255,250,235,.12)'); gr.addColorStop(0.6, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(70,55,35,.3)');
  g.fillStyle = gr; g.fillRect(x, y, w, h);
  if (r() < 0.6) { const lx = x + w * (0.2 + r() * 0.6), lw = h * 0.5; g.fillStyle = hexMix(base, 0xcfc6b4, 0.35); g.globalAlpha = 0.75; g.fillRect(lx, y + h * 0.2, lw, h * 0.6); g.globalAlpha = 1; } // a letter faded out
  g.restore();
}
/** shelf-pack the signs into the layer; returns uv rects by key */
function paintSigns(g: G, s: number, r: R, signs: SignSpec[]): Map<string, [number, number, number, number]> {
  const out = new Map<string, [number, number, number, number]>();
  fill(g, s, '#6d6a62');
  const uniq: SignSpec[] = []; for (const sp of signs) if (!uniq.some((u) => u.key === sp.key)) uniq.push(sp);
  const area = uniq.reduce((a, sp) => a + sp.w * sp.h, 0) || 1;
  let k = Math.sqrt((0.82 * s * s) / area);
  for (let tries = 0; tries < 12; tries++, k *= 0.92) {
    const sorted = uniq.slice().sort((a, b) => b.h - a.h), rects: [SignSpec, number, number, number, number][] = [];
    let x = 0, y = 0, rowH = 0, ok = true;
    for (const sp of sorted) {
      const w = Math.min(s, Math.ceil(sp.w * k) + 2), h = Math.ceil(sp.h * k) + 2;
      if (x + w > s) { x = 0; y += rowH; rowH = 0; }
      if (y + h > s) { ok = false; break; }
      rects.push([sp, x, y, w, h]); x += w; rowH = Math.max(rowH, h);
    }
    if (!ok) continue;
    for (const [sp, rx, ry, w, h] of rects) { paintSign(g, rx + 1, ry + 1, w - 2, h - 2, sp, r); out.set(sp.key, [(rx + 2) / s, 1 - (ry + h - 2) / s, (rx + w - 2) / s, 1 - (ry + 2) / s]); }
    break;
  }
  return out;
}

// ------------------------------------------------------------------ layer table
interface LayerDef { nrm: number; rough: [number, number] }
const DEFS: Record<number, LayerDef> = {
  [L.plaster]: { nrm: 2.2, rough: [0.92, 0.1] }, [L.plaster2]: { nrm: 2.6, rough: [0.92, 0.1] }, [L.paint]: { nrm: 1.2, rough: [0.82, 0.1] },
  [L.wallpaper]: { nrm: 0.6, rough: [0.78, 0.1] }, [L.woodfloor]: { nrm: 2.0, rough: [0.62, 0.3] }, [L.tile]: { nrm: 3.0, rough: [0.38, 0.4] },
  [L.tile2]: { nrm: 2.6, rough: [0.45, 0.4] }, [L.carpet]: { nrm: 1.6, rough: [1, 0] }, [L.concrete]: { nrm: 2.2, rough: [0.9, 0.15] },
  [L.roof]: { nrm: 3.0, rough: [0.95, 0.05] }, [L.corrugated]: { nrm: 4.0, rough: [0.55, 0.5] }, [L.planks]: { nrm: 2.8, rough: [0.9, 0.1] },
  [L.crate]: { nrm: 2.6, rough: [0.85, 0.1] }, [L.container]: { nrm: 4.0, rough: [0.6, 0.3] }, [L.steel]: { nrm: 1.4, rough: [0.5, 0.4] },
  [L.grating]: { nrm: 4.0, rough: [0.55, 0.3] }, [L.hay]: { nrm: 3.0, rough: [1, 0] }, [L.soil]: { nrm: 3.0, rough: [1, 0] },
  [L.sandbag]: { nrm: 2.4, rough: [1, 0] }, [L.fabric]: { nrm: 1.4, rough: [0.95, 0.05] }, [L.rust]: { nrm: 3.0, rough: [0.85, 0.2] },
  [L.signs]: { nrm: 0.6, rough: [0.7, 0.2] }, [L.misc]: { nrm: 1.2, rough: [0.55, 0.3] }, [L.rock]: { nrm: 3.2, rough: [0.9, 0.15] },
  [L.bark]: { nrm: 3.5, rough: [0.95, 0.05] }, [L.asphalt]: { nrm: 2.4, rough: [0.88, 0.2] }, [L.sand]: { nrm: 1.8, rough: [1, 0] },
  [L.gravel]: { nrm: 2.6, rough: [0.9, 0.15] }, [L.paving]: { nrm: 3.0, rough: [0.88, 0.15] }, [L.brick]: { nrm: 3.0, rough: [0.9, 0.1] },
  [L.ceiling]: { nrm: 1.2, rough: [0.9, 0.05] }, [L.dirt]: { nrm: 2.4, rough: [1, 0] }, [L.stone]: { nrm: 3.0, rough: [0.85, 0.2] },
  [L.palm]: { nrm: 3.5, rough: [0.95, 0.05] },
};
export const NLAYERS = 34;

export interface TexSet {
  albedo: THREE.DataArrayTexture; normal: THREE.DataArrayTexture | null;
  decal: THREE.DataTexture; foliage: THREE.DataTexture;
  signs: Map<string, [number, number, number, number]>;
  ms: number;
}
export interface TexOpts { size: number; nsize: number; decal: number; foliage: number }

/** paint every layer, build the arrays (albedo+rough, normals), decal atlas and foliage */
export async function buildTextures(ctx: KitCtx, def: MapDef, signs: SignSpec[], o: TexOpts): Promise<TexSet> {
  const t0 = performance.now(), s = o.size, ns = o.nsize, n = NLAYERS;
  TAG = MAP_TAG[def.id] ?? [def.name.toUpperCase(), def.nameAr];
  const kit = makeKit();
  const alb = new Uint8Array(s * s * 4 * n), nrm = ns > 0 ? new Uint8Array(ns * ns * 4 * n) : null;
  const [cv, g] = canvas(s);
  const lum = new Float32Array(s * s), nl = ns > 0 && ns !== s ? new Float32Array(ns * ns) : lum;
  let signRects = new Map<string, [number, number, number, number]>();
  void def;
  // index helpers for the wrapping Sobel filter (no modulo in the inner loop)
  const xmA = new Int32Array(Math.max(ns, 1)), xpA = new Int32Array(Math.max(ns, 1));
  for (let x = 0; x < ns; x++) { xmA[x] = (x - 1 + ns) % ns; xpA[x] = (x + 1) % ns; }
  const rLut = new Uint8Array(256);
  for (let li = 0; li < n; li++) {
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, s, s);
    const r = rng(1000 + li * 77);
    if (li === L.signs) signRects = paintSigns(g, s, r, signs);
    else if (li === L.misc) paintMisc(g, s, r);
    else P[li](g, s, r, kit);
    const d = g.getImageData(0, 0, s, s).data, df = DEFS[li], off = li * s * s * 4;
    // roughness (alpha) from luminance through a lookup table
    for (let v = 0; v < 256; v++) rLut[v] = Math.max(8, Math.min(255, Math.round((df.rough[0] + df.rough[1] * (v / 255 - 0.5)) * 255)));
    for (let y = 0; y < s; y++) {
      const src = y * s * 4, row = (s - 1 - y) * s, dst = off + row * 4; // flip rows: canvas top = v 1
      for (let x = 0, i = src, j = dst; x < s; x++, i += 4, j += 4) {
        const R0 = d[i], G0 = d[i + 1], B0 = d[i + 2], lb = (R0 * 77 + G0 * 150 + B0 * 29) >> 8;
        alb[j] = R0; alb[j + 1] = G0; alb[j + 2] = B0; alb[j + 3] = rLut[lb];
        lum[row + x] = (R0 * 0.299 + G0 * 0.587 + B0 * 0.114) * (1 / 255);
      }
    }
    if (li === L.misc) { // glass cell: glossy
      const [u0, v0, u1, v1] = miscUV(MISC.glass, 0);
      for (let y = Math.floor(v0 * s); y < Math.ceil(v1 * s); y++) for (let x = Math.floor(u0 * s); x < Math.ceil(u1 * s); x++) alb[off + (y * s + x) * 4 + 3] = 40;
    }
    if (nrm) {
      if (nl !== lum) { // box-downsample luminance
        const f = s / ns;
        for (let y = 0; y < ns; y++) for (let x = 0; x < ns; x++) { let a = 0; for (let q = 0; q < f; q++) for (let p = 0; p < f; p++) a += lum[(y * f + q) * s + x * f + p]; nl[y * ns + x] = a / (f * f); }
      }
      const st = df.nrm * (ns / 256) * 0.25, no = li * ns * ns * 4;
      for (let y = 0; y < ns; y++) {
        const ym = ((y - 1 + ns) % ns) * ns, y0 = y * ns, yp = ((y + 1) % ns) * ns;
        for (let x = 0, j = no + y0 * 4; x < ns; x++, j += 4) {
          const xm = xmA[x], xp = xpA[x];
          // rows are already flipped: +y index = +v (up)
          const dx = (nl[ym + xp] + 2 * nl[y0 + xp] + nl[yp + xp]) - (nl[ym + xm] + 2 * nl[y0 + xm] + nl[yp + xm]);
          const dy = (nl[yp + xm] + 2 * nl[yp + x] + nl[yp + xp]) - (nl[ym + xm] + 2 * nl[ym + x] + nl[ym + xp]);
          const nx = -dx * st, ny = -dy * st, il = 127.5 / Math.sqrt(nx * nx + ny * ny + 1);
          nrm[j] = nx * il + 127.5; nrm[j + 1] = ny * il + 127.5; nrm[j + 2] = il + 127.5; nrm[j + 3] = 255;
        }
      }
    }
    if (li % 6 === 5) await new Promise((res) => setTimeout(res, 0));
  }
  cv.width = cv.height = 1;
  const mk = (data: Uint8Array, sz: number, srgb: boolean) => {
    const t = new THREE.DataArrayTexture(data, sz, sz, n);
    t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
    t.anisotropy = ctx.maxAniso; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t;
  };
  const albedo = mk(alb, s, true), normal = nrm ? mk(nrm, ns, false) : null;
  const decal = rgbaTex(ctx, o.decal, paintDecals, 31);
  const foliage = rgbaTex(ctx, o.foliage, paintFoliage, 32);
  return { albedo, normal, decal, foliage, signs: signRects, ms: performance.now() - t0 };
}

// ------------------------------------------------------------------ RGBA textures (decals, foliage)
/** paint with transparency, dilate colour into transparent texels (no dark fringes), upload as DataTexture */
function rgbaTex(ctx: KitCtx, s: number, painter: (g: G, s: number, r: R) => void, seed: number) {
  const [cv, g] = canvas(s); painter(g, s, rng(seed));
  const img = g.getImageData(0, 0, s, s), d = img.data;
  // dilate rgb into transparent pixels (3 passes)
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const i = (y * s + x) * 4; if (d[i + 3] > 8) continue;
      let R0 = 0, G0 = 0, B0 = 0, c = 0, j = 0;
      if (x + 1 < s) { j = i + 4; if (d[j + 3] > 8 || (d[j] | d[j + 1] | d[j + 2])) { R0 += d[j]; G0 += d[j + 1]; B0 += d[j + 2]; c++; } }
      if (x > 0) { j = i - 4; if (d[j + 3] > 8 || (d[j] | d[j + 1] | d[j + 2])) { R0 += d[j]; G0 += d[j + 1]; B0 += d[j + 2]; c++; } }
      if (y + 1 < s) { j = i + s * 4; if (d[j + 3] > 8 || (d[j] | d[j + 1] | d[j + 2])) { R0 += d[j]; G0 += d[j + 1]; B0 += d[j + 2]; c++; } }
      if (y > 0) { j = i - s * 4; if (d[j + 3] > 8 || (d[j] | d[j + 1] | d[j + 2])) { R0 += d[j]; G0 += d[j + 1]; B0 += d[j + 2]; c++; } }
      if (c) { d[i] = R0 / c; d[i + 1] = G0 / c; d[i + 2] = B0 / c; }
    }
  }
  const out = new Uint8Array(s * s * 4);
  for (let y = 0; y < s; y++) out.set(d.subarray(y * s * 4, (y + 1) * s * 4), (s - 1 - y) * s * 4);
  cv.width = cv.height = 1;
  const t = new THREE.DataTexture(out, s, s, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.anisotropy = Math.min(4, ctx.maxAniso); t.needsUpdate = true; return t;
}

function paintDecals(g: G, s: number, r: R) {
  g.clearRect(0, 0, s, s);
  const c = s / 4, k = s / 1024;
  const cell = (i: number, fn: (x: number, y: number) => void) => { const x = (i % 4) * c, y = Math.floor(i / 4) * c; g.save(); g.beginPath(); g.rect(x + 2, y + 2, c - 4, c - 4); g.clip(); fn(x, y); g.restore(); };
  const crack = (x: number, y: number, n: number) => {
    g.strokeStyle = 'rgba(20,18,16,.85)'; g.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      let px = x + c / 2, py = y + c / 2, a = r() * 6.28; g.lineWidth = (1.5 + r() * 2) * k;
      g.beginPath(); g.moveTo(px, py);
      for (let q = 0; q < 14; q++) { a += (r() - 0.5) * 0.9; px += Math.cos(a) * c * 0.035; py += Math.sin(a) * c * 0.035; g.lineTo(px, py); if (r() < 0.12) { g.stroke(); g.lineWidth *= 0.7; g.beginPath(); g.moveTo(px, py); } }
      g.stroke();
    }
  };
  cell(DEC.crackA, (x, y) => crack(x, y, 5));
  cell(DEC.crackB, (x, y) => { crack(x, y, 3); g.strokeStyle = 'rgba(20,18,16,.6)'; g.lineWidth = 2 * k; for (let i = 0; i < 6; i++) { g.beginPath(); g.moveTo(x + r() * c, y + r() * c); g.lineTo(x + r() * c, y + r() * c); g.stroke(); } });
  cell(DEC.oil, (x, y) => { for (let i = 0; i < 9; i++) { const px = x + c * (0.3 + r() * 0.4), py = y + c * (0.3 + r() * 0.4), rad = c * (0.08 + r() * 0.18); const gr = g.createRadialGradient(px, py, 0, px, py, rad); gr.addColorStop(0, 'rgba(15,13,12,.55)'); gr.addColorStop(0.7, 'rgba(15,13,12,.3)'); gr.addColorStop(1, 'rgba(15,13,12,0)'); g.fillStyle = gr; g.fillRect(px - rad, py - rad, rad * 2, rad * 2); } });
  cell(DEC.sand, (x, y) => {
    const gs = () => (r() + r() + r()) / 3; // centre-weighted
    for (let i = 0; i < 34; i++) {
      const px = x + c * (0.12 + gs() * 0.76), py = y + c * (0.28 + gs() * 0.44), rx = c * (0.07 + r() * 0.16), ry = rx * (0.16 + r() * 0.16);
      g.save(); g.translate(px, py); g.rotate((r() - 0.5) * 0.25); g.scale(rx, ry);
      const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1); gr.addColorStop(0, 'rgba(206,178,134,.3)'); gr.addColorStop(1, 'rgba(206,178,134,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(0, 0, 1, 0, 7); g.fill(); g.restore();
    }
    for (let i = 0; i < 900 * k * k + 200; i++) {
      const px = x + c * (0.1 + gs() * 0.8), py = y + c * (0.22 + gs() * 0.56);
      g.fillStyle = `rgba(${r() < 0.5 ? '150,118,80' : '228,206,166'},${0.25 + r() * 0.3})`; g.fillRect(px, py, (1 + r()) * k, (1 + r()) * k);
    }
  });
  cell(DEC.blob, (x, y) => { const gr = g.createRadialGradient(x + c / 2, y + c / 2, 0, x + c / 2, y + c / 2, c * 0.48); gr.addColorStop(0, 'rgba(0,0,0,.62)'); gr.addColorStop(0.5, 'rgba(0,0,0,.4)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(x, y, c, c); });
  cell(DEC.blobRect, (x, y) => { // soft rectangle via an offset shadow (ctx.filter is not available everywhere)
    g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = c * 0.12; g.shadowOffsetX = 4 * s; g.fillStyle = '#000';
    g.fillRect(x + c * 0.16 - 4 * s, y + c * 0.16, c * 0.68, c * 0.68); g.shadowColor = 'transparent'; g.shadowBlur = 0; g.shadowOffsetX = 0;
  });
  cell(DEC.scorch, (x, y) => { for (let i = 0; i < 14; i++) { const px = x + c * (0.35 + r() * 0.3), py = y + c * (0.35 + r() * 0.3), rad = c * (0.1 + r() * 0.25); const gr = g.createRadialGradient(px, py, 0, px, py, rad); gr.addColorStop(0, 'rgba(10,8,6,.5)'); gr.addColorStop(1, 'rgba(10,8,6,0)'); g.fillStyle = gr; g.fillRect(px - rad, py - rad, rad * 2, rad * 2); } });
  cell(DEC.streak, (x, y) => { for (let i = 0; i < 16; i++) { const px = x + c * (0.15 + r() * 0.7), w = (3 + r() * 12) * k, len = c * (0.4 + r() * 0.6); const gr = g.createLinearGradient(0, y, 0, y + len); gr.addColorStop(0, 'rgba(70,50,30,.5)'); gr.addColorStop(1, 'rgba(70,50,30,0)'); g.fillStyle = gr; g.fillRect(px, y, w, len); } });
  const spray = (x: number, y: number, col: string, fn: () => void) => { g.save(); g.strokeStyle = col; g.fillStyle = col; g.lineCap = 'round'; g.lineJoin = 'round'; g.shadowColor = col; g.shadowBlur = 4 * k; fn(); g.restore(); void x; void y; };
  cell(DEC.graffA, (x, y) => spray(x, y, 'rgba(40,70,140,.85)', () => { g.lineWidth = 12 * k; g.beginPath(); g.moveTo(x + c * 0.12, y + c * 0.65); for (let i = 0; i < 9; i++) g.lineTo(x + c * (0.15 + i * 0.09), y + c * (0.35 + r() * 0.35)); g.stroke(); g.lineWidth = 6 * k; g.beginPath(); g.arc(x + c * 0.8, y + c * 0.35, c * 0.08, 0, 7); g.stroke(); }));
  cell(DEC.graffB, (x, y) => spray(x, y, 'rgba(150,30,25,.85)', () => { g.font = `bold ${c * 0.34}px ${AR_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(TAG[1], x + c / 2, y + c * 0.48); g.lineWidth = 5 * k; g.beginPath(); g.moveTo(x + c * 0.15, y + c * 0.78); g.lineTo(x + c * 0.85, y + c * 0.74); g.stroke(); }));
  cell(DEC.graffC, (x, y) => spray(x, y, 'rgba(25,25,25,.85)', () => { g.lineWidth = 9 * k; g.font = `bold ${c * 0.3}px ${EN_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('X 13', x + c / 2, y + c * 0.45); g.beginPath(); g.moveTo(x + c * 0.2, y + c * 0.72); g.lineTo(x + c * 0.8, y + c * 0.72); g.lineTo(x + c * 0.7, y + c * 0.64); g.moveTo(x + c * 0.8, y + c * 0.72); g.lineTo(x + c * 0.7, y + c * 0.8); g.stroke(); }));
  cell(DEC.poster, (x, y) => {
    g.fillStyle = '#e4d9bf'; g.beginPath(); g.moveTo(x + c * 0.2, y + c * 0.1); g.lineTo(x + c * 0.8, y + c * 0.1); g.lineTo(x + c * 0.8, y + c * 0.62); g.lineTo(x + c * 0.66, y + c * 0.7); g.lineTo(x + c * 0.6, y + c * 0.9); g.lineTo(x + c * 0.2, y + c * 0.9); g.closePath(); g.fill();
    g.fillStyle = '#b8452e'; g.fillRect(x + c * 0.25, y + c * 0.16, c * 0.5, c * 0.22); g.fillStyle = '#2a2a2a'; for (let i = 0; i < 6; i++) g.fillRect(x + c * 0.26, y + c * (0.45 + i * 0.07), c * (0.25 + r() * 0.25), c * 0.03);
    g.fillStyle = 'rgba(120,90,50,.25)'; g.fillRect(x + c * 0.2, y + c * 0.1, c * 0.6, c * 0.8);
  });
  cell(DEC.holes, (x, y) => { for (let i = 0; i < 12; i++) { const px = x + c * (0.2 + r() * 0.6), py = y + c * (0.2 + r() * 0.6), rad = (3 + r() * 4) * k; g.fillStyle = 'rgba(200,190,175,.6)'; g.beginPath(); g.arc(px, py, rad * 2.2, 0, 7); g.fill(); g.fillStyle = 'rgba(25,22,20,.95)'; g.beginPath(); g.arc(px, py, rad, 0, 7); g.fill(); } });
  cell(DEC.litter, (x, y) => { for (let i = 0; i < 16; i++) { const px = x + c * (0.15 + r() * 0.7), py = y + c * (0.15 + r() * 0.7), w = c * (0.05 + r() * 0.1), h = w * (0.6 + r() * 0.8); g.save(); g.translate(px, py); g.rotate(r() * 6); g.fillStyle = ['rgba(235,228,210,.95)', 'rgba(200,180,140,.95)', 'rgba(150,40,30,.9)', 'rgba(60,90,120,.9)'][i % 4]; g.fillRect(-w / 2, -h / 2, w, h); g.restore(); } });
  cell(DEC.line, (x, y) => { g.fillStyle = 'rgba(240,238,228,.88)'; g.fillRect(x, y + c * 0.3, c, c * 0.4); g.globalCompositeOperation = 'destination-out'; for (let i = 0; i < 34; i++) { g.fillStyle = `rgba(0,0,0,${0.15 + r() * 0.45})`; g.beginPath(); g.ellipse(x + r() * c, y + c * (0.3 + r() * 0.4), (3 + r() * 12) * k, (1.5 + r() * 5) * k, r() * 3, 0, 7); g.fill(); } for (let i = 0; i < 400 * k; i++) { g.fillStyle = `rgba(0,0,0,${0.3 + r() * 0.5})`; g.fillRect(x + r() * c, y + c * (0.3 + r() * 0.4), 1.5 * k, 1.5 * k); } g.globalCompositeOperation = 'source-over'; });
  cell(DEC.stencil, (x, y) => { g.fillStyle = 'rgba(30,30,30,.85)'; g.font = `bold ${c * 0.36}px ${EN_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(TAG[0], x + c / 2, y + c * 0.42); g.font = `bold ${c * 0.2}px ${AR_FONT}`; g.fillText(TAG[1], x + c / 2, y + c * 0.75); });
}

function paintFoliage(g: G, s: number, r: R) {
  g.clearRect(0, 0, s, s);
  const hw = s / 2, cx = hw / 2;
  // palm frond (left half): rachis bottom -> top with pinnate leaflets
  for (let i = 0; i < 52; i++) {
    const t = 0.05 + (i / 52) * 0.93, y = s * (1 - t), len = hw * 0.46 * Math.sin(Math.PI * Math.min(1, t * 1.12)) * (0.82 + r() * 0.22);
    for (const side of [-1, 1]) {
      const dry = r() < 0.1, hue = dry ? [160, 130, 70] : [72 + r() * 40, 108 + r() * 36, 44 + r() * 18];
      const ex = cx + side * len, ey = y - len * (0.3 + r() * 0.3), wd = (1.8 + t * 2.4) * (s / 512);
      const gr = g.createLinearGradient(cx, y, ex, ey); gr.addColorStop(0, rgbS(hue[0] * 0.65, hue[1] * 0.65, hue[2] * 0.65)); gr.addColorStop(1, rgbS(hue[0] + 45, hue[1] + 30, hue[2]));
      g.fillStyle = gr; g.beginPath(); g.moveTo(cx, y - wd); g.quadraticCurveTo((cx + ex) / 2, (y + ey) / 2 - wd * 1.5, ex, ey); g.quadraticCurveTo((cx + ex) / 2, (y + ey) / 2 + wd, cx, y + wd); g.fill();
    }
  }
  g.strokeStyle = '#6c6a32'; g.lineWidth = 4 * (s / 512); g.beginPath(); g.moveTo(cx, s); g.lineTo(cx, s * 0.02); g.stroke();
  // acacia clump (right top): dense small leaflets in an irregular disc (seen from above / side)
  const ax = hw + hw / 2, ay = hw / 2;
  for (let i = 0; i < 1400; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * hw * 0.46, px = ax + Math.cos(a) * d, py = ay + Math.sin(a) * d * 0.9;
    if (d > hw * 0.3 && r() < 0.35) continue;
    const v = r(); g.fillStyle = v < 0.3 ? 'rgba(70,92,40,.95)' : v < 0.7 ? 'rgba(96,120,52,.95)' : 'rgba(132,150,70,.95)';
    g.beginPath(); g.ellipse(px, py, (3 + r() * 3) * (s / 512), (1.5 + r() * 1.5) * (s / 512), r() * 3, 0, 7); g.fill();
  }
  g.strokeStyle = 'rgba(70,52,36,.9)'; g.lineWidth = 2 * (s / 512); for (let i = 0; i < 9; i++) { const a = r() * 6.28; g.beginPath(); g.moveTo(ax, ay); g.lineTo(ax + Math.cos(a) * hw * 0.35, ay + Math.sin(a) * hw * 0.3); g.stroke(); }
  // dry frond / grass tuft (right bottom): brown blades from the bottom centre
  const bx = hw + hw / 2;
  for (let i = 0; i < 70; i++) {
    const a = -Math.PI / 2 + (r() - 0.5) * 1.6, l = hw * (0.25 + r() * 0.45), x0 = bx + (r() - 0.5) * hw * 0.2;
    const v = 120 + r() * 70; g.strokeStyle = rgbS(v, v * 0.82, v * 0.55, 0.95); g.lineWidth = (1.5 + r() * 2) * (s / 512);
    g.beginPath(); g.moveTo(x0, s - 2); g.quadraticCurveTo(x0 + Math.cos(a) * l * 0.5, s - 2 + Math.sin(a) * l * 0.6, x0 + Math.cos(a) * l + (r() - 0.5) * 20, s - 2 + Math.sin(a) * l); g.stroke();
  }
}
export { hexS };
