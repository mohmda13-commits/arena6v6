// Ground: chunked heightfield from terrainHeight (fine grid where uneven or near buildings, coarse
// where flat; stitched so there are no cracks), an outer ring with a berm, dunes and distant mesas,
// sand colour variation, darker gravel wadi, wall AO; roads (asphalt, lots, plaza, sidewalks, curbs,
// worn markings, cracks, sand drifts), roads leaving town, and the boundary fence with boulders.
import type { MapDef } from '../../../shared/maps/types';
import { terrainHeight } from '../../../shared/physics';
import { type BuildCtx, H } from './ctx';
import { Acc, mulc, rgb, type FO, type RGB, type V3 } from './geo';
import { DEC, L, S, decUV, lineUV } from './tex';
import { decalDrape } from './decals';
import { pebble } from './props';

const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** smooth value noise on a hash lattice */
export function vnoise(x: number, z: number, cell: number, salt: number) {
  const fx = x / cell, fz = z / cell, ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz;
  const sx = tx * tx * (3 - 2 * tx), sz = tz * tz * (3 - 2 * tz);
  const a = H(ix, iz, salt), b = H(ix + 1, iz, salt), c = H(ix, iz + 1, salt), d = H(ix + 1, iz + 1, salt);
  return (a + (b - a) * sx) * (1 - sz) + (c + (d - c) * sx) * sz;
}

export interface Ground {
  /** visual height: equals terrainHeight inside the playable area */
  h: (x: number, z: number) => number;
  /** depth of the (extended) dry river at a point (>= 0) */
  wadi: (x: number, z: number) => number;
  /** 1 on roads leaving the map, 0 elsewhere */
  corridor: (x: number, z: number) => number;
  outRoads: { axis: 'x' | 'z'; c: number; hw: number; sign: number }[];
}
export function makeGround(def: MapDef): Ground {
  const half = def.half;
  const extCh = def.channels.map((ch) => {
    const p = ch.pts, n = p.length;
    const ext = (a: [number, number], b: [number, number]): [number, number] => { const dx = a[0] - b[0], dz = a[1] - b[1], l = Math.hypot(dx, dz) || 1; return [a[0] + (dx / l) * 420, a[1] + (dz / l) * 420]; };
    return { pts: [ext(p[0], p[1]), ...p, ext(p[n - 1], p[n - 2])], w: ch.w, d: ch.d };
  });
  const extDef = { hills: def.hills, channels: extCh }, wadiDef = { hills: [], channels: extCh };
  const outRoads: Ground['outRoads'] = [];
  for (const [x0, z0, x1, z1, k] of def.roads) {
    if (k !== 'asphalt') continue;
    const ax0 = Math.min(x0, x1), ax1 = Math.max(x0, x1), az0 = Math.min(z0, z1), az1 = Math.max(z0, z1);
    if (az1 >= half - 0.01) outRoads.push({ axis: 'z', c: (ax0 + ax1) / 2, hw: (ax1 - ax0) / 2, sign: 1 });
    if (az0 <= -half + 0.01) outRoads.push({ axis: 'z', c: (ax0 + ax1) / 2, hw: (ax1 - ax0) / 2, sign: -1 });
    if (ax1 >= half - 0.01) outRoads.push({ axis: 'x', c: (az0 + az1) / 2, hw: (az1 - az0) / 2, sign: 1 });
    if (ax0 <= -half + 0.01) outRoads.push({ axis: 'x', c: (az0 + az1) / 2, hw: (az1 - az0) / 2, sign: -1 });
  }
  const corridor = (x: number, z: number) => {
    let k = 0;
    for (const o of outRoads) {
      const along = o.axis === 'z' ? z * o.sign : x * o.sign; if (along < half - 3) continue;
      const off = Math.abs((o.axis === 'z' ? x : z) - o.c) - o.hw; k = Math.max(k, 1 - smooth(1.5, 9, off));
    }
    return k;
  };
  // distant mesas, placed between the roads leaving town and away from the dry river's course
  const mesas = [35, 55, 120, 150, 205, 235, 310, 335].map((deg, i) => { const a = (deg * Math.PI) / 180, d = 225 + (i % 3) * 14; return { x: Math.cos(a) * d, z: Math.sin(a) * d, r: 46 + ((i * 7) % 3) * 10, h: 16 + (i % 3) * 5 }; });
  const h = (x: number, z: number) => {
    const m = Math.max(Math.abs(x), Math.abs(z));
    if (m <= half + 0.5) return terrainHeight(def, x, z);
    const o = m - half, y = terrainHeight(extDef, x, z), wd = -terrainHeight(wadiDef, x, z);
    const keep = (1 - corridor(x, z)) * (1 - smooth(0.2, 1.4, wd));
    const berm = 1.25 * smooth(1.2, 5, o) * (1 - 0.6 * smooth(6, 16, o));
    const dunes = (vnoise(x, z, 47, 1) * 0.75 + vnoise(x, z, 23, 2) * 0.25) * 9 * smooth(8, 80, o);
    let me = 0;
    for (const s of mesas) { const d = Math.hypot(x - s.x, z - s.z); if (d < s.r) { const k = smooth(s.r, s.r * 0.62, d); me = Math.max(me, s.h * k * (0.9 + 0.1 * smooth(s.r * 0.62, 0, d)) + (vnoise(x, z, 11, 7) - 0.5) * 2.5 * k); } }
    return y + (berm + dunes) * keep + me * keep;
  };
  return { h, wadi: (x, z) => -terrainHeight(wadiDef, x, z), corridor, outRoads };
}

