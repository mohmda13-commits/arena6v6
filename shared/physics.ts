import type { Box, MapDef, Surface } from './maps/types';
import { PLAYER_R, PLAYER_H, GRAVITY, HEAD_Y, JUMP_V } from './constants';

export interface Body { x: number; y: number; z: number; vy: number; onGround: boolean; h?: number }
const EPS = 1e-4;
export const STEP_H = 0.5; // max auto step-up height (stairs, curbs)

const MAT_SURFACE: Record<string, Surface> = { crate: 'wood', wood: 'wood', container: 'metal', metal: 'metal', roof: 'metal', catwalk: 'metal' };

/** Collision/raycast world for one map. */
export class World {
  boxes: readonly Box[];
  half: number;
  constructor(public def: MapDef) { this.boxes = def.boxes; this.half = def.half; }

  collidesAt(x: number, y: number, z: number, r = PLAYER_R, h = PLAYER_H): boolean {
    for (const b of this.boxes) {
      if (x + r > b.min[0] && x - r < b.max[0] && z + r > b.min[2] && z - r < b.max[2] && y < b.max[1] - EPS && y + h > b.min[1] + EPS) return true;
    }
    return false;
  }

  /** Axis-separated AABB movement with gravity, jumping and auto step-up. */
  moveBody(p: Body, vx: number, vz: number, dt: number, jump: boolean) {
    const r = PLAYER_R, h = p.h ?? PLAYER_H;
    if (jump && p.onGround) { p.vy = JUMP_V; p.onGround = false; }
    const ov = (b: Box, y: number) => y < b.max[1] - EPS && y + h > b.min[1] + EPS;
    const step = (b: Box, nx: number, nz: number) => p.onGround && b.max[1] - p.y <= STEP_H && b.max[1] - p.y > 0 && !this.collidesAt(nx, b.max[1] + EPS, nz, r, h);
    // X
    let nx = p.x + vx * dt;
    for (const b of this.boxes) {
      if (!ov(b, p.y) || p.z + r <= b.min[2] || p.z - r >= b.max[2]) continue;
      if (nx + r > b.min[0] && nx - r < b.max[0]) {
        if (step(b, nx, p.z)) { p.y = b.max[1] + EPS; continue; }
        nx = vx > 0 ? b.min[0] - r - EPS : vx < 0 ? b.max[0] + r + EPS : nx;
      }
    }
    p.x = nx;
    // Z
    let nz = p.z + vz * dt;
    for (const b of this.boxes) {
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
    if (ny <= 0) { ny = 0; p.vy = 0; p.onGround = true; }
    for (const b of this.boxes) {
      if (p.x + r <= b.min[0] || p.x - r >= b.max[0] || p.z + r <= b.min[2] || p.z - r >= b.max[2]) continue;
      if (ny < b.max[1] && ny + h > b.min[1]) {
        if (p.vy <= 0 && p.y >= b.max[1] - 0.06) { ny = b.max[1]; p.vy = 0; p.onGround = true; }
        else if (p.vy > 0) { ny = b.min[1] - h - EPS; p.vy = 0; }
      }
    }
    // stick to the ground while walking down small steps
    if (!p.onGround && p.vy <= 0 && p.vy > -2) {
      const g = this.groundBelow(p.x, ny, p.z, r);
      if (ny - g < STEP_H && ny - g > 0) { ny = g; p.vy = 0; p.onGround = true; }
    }
    p.y = ny;
    const lim = this.half - 0.5 - r;
    p.x = Math.max(-lim, Math.min(lim, p.x));
    p.z = Math.max(-lim, Math.min(lim, p.z));
  }

  /** Highest support surface at or below y under the footprint. */
  groundBelow(x: number, y: number, z: number, r = PLAYER_R) {
    let g = 0;
    for (const b of this.boxes) {
      if (x + r <= b.min[0] || x - r >= b.max[0] || z + r <= b.min[2] || z - r >= b.max[2]) continue;
      if (b.max[1] <= y + EPS && b.max[1] > g) g = b.max[1];
    }
    return g;
  }

  /** Footstep surface under a standing body. */
  surfaceAt(x: number, y: number, z: number): Surface {
    if (y < 0.02) return this.def.ground;
    for (const b of this.boxes) {
      if (x >= b.min[0] - 0.3 && x <= b.max[0] + 0.3 && z >= b.min[2] - 0.3 && z <= b.max[2] + 0.3 && Math.abs(b.max[1] - y) < 0.08) return b.surface ?? MAT_SURFACE[b.mat] ?? 'concrete';
    }
    return this.def.ground;
  }

  /** Distance to first static geometry (incl. ground) along normalized dir. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist = 200): number {
    let best = maxDist;
    if (dy < -1e-6) best = Math.min(best, -oy / dy);
    for (const b of this.boxes) {
      const t = rayBox(ox, oy, oz, dx, dy, dz, b.min[0], b.min[1], b.min[2], b.max[0], b.max[1], b.max[2]);
      if (t < best) best = t;
    }
    return best;
  }
}

/** Ray vs AABB slab test. Returns distance or Infinity. */
export function rayBox(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number,
  minx: number, miny: number, minz: number, maxx: number, maxy: number, maxz: number): number {
  let tmin = 0, tmax = Infinity;
  const o = [ox, oy, oz], d = [dx, dy, dz], mn = [minx, miny, minz], mx = [maxx, maxy, maxz];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) { if (o[i] < mn[i] || o[i] > mx[i]) return Infinity; continue; }
    let t1 = (mn[i] - o[i]) / d[i], t2 = (mx[i] - o[i]) / d[i];
    if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
    tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
    if (tmin > tmax) return Infinity;
  }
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
