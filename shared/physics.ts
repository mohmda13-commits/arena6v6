// Collision world shared by server (validation, hits, LOS) and client (prediction, effects).
// Static boxes live in a uniform XZ grid (fast queries on a large map); the ground is a smooth
// heightfield (hills, dry river beds) sampled once into a 1 m grid with bilinear lookups.
import type { Box, MapDef, Surface } from './maps/types';
import { PLAYER_R, PLAYER_H, GRAVITY, HEAD_Y, JUMP_V } from './constants';

export interface Body { x: number; y: number; z: number; vy: number; onGround: boolean; h?: number }
const EPS = 1e-4;
export const STEP_H = 0.5; // max auto step-up height (stairs, curbs, broken shop windows)
const CELL = 8;

const MAT_SURFACE: Record<string, Surface> = {
  crate: 'wood', wood: 'wood', floor: 'wood', stairs: 'wood', container: 'metal', metal: 'metal', roof: 'concrete', catwalk: 'metal',
  car: 'metal', rock: 'rock', tile: 'tile', hay: 'dirt', grass: 'grass',
};

/** Analytic terrain height (also used by the client for scenery outside the playable area). */
export function terrainHeight(def: Pick<MapDef, 'hills' | 'channels'>, x: number, z: number) {
  let h = 0;
  for (const k of def.hills) {
    const d = Math.hypot(x - k.x, z - k.z);
    if (d < k.r) h += k.h * (0.5 + 0.5 * Math.cos((Math.PI * d) / k.r));
  }
  for (const c of def.channels) {
    let best = Infinity;
    for (let i = 0; i < c.pts.length - 1; i++) {
      const [ax, az] = c.pts[i], [bx, bz] = c.pts[i + 1];
      const vx = bx - ax, vz = bz - az, l2 = vx * vx + vz * vz;
      const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / l2)) : 0;
      const d = Math.hypot(x - (ax + vx * t), z - (az + vz * t));
      if (d < best) best = d;
    }
    if (best < c.w) h -= c.d * (0.5 + 0.5 * Math.cos((Math.PI * best) / c.w));
  }
  return h;
}

/** Collision/raycast world for one map. */
export class World {
  boxes: readonly Box[];
  half: number;
  // ---- box grid
  private gx0: number; private gn: number; private cells: Int32Array[];
  private stamp: Uint32Array; private stampId = 1;
  private qbuf = new Int32Array(4096); private qn = 0; private mbuf = new Int32Array(1024);
  // ---- terrain grid
  private tn: number; private tx0: number; private th: Float32Array; private flat: boolean;
  private regions: { x: number; z: number; r: number }[] = [];

