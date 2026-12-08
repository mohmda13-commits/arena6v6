// Draws the non-custom collision boxes with detailed visuals that stay inside (or flush with) each box:
// walls classified per face as exterior/interior, slabs with ceilings, roofs, stairs, rails, columns,
// furniture, containers, fences, sandbags, barriers and other props.
import * as THREE from 'three';
import type { Box } from '../../../shared/maps/types';
import { type BuildCtx, H, yawOf, type Rect } from './ctx';
import { Acc, at, mixc, mulc, rgb, type FaceKey, type FO, type RGB } from './geo';
import { L, MISC, S, miscUV, DEC, decUV } from './tex';
import { decalQuadH, decalQuadV } from './decals';
import { drawFountain } from './market';

export const INT_K = 0.8; // interior surfaces get less sky light
const PAINTS = [0xeadfc6, 0xd9e2d2, 0xd5dfe6, 0xecd5c2, 0xdfd9ce, 0xe8dcb4, 0xcbdcd5, 0xe3cfd0];
const WOODS = [0x8a5f3a, 0x6e4a2e, 0x9a7048, 0x5d4030];
const FABRICS = [0x7a3b32, 0x3e5a6e, 0x6b6a3c, 0x8a6a48, 0x4f4a5e, 0x9a8a6a];

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** interior finish for a building (by its roof box) and floor */
export function interior(roof: Box | null, y: number, mat = 'plaster'): FO & { ceil: RGB } {
  if (mat === 'metal') return { l: L.corrugated, c: rgb(0xb9bcbc, INT_K), s: S[L.corrugated], ceil: rgb(0xb4b7b7, 0.85) };
  if (mat === 'wood') return { l: L.planks, c: rgb(0xb59775, INT_K), s: S[L.planks], ceil: rgb(0xa88e70, 0.9) };
  if (mat === 'stone') return { l: L.stone, c: rgb(0xeee4d2, INT_K * 1.1), s: S[L.stone], ceil: rgb(0xeae2d4, 0.95) };
  if (!roof) return { l: L.paint, c: rgb(0xdfd9ce, INT_K), s: S[L.paint], ceil: rgb(0xeeeae2, 0.98) };
  const fl = y > 3 ? 1 : 0, hx = roof.min[0], hz = roof.min[2];
  const col = PAINTS[Math.floor(H(hx, hz, 17 + fl) * PAINTS.length)];
  const span = Math.min(roof.max[0] - roof.min[0], roof.max[2] - roof.min[2]);
  const paper = span < 11 && H(hx, hz, 5 + fl) < 0.5;
  return { l: paper ? L.wallpaper : L.paint, c: rgb(col, INT_K), s: S[paper ? L.wallpaper : L.paint], ceil: rgb(0xf0ece4, 0.98) };
}

/** exterior finish of a wall box */
function exterior(c: BuildCtx, b: Box, ground: boolean): FO {
  const col = b.color ?? 0xd8d2c4;
  if (b.mat === 'metal') return { l: L.corrugated, c: rgb(col, 1.08), s: S[L.corrugated], ao: ground ? 1.2 : 0, aoK: 0.6 };
  if (b.mat === 'wood') return { l: L.planks, c: rgb(col, 1.15), s: S[L.planks], ao: ground ? 0.9 : 0, aoK: 0.55 };
  if (b.mat === 'stone') return { l: L.stone, c: rgb(col, 1.12), s: S[L.stone], ao: ground ? 1.1 : 0, aoK: 0.6 };
  // per building plaster variant (by colour + rough location)
  const v = H(Math.round(b.min[0] / 24), Math.round(b.min[2] / 24), col & 255) < 0.45 ? L.plaster2 : L.plaster;
  return { l: v, c: rgb(col), s: S[v], ao: ground ? 0.9 : 0, aoK: 0.52 };
}

/** colour of the parapet/trim above a roof box (building colour) */
function roofColor(c: BuildCtx, b: Box): number | undefined {
  let col: number | undefined;
  c.probe.each(b.min[0], b.min[2], b.max[0], b.max[2], (o) => { if (o.mat === 'trim' && Math.abs(o.min[1] - b.max[1]) < 0.05 && o.color !== undefined) { col = o.color; return true; } });
  return col;
}

// ------------------------------------------------------------------ walls
function drawWall(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, cy = (y0 + y1) / 2;
  const alongX = x1 - x0 >= z1 - z0;
  const ground = y0 <= c.T(cx, cz) + 0.08;
  if (b.mat === 'iwall2') { // bathroom partition: tiles both sides
    const fo: FO = { l: L.tile, c: rgb(0xdfe6ea, INT_K), s: 1.2, ao: 0.2, aoK: 0.7 };
    A.box(x0, y0, z0, x1, y1, z1, fo); return;
  }
  const fA: FaceKey = alongX ? 'pz' : 'px', fB: FaceKey = alongX ? 'nz' : 'nx';
  const out = 0.32;
  const rA = c.probe.roofAbove(alongX ? cx : x1 + out, cy, alongX ? z1 + out : cz), rB = c.probe.roofAbove(alongX ? cx : x0 - out, cy, alongX ? z0 - out : cz);
  const isInt = b.mat === 'iwall';
  const ext = exterior(c, b, ground);
  const roof = rA ?? rB ?? c.probe.roofAbove(cx, cy, cz);
  const inn = interior(roof, cy, b.mat);
  const inFO: FO = { l: inn.l, c: inn.c, s: inn.s, ao: y0 < 0.05 || Math.abs(y0 - 3.2) < 0.05 || Math.abs(y0 - 3.6) < 0.05 ? 0.2 : 0, aoK: 0.6, tp: 0.35, tpK: 0.82 };
  const sideA = isInt || rA ? inFO : ext, sideB = isInt || rB ? inFO : ext;
  const ends = isInt ? inFO : { ...ext, ao: ext.ao ? 0.5 : 0 };
  const caps: FO = isInt ? { l: inn.l, c: inn.c, s: inn.s } : { l: ext.l, c: mulc(ext.c, 0.92), s: ext.s };
  const spec: Partial<Record<FaceKey, FO>> = { py: caps, ny: caps };
  spec[fA] = sideA; spec[fB] = sideB;
  for (const k of ['px', 'nx', 'pz', 'nz'] as FaceKey[]) if (!spec[k]) spec[k] = ends;
  A.box(x0, y0, z0, x1, y1, z1, spec);
  // exterior plinth band and floor-line band (details on the exterior faces)
  if (b.mat === 'plaster' && !isInt) {
    const D = c.detail.at(cx, cz), bandC = mulc(ext.c, 0.8), t = 0.025;
    const fo: FO = { l: L.concrete, c: bandC, s: 2 };
    for (const [side, r] of [[1, rA], [-1, rB]] as const) {
      if (r) continue;
      const bands: [number, number][] = [];
      if (ground) bands.push([y0, y0 + 0.38]);
      for (const yb of [3.2, 3.6]) if (y0 <= yb - 0.05 && y1 >= yb + 0.2 && yb > 1) bands.push([yb - 0.02, yb + 0.18]);
      for (const [ya, yb] of bands) {
        if (alongX) { const zf = side > 0 ? z1 : z0; D.box(x0, ya, side > 0 ? zf : zf - t, x1, yb, side > 0 ? zf + t : zf, { all: fo, [side > 0 ? 'nz' : 'pz']: null }); }
        else { const xf = side > 0 ? x1 : x0; D.box(side > 0 ? xf : xf - t, ya, z0, side > 0 ? xf + t : xf, yb, z1, { all: fo, [side > 0 ? 'nx' : 'px']: null }); }
      }
    }
  }
}