// ------------------------------------------------------------------ heightfield
export interface TerrainOut { chunks: Acc[]; outer: Acc }
export function buildTerrain(c: BuildCtx, g: Ground): TerrainOut {
  // R0: inner lattice radius, rounded so the 8 m blocks tile it exactly (NB must be an integer for any map half)
  const half = c.def.half, BS = 8, R0 = Math.ceil((half + 16) / (BS / 2)) * (BS / 2), NB = (2 * R0) / BS, fs = c.q.terrainStep, os = c.q.terrainStep === 1 ? 2 : 4;
  const dirt = c.def.roads.filter((r) => r[4] === 'dirt').map(([x0, z0, x1, z1]) => [Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1)]);
  const dirtK = (x: number, z: number) => { let k = 0; for (const [a, b, cc, d] of dirt) { const ox = Math.max(a - x, 0, x - cc), oz = Math.max(b - z, 0, z - d); k = Math.max(k, 1 - smooth(0, 1.4, Math.hypot(ox, oz))); } return k; };
  // heights on the 1 m lattice of the inner area (block vertices and their normal samples are integers)
  const HN = 2 * R0 + 1, hc = new Float32Array(HN * HN);
  for (let j = 0; j < HN; j++) for (let i = 0; i < HN; i++) hc[j * HN + i] = g.h(i - R0, j - R0);
  const hAt = (x: number, z: number) => {
    const i = x + R0, j = z + R0;
    return i >= 0 && j >= 0 && i < HN && j < HN && (i | 0) === i && (j | 0) === j ? hc[j * HN + i] : g.h(x, z);
  };
  // block steps
  const step = new Int8Array(NB * NB);
  for (let bk = 0; bk < NB; bk++) for (let bi = 0; bi < NB; bi++) {
    const x0 = -R0 + bi * BS, z0 = -R0 + bk * BS;
    const outside = x0 >= half || x0 + BS <= -half || z0 >= half || z0 + BS <= -half;
    let s = outside ? os : 8;
    if (!outside) {
      let flat = true;
      for (let j = 0; j <= BS && flat; j++) for (let i = 0; i <= BS; i++) if (Math.abs(hAt(x0 + i, z0 + j)) > 1e-3) { flat = false; break; }
      const near = !!c.probe.hit(x0 - 1.4, -1, z0 - 1.4, x0 + BS + 1.4, 1.2, z0 + BS + 1.4, (b) => b.min[1] > 0.4);
      if (!flat || near || dirtK(x0 + 4, z0 + 4) > 0 || dirtK(x0, z0) > 0 || dirtK(x0 + 8, z0 + 8) > 0) s = fs;
    }
    step[bk * NB + bi] = s;
  }
  const OS = 8, RR = R0 + 40 * OS;
  const stepAt = (bi: number, bk: number) => (bi < 0 || bk < 0 || bi >= NB || bk >= NB ? OS : step[bk * NB + bi]);
  const nrm = (x: number, z: number, e: number): V3 => { const gx = (hAt(x + e, z) - hAt(x - e, z)) / (2 * e), gz = (hAt(x, z + e) - hAt(x, z - e)) / (2 * e), il = 1 / Math.sqrt(gx * gx + 1 + gz * gz); return [-gx * il, il, -gz * il]; };
  const ground = (b: { min: number[] }) => b.min[1] > 0.6;
  const color = (x: number, z: number, y: number, ny: number, ao: boolean): [RGB, number] => {
    const n1 = vnoise(x, z, 9, 3), n2 = vnoise(x, z, 33, 4), n3 = vnoise(x, z, 2.7, 5);
    let k = 0.88 + n2 * 0.14 + (n1 - 0.5) * 0.1 + (n3 - 0.5) * 0.05;
    let r = 1.0, gg = 0.955, b = 0.89;
    const wd = g.wadi(x, z), wk = smooth(0.25, 2.6, wd);
    r *= 1 - 0.1 * wk; gg *= 1 - 0.09 * wk; b *= 1 - 0.04 * wk;
    const sl = 1 - ny; k *= 1 - Math.min(0.12, sl * 0.6);
    const dk = dirtK(x, z); r *= 1 - 0.1 * dk; gg *= 1 - 0.13 * dk; b *= 1 - 0.14 * dk;
    const out = Math.max(Math.abs(x), Math.abs(z)) - half; if (out > 0) { const t = smooth(0, 60, out); r *= 1 + 0.03 * t; b *= 1 - 0.05 * t; }
    let gr = Math.min(1, smooth(0.7, 2.4, wd) * 0.9 + Math.min(0.5, sl * 2.2) + dk * 0.3 + smooth(0.78, 0.92, vnoise(x, z, 7, 8)) * 0.35);
    if (ao && out < 0) {
      if (c.probe.hit(x - 0.45, y + 0.05, z - 0.45, x + 0.45, y + 1.2, z + 0.45, ground)) k *= 0.7;
      else if (c.probe.hit(x - 1.1, y + 0.05, z - 1.1, x + 1.1, y + 1.2, z + 1.1, ground)) k *= 0.87;
    }
    if (gr < 0) gr = 0;
    return [[r * k, gg * k, b * k], gr];
  };
  const chunks = new Map<number, Acc>(), CS = 48;
  for (let bk = 0; bk < NB; bk++) for (let bi = 0; bi < NB; bi++) {
    const s = step[bk * NB + bi], n = BS / s, x0 = -R0 + bi * BS, z0 = -R0 + bk * BS;
    const ck = Math.floor((x0 + R0) / CS) * 16 + Math.floor((z0 + R0) / CS);
    let A = chunks.get(ck); if (!A) { A = new Acc(); chunks.set(ck, A); }
    const nW = stepAt(bi - 1, bk), nE = stepAt(bi + 1, bk), nN = stepAt(bi, bk - 1), nS = stepAt(bi, bk + 1);
    const near = s === fs && !!c.probe.hit(x0 - 1.4, -1, z0 - 1.4, x0 + BS + 1.4, 1.2, z0 + BS + 1.4, ground);
    const base = A.nv;
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const x = x0 + i * s, z = z0 + j * s;
      let y = hAt(x, z);
      // stitch edges to coarser neighbours (and the outer ring) by interpolating along the edge
      // (lattice positions are measured from -R0 so every step size lines up across blocks)
      const fix = (ns: number, t: number, at: (u: number) => number) => { if (ns <= s) return; const a = Math.floor(t / ns + 1e-9) * ns, b2 = a + ns; y = at(a) + ((at(b2) - at(a)) * (t - a)) / ns; };
      if (i === 0) fix(nW, z + R0, (u) => hAt(x, u - R0)); if (i === n) fix(nE, z + R0, (u) => hAt(x, u - R0));
      if (j === 0) fix(nN, x + R0, (u) => hAt(u - R0, z)); if (j === n) fix(nS, x + R0, (u) => hAt(u - R0, z));
      const nn = nrm(x, z, Math.max(1, s / 2)), [col, gr] = color(x, z, y, nn[1], near);
      A.layer = Math.round(gr * 255);
      A.v(x, y, z, nn[0], nn[1], nn[2], x / 6, -z / 6, col);
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = base + j * (n + 1) + i, b2 = a + 1, cc = a + n + 2, d = a + n + 1;
      if ((i + j) % 2) A.q(d, cc, b2, a); else { A.tri(d, cc, a); A.tri(cc, b2, a); }
    }
  }
  // outer ring (8 m lattice to the horizon)
  const O = new Acc(), no = (2 * RR) / OS + 1, ob = O.nv, oh = new Float32Array(no * no);
  for (let j = 0; j < no; j++) for (let i = 0; i < no; i++) oh[j * no + i] = hAt(-RR + i * OS, -RR + j * OS);
  const ohAt = (i: number, j: number) => oh[Math.max(0, Math.min(no - 1, j)) * no + Math.max(0, Math.min(no - 1, i))];
  for (let j = 0; j < no; j++) for (let i = 0; i < no; i++) {
    const x = -RR + i * OS, z = -RR + j * OS, y = oh[j * no + i];
    const gx = (ohAt(i + 1, j) - ohAt(i - 1, j)) / (2 * OS), gz = (ohAt(i, j + 1) - ohAt(i, j - 1)) / (2 * OS), il = 1 / Math.sqrt(gx * gx + 1 + gz * gz);
    const [col, gr] = color(x, z, y, il, false);
    O.layer = Math.round(gr * 255); O.v(x, y, z, -gx * il, il, -gz * il, x / 6, -z / 6, col);
  }
  for (let j = 0; j < no - 1; j++) for (let i = 0; i < no - 1; i++) {
    const x = -RR + i * OS, z = -RR + j * OS;
    if (x >= -R0 && x + OS <= R0 && z >= -R0 && z + OS <= R0) continue;
    const a = ob + j * no + i; O.q(a + no, a + no + 1, a + 1, a);
  }
  return { chunks: [...chunks.values()], outer: O };
}