  constructor(public def: MapDef) {
    this.boxes = def.boxes; this.half = def.half;
    // boxes -> cells
    this.gx0 = -def.half - CELL; this.gn = Math.ceil((2 * def.half + 2 * CELL) / CELL);
    const lists: number[][] = Array.from({ length: this.gn * this.gn }, () => []);
    def.boxes.forEach((b, i) => {
      const [i0, i1] = this.cr(b.min[0], b.max[0]), [k0, k1] = this.cr(b.min[2], b.max[2]);
      for (let k = k0; k <= k1; k++) for (let j = i0; j <= i1; j++) lists[k * this.gn + j].push(i);
    });
    this.cells = lists.map((l) => Int32Array.from(l));
    this.stamp = new Uint32Array(def.boxes.length);
    // terrain heightfield (1 m), slightly larger than the playable area
    this.flat = !def.hills.length && !def.channels.length;
    this.tx0 = -def.half - 4; this.tn = Math.ceil(2 * def.half + 8) + 1;
    this.th = new Float32Array(this.tn * this.tn);
    if (!this.flat) {
      for (let k = 0; k < this.tn; k++) for (let j = 0; j < this.tn; j++) this.th[k * this.tn + j] = terrainHeight(def, this.tx0 + j, this.tx0 + k);
      for (const h of def.hills) this.regions.push({ x: h.x, z: h.z, r: h.r });
      for (const c of def.channels) for (let i = 0; i < c.pts.length - 1; i++) {
        const [ax, az] = c.pts[i], [bx, bz] = c.pts[i + 1];
        const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / c.w));
        for (let s = 0; s <= n; s++) this.regions.push({ x: ax + ((bx - ax) * s) / n, z: az + ((bz - az) * s) / n, r: c.w * 1.42 });
      }
    }
  }

  private cr(a: number, b: number): [number, number] {
    const n = this.gn - 1;
    return [Math.max(0, Math.min(n, Math.floor((a - this.gx0) / CELL))), Math.max(0, Math.min(n, Math.floor((b - this.gx0) / CELL)))];
  }
  /** fills qbuf with unique box indices overlapping the XZ rectangle; returns count */
  private query(x0: number, z0: number, x1: number, z1: number) {
    const [i0, i1] = this.cr(x0, x1), [k0, k1] = this.cr(z0, z1);
    const id = ++this.stampId; let n = 0;
    if (id === 0xffffffff) { this.stamp.fill(0); this.stampId = 1; }
    for (let k = k0; k <= k1; k++) for (let j = i0; j <= i1; j++) {
      const c = this.cells[k * this.gn + j];
      for (let q = 0; q < c.length; q++) {
        const bi = c[q];
        if (this.stamp[bi] === id) continue;
        this.stamp[bi] = id;
        if (n >= this.qbuf.length) { const nb = new Int32Array(this.qbuf.length * 2); nb.set(this.qbuf); this.qbuf = nb; }
        this.qbuf[n++] = bi;
      }
    }
    this.qn = n; return n;
  }

  /** tops of the boxes whose footprint overlaps a body at (x,z) (navigation grid levels) */
  topsAt(x: number, z: number, r = PLAYER_R, out: number[] = []) {
    const n = this.query(x - r, z - r, x + r, z + r), bs = this.boxes, q = this.qbuf;
    out.length = 0;
    for (let i = 0; i < n; i++) {
      const b = bs[q[i]];
      if (x + r <= b.min[0] || x - r >= b.max[0] || z + r <= b.min[2] || z - r >= b.max[2]) continue;
      out.push(b.max[1]);
    }
    return out;
  }

  /** ground height of the terrain (no boxes) */
  terrainAt(x: number, z: number) {
    if (this.flat) return 0;
    let fx = x - this.tx0, fz = z - this.tx0;
    fx = Math.max(0, Math.min(this.tn - 1.001, fx)); fz = Math.max(0, Math.min(this.tn - 1.001, fz));
    const j = Math.floor(fx), k = Math.floor(fz), u = fx - j, v = fz - k, n = this.tn, t = this.th;
    const a = t[k * n + j], b = t[k * n + j + 1], c = t[(k + 1) * n + j], d = t[(k + 1) * n + j + 1];
    return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
  }

  collidesAt(x: number, y: number, z: number, r = PLAYER_R, h = PLAYER_H): boolean {
    const n = this.query(x - r, z - r, x + r, z + r), bs = this.boxes, q = this.qbuf;
    for (let i = 0; i < n; i++) {
      const b = bs[q[i]];
      if (x + r > b.min[0] && x - r < b.max[0] && z + r > b.min[2] && z - r < b.max[2] && y < b.max[1] - EPS && y + h > b.min[1] + EPS) return true;
    }
    return false;
  }

  /** Axis-separated AABB movement with gravity, jumping, auto step-up and terrain following. */
  moveBody(p: Body, vx: number, vz: number, dt: number, jump: boolean) {
    const r = PLAYER_R, h = p.h ?? PLAYER_H;
    if (jump && p.onGround) { p.vy = JUMP_V; p.onGround = false; }
    const lim = this.half - 0.5 - r;
    let nx = Math.max(-lim, Math.min(lim, p.x + vx * dt)), nz = Math.max(-lim, Math.min(lim, p.z + vz * dt));
    const n = this.query(Math.min(p.x, nx) - r - 0.1, Math.min(p.z, nz) - r - 0.1, Math.max(p.x, nx) + r + 0.1, Math.max(p.z, nz) + r + 0.1);
    if (this.mbuf.length < n) this.mbuf = new Int32Array(n * 2);
    for (let i = 0; i < n; i++) this.mbuf[i] = this.qbuf[i];
    const q = this.mbuf, bs = this.boxes;
    const ov = (b: Box, y: number) => y < b.max[1] - EPS && y + h > b.min[1] + EPS;
    const step = (b: Box, x: number, z: number) => p.onGround && b.max[1] - p.y <= STEP_H && b.max[1] - p.y > 0 && !this.collidesAt(x, b.max[1] + EPS, z, r, h);
    // X
    for (let i = 0; i < n; i++) {
      const b = bs[q[i]];
      if (!ov(b, p.y) || p.z + r <= b.min[2] || p.z - r >= b.max[2]) continue;
      if (nx + r > b.min[0] && nx - r < b.max[0]) {
        if (step(b, nx, p.z)) { p.y = b.max[1] + EPS; continue; }
        nx = vx > 0 ? b.min[0] - r - EPS : vx < 0 ? b.max[0] + r + EPS : nx;
      }
    }
    p.x = nx;
    // Z
    for (let i = 0; i < n; i++) {
      const b = bs[q[i]];
      if (!ov(b, p.y) || p.x + r <= b.min[0] || p.x - r >= b.max[0]) continue;
      if (nz + r > b.min[2] && nz - r < b.max[2]) {
        if (step(b, p.x, nz)) { p.y = b.max[1] + EPS; continue; }
        nz = vz > 0 ? b.min[2] - r - EPS : vz < 0 ? b.max[2] + r + EPS : nz;
      }
    }
    p.z = nz;
    // Y
    p.vy -= GRAVITY * dt;
    let ny = p.y + p.vy * dt;
    p.onGround = false;
    const g0 = this.terrainAt(p.x, p.z);
    if (ny <= g0) { ny = g0; p.vy = 0; p.onGround = true; }
    for (let i = 0; i < n; i++) {
      const b = bs[q[i]];
      if (p.x + r <= b.min[0] || p.x - r >= b.max[0] || p.z + r <= b.min[2] || p.z - r >= b.max[2]) continue;
      if (ny < b.max[1] && ny + h > b.min[1]) {
        if (p.vy <= 0 && p.y >= b.max[1] - 0.06) { ny = b.max[1]; p.vy = 0; p.onGround = true; }
        else if (p.vy > 0) { ny = b.min[1] - h - EPS; p.vy = 0; }
      }
    }
    // stick to the ground while walking down small steps / slopes
    if (!p.onGround && p.vy <= 0 && p.vy > -2.5) {
      const g = this.groundBelow(p.x, ny + 0.02, p.z, r);
      if (ny - g < STEP_H && ny - g > -0.01) { ny = g; p.vy = 0; p.onGround = true; }
    }
    p.y = ny;
  }

  /** Highest support surface at or below y under the footprint (boxes + terrain). */
  groundBelow(x: number, y: number, z: number, r = PLAYER_R) {
    let g = this.terrainAt(x, z);
    const n = this.query(x - r, z - r, x + r, z + r), bs = this.boxes, q = this.qbuf;
    for (let i = 0; i < n; i++) {
      const b = bs[q[i]];
      if (x + r <= b.min[0] || x - r >= b.max[0] || z + r <= b.min[2] || z - r >= b.max[2]) continue;
      if (b.max[1] <= y + EPS && b.max[1] > g) g = b.max[1];
    }
    return g;
  }

  /** Footstep surface under a standing body. */
  surfaceAt(x: number, y: number, z: number): Surface {
    const n = this.query(x - 0.3, z - 0.3, x + 0.3, z + 0.3), bs = this.boxes, q = this.qbuf;
    for (let i = 0; i < n; i++) {
      const b = bs[q[i]];
      if (x >= b.min[0] - 0.3 && x <= b.max[0] + 0.3 && z >= b.min[2] - 0.3 && z <= b.max[2] + 0.3 && Math.abs(b.max[1] - y) < 0.08) return b.surface ?? MAT_SURFACE[b.mat] ?? 'concrete';
    }
    for (const rd of this.def.roads) if (x >= rd[0] && x <= rd[2] && z >= rd[1] && z <= rd[3]) return rd[4] === 'dirt' ? 'dirt' : 'concrete';
    return this.def.ground;
  }

  /** Distance to the terrain along a normalized ray (Infinity if none within maxDist). */
  terrainRay(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number) {
    let best = Infinity;
    if (this.flat) return dy < -1e-6 ? Math.min(Infinity, -oy / dy) : Infinity;
    // flat ground outside the hill regions
    if (dy < -1e-6) {
      const t = -oy / dy;
      if (t <= maxDist) {
        const x = ox + dx * t, z = oz + dz * t;
        let inside = false;
        for (const g of this.regions) if ((x - g.x) ** 2 + (z - g.z) ** 2 < g.r * g.r) { inside = true; break; }
        if (!inside) best = t;
      }
    }
    // march inside each region the ray crosses
    const hl = Math.hypot(dx, dz);
    for (const g of this.regions) {
      let t0 = 0, t1 = maxDist;
      if (hl > 1e-6) {
        const ux = dx / hl, uz = dz / hl, px = g.x - ox, pz = g.z - oz, along = px * ux + pz * uz;
        const perp2 = px * px + pz * pz - along * along; if (perp2 > g.r * g.r) continue;
        const half = Math.sqrt(g.r * g.r - perp2);
        t0 = Math.max(0, (along - half) / hl); t1 = Math.min(maxDist, (along + half) / hl);
      } else if ((ox - g.x) ** 2 + (oz - g.z) ** 2 > g.r * g.r) continue;
      if (t0 >= Math.min(t1, best)) continue;
      const stepT = 0.5; let prev = t0;
      for (let t = t0; t <= Math.min(t1, best) + stepT; t += stepT) {
        const tt = Math.min(t, t1);
        if (oy + dy * tt <= this.terrainAt(ox + dx * tt, oz + dz * tt)) {
          let a = prev, b = tt;
          for (let i = 0; i < 8; i++) { const m = (a + b) / 2; if (oy + dy * m <= this.terrainAt(ox + dx * m, oz + dz * m)) b = m; else a = m; }
          if (b < best) best = b;
          break;
        }
        prev = tt;
        if (tt >= t1) break;
      }
    }
    return best;
  }

  /** Distance to first static geometry (boxes + terrain) along a normalized dir. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist = 200): number {
    let best = Math.min(maxDist, this.terrainRay(ox, oy, oz, dx, dy, dz, maxDist));
    // 2D DDA over grid cells
    const g0 = this.gx0, S = CELL, N = this.gn, gmax = g0 + N * S;
    let t = 0;
    if (ox < g0 || ox >= gmax || oz < g0 || oz >= gmax) {
      const te = rayBox(ox, 0, oz, dx, 0, dz, g0, -1, g0, gmax, 1, gmax);
      if (te === Infinity || te > best) return best;
      t = te + 1e-4;
    }
    let cx = Math.floor((ox + dx * t - g0) / S), cz = Math.floor((oz + dz * t - g0) / S);
    cx = Math.max(0, Math.min(N - 1, cx)); cz = Math.max(0, Math.min(N - 1, cz));
    const sx = dx > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
    const tdx = Math.abs(dx) > 1e-9 ? S / Math.abs(dx) : Infinity, tdz = Math.abs(dz) > 1e-9 ? S / Math.abs(dz) : Infinity;
    let tnx = Math.abs(dx) > 1e-9 ? ((g0 + (cx + (dx > 0 ? 1 : 0)) * S) - ox) / dx : Infinity;
    let tnz = Math.abs(dz) > 1e-9 ? ((g0 + (cz + (dz > 0 ? 1 : 0)) * S) - oz) / dz : Infinity;
    const id = ++this.stampId; if (id === 0xffffffff) { this.stamp.fill(0); this.stampId = 1; }
    const bs = this.boxes;
    for (let guard = 0; guard < 4 * N; guard++) {
      const c = this.cells[cz * N + cx];
      for (let q = 0; q < c.length; q++) {
        const bi = c[q]; if (this.stamp[bi] === id) continue; this.stamp[bi] = id;
        const b = bs[bi];
        const tb = rayBox(ox, oy, oz, dx, dy, dz, b.min[0], b.min[1], b.min[2], b.max[0], b.max[1], b.max[2]);
        if (tb < best) best = tb;
      }
      const exit = Math.min(tnx, tnz);
      if (best <= exit || exit === Infinity) break;
      if (tnx < tnz) { cx += sx; tnx += tdx; } else { cz += sz; tnz += tdz; }
      if (cx < 0 || cz < 0 || cx >= N || cz >= N) break;
    }
    return best;
  }
}

/** Ray vs AABB slab test (allocation free). Returns distance or Infinity. */
export function rayBox(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number,
  minx: number, miny: number, minz: number, maxx: number, maxy: number, maxz: number): number {
  let tmin = 0, tmax = Infinity, t1: number, t2: number, tt: number;
  if (Math.abs(dx) < 1e-9) { if (ox < minx || ox > maxx) return Infinity; }
  else { const inv = 1 / dx; t1 = (minx - ox) * inv; t2 = (maxx - ox) * inv; if (t1 > t2) { tt = t1; t1 = t2; t2 = tt; } if (t1 > tmin) tmin = t1; if (t2 < tmax) tmax = t2; if (tmin > tmax) return Infinity; }
  if (Math.abs(dy) < 1e-9) { if (oy < miny || oy > maxy) return Infinity; }
  else { const inv = 1 / dy; t1 = (miny - oy) * inv; t2 = (maxy - oy) * inv; if (t1 > t2) { tt = t1; t1 = t2; t2 = tt; } if (t1 > tmin) tmin = t1; if (t2 < tmax) tmax = t2; if (tmin > tmax) return Infinity; }
  if (Math.abs(dz) < 1e-9) { if (oz < minz || oz > maxz) return Infinity; }
  else { const inv = 1 / dz; t1 = (minz - oz) * inv; t2 = (maxz - oz) * inv; if (t1 > t2) { tt = t1; t1 = t2; t2 = tt; } if (t1 > tmin) tmin = t1; if (t2 < tmax) tmax = t2; if (tmin > tmax) return Infinity; }
  return tmin;
}

/** Ray vs player hitboxes (feet at x,y,z). crouch shrinks the body. Returns {t, head} or null. */
export function rayPlayer(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, x: number, y: number, z: number, crouch = false) {
  const hy = crouch ? 0.95 : HEAD_Y, top = crouch ? 1.3 : PLAYER_H + 0.05;
  const tb = rayBox(ox, oy, oz, dx, dy, dz, x - 0.38, y, z - 0.38, x + 0.38, y + hy, z + 0.38);
  const th = rayBox(ox, oy, oz, dx, dy, dz, x - 0.24, y + hy, z - 0.24, x + 0.24, y + top, z + 0.24);
  if (tb === Infinity && th === Infinity) return null;
  return th <= tb ? { t: th, head: true } : { t: tb, head: false };
}

export function dirFromAngles(yaw: number, pitch: number): [number, number, number] {
  const c = Math.cos(pitch);
  return [-Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c];
}
