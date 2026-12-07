import { MAP_BOXES, Box } from './map';
import { PLAYER_R, PLAYER_H, GRAVITY, HEAD_Y, JUMP_V } from './constants';

export interface Body { x: number; y: number; z: number; vy: number; onGround: boolean }
const EPS = 1e-4;

function overlapsY(b: Box, y: number) { return y < b.max[1] - EPS && y + PLAYER_H > b.min[1] + EPS; }

export function collidesAt(x: number, y: number, z: number, r = PLAYER_R): boolean {
  for (const b of MAP_BOXES) {
    if (x + r > b.min[0] && x - r < b.max[0] && z + r > b.min[2] && z - r < b.max[2] && overlapsY(b, y)) return true;
  }
  return false;
}

/** Moves body by horizontal velocity and gravity with axis-separated AABB resolution. */
export function moveBody(p: Body, vx: number, vz: number, dt: number, jump: boolean) {
  const r = PLAYER_R;
  if (jump && p.onGround) { p.vy = JUMP_V; p.onGround = false; }
  // X
  let nx = p.x + vx * dt;
  for (const b of MAP_BOXES) {
    if (!overlapsY(b, p.y) || p.z + r <= b.min[2] || p.z - r >= b.max[2]) continue;
    if (nx + r > b.min[0] && nx - r < b.max[0]) nx = vx > 0 ? b.min[0] - r - EPS : vx < 0 ? b.max[0] + r + EPS : nx;
  }
  p.x = nx;
  // Z
  let nz = p.z + vz * dt;
  for (const b of MAP_BOXES) {
    if (!overlapsY(b, p.y) || p.x + r <= b.min[0] || p.x - r >= b.max[0]) continue;
    if (nz + r > b.min[2] && nz - r < b.max[2]) nz = vz > 0 ? b.min[2] - r - EPS : vz < 0 ? b.max[2] + r + EPS : nz;
  }
  p.z = nz;
  // Y
  p.vy -= GRAVITY * dt;
  let ny = p.y + p.vy * dt;
  p.onGround = false;
  if (ny <= 0) { ny = 0; p.vy = 0; p.onGround = true; }
  for (const b of MAP_BOXES) {
    if (p.x + r <= b.min[0] || p.x - r >= b.max[0] || p.z + r <= b.min[2] || p.z - r >= b.max[2]) continue;
    if (ny < b.max[1] && ny + PLAYER_H > b.min[1]) {
      if (p.vy <= 0 && p.y >= b.max[1] - 0.05) { ny = b.max[1]; p.vy = 0; p.onGround = true; }
      else if (p.vy > 0) { ny = b.min[1] - PLAYER_H - EPS; p.vy = 0; }
    }
  }
  p.y = ny;
  const lim = 29.5 - r;
  p.x = Math.max(-lim, Math.min(lim, p.x));
  p.z = Math.max(-lim, Math.min(lim, p.z));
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

/** Distance to first static geometry (incl. ground) along normalized dir. */
export function raycastWorld(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist = 200): number {
  let best = maxDist;
  if (dy < -1e-6) best = Math.min(best, -oy / dy);
  for (const b of MAP_BOXES) {
    const t = rayBox(ox, oy, oz, dx, dy, dz, b.min[0], b.min[1], b.min[2], b.max[0], b.max[1], b.max[2]);
    if (t < best) best = t;
  }
  return best;
}

/** Ray vs player hitboxes (feet at x,y,z). Returns {t, head} or null. */
export function rayPlayer(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, x: number, y: number, z: number) {
  const tb = rayBox(ox, oy, oz, dx, dy, dz, x - 0.38, y, z - 0.38, x + 0.38, y + HEAD_Y, z + 0.38);
  const th = rayBox(ox, oy, oz, dx, dy, dz, x - 0.24, y + HEAD_Y, z - 0.24, x + 0.24, y + PLAYER_H + 0.05, z + 0.24);
  if (tb === Infinity && th === Infinity) return null;
  return th <= tb ? { t: th, head: true } : { t: tb, head: false };
}

export function dirFromAngles(yaw: number, pitch: number): [number, number, number] {
  const c = Math.cos(pitch);
  return [-Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c];
}