// ------------------------------------------------------------------ roads
const K_DIRT = 1, K_ASPH = 2, K_LOT = 3, K_PLAZA = 4, K_WALK = 5;
const KIND: Record<string, number> = { dirt: K_DIRT, asphalt: K_ASPH, lot: K_LOT, plaza: K_PLAZA };
const SURF: Record<number, { l: number; c: number; lift: number }> = {
  [K_ASPH]: { l: L.asphalt, c: 0xe2e0dc, lift: 0.02 }, [K_LOT]: { l: L.concrete, c: 0xd2ccc2, lift: 0.024 },
  [K_PLAZA]: { l: L.paving, c: 0xe8dccb, lift: 0.03 }, [K_WALK]: { l: L.paving, c: 0xd6cdbd, lift: 0.04 },
};
export function drawRoads(c: BuildCtx, g: Ground, outerFlat: Acc, outerMain: Acc) {
  const half = c.def.half, N = 2 * half, grid = new Uint8Array(N * N), at2 = (i: number, k: number) => grid[k * N + i];
  const cellOf = (v: number) => Math.floor(v + half);
  const rects = c.def.roads.map(([x0, z0, x1, z1, k]) => ({ x0: Math.min(x0, x1), z0: Math.min(z0, z1), x1: Math.max(x0, x1), z1: Math.max(z0, z1), k: KIND[k] ?? K_ASPH }));
  for (const r of rects) {
    if (r.k === K_DIRT) continue;
    for (let k = Math.max(0, cellOf(r.z0)); k < Math.min(N, cellOf(r.z1 - 0.01) + 1); k++) for (let i = Math.max(0, cellOf(r.x0)); i < Math.min(N, cellOf(r.x1 - 0.01) + 1); i++) {
      if (r.k > grid[k * N + i] && !c.probe.roofAbove(i - half + 0.5, 0.5, k - half + 0.5)) grid[k * N + i] = r.k;
    }
  }
  // sidewalks in the town core: next to asphalt, outside buildings and boxes
  const core = 34;
  for (let k = 0; k < N; k++) for (let i = 0; i < N; i++) {
    if (grid[k * N + i]) continue;
    const x = i - half + 0.5, z = k - half + 0.5; if (Math.abs(x) > core || Math.abs(z) > core) continue;
    let adj = false;
    for (let dk = -2; dk <= 2 && !adj; dk++) for (let di = -2; di <= 2; di++) { const ii = i + di, kk = k + dk; if (ii >= 0 && kk >= 0 && ii < N && kk < N && grid[kk * N + ii] === K_ASPH && Math.abs(di) + Math.abs(dk) <= 2) { adj = true; break; } }
    if (!adj || c.probe.roofAbove(x, 0.5, z) || c.probe.hit(x - 0.3, 0.05, z - 0.3, x + 0.3, 0.6, z + 0.3, (b) => b.max[1] - b.min[1] < 1.2 || b.custom === true)) continue;
    grid[k * N + i] = K_WALK;
  }
  // close narrow gaps between sidewalks and lots, plazas or building fronts (no slivers of bare sand in town)
  const lowBox = (x: number, z: number) => !!c.probe.hit(x - 0.3, 0.05, z - 0.3, x + 0.3, 0.6, z + 0.3, (b) => b.max[1] - b.min[1] < 1.2 || b.custom === true);
  const solidCell = (i: number, k: number) => { const x = i - half + 0.5, z = k - half + 0.5; return !!c.probe.roofAbove(x, 0.5, z) || !!c.probe.hit(x - 0.45, 0.3, z - 0.45, x + 0.45, 2.0, z + 0.45, (b) => b.max[1] - b.min[1] > 1.8 && !b.custom); };
  for (let pass = 0; pass < 3; pass++) {
    const add: number[] = [];
    for (let k = 1; k < N - 1; k++) for (let i = 1; i < N - 1; i++) {
      if (grid[k * N + i]) continue;
      const x = i - half + 0.5, z = k - half + 0.5; if (Math.abs(x) > core || Math.abs(z) > core) continue;
      let ok = false;
      for (const [di, dk] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (grid[(k + dk) * N + i + di] !== K_WALK) continue;
        for (let s = 1; s <= 3 && !ok; s++) {
          const ii = i - di * s, kk = k - dk * s; if (ii < 0 || kk < 0 || ii >= N || kk >= N) break;
          const v = grid[kk * N + ii]; if (v === K_LOT || v === K_PLAZA || v === K_WALK || solidCell(ii, kk)) ok = true; else if (v) break;
        }
        if (ok) break;
      }
      if (ok && !c.probe.roofAbove(x, 0.5, z) && !c.probe.hit(x - 0.05, 0.3, z - 0.05, x + 0.05, 2.0, z + 0.05, (bx) => bx.max[1] - bx.min[1] > 1.8) && !lowBox(x, z)) add.push(k * N + i);
    }
    for (const a of add) grid[a] = K_WALK;
  }
  c.paved = (x: number, z: number) => { const i = Math.floor(x + half), k = Math.floor(z + half); return i >= 0 && k >= 0 && i < N && k < N && grid[k * N + i] >= K_ASPH; };
  // greedy rectangles per kind, split at 40 m bins, draped where the ground is uneven
  const done = new Uint8Array(N * N);
  for (let k = 0; k < N; k++) for (let i = 0; i < N; i++) {
    const kind = grid[k * N + i]; if (!kind || kind === K_DIRT || done[k * N + i]) continue;
    let w = 1; while (i + w < N && grid[k * N + i + w] === kind && !done[k * N + i + w] && ((i + w) % 40 !== 0)) w++;
    let h = 1;
    outer: while (k + h < N && (k + h) % 40 !== 0) { for (let q = 0; q < w; q++) if (grid[(k + h) * N + i + q] !== kind || done[(k + h) * N + i + q]) break outer; h++; }
    for (let kk = k; kk < k + h; kk++) for (let q = 0; q < w; q++) done[kk * N + i + q] = 1;
    surface(c, g, i - half, k - half, i + w - half, k + h - half, kind);
  }
  // curbs along sidewalk / roadway edges
  const curb: FO = { l: L.concrete, c: rgb(0xd8d2c6), s: 1 };
  const runs = (horiz: boolean) => {
    for (let a = 1; a < N; a++) {
      let start = -1, side = 0;
      for (let b = 0; b <= N; b++) {
        const p = b < N ? (horiz ? at2(b, a - 1) : at2(a - 1, b)) : 0, q2 = b < N ? (horiz ? at2(b, a) : at2(a, b)) : 0;
        const s = (p === K_WALK && q2 >= K_ASPH && q2 <= K_PLAZA) ? 1 : (q2 === K_WALK && p >= K_ASPH && p <= K_PLAZA) ? -1 : 0;
        if (s !== 0 && start < 0) { start = b; side = s; }
        if ((s !== side || b === N) && start >= 0) {
          const e0 = start - half, e1 = b - half, line = a - half, A = c.main.at(horiz ? (e0 + e1) / 2 : line, horiz ? line : (e0 + e1) / 2);
          for (let t = e0; t < e1; t += 2) {
            const t1 = Math.min(e1, t + 2), y = g.h(horiz ? (t + t1) / 2 : line, horiz ? line : (t + t1) / 2);
            if (horiz) A.box(t, y - 0.05, line - 0.09, t1 - 0.01, y + 0.1, line + 0.09, curb); else A.box(line - 0.09, y - 0.05, t, line + 0.09, y + 0.1, t1 - 0.01, curb);
          }
          start = s !== 0 ? b : -1; side = s;
        }
      }
    }
  };
  runs(true); runs(false);
  markings(c, g, rects, grid);
  // roads leaving the map (flattened corridor) + boundary fence + boulders
  for (const o of g.outRoads) {
    for (let t = half; t < half + 330; t += 15) {
      const t1 = t + 15, a = o.c - o.hw, b = o.c + o.hw;
      const P = (u: number, v: number): V3 => { const x = o.axis === 'z' ? u : v * o.sign, z = o.axis === 'z' ? v * o.sign : u; return [x, g.h(x, z) + 0.03, z]; };
      const p0 = P(a, t), p1 = P(b, t), p2 = P(b, t1), p3 = P(a, t1);
      const pts = (o.axis === 'z') === (o.sign > 0) ? [p0, p3, p2, p1] : [p0, p1, p2, p3];
      const uv: [number, number][] = [[pts[0][0] / 5, -pts[0][2] / 5], [pts[1][0] / 5, -pts[1][2] / 5], [pts[2][0] / 5, -pts[2][2] / 5], [pts[3][0] / 5, -pts[3][2] / 5]];
      outerFlat.quad(pts[0], pts[1], pts[2], pts[3], uv, rgb(0xd8d4ce, 0.95 - smooth(half, half + 300, t) * 0.1), L.asphalt);
    }
  }
  boundary(c, g, outerMain);
}
function surface(c: BuildCtx, g: Ground, x0: number, z0: number, x1: number, z1: number, kind: number) {
  const sp = SURF[kind], s = S[sp.l] ?? 3, F = c.flat.at((x0 + x1) / 2, (z0 + z1) / 2);
  let flat = true;
  for (let z = z0; z <= z1 && flat; z += 1) for (let x = x0; x <= x1; x += 1) if (Math.abs(g.h(x, z)) > 1e-3) { flat = false; break; }
  const st = flat ? Math.max(x1 - x0, z1 - z0) : c.q.terrainStep;
  const nx = Math.max(1, Math.round((x1 - x0) / st)), nz = Math.max(1, Math.round((z1 - z0) / st));
  const base = F.nv, col = rgb(sp.c);
  F.layer = sp.l;
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const x = x0 + ((x1 - x0) * i) / nx, z = z0 + ((z1 - z0) * j) / nz, e = 0.5;
    const gx = (g.h(x + e, z) - g.h(x - e, z)) / (2 * e), gz = (g.h(x, z + e) - g.h(x, z - e)) / (2 * e), il = 1 / Math.hypot(gx, 1, gz);
    const k = 0.92 + vnoise(x, z, 11, 21) * 0.1 + (vnoise(x, z, 3, 22) - 0.5) * 0.05;
    F.v(x, g.h(x, z) + sp.lift, z, -gx * il, il, -gz * il, x / s, -z / s, mulc(col, k));
  }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const a = base + j * (nx + 1) + i; F.q(a + nx + 1, a + nx + 2, a + 1, a); }
}
function markings(c: BuildCtx, g: Ground, rects: { x0: number; z0: number; x1: number; z1: number; k: number }[], grid: Uint8Array) {
  const half = c.def.half, N = 2 * half, kindAt = (x: number, z: number) => { const i = Math.floor(x + half), k = Math.floor(z + half); return i < 0 || k < 0 || i >= N || k >= N ? 0 : grid[k * N + i]; };
  const ln = lineUV(), white = rgb(0xffffff, 0.85), yellow = rgb(0xffd890, 0.85);
  const asph = rects.filter((r) => r.k === K_ASPH);
  const inOther = (x: number, z: number, r: (typeof asph)[number]) => asph.some((o) => o !== r && x > o.x0 - 0.5 && x < o.x1 + 0.5 && z > o.z0 - 0.5 && z < o.z1 + 0.5);
  for (const r of asph) {
    const alongX = r.x1 - r.x0 > r.z1 - r.z0, len = alongX ? r.x1 - r.x0 : r.z1 - r.z0, wid = alongX ? r.z1 - r.z0 : r.x1 - r.x0, mid = alongX ? (r.z0 + r.z1) / 2 : (r.x0 + r.x1) / 2;
    const P = (t: number, o: number): [number, number] => (alongX ? [r.x0 + t, mid + o] : [mid + o, r.z0 + t]);
    for (let t = 1; t < len - 3; t += 6) { // dashed centre line
      const [x, z] = P(t + 1.5, 0), [xa, za] = P(t, 0), [xb, zb] = P(t + 3, 0);
      if (kindAt(x, z) !== K_ASPH || inOther(xa, za, r) || inOther(xb, zb, r) || H(x, z, 3) < 0.12) continue;
      const D = c.decal.at(x, z);
      decalDrape(D, x, z, 3, 0.12, alongX ? 0 : Math.PI / 2, ln, yellow, g.h, 0.035, 1);
    }
    for (const o of [-(wid / 2 - 0.4), wid / 2 - 0.4]) for (let t = 0.5; t < len - 0.5; t += 4) { // worn edge lines
      const [x, z] = P(t + 2, o), [xa, za] = P(t, o), [xb, zb] = P(t + 4, o);
      if (kindAt(x, z) !== K_ASPH || inOther(xa, za, r) || inOther(xb, zb, r) || H(x, z, 4) < 0.25) continue;
      decalDrape(c.decal.at(x, z), x, z, 4, 0.1, alongX ? 0 : Math.PI / 2, ln, white, g.h, 0.035, 1);
    }
    // cracks, patches, oil, sand blown over the edges
    const n = Math.round((len * wid) / 40 * c.q.clutter);
    for (let i = 0; i < n; i++) {
      const t = H(r.x0 + i, r.z0, 5) * len, o = (H(r.x0, r.z0 + i, 6) - 0.5) * wid, [x, z] = P(t, o);
      if (kindAt(x, z) !== K_ASPH) continue;
      const q = H(x, z, 7), cell = q < 0.4 ? DEC.crackA : q < 0.65 ? DEC.crackB : q < 0.8 ? DEC.oil : DEC.blobRect, sz = cell === DEC.blobRect ? 1.2 + H(x, z, 8) * 1.6 : 1.4 + H(x, z, 8) * 2.2;
      decalDrape(c.decal.at(x, z), x, z, sz, cell === DEC.blobRect ? sz * 0.7 : sz, H(x, z, 9) * 6.28, decUV(cell), cell === DEC.blobRect ? rgb(0xffffff, 0.35) : rgb(0xffffff), g.h, 0.03, 1);
    }
    for (const side of [-1, 1]) for (let t = 0; t < len; t += 3 + H(r.x0 + t, r.z0 + side, 10) * 6) {
      const [x, z] = P(t, side * (wid / 2 - 0.3));
      if (kindAt(x, z) !== K_ASPH || H(x, z, 11) < 0.55) continue;
      const sz = 2 + H(x, z, 12) * 2.5;
      decalDrape(c.decal.at(x, z), x, z, sz, sz * 0.7, (alongX ? 0 : Math.PI / 2) + (H(x, z, 13) - 0.5) * 0.6, decUV(DEC.sand), rgb(0xffffff), g.h, 0.04, 1);
    }
  }
  // zebra crossings where asphalt meets the plaza
  for (const p of rects.filter((r) => r.k === K_PLAZA)) for (const r of asph) {
    const alongX = r.x1 - r.x0 > r.z1 - r.z0;
    for (const side of [-1, 1]) {
      const edge = alongX ? (side < 0 ? p.x0 : p.x1) : side < 0 ? p.z0 : p.z1;
      const inside = alongX ? edge > r.x0 && edge < r.x1 && r.z0 >= p.z0 - 0.1 && r.z1 <= p.z1 + 0.1 : edge > r.z0 && edge < r.z1 && r.x0 >= p.x0 - 0.1 && r.x1 <= p.x1 + 0.1;
      if (!inside) continue;
      const wid = alongX ? r.z1 - r.z0 : r.x1 - r.x0, c0 = alongX ? r.z0 : r.x0, at0 = edge + side * 2.1;
      for (let s = 0.6; s < wid - 0.3; s += 1.0) {
        const x = alongX ? at0 : c0 + s, z = alongX ? c0 + s : at0;
        if (H(x, z, 14) < 0.15) continue;
        decalDrape(c.decal.at(x, z), x, z, 2.8, 0.45, alongX ? 0 : Math.PI / 2, ln, white, g.h, 0.036, 1);
      }
    }
  }
}
function boundary(c: BuildCtx, g: Ground, O: Acc) {
  const half = c.def.half, post: FO = { l: L.bark, c: rgb(0x8a7a64), s: 1 }, wireC = rgb(0x3a3632), sb = c.def.half - 0.1;
  const gapAt = (x: number, z: number) => g.corridor(x * 1.04, z * 1.04) > 0.05;
  for (const [ax, az, bx, bz] of [[-half, -half, half, -half], [half, -half, half, half], [half, half, -half, half], [-half, half, -half, -half]] as const) {
    const len = Math.hypot(bx - ax, bz - az), n = Math.round(len / 3), dx = (bx - ax) / len, dz = (bz - az) / len;
    let prev: V3[] | null = null;
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * len, x = ax + dx * t, z = az + dz * t;
      if (gapAt(x, z) || c.probe.hit(x - 0.1, g.h(x, z) + 0.3, z - 0.1, x + 0.1, g.h(x, z) + 2.5, z + 0.1)) { prev = null; continue; } // road gap / a wall already closes the edge
      const A = c.main.at(Math.max(-sb, Math.min(sb, x)), Math.max(-sb, Math.min(sb, z))), y = g.h(x, z);
      const lean = H(x, z, 1) < 0.08 ? 0.25 : 0, lx = -dz * lean, lz = dx * lean;
      const top: V3 = [x + lx, y + 1.35, z + lz];
      A.tube([[x, y - 0.2, z], top], 0.05, 4, post);
      const ws: V3[] = [0.45, 0.85, 1.25].map((hh) => [x + lx * (hh / 1.35), y + hh, z + lz * (hh / 1.35)] as V3);
      if (prev && H(x, z, 2) > 0.1) for (let k = 0; k < 3; k++) if (H(x, z, 3 + k) > 0.12) A.tube([prev[k], ws[k]], 0.008, 3, { l: L.steel, c: wireC, s: 1 });
      prev = ws;
      if (i % 9 === 4) A.box(x - 0.1, y - 0.1, z - 0.1, x + 0.1, y + 0.75, z + 0.1, { l: L.concrete, c: rgb(0xe0dad0), s: 1 }); // marker post
    }
  }
  // concrete blocks beside the road gaps and boulders scattered on the berm
  for (const o of g.outRoads) for (const s of [-1, 1]) {
    const u = o.c + s * (o.hw + 1.4), v = (half + 1.2) * o.sign, x = o.axis === 'z' ? u : v, z = o.axis === 'z' ? v : u, y = g.h(x, z);
    O.box(x - 0.6, y - 0.05, z - 0.6, x + 0.6, y + 0.8, z + 0.6, { l: L.concrete, c: rgb(0xc8c2b6), s: 2, ao: 0.3, aoK: 0.6 });
  }
  for (let i = 0; i < 90; i++) {
    const side = i % 4, t = (H(i, 1, 2) - 0.5) * 2 * (half + 30), o = half + 3 + H(i, 3, 4) * 26;
    const x = side === 0 ? t : side === 1 ? o : side === 2 ? -t : -o, z = side === 0 ? -o : side === 1 ? t : side === 2 ? o : -t;
    if (g.corridor(x, z) > 0.01 || g.wadi(x, z) > 0.3) continue;
    const s = 0.4 + H(i, 5, 6) * 1.3;
    pebble(O, x, g.h(x, z), z, s, rgb([0xb09a7c, 0xa48c6e, 0xc0aa8a][i % 3]), i * 7 + 3);
  }
}