/** fill the small notch where two perpendicular wall boxes meet at a building corner */
export function cornerFills(boxes: readonly Box[]): Box[] {
  const walls = boxes.filter((b) => (b.mat === 'plaster' || b.mat === 'metal' || b.mat === 'wood' || b.mat === 'stone') && Math.min(b.max[0] - b.min[0], b.max[2] - b.min[2]) < 0.6);
  const xs = walls.filter((b) => b.max[0] - b.min[0] > b.max[2] - b.min[2]), zs = walls.filter((b) => b.max[0] - b.min[0] <= b.max[2] - b.min[2]);
  const out: Box[] = [], E = 0.02;
  for (const a of xs) for (const b of zs) {
    const y0 = Math.max(a.min[1], b.min[1]), y1 = Math.min(a.max[1], b.max[1]); if (y1 - y0 < 0.1) continue;
    for (const ax of [a.min[0], a.max[0]]) {
      if (ax < b.min[0] - E || ax > b.max[0] + E) continue;
      for (const bz of [b.min[2], b.max[2]]) {
        if (bz < a.min[2] - E || bz > a.max[2] + E) continue;
        // notch: x between a's end and b's outer face, z between a's outer face and b's end
        const nx0 = ax === a.min[0] ? b.min[0] : ax, nx1 = ax === a.min[0] ? ax : b.max[0];
        const nz0 = bz === b.min[2] ? a.min[2] : bz, nz1 = bz === b.min[2] ? bz : a.max[2];
        if (nx1 - nx0 > 0.01 && nz1 - nz0 > 0.01 && nx1 - nx0 < 0.6 && nz1 - nz0 < 0.6) out.push({ min: [nx0, y0, nz0], max: [nx1, y1, nz1], mat: a.mat, color: a.color });
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------ slabs, roofs, trims
function drawRoof(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const tc = roofColor(c, b);
  let wallMat = 'plaster';
  c.probe.each(x0, z0, x1, z1, (o) => { if ((o.mat === 'metal' || o.mat === 'wood') && Math.abs(o.max[1] - y0) < 0.05) { wallMat = o.mat; return true; } });
  const inn = interior(b, y0 - 1, wallMat);
  const top: FO = { l: L.roof, c: rgb(0xd8d4cc, 0.9 + H(cx, cz, 3) * 0.15), s: S[L.roof] };
  const bottom: FO = wallMat === 'metal' ? { l: L.corrugated, c: rgb(0x9a9e9e, 0.62), s: 2, rot: true } : { l: L.ceiling, c: inn.ceil, s: S[L.ceiling] };
  const side: FO = tc !== undefined ? { l: L.concrete, c: rgb(tc, 0.78), s: 2 } : wallMat === 'wood' ? { l: L.planks, c: rgb(0x6a5040), s: 2, rot: true } : { l: L.concrete, c: rgb(0xb0aaa0), s: 2 };
  A.box(x0, y0, z0, x1, y1, z1, { py: top, ny: bottom, px: side, nx: side, pz: side, nz: side });
  // cornice band around the roof edge (hides the slab/wall step)
  if (tc !== undefined) {
    const D = c.main.at(cx, cz), k = 0.06, fo: FO = { l: L.concrete, c: rgb(tc, 0.86), s: 2 };
    D.box(x0 - k, y0 - 0.04, z0 - k, x1 + k, y0 + 0.16, z0, fo); D.box(x0 - k, y0 - 0.04, z1, x1 + k, y0 + 0.16, z1 + k, fo);
    D.box(x0 - k, y0 - 0.04, z0, x0, y0 + 0.16, z1, fo); D.box(x1, y0 - 0.04, z0, x1 + k, y0 + 0.16, z1, fo);
  }
  if (wallMat === 'metal') trusses(c, b);
}
function trusses(c: BuildCtx, b: Box) {
  const [x0, y0, z0] = b.min, [x1, , z1] = b.max, alongX = x1 - x0 >= z1 - z0, len = alongX ? x1 - x0 : z1 - z0, span = alongX ? z1 - z0 : x1 - x0;
  const col: FO = { l: L.steel, c: rgb(0x6d7276, 0.7), s: 1.5 };
  for (let t = 3; t < len - 1; t += 4) {
    const A = c.detail.at(alongX ? x0 + t : (x0 + x1) / 2, alongX ? (z0 + z1) / 2 : z0 + t);
    const p = (s: number): [number, number] => (alongX ? [x0 + t, z0 + s] : [x0 + s, z0 + t]);
    // bottom chord + top chord edges + diagonals as thin boxes/tubes
    const yb = y0 - 1.2, n = Math.max(4, Math.round(span / 2));
    const pts: [number, number, number][] = [];
    for (let i = 0; i <= n; i++) { const [x, z] = p(0.3 + (i / n) * (span - 0.6)); pts.push([x, i % 2 ? y0 - 0.08 : yb, z]); }
    A.tube(pts, 0.05, 4, col);
    const [ax, az] = p(0.3), [bx, bz] = p(span - 0.3);
    A.tube([[ax, yb, az], [bx, yb, bz]], 0.06, 4, col);
    A.tube([[ax, y0 - 0.08, az], [bx, y0 - 0.08, bz]], 0.06, 4, col);
  }
}
function drawSlab(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const roof = c.probe.roofAbove(cx, y1 + 0.1, cz), inn = interior(roof, y0 - 1);
  const inside = !!roof;
  const top: FO = inside ? { l: L.concrete, c: rgb(0xb8b2a8, INT_K), s: 3 } : { l: L.tile2, c: rgb(0xd8d0c0), s: 2 };
  const bottom: FO = inside ? { l: L.ceiling, c: inn.ceil, s: S[L.ceiling] } : { l: L.concrete, c: rgb(0xc8c2b6, 0.8), s: 3 };
  const side: FO = inside ? { l: inn.l, c: inn.c, s: inn.s } : { l: L.plaster, c: rgb(0xe2ddd2), s: 3 };
  A.box(x0, y0, z0, x1, y1, z1, { py: top, ny: bottom, px: side, nx: side, pz: side, nz: side });
}
function drawTrim(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max;
  const col = rgb(b.color ?? 0xd8d2c4);
  const v = H(Math.round(b.min[0] / 24), Math.round(b.min[2] / 24), (b.color ?? 0) & 255) < 0.45 ? L.plaster2 : L.plaster;
  A.box(x0, y0, z0, x1, y1, z1, { all: { l: v, c: col, s: 3 }, py: { l: L.concrete, c: rgb(0xcfc9bd), s: 2 } });
  // coping cap
  const k = 0.035;
  A.box(x0 - k, y1, z0 - k, x1 + k, y1 + 0.05, z1 + k, { l: L.concrete, c: rgb(0xd5d0c5), s: 2 });
}

// ------------------------------------------------------------------ stairs, rails, columns, steps
function drawStairs(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  if (b.mat === 'mstairs') {
    const tread: FO = { l: L.grating, c: rgb(0xb0b0aa), s: 1 }, side: FO = { l: L.steel, c: rgb(0x5d6468, 0.75), s: 1.5 };
    A.box(x0, y0, z0, x1, y1, z1, { all: side, py: tread }); return;
  }
  const roof = c.probe.roofAbove(cx, y1 - 0.05, cz);
  const tread: FO = roof ? { l: L.woodfloor, c: rgb(0xa07a58, INT_K), s: 1.2 } : { l: L.tile2, c: rgb(0xd9d2c4), s: 2 };
  const side: FO = roof ? { l: L.concrete, c: rgb(0xb0a796, INT_K), s: 2, ao: y0 < 0.05 ? 0.25 : 0, aoK: 0.6 } : { l: L.concrete, c: rgb(0xc4beb2), s: 2, ao: 0.4, aoK: 0.6 };
  A.box(x0, y0, z0, x1, y1, z1, { all: side, py: tread });
  // nosing lip around each tread (hidden where it runs into the next step or a wall)
  if (Math.min(x1 - x0, z1 - z0) < 0.7) {
    const D = c.detail.at(cx, cz), fo: FO = { l: L.concrete, c: rgb(0x9a958c, roof ? INT_K : 1), s: 1 }, e = 0.012;
    D.box(x0 - e, y1 - 0.035, z0 - e, x1 + e, y1 + 0.004, z1 + e, { all: fo, py: null, ny: null });
  }
}
function drawRail(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const t = Math.min(x1 - x0, z1 - z0), alongX = x1 - x0 >= z1 - z0;
  const roof = c.probe.roofAbove(cx, y1, cz);
  if (t >= 0.3) { // bridge parapet: concrete
    A.box(x0, y0, z0, x1, y1, z1, { l: L.concrete, c: rgb(0xc9c3b6), s: 3, ao: 0.3, aoK: 0.7 });
    const D = c.detail.at(cx, cz); D.box(x0, y1, z0 - 0.02, x1, y1 + 0.06, z1 + 0.02, { l: L.concrete, c: rgb(0xd6d0c4), s: 2 }); return;
  }
  const below = c.probe.solidAt(cx, y0 - 0.05, cz);
  if (roof && below?.mat !== 'catwalk') { // interior balustrade: half wall with wooden handrail
    const inn = interior(roof, y0 + 0.5);
    A.box(x0, y0, z0, x1, y1 - 0.06, z1, { l: inn.l, c: inn.c, s: inn.s });
    A.box(alongX ? x0 : x0 - 0.02, y1 - 0.06, alongX ? z0 - 0.02 : z0, alongX ? x1 : x1 + 0.02, y1, alongX ? z1 + 0.02 : z1, { l: L.woodfloor, c: rgb(0x8a5f3a), s: 1, rot: alongX });
    return;
  }
  if (below?.mat === 'floor') {
    // town hall balcony: plaster balustrade with stone cap
    A.box(x0, y0, z0, x1, y1 - 0.08, z1, { l: L.plaster, c: rgb(0xe2ddd2), s: 3 });
    A.box(x0 - 0.04, y1 - 0.08, z0 - 0.04, x1 + 0.04, y1, z1 + 0.04, { l: L.stone, c: rgb(0xd8d0c0), s: 2 });
    return;
  }
  // steel railing: posts + top rail + mesh/sheet infill (solid like the collision)
  const len = alongX ? x1 - x0 : z1 - z0, n = Math.max(1, Math.round(len / 1.5));
  const steel: FO = { l: L.steel, c: rgb(0x4f5b55, 0.9), s: 1.5 };
  const D = c.main.at(cx, cz);
  for (let i = 0; i <= n; i++) {
    const s = (i / n) * len, px = alongX ? x0 + s : cx, pz = alongX ? cz : z0 + s;
    D.box(px - (alongX ? 0.03 : t / 2), y0, pz - (alongX ? t / 2 : 0.03), px + (alongX ? 0.03 : t / 2), y1, pz + (alongX ? t / 2 : 0.03), steel);
  }
  D.box(x0, y1 - 0.05, z0, x1, y1, z1, steel);
  const inset = 0.015;
  D.box(alongX ? x0 : x0 + inset, y0 + 0.08, alongX ? z0 + inset : z0, alongX ? x1 : x1 - inset, y1 - 0.08, alongX ? z1 - inset : z1, { l: L.grating, c: rgb(0x77807a, 0.8), s: 0.8 });
}
function drawColumn(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = Math.min(x1 - x0, z1 - z0), h = y1 - y0;
  if (w >= 0.55) { // classical column: square base + capital, round shaft
    const stone: FO = { l: L.stone, c: rgb(0xe0d8c8), s: 2 };
    A.box(x0, y0, z0, x1, y0 + 0.35, z1, stone); A.box(x0 + 0.03, y0 + 0.35, z0 + 0.03, x1 - 0.03, y0 + 0.45, z1 - 0.03, stone);
    A.cyl(cx, y0 + 0.45, cz, w * 0.42, w * 0.37, h - 0.85, 14, { l: L.plaster, c: rgb(0xe8e3d8), s: 2, caps: 'none', ao: 0.6, aoK: 0.75 });
    A.box(x0 + 0.04, y1 - 0.4, z0 + 0.04, x1 - 0.04, y1 - 0.25, z1 - 0.04, stone); A.box(x0, y1 - 0.25, z0, x1, y1, z1, stone);
    return;
  }
  if (w >= 0.45) { // canopy column: white cladding with red bands
    A.box(x0, y0, z0, x1, y1, z1, { l: L.steel, c: rgb(0xe8e6e0), s: 1.5, ao: 0.5, aoK: 0.6 });
    const D = c.detail.at(cx, cz), red: FO = { l: L.steel, c: rgb(0xb8361f), s: 1.5 };
    for (const yb of [0.25, y1 - 0.9]) D.box(x0 - 0.01, yb, z0 - 0.01, x1 + 0.01, yb + 0.22, z1 + 0.01, { all: red, py: null, ny: null });
    D.box(x0 - 0.03, y0, z0 - 0.03, x1 + 0.03, y0 + 0.2, z1 + 0.03, { l: L.concrete, c: rgb(0xb4aea4), s: 1 });
    return;
  }
  // steel post with base plate
  A.box(x0 + 0.02, y0, z0 + 0.02, x1 - 0.02, y1, z1 - 0.02, { l: L.steel, c: rgb(0x5a6266, 0.9), s: 1.5, ao: 0.4, aoK: 0.7 });
  A.box(x0 - 0.04, y0, z0 - 0.04, x1 + 0.04, y0 + 0.02, z1 + 0.04, { l: L.steel, c: rgb(0x4a5054), s: 1 });
}
function drawStep(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max;
  if (y1 - y0 < 0.25 && Math.min(x1 - x0, z1 - z0) < 1.5) { // fuel island
    A.box(x0, y0, z0, x1, y1, z1, { all: { l: L.concrete, c: rgb(0xd8d4ca), s: 2 }, py: { l: L.concrete, c: rgb(0xc8c4ba), s: 2 } });
    const D = c.detail.at((x0 + x1) / 2, (z0 + z1) / 2), yel: FO = { l: L.steel, c: rgb(0xd6a52a), s: 1 };
    D.box(x0 - 0.01, y0 + 0.02, z0 - 0.01, x1 + 0.01, y1 - 0.02, z1 + 0.01, { all: yel, py: null, ny: null });
    return;
  }
  A.box(x0, y0, z0, x1, y1, z1, { all: { l: L.stone, c: rgb(0xd5cdbd), s: 2 }, py: { l: L.stone, c: rgb(0xcfc7b6), s: 2 } });
}

// ------------------------------------------------------------------ furniture (fits inside the box)
/** side of the box closest to a wall: returns outward dir of the back [dx, dz] */
function backDir(c: BuildCtx, b: Box): [number, number] {
  const [x0, y0, z0] = b.min, [x1, , z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, y = y0 + 0.6, k = 0.25;
  const wall = (o: Box) => o.mat === 'plaster' || o.mat === 'iwall' || o.mat === 'metal' || o.mat === 'wood' || o.mat === 'iwall2' || o.mat === 'stone';
  const cand: [number, number, number, number][] = [[1, 0, x1 + k, cz], [-1, 0, x0 - k, cz], [0, 1, cx, z1 + k], [0, -1, cx, z0 - k]];
  const longX = x1 - x0 >= z1 - z0;
  cand.sort((p, q) => (longX ? Math.abs(q[1]) - Math.abs(p[1]) : Math.abs(q[0]) - Math.abs(p[0]))); // prefer long sides
  for (const [dx, dz, px, pz] of cand) if (c.probe.solidAt(px, y, pz, (o) => !wall(o))) return [dx, dz];
  return longX ? [0, 1] : [1, 0];
}
function withLocal(As: Acc[], b: Box, back: [number, number], fn: (w: number, d: number, h: number) => void) {
  // local frame: x along the length, +z toward the back (wall), origin at box centre bottom
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const yaw = yawOf(-back[1], back[0]) + Math.PI; // local +z = back direction
  const alongX = Math.abs(back[1]) > 0.5;
  const w = alongX ? x1 - x0 : z1 - z0, d = alongX ? z1 - z0 : x1 - x0;
  for (const A of As) A.push(at(cx, y0, cz, yaw));
  fn(w, d, y1 - y0);
  for (const A of As) A.pop();
}
function drawTable(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const wood = rgb(WOODS[Math.floor(H(cx, cz, 1) * WOODS.length)], INT_K);
  const top: FO = { l: L.woodfloor, c: wood, s: 1.2 }, leg: FO = { l: L.woodfloor, c: mulc(wood, 0.8), s: 1 };
  A.box(x0, y1 - 0.05, z0, x1, y1, z1, top);
  A.box(x0 + 0.05, y1 - 0.14, z0 + 0.05, x1 - 0.05, y1 - 0.05, z1 - 0.05, { all: leg, py: null });
  const l = 0.06;
  for (const [px, pz] of [[x0 + 0.06, z0 + 0.06], [x1 - 0.06 - l, z0 + 0.06], [x0 + 0.06, z1 - 0.06 - l], [x1 - 0.06 - l, z1 - 0.06 - l]]) A.box(px, y0, pz, px + l, y1 - 0.14, pz + l, { all: leg, py: null, ny: null });
  // items on top
  const D = c.detail.at(cx, cz), r = (k: number) => H(cx, cz, 40 + k);
  for (let i = 0; i < 3; i++) {
    const px = lerp(x0 + 0.2, x1 - 0.2, r(i)), pz = lerp(z0 + 0.15, z1 - 0.15, r(i + 9));
    if (r(i + 20) < 0.5) D.cyl(px, y1, pz, 0.035, 0.03, 0.22 + r(i + 30) * 0.08, 6, { l: L.misc, m: 'r', r: miscUV(MISC.glass), c: rgb(r(i + 4) < 0.5 ? 0x3a6a3a : 0x6a4a2a), caps: 'top' });
    else D.box(px - 0.12, y1, pz - 0.16, px + 0.12, y1 + 0.006, pz + 0.16, { l: L.fabric, c: rgb(0xe8e2d0), s: 1 });
  }
}
function drawShelf(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const free2 = (x1 - x0) * (z1 - z0) > 2.5 && Math.min(x1 - x0, z1 - z0) > 0.9; // free standing gondola
  const back = backDir(c, b);
  const metal = c.probe.roofAbove(cx, y1, cz) && (x1 - x0 > 3 || z1 - z0 > 3);
  const frame: FO = metal ? { l: L.steel, c: rgb(0x8a9090, INT_K), s: 1 } : { l: L.woodfloor, c: rgb(WOODS[Math.floor(H(cx, cz, 2) * 4)], INT_K), s: 1 };
  const D = c.detail.at(cx, cz);
  withLocal([A, D], b, back, (w, d, h) => {
    const hw = w / 2, hd = d / 2, t = 0.03;
    A.box(-hw, 0, -hd, -hw + t, h, hd, frame); A.box(hw - t, 0, -hd, hw, h, hd, frame);
    if (!free2) A.box(-hw + t, 0, hd - t, hw - t, h, hd, frame); else A.box(-hw + t, 0, -0.02, hw - t, h, 0.02, frame);
    const n = Math.max(2, Math.round(h / 0.42));
    for (let i = 0; i <= n; i++) {
      const y = i === n ? h - t : (i / n) * h; A.box(-hw + t, y, -hd, hw - t, y + t, hd - (free2 ? 0 : t), frame);
      if (i < n) { // goods
        const gh = Math.min(0.34, h / n - 0.06), r = H(cx + i, cz, 7);
        if (r < 0.82) {
          const rect = miscUV(MISC.goods);
          for (const side of free2 ? [-1, 1] : [-1]) {
            const zf = free2 ? side * (hd - 0.02) : -hd + 0.03 + (d - 0.1) * 0.5;
            const g0 = -hw + t + 0.04 + r * 0.3, g1 = hw - t - 0.04 - H(cx, cz + i, 8) * 0.4;
            if (g1 - g0 < 0.2) continue;
            const zz0 = free2 ? (side < 0 ? zf : 0.03) : -hd + 0.03, zz1 = free2 ? (side < 0 ? -0.03 : zf) : zf;
            D.box(g0, y + t, Math.min(zz0, zz1), g1, y + t + gh, Math.max(zz0, zz1), { all: { l: L.crate, m: 'f', c: rgb(0xb09070, INT_K) }, [side < 0 ? 'nz' : 'pz']: { l: L.misc, m: 'r', r: [rect[0], rect[1], rect[0] + (rect[2] - rect[0]) * Math.min(1, (g1 - g0) / 1.2), rect[1] + (rect[3] - rect[1]) * 0.5], c: rgb(0xffffff, INT_K) } });
          }
        }
      }
    }
  });
}
function drawCounter(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const body = rgb(H(cx, cz, 3) < 0.5 ? 0x8a6a4a : 0xc8c0b0, INT_K);
  A.box(x0 + 0.04, y0 + 0.1, z0 + 0.04, x1 - 0.04, y1 - 0.04, z1 - 0.04, { l: L.woodfloor, c: body, s: 1.5, rot: true });
  A.box(x0 + 0.08, y0, z0 + 0.08, x1 - 0.08, y0 + 0.1, z1 - 0.08, { l: L.steel, c: rgb(0x3a3a3a, INT_K), s: 1 });
  A.box(x0, y1 - 0.04, z0, x1, y1, z1, { l: L.tile2, c: rgb(0xb8b0a4, INT_K), s: 1.5 });
  if (H(cx, cz, 9) < 0.6) { // cash register / box on top
    const D = c.detail.at(cx, cz), px = lerp(x0 + 0.3, x1 - 0.3, H(cx, cz, 10)), pz = lerp(z0 + 0.25, z1 - 0.25, H(cx, cz, 11));
    D.box(px - 0.2, y1, pz - 0.18, px + 0.2, y1 + 0.16, pz + 0.18, { l: L.steel, c: rgb(0x3d3f42, INT_K), s: 1 });
    D.box(px - 0.15, y1 + 0.16, pz - 0.05, px + 0.15, y1 + 0.3, pz + 0.1, { l: L.steel, c: rgb(0x2a2c2e, INT_K), s: 1 });
  }
}
function drawBed(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const longX = x1 - x0 >= z1 - z0;
  const frame: FO = { l: L.woodfloor, c: rgb(0x6e4a2e, INT_K), s: 1 };
  const fab = rgb(FABRICS[Math.floor(H(cx, cz, 4) * FABRICS.length)], INT_K * 0.95);
  A.box(x0, y0, z0, x1, y0 + 0.3, z1, { all: frame, py: null });
  A.box(x0 + 0.03, y0 + 0.3, z0 + 0.03, x1 - 0.03, y1 - 0.05, z1 - 0.03, { l: L.fabric, c: rgb(0xe0d8c8, INT_K), s: 1 });
  // blanket over 2/3, pillow at the head (pick the end touching a wall)
  const headPos = longX ? (c.probe.solidAt(x1 + 0.2, y0 + 0.5, cz) ? 1 : -1) : (c.probe.solidAt(cx, y0 + 0.5, z1 + 0.2) ? 1 : -1);
  const D = c.detail.at(cx, cz);
  if (longX) {
    const hx = headPos > 0 ? x1 : x0, bx0 = headPos > 0 ? x0 : x0 + (x1 - x0) * 0.32, bx1 = headPos > 0 ? x1 - (x1 - x0) * 0.32 : x1;
    A.box(bx0 - 0.01, y1 - 0.07, z0 + 0.01, bx1, y1 + 0.01, z1 - 0.01, { l: L.fabric, c: fab, s: 0.8 });
    D.box(headPos > 0 ? hx - 0.45 : hx + 0.05, y1 - 0.05, z0 + 0.12, headPos > 0 ? hx - 0.05 : hx + 0.45, y1 + 0.07, z1 - 0.12, { l: L.fabric, c: rgb(0xece6da, INT_K), s: 0.6 });
  } else {
    const hz = headPos > 0 ? z1 : z0, bz0 = headPos > 0 ? z0 : z0 + (z1 - z0) * 0.32, bz1 = headPos > 0 ? z1 - (z1 - z0) * 0.32 : z1;
    A.box(x0 + 0.01, y1 - 0.07, bz0 - 0.01, x1 - 0.01, y1 + 0.01, bz1, { l: L.fabric, c: fab, s: 0.8 });
    D.box(x0 + 0.12, y1 - 0.05, headPos > 0 ? hz - 0.45 : hz + 0.05, x1 - 0.12, y1 + 0.07, headPos > 0 ? hz - 0.05 : hz + 0.45, { l: L.fabric, c: rgb(0xece6da, INT_K), s: 0.6 });
  }
}
function drawSofa(c: BuildCtx, b: Box, A: Acc) {
  const [, , ,] = b.min; const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2;
  const fab: FO = { l: L.fabric, c: rgb(FABRICS[Math.floor(H(cx, cz, 5) * FABRICS.length)], INT_K), s: 0.7 };
  withLocal([A], b, backDir(c, b), (w, d, h) => {
    const hw = w / 2, hd = d / 2;
    A.box(-hw, 0, -hd, hw, 0.42, hd, fab);
    A.box(-hw, 0.42, hd - 0.2, hw, h, hd, fab);
    A.box(-hw, 0.42, -hd, -hw + 0.16, 0.62, hd - 0.2, fab); A.box(hw - 0.16, 0.42, -hd, hw, 0.62, hd - 0.2, fab);
    for (const s of [-1, 1]) A.box(s < 0 ? -hw + 0.17 : 0.01, 0.42, -hd + 0.03, s < 0 ? -0.01 : hw - 0.17, 0.5, hd - 0.21, { ...fab, c: mulc(fab.c, 1.08) });
  });
}
function drawRack(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const longX = x1 - x0 >= z1 - z0, len = longX ? x1 - x0 : z1 - z0, dep = longX ? z1 - z0 : x1 - x0;
  const blue: FO = { l: L.steel, c: rgb(0x2f5d8a, INT_K), s: 1 }, orange: FO = { l: L.steel, c: rgb(0xd0702a, INT_K), s: 1 };
  const D = c.detail.at(cx, cz);
  A.push(at(cx, y0, cz, longX ? 0 : Math.PI / 2));
  const hl = len / 2, hd = dep / 2, h = y1 - y0, bays = Math.max(1, Math.round(len / 2.6));
  for (let i = 0; i <= bays; i++) { const u = -hl + (i / bays) * len; for (const s of [-1, 1]) A.box(Math.max(-hl, u - 0.04), 0, s * hd - (s > 0 ? 0.08 : 0), Math.min(hl, u + 0.04), h, s * hd + (s < 0 ? 0.08 : 0), blue); }
  const levels = [0.15, h * 0.48, h - 0.1];
  for (const y of levels) for (const s of [-1, 1]) A.box(-hl, y, s * hd - (s > 0 ? 0.1 : 0), hl, y + 0.1, s * hd + (s < 0 ? 0.1 : 0), orange);
  A.pop();
  // pallets with goods on each level (detail)
  D.push(at(cx, y0, cz, longX ? 0 : Math.PI / 2));
  for (let li = 0; li < 2; li++) for (let i = 0; i < bays; i++) {
    if (H(cx + i, cz + li, 12) < 0.25) continue;
    const u0 = -hl + (i / bays) * len + 0.15, u1 = -hl + ((i + 1) / bays) * len - 0.15, y = levels[li] + 0.1, top = levels[li + 1] - 0.08;
    D.box(u0, y, -hd + 0.1, u1, y + 0.12, hd - 0.1, { l: L.woodfloor, c: rgb(0x9a7a52, INT_K), s: 1 });
    const gh = Math.min(top - y - 0.15, 0.9 + H(cx, cz + i, 13) * 0.4);
    if (gh > 0.2) D.box(u0 + 0.05, y + 0.12, -hd + 0.15, u1 - 0.05, y + 0.12 + gh, hd - 0.15, { all: { l: L.crate, m: 'f', c: rgb(H(cx + i, cz, 14) < 0.5 ? 0xc0a070 : 0x9aa0a0, INT_K) }, py: { l: L.fabric, c: rgb(0xb8a888, INT_K), s: 1 } });
  }
  D.pop();
}
function drawBench(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, longX = x1 - x0 >= z1 - z0;
  const wood: FO = { l: L.woodfloor, c: rgb(0x8a6440), s: 1, rot: !longX }, iron: FO = { l: L.steel, c: rgb(0x2f3436), s: 1 };
  const n = 4, len = longX ? x1 - x0 : z1 - z0, dep = longX ? z1 - z0 : x1 - x0;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * dep + 0.02, bb = ((i + 1) / n) * dep - 0.02;
    if (longX) A.box(x0, y1 - 0.05, z0 + a, x1, y1, z0 + bb, wood); else A.box(x0 + a, y1 - 0.05, z0, x0 + bb, y1, z1, wood);
  }
  for (const t of [0.12, len - 0.18]) { if (longX) A.box(x0 + t, y0, z0 + 0.04, x0 + t + 0.06, y1 - 0.05, z1 - 0.04, iron); else A.box(x0 + 0.04, y0, z0 + t, x1 - 0.04, y1 - 0.05, z0 + t + 0.06, iron); }
}
function drawPlanter(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max;
  A.box(x0, y0, z0, x1, y1, z1, { all: { l: L.stone, c: rgb(0xd2c8b4), s: 2, ao: 0.3, aoK: 0.6 }, py: null });
  const k = 0.14; A.box(x0 + k, y1 - 0.12, z0 + k, x1 - k, y1 - 0.11, z1 - k, { l: L.soil, c: rgb(0x9a7a58), s: 2, m: 'w' });
  A.box(x0, y1 - 0.11, z0, x1, y1, z0 + k, { l: L.stone, c: rgb(0xdcd2be), s: 2 }); A.box(x0, y1 - 0.11, z1 - k, x1, y1, z1, { l: L.stone, c: rgb(0xdcd2be), s: 2 });
  A.box(x0, y1 - 0.11, z0 + k, x0 + k, y1, z1 - k, { l: L.stone, c: rgb(0xdcd2be), s: 2 }); A.box(x1 - k, y1 - 0.11, z0 + k, x1, y1, z1 - k, { l: L.stone, c: rgb(0xdcd2be), s: 2 });
}
function drawCanopy(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const red: FO = { l: L.steel, c: rgb(0xb8361f), s: 2 };
  A.box(x0, y0, z0, x1, y1, z1, { px: red, nx: red, pz: red, nz: red, py: { l: L.roof, c: rgb(0xc8c4bc), s: 4 }, ny: { l: L.ceiling, c: rgb(0xe8e6e0, 0.85), s: 1.2 } });
  const D = c.main.at(cx, cz), white: FO = { l: L.steel, c: rgb(0xeeece6), s: 2 };
  D.box(x0 - 0.012, y0 + 0.04, z0 - 0.012, x1 + 0.012, y0 + 0.13, z1 + 0.012, { all: white, py: null, ny: null });
  const Dd = c.detail.at(cx, cz);
  for (let x = x0 + 1.5; x < x1 - 1; x += 3) for (let z = z0 + 1.5; z < z1 - 1; z += 2.5) Dd.box(x - 0.5, y0 - 0.05, z - 0.18, x + 0.5, y0, z + 0.18, { all: { l: L.steel, c: rgb(0x9a9c9c), s: 1 }, ny: { l: L.ceiling, c: rgb(0xfaf8f0), s: 1 } });
}
function drawPump(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, longX = x1 - x0 > z1 - z0;
  const body: FO = { l: L.steel, c: rgb(0xe4e2dc), s: 1 }, face: FO = { l: L.misc, m: 'r', r: miscUV(MISC.pump), c: rgb(0xffffff) };
  A.box(x0 + 0.02, y0, z0 + 0.02, x1 - 0.02, y0 + 0.15, z1 - 0.02, { l: L.concrete, c: rgb(0x9c968c), s: 1 });
  const fs = longX ? { pz: face, nz: face } : { px: face, nx: face };
  A.box(x0 + 0.05, y0 + 0.15, z0 + 0.05, x1 - 0.05, y1 - 0.25, z1 - 0.05, { all: body, ...fs });
  A.box(x0, y1 - 0.25, z0, x1, y1, z1, { l: L.steel, c: rgb(0xb8361f), s: 1 });
  // nozzles + hoses on both display sides (detail)
  const D = c.detail.at(cx, cz), hose: FO = { l: L.steel, c: rgb(0x1e1e1e), s: 1 };
  for (const s of [-1, 1]) {
    const nx = longX ? cx : cx + s * ((x1 - x0) / 2 - 0.02), nz = longX ? cz + s * ((z1 - z0) / 2 - 0.02) : cz;
    const off = longX ? [0.25, 0] : [0, 0.25];
    D.box(nx - 0.05 + off[0], y0 + 0.75, nz - 0.05 + off[1], nx + 0.05 + off[0], y0 + 0.95, nz + 0.05 + off[1], { l: L.steel, c: rgb(0x2a2a2a), s: 1 });
    const ox = longX ? 0 : s * 0.12, oz = longX ? s * 0.12 : 0;
    D.tube([[nx + off[0], y0 + 0.9, nz + off[1]], [nx + off[0] + ox, y0 + 0.5, nz + off[1] + oz], [nx + ox * 1.5 - off[0] * 0.5, y0 + 0.25, nz + oz * 1.5 - off[1] * 0.5], [nx - off[0], y0 + 1.1, nz - off[1]]], 0.022, 5, hose);
  }
}
function drawCrate(c: BuildCtx, b: Box, A: Acc, i: number) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const k = 0.006 + (i % 5) * 0.004; // tiny inset avoids coplanar faces between touching crates
  const roof = c.probe.roofAbove(cx, y1, cz), t = H(cx, cz + y0, 6);
  const col = t < 0.2 ? rgb(0x8a9468) : rgb(0xffffff, 0.86 + t * 0.2);
  A.box(x0 + k, y0, z0 + k, x1 - k, y1 - k * 0.5, z1 - k, { l: L.crate, m: 'f', c: roof ? mulc(col, INT_K) : col });
}
function drawTires(c: BuildCtx, b: Box) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const A = c.main.at(cx, cz), R = 0.34, nx = Math.max(1, Math.floor((x1 - x0) / (2 * R + 0.02))), nz = Math.max(1, Math.floor((z1 - z0) / (2 * R + 0.02))), ny = Math.max(1, Math.floor((y1 - y0) / 0.22));
  const rub: FO = { l: L.misc, m: 'r', r: miscUV(MISC.tire), c: rgb(0xffffff, 0.9), s: 1 };
  for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) {
    const px = x0 + ((i + 0.5) / nx) * (x1 - x0), pz = z0 + ((k + 0.5) / nz) * (z1 - z0);
    for (let j = 0; j < ny; j++) {
      const jx = (H(px, pz, j) - 0.5) * 0.08, jz = (H(pz, px, j) - 0.5) * 0.08, y = y0 + j * 0.22;
      if (j === ny - 1 && H(px, pz, 99) < 0.3) continue;
      tire(A, px + jx, y, pz + jz, R, rub);
    }
  }
}
export function tire(A: Acc, x: number, y: number, z: number, R: number, rub: FO, seg = 12) {
  A.cyl(x, y, z, R, R, 0.22, seg, { ...rub, caps: 'none' });
  // top/bottom rings
  for (const [yy, ny] of [[y + 0.22, 1], [y, -1]] as const) {
    const base = A.nv;
    for (let i = 0; i <= seg; i++) { const a = (i / seg) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a); A.v(x + ca * R, yy, z + sa * R, 0, ny, 0, rub.r![0], rub.r![1], rub.c); A.v(x + ca * R * 0.55, yy, z + sa * R * 0.55, 0, ny, 0, rub.r![2], rub.r![3], mulc(rub.c, 0.7)); }
    for (let i = 0; i < seg; i++) { const a = base + i * 2; ny > 0 ? A.q(a, a + 1, a + 3, a + 2) : A.q(a, a + 2, a + 3, a + 1); }
  }
  // inner wall (facing the hole)
  const base = A.nv, ri = R * 0.55, ic = mulc(rub.c, 0.55);
  for (let i = 0; i <= seg; i++) { const a = (i / seg) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a); A.v(x + ca * ri, y, z + sa * ri, -ca, 0, -sa, rub.r![2], rub.r![1], ic); A.v(x + ca * ri, y + 0.22, z + sa * ri, -ca, 0, -sa, rub.r![2], rub.r![3], ic); }
  for (let i = 0; i < seg; i++) { const a = base + i * 2; A.q(a, a + 2, a + 3, a + 1); }
}
function drawDumpster(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, longX = x1 - x0 >= z1 - z0;
  const col = rgb(b.color ?? 0x2f5a3a), body: FO = { l: L.steel, c: col, s: 1.2, ao: 0.3, aoK: 0.6 };
  A.push(at(cx, y0, cz, longX ? 0 : Math.PI / 2));
  const L2 = (longX ? x1 - x0 : z1 - z0) / 2, D2 = (longX ? z1 - z0 : x1 - x0) / 2, h = y1 - y0;
  // tapered body: profile in (z, y) extruded along x
  A.push(at(0, 0, 0, Math.PI / 2));
  A.prism([[-D2 + 0.12, 0.12], [D2 - 0.12, 0.12], [D2, h - 0.12], [-D2, h - 0.12]], -L2 + 0.05, L2 - 0.05, { ...body, caps: true });
  A.pop();
  A.box(-L2, h - 0.12, -D2, L2, h - 0.06, D2, { l: L.steel, c: mulc(col, 0.8), s: 1 });
  // lids (one slightly open)
  A.box(-L2 + 0.04, h - 0.06, -D2 + 0.02, -0.02, h, D2 - 0.02, { l: L.steel, c: rgb(0x2a2c2c), s: 1 });
  A.push(at(0.01, h - 0.06, -D2 + 0.02, 0)); A.push(new THREE.Matrix4().makeRotationX(0.25));
  A.box(0, 0, 0, L2 - 0.04, 0.05, 2 * D2 - 0.04, { l: L.steel, c: rgb(0x2a2c2c), s: 1 });
  A.pop(); A.pop();
  for (const s of [-1, 1]) for (const t of [-1, 1]) A.box(s * (L2 - 0.25) - 0.06, 0, t * (D2 - 0.25) - 0.06, s * (L2 - 0.25) + 0.06, 0.12, t * (D2 - 0.25) + 0.06, { l: L.steel, c: rgb(0x1e1e1e), s: 1 });
  A.pop();
}
function drawContainer(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, longX = x1 - x0 >= z1 - z0;
  const col = rgb(b.color ?? 0x6d7178), side: FO = { l: L.container, c: col, s: S[L.container], ao: y0 < 0.05 ? 0.5 : 0, aoK: 0.65 };
  const doorAtMax = H(cx, cz, 21) < 0.5;
  const door: FO = { l: L.misc, m: 'r', r: miscUV(MISC.contDoor), c: col };
  const spec: Partial<Record<FaceKey, FO | null>> = { all: side, ny: y0 > 0.05 ? null : side, py: { l: L.container, c: mulc(col, 0.95), s: 2.4, rot: !longX } } as any;
  if (longX) spec[doorAtMax ? 'px' : 'nx'] = door; else spec[doorAtMax ? 'pz' : 'nz'] = door;
  const e = 0.004; // keep inside the collision box
  A.box(x0 + e, y0 + e, z0 + e, x1 - e, y1 - e, z1 - e, spec as any);
  // frame: corner posts, top/bottom rails, castings (main: part of the silhouette)
  const fr: FO = { l: L.steel, c: mulc(col, 0.75), s: 1 }, t = 0.11, p = 0.012;
  for (const [px, pz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) {
    const sx = px === x0 ? 1 : -1, sz = pz === z0 ? 1 : -1;
    A.box(Math.min(px - sx * p, px + sx * t), y0, Math.min(pz - sz * p, pz + sz * t), Math.max(px - sx * p, px + sx * t), y1, Math.max(pz - sz * p, pz + sz * t), fr);
  }
  for (const y of [y0, y1 - 0.12]) {
    if (longX) for (const z of [z0 - p, z1 - 0.1]) A.box(x0 + t, y, z, x1 - t, y + 0.12, z + 0.1 + p, fr);
    else for (const x of [x0 - p, x1 - 0.1]) A.box(x, y, z0 + t, x + 0.1 + p, y + 0.12, z1 - t, fr);
  }
  // lock rods on the door end (detail)
  const D = c.detail.at(cx, cz), rod: FO = { l: L.steel, c: rgb(0x3a3c3c), s: 1 };
  const ex = longX ? (doorAtMax ? x1 + 0.03 : x0 - 0.03) : 0, ez = longX ? 0 : doorAtMax ? z1 + 0.03 : z0 - 0.03;
  for (const f of [0.18, 0.36, 0.64, 0.82]) {
    const across = (longX ? z0 : x0) + f * (longX ? z1 - z0 : x1 - x0);
    if (longX) D.cyl(ex, y0 + 0.1, across, 0.025, 0.025, y1 - y0 - 0.2, 5, { ...rod, caps: 'none' }); else D.cyl(across, y0 + 0.1, ez, 0.025, 0.025, y1 - y0 - 0.2, 5, { ...rod, caps: 'none' });
  }
  // stencil / rust decal on a long side
  if (H(cx, cz, 22) < 0.6) {
    const dec = c.decal.at(cx, cz), r = decUV(H(cx, cz, 23) < 0.5 ? DEC.stencil : DEC.streak);
    if (longX) decalQuadV(dec, cx + (H(cx, cz, 24) - 0.5) * 2, y0 + 1.5, H(cx, cz, 25) < 0.5 ? z1 + 0.01 : z0 - 0.01, 1.6, 1.6, 0, H(cx, cz, 25) < 0.5 ? 1 : -1, r, rgb(0xffffff));
    else decalQuadV(dec, H(cx, cz, 25) < 0.5 ? x1 + 0.01 : x0 - 0.01, y0 + 1.5, cz + (H(cx, cz, 24) - 0.5) * 2, 1.6, 1.6, H(cx, cz, 25) < 0.5 ? 1 : -1, 0, r, rgb(0xffffff));
  }
}
function drawFence(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, longX = x1 - x0 >= z1 - z0, len = longX ? x1 - x0 : z1 - z0;
  const junk = cx < -57 && cz > -31 && cz < 3;
  const n = Math.max(1, Math.round(len / 2.4));
  const post: FO = { l: L.woodfloor, c: rgb(0x6a5440), s: 1 };
  const D = c.main.at(cx, cz);
  for (let i = 0; i <= n; i++) {
    const s = (i / n) * len, px = longX ? x0 + s : cx, pz = longX ? cz : z0 + s, hw = 0.06;
    const pxa = Math.max(x0, px - hw), pxb = Math.min(x1, px + hw), pza = Math.max(z0, pz - hw), pzb = Math.min(z1, pz + hw);
    D.box(longX ? pxa : x0, y0, longX ? z0 : pza, longX ? pxb : x1, y1 + 0.08, longX ? z1 : pzb, junk ? { l: L.steel, c: rgb(0x5a4a3a), s: 1 } : post);
  }
  if (junk) { // corrugated sheets with ragged heights
    for (let i = 0; i < n; i++) {
      const s0 = (i / n) * len, s1 = ((i + 1) / n) * len, top = y1 + H(cx + i, cz, 30) * 0.5, col = rgb(H(cx, cz + i, 31) < 0.5 ? 0x8a6a50 : 0x9a9a92, 0.9);
      const fo: FO = { l: L.corrugated, c: col, s: 2 };
      if (longX) A.box(x0 + s0, y0, cz - 0.02, x0 + s1, top, cz + 0.02, fo); else A.box(cx - 0.02, y0, z0 + s0, cx + 0.02, top, z0 + s1, fo);
    }
    return;
  }
  const farm = cz > 44;
  const boards: FO = { l: L.planks, c: rgb(farm ? 0xa89878 : 0xc2b49a, 0.92), s: 2, ao: 0.4, aoK: 0.65 };
  if (longX) A.box(x0, y0, cz - 0.025, x1, y1, cz + 0.025, boards); else A.box(cx - 0.025, y0, z0, cx + 0.025, y1, z1, boards);
  // top rail
  if (longX) D.box(x0, y1 - 0.06, z0, x1, y1, z1, post); else D.box(x0, y1 - 0.06, z0, x1, y1, z1, { ...post, rot: true });
}
function drawSandbags(c: BuildCtx, b: Box) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, longX = x1 - x0 >= z1 - z0;
  const A = c.main.at(cx, cz), len = longX ? x1 - x0 : z1 - z0, dep = longX ? z1 - z0 : x1 - x0, h = y1 - y0;
  const rows = Math.max(2, Math.round(h / 0.16)), rh = h / rows, bl = 0.56, cols = Math.max(1, Math.round(len / bl)), cw = len / cols;
  A.push(at(cx, y0, cz, longX ? 0 : Math.PI / 2));
  for (let r = 0; r < rows; r++) {
    const off = r % 2 ? cw / 2 : 0, depthN = r === rows - 1 ? 1 : 2;
    for (let k = 0; k < depthN; k++) {
      const z0b = depthN === 1 ? -dep * 0.3 : -dep / 2 + (k * dep) / 2, z1b = depthN === 1 ? dep * 0.3 : -dep / 2 + ((k + 1) * dep) / 2;
      for (let i = -1; i < cols; i++) {
        let a = -len / 2 + i * cw + off, bb = a + cw; a = Math.max(-len / 2, a); bb = Math.min(len / 2, bb); if (bb - a < 0.15) continue;
        const shade = 0.85 + H(cx + i, cz + r, k) * 0.25;
        bag(A, a + 0.01, bb - 0.01, r * rh, (r + 1) * rh, z0b + 0.01, z1b - 0.01, rgb(0xd0bc96, shade));
      }
    }
  }
  A.pop();
}
function bag(A: Acc, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, col: RGB) {
  const h = y1 - y0, d = z1 - z0, k = Math.min(h, d) * 0.3;
  const prof: [number, number][] = [[z0 + k, y0], [z1 - k, y0], [z1, y0 + h * 0.45], [z1 - k * 0.6, y1], [z0 + k * 0.6, y1], [z0, y0 + h * 0.45]];
  // profile (z, y) extruded along x: build in a rotated frame
  A.push(at(0, 0, 0, -Math.PI / 2));
  A.prism(prof.map(([z, y]) => [z, y] as [number, number]), x0, x1, { l: L.sandbag, c: col, s: 0.6 });
  A.pop();
}
function drawBarrier(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, longX = x1 - x0 >= z1 - z0;
  const L2 = (longX ? x1 - x0 : z1 - z0) / 2, D2 = (longX ? z1 - z0 : x1 - x0) / 2, h = y1 - y0;
  A.push(at(cx, y0, cz, longX ? -Math.PI / 2 : 0));
  // jersey profile in (x = across, y) extruded along z (= length)
  A.prism([[-D2, 0], [D2, 0], [D2, 0.08], [D2 * 0.72, 0.3], [D2 * 0.3, h], [-D2 * 0.3, h], [-D2 * 0.72, 0.3], [-D2, 0.08]], -L2 + 0.02, L2 - 0.02, { l: L.concrete, c: rgb(0xcfcac0), s: 2, ao: 0.35, aoK: 0.6 });
  A.pop();
  // faded red stripes on both sloped faces
  const D = c.detail.at(cx, cz), red = rgb(0xa8402e, 0.9), rr = miscUV(MISC.doorMetal);
  const wAt = (y: number) => (y <= 0.3 ? D2 * 0.72 : D2 * (0.72 - 0.42 * ((y - 0.3) / (h - 0.3)))) + 0.006;
  const ya = h * 0.6, yb = h * 0.78, wa = wAt(ya), wb = wAt(yb);
  D.push(at(cx, y0, cz, longX ? -Math.PI / 2 : 0));
  for (let i = 0; i < 3; i++) {
    const s0 = -L2 + 0.25 + (i * (2 * L2 - 0.5)) / 3, s1 = s0 + (2 * L2 - 0.5) / 6;
    const uv: [number, number][] = [[rr[0], rr[1]], [rr[2], rr[1]], [rr[2], rr[3]], [rr[0], rr[3]]];
    D.quad([wa, ya, s1], [wa, ya, s0], [wb, yb, s0], [wb, yb, s1], uv, red, L.steel);
    D.quad([-wa, ya, s0], [-wa, ya, s1], [-wb, yb, s1], [-wb, yb, s0], uv, red, L.steel);
  }
  D.pop();
}
function drawCatwalk(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, longX = x1 - x0 >= z1 - z0;
  const steel: FO = { l: L.steel, c: rgb(0x5d6468, 0.85), s: 1.5 };
  A.box(x0, y0, z0, x1, y1, z1, { all: steel, py: { l: L.grating, c: rgb(0xb4b2ac), s: 1.2 }, ny: { l: L.grating, c: rgb(0x7a7a76, 0.8), s: 1.2 } });
  if (y0 < 1) return;
  const D = c.detail.at(cx, cz), len = longX ? x1 - x0 : z1 - z0;
  for (let t = 0.6; t < len; t += 1.5) { // joists below
    if (longX) D.box(x0 + t - 0.04, y0 - 0.18, z0 + 0.05, x0 + t + 0.04, y0, z1 - 0.05, steel); else D.box(x0 + 0.05, y0 - 0.18, z0 + t - 0.04, x1 - 0.05, y0, z0 + t + 0.04, steel);
  }
}
function drawHay(c: BuildCtx, b: Box, A: Acc, i: number) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, k = 0.02 + (i % 3) * 0.012;
  const roof = c.probe.roofAbove(cx, y1, cz), col = rgb(0xf0e2b8, (0.9 + H(cx, cz, 2) * 0.15) * (roof ? INT_K : 1));
  A.box(x0 + k, y0, z0 + k, x1 - k, y1 - k, z1 - k, { l: L.hay, c: col, s: 1.2, ao: 0.25, aoK: 0.7 });
  const D = c.detail.at(cx, cz), tw: FO = { l: L.steel, c: rgb(0x6a5030), s: 1 }, longX = x1 - x0 >= z1 - z0;
  for (const f of [0.3, 0.7]) {
    if (longX) { const x = lerp(x0, x1, f); D.box(x - 0.02, y0 + 0.02, z0 + k - 0.005, x + 0.02, y1 - k + 0.005, z1 - k + 0.005, { all: tw, ny: null }); }
    else { const z = lerp(z0, z1, f); D.box(x0 + k - 0.005, y0 + 0.02, z - 0.02, x1 - k + 0.005, y1 - k + 0.005, z + 0.02, { all: tw, ny: null }); }
  }
}
function drawCrops(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, longX = x1 - x0 >= z1 - z0;
  const w = longX ? z1 - z0 : x1 - x0;
  A.push(at(cx, y0, (z0 + z1) / 2, longX ? -Math.PI / 2 : 0));
  const hl = (longX ? x1 - x0 : z1 - z0) / 2;
  A.prism([[-w / 2, 0], [w / 2, 0], [w / 2 - 0.12, y1 - y0], [-w / 2 + 0.12, y1 - y0]], -hl, hl, { l: L.soil, c: rgb(0xb09070), s: 2 });
  A.pop();
  // dry stalks (alpha cards in the foliage mesh)
  const F = c.fol;
  for (let t = 0.25; t < 2 * hl - 0.2; t += 0.45) {
    const s = t - hl, h = 0.55 + H(cx, s, 3) * 0.35;
    for (const side of [-0.25, 0.25]) {
      const px = longX ? x0 + t : cx + side, pz = longX ? (z0 + z1) / 2 + side : z0 + t;
      card(F, px, y1 - 0.02, pz, 0.5, h, H(px, pz, 4) * Math.PI, [0.5, 0, 1, 0.5], rgb(0xc8b080));
    }
  }
}
/** crossed alpha cards (two quads) centred at x,z standing on y */
export function card(F: Acc, x: number, y: number, z: number, w: number, h: number, yaw: number, r: [number, number, number, number], col: RGB) {
  for (const a of [yaw, yaw + Math.PI / 2]) {
    const dx = Math.cos(a) * w / 2, dz = -Math.sin(a) * w / 2;
    F.quad([x - dx, y, z - dz], [x + dx, y, z + dz], [x + dx, y + h, z + dz], [x - dx, y + h, z - dz], [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]], [mulc(col, 0.7), mulc(col, 0.7), col, col], 0);
  }
}
function drawTrough(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, t = 0.05;
  const g: FO = { l: L.steel, c: rgb(0xa8aeae, 0.9), s: 1.2, ao: 0.3, aoK: 0.6 };
  A.box(x0, y0 + 0.15, z0, x1, y1, z0 + t, g); A.box(x0, y0 + 0.15, z1 - t, x1, y1, z1, g);
  A.box(x0, y0 + 0.15, z0 + t, x0 + t, y1, z1 - t, g); A.box(x1 - t, y0 + 0.15, z0 + t, x1, y1, z1 - t, g);
  A.box(x0 + t, y0 + 0.15, z0 + t, x1 - t, y1 - 0.3, z1 - t, { all: g, py: { l: L.misc, m: 'r', r: miscUV(MISC.glass), c: rgb(0x6a5a3a) } });
  for (const [px, pz] of [[x0 + 0.2, z0 + 0.2], [x1 - 0.2, z0 + 0.2], [x0 + 0.2, z1 - 0.2], [x1 - 0.2, z1 - 0.2]]) A.box(px - 0.05, y0, pz - 0.05, px + 0.05, y0 + 0.15, pz + 0.05, g);
}
function drawCurb(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, longX = x1 - x0 >= z1 - z0, len = longX ? x1 - x0 : z1 - z0;
  const n = Math.max(1, Math.round(len / 1));
  for (let i = 0; i < n; i++) {
    const a = (i / n) * len, bb = ((i + 1) / n) * len - 0.01, col = i % 2 ? rgb(0xd8c060, 0.85) : rgb(0xe0dcd2, 0.85);
    const fo: FO = { l: L.concrete, c: col, s: 1 };
    if (longX) A.box(x0 + a, y0, z0, x0 + bb, y1, z1, fo); else A.box(x0, y0, z0 + a, x1, y1, z0 + bb, fo);
  }
}
function drawTower(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const white = rgb(0xe2ddd2);
  A.box(x0, y0, z0, x1, y1, z1, { l: L.plaster, c: white, s: 3, ao: 0.4, aoK: 0.7 });
  const k = 0.08, st: FO = { l: L.stone, c: rgb(0xd8d0c0), s: 2 };
  A.box(x0 - k, y1 - 0.3, z0 - k, x1 + k, y1, z1 + k, st);
  A.box(x0 - k, y0, z0 - k, x1 + k, y0 + 0.3, z1 + k, st);
  // pyramid roof (visual only above the collision box)
  const ry = y1, top = y1 + 1.6, e = 0.15, roofC = rgb(0x6a4a3a);
  const p = [[x0 - e, z0 - e], [x1 + e, z0 - e], [x1 + e, z1 + e], [x0 - e, z1 + e]];
  for (let i = 0; i < 4; i++) {
    const a = p[i], bb = p[(i + 1) % 4];
    A.tri3([a[0], ry, a[1]], [cx, top, cz], [bb[0], ry, bb[1]], [[0, 0], [0.5, 1.2], [1, 0]], roofC, L.roof);
  }
  // louvers on the three faces without the clock (detail)
  const D = c.detail.at(cx, cz), lv: FO = { l: L.misc, m: 'r', r: miscUV(MISC.louver), c: rgb(0x8a8478) };
  D.box(x1, y0 + 1.6, cz - 0.4, x1 + 0.02, y0 + 2.6, cz + 0.4, { all: lv, nx: null });
  D.box(x0 - 0.02, y0 + 1.6, cz - 0.4, x0, y0 + 2.6, cz + 0.4, { all: lv, px: null });
  D.box(cx - 0.4, y0 + 1.6, z0 - 0.02, cx + 0.4, y0 + 2.6, z0, { all: lv, pz: null });
  // flag pole + flag (animated)
  const fp: FO = { l: L.steel, c: rgb(0x9a9c9c), s: 1 };
  D.cyl(cx, top - 0.1, cz, 0.035, 0.025, 2.4, 6, { ...fp, caps: 'top' });
  flagCloth(c, cx + 0.03, top + 2.2, cz, 1.4, 0.85);
}
/** flag cloth: grid in the xy plane (u along x) for the vertex wave shader */
function flagCloth(c: BuildCtx, x: number, ytop: number, z: number, w: number, h: number) {
  const F = c.flag, nx = 10, ny = 4, cols = [rgb(0x2f6f4f), rgb(0xe8e4d8), rgb(0x1e1e1e)];
  F.layer = L.fabric;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const col = cols[Math.min(2, Math.floor((j / ny) * 3))];
    const u0 = i / nx, u1 = (i + 1) / nx, y0 = ytop - (j / ny) * h, y1 = ytop - ((j + 1) / ny) * h;
    const a = F.v(x + u0 * w, y0, z, 0, 0, 1, u0, j / ny, col), b2 = F.v(x + u1 * w, y0, z, 0, 0, 1, u1, j / ny, col), cc = F.v(x + u1 * w, y1, z, 0, 0, 1, u1, (j + 1) / ny, col), d = F.v(x + u0 * w, y1, z, 0, 0, 1, u0, (j + 1) / ny, col);
    F.q(d, cc, b2, a);
  }
}
function drawBridgeDeck(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max;
  A.box(x0, y0, z0, x1, y1, z1, { all: { l: L.concrete, c: rgb(0xc8c2b6), s: 3 }, py: { l: L.asphalt, c: rgb(0xd8d6d2), s: S[L.asphalt] }, ny: { l: L.concrete, c: rgb(0xa8a296, 0.7), s: 3 } });
}
function drawPier(c: BuildCtx, b: Box, A: Acc) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max;
  A.box(x0, y0, z0, x1, y1, z1, { l: L.concrete, c: rgb(0xbeb8ac), s: 3, ao: 1.2, aoK: 0.55 });
}

