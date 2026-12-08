// Decal quads (transparent atlas material): flat on the ground, draped over terrain, or on walls.
import type { Acc, RGB, V3 } from './geo';

export type Rect4 = [number, number, number, number];
const uv4 = (r: Rect4): [number, number][] => [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];

/** horizontal decal centred at x,z (size w along local x, d along local z) at height y, rotated by yaw */
export function decalQuadH(A: Acc, x: number, y: number, z: number, w: number, d: number, r: Rect4, col: RGB, yaw = 0) {
  const c = Math.cos(yaw), s = Math.sin(yaw), hw = w / 2, hd = d / 2;
  const P = (lx: number, lz: number): V3 => [x + lx * c + lz * s, y, z - lx * s + lz * c];
  A.quad(P(-hw, hd), P(hw, hd), P(hw, -hd), P(-hw, -hd), uv4(r), col, 0);
}

/** vertical decal centred at (x, y, z) facing (nx, nz) */
export function decalQuadV(A: Acc, x: number, y: number, z: number, w: number, h: number, nx: number, nz: number, r: Rect4, col: RGB) {
  const rx = nz * (w / 2), rz = -nx * (w / 2), hh = h / 2; // right = up x n
  A.quad([x - rx, y - hh, z - rz], [x + rx, y - hh, z + rz], [x + rx, y + hh, z + rz], [x - rx, y + hh, z - rz], uv4(r), col, 0);
}

/** ground decal draped over a height function (n x n grid), normals from the height field */
export function decalDrape(A: Acc, x: number, z: number, w: number, d: number, yaw: number, r: Rect4, col: RGB, hf: (x: number, z: number) => number, lift = 0.03, n = 2) {
  const c = Math.cos(yaw), s = Math.sin(yaw), base = A.nv, e = 0.5;
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const lx = (i / n - 0.5) * w, lz = (0.5 - j / n) * d;
    const X = x + lx * c + lz * s, Z = z - lx * s + lz * c;
    const gx = (hf(X + e, Z) - hf(X - e, Z)) / (2 * e), gz = (hf(X, Z + e) - hf(X, Z - e)) / (2 * e), il = 1 / Math.hypot(gx, 1, gz);
    A.v(X, hf(X, Z) + lift, Z, -gx * il, il, -gz * il, r[0] + ((r[2] - r[0]) * i) / n, r[1] + ((r[3] - r[1]) * j) / n, col);
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = base + j * (n + 1) + i;
    A.q(a, a + 1, a + n + 2, a + n + 1);
  }
}