/** generic fallback */
function drawGeneric(c: BuildCtx, b: Box, A: Acc) {
  A.box(b.min[0], b.min[1], b.min[2], b.max[0], b.max[1], b.max[2], { l: L.concrete, c: rgb(b.color ?? 0xc0bab0), s: 2, ao: 0.3, aoK: 0.65 });
}

/** draw every non-custom box (plus corner fills); returns nothing, writes into the bins */
export function drawBoxes(c: BuildCtx) {
  const boxes = c.def.boxes;
  boxes.forEach((b, i) => {
    if (b.custom) return;
    const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2, A = c.main.at(cx, cz);
    switch (b.mat) {
      case 'plaster': case 'iwall': case 'iwall2': case 'metal': case 'wood': case 'stone': drawWall(c, b, A); break;
      case 'fountain': drawFountain(c, b, A); break;
      case 'trim': drawTrim(c, b, A); break;
      case 'roof': drawRoof(c, b, A); break;
      case 'floor': drawSlab(c, b, A); break;
      case 'stairs': case 'mstairs': drawStairs(c, b, A); break;
      case 'rail': drawRail(c, b, A); break;
      case 'column': drawColumn(c, b, A); break;
      case 'step': drawStep(c, b, A); break;
      case 'tower': drawTower(c, b, A); break;
      case 'table': drawTable(c, b, A); break;
      case 'shelf': drawShelf(c, b, A); break;
      case 'counter': drawCounter(c, b, A); break;
      case 'bed': drawBed(c, b, A); break;
      case 'sofa': drawSofa(c, b, A); break;
      case 'rack': drawRack(c, b, A); break;
      case 'bench': drawBench(c, b, A); break;
      case 'planter': drawPlanter(c, b, A); break;
      case 'canopy': drawCanopy(c, b, A); break;
      case 'pump': drawPump(c, b, A); break;
      case 'crate': drawCrate(c, b, A, i); break;
      case 'tires': drawTires(c, b); break;
      case 'dumpster': drawDumpster(c, b, A); break;
      case 'container': drawContainer(c, b, A); break;
      case 'fence': drawFence(c, b, A); break;
      case 'hay': drawHay(c, b, A, i); break;
      case 'crops': drawCrops(c, b, A); break;
      case 'trough': drawTrough(c, b, A); break;
      case 'sandbag': drawSandbags(c, b); break;
      case 'barrier': drawBarrier(c, b, A); break;
      case 'catwalk': drawCatwalk(c, b, A); break;
      case 'curb': drawCurb(c, b, A); break;
      case 'bridge': drawBridgeDeck(c, b, A); break;
      case 'pier': drawPier(c, b, A); break;
      default: drawGeneric(c, b, A);
    }
  });
  for (const f of cornerFills(boxes)) drawWall(c, f, c.main.at((f.min[0] + f.max[0]) / 2, (f.min[2] + f.max[2]) / 2));
}
export type { Rect };
export { mixc };
