// Simple waypoint graph auto-generated from the map (used by server bots).
import { collidesAt, raycastWorld } from './physics';

export interface NavNode { x: number; z: number; n: number[] }

function clear(ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
  const ux = dx / len, uz = dz / len, px = -uz * 0.45, pz = ux * 0.45;
  for (const o of [-1, 0, 1]) {
    if (raycastWorld(ax + px * o, 0.5, az + pz * o, ux, 0, uz, len + 0.5) < len) return false;
  }
  return true;
}

export function buildNav(): NavNode[] {
  const step = 3, pts: NavNode[] = [], idx = new Map<string, number>();
  for (let i = -9; i <= 9; i++) for (let j = -9; j <= 9; j++) {
    const x = i * step, z = j * step;
    if (!collidesAt(x, 0, z, 0.8) && !collidesAt(x, 0, z + 0.01, 0.8)) { idx.set(i + ',' + j, pts.length); pts.push({ x, z, n: [] }); }
  }
  for (let i = -9; i <= 9; i++) for (let j = -9; j <= 9; j++) {
    const a = idx.get(i + ',' + j); if (a === undefined) continue;
    for (const [di, dj] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
      const b = idx.get(i + di + ',' + (j + dj)); if (b === undefined) continue;
      if (clear(pts[a].x, pts[a].z, pts[b].x, pts[b].z)) { pts[a].n.push(b); pts[b].n.push(a); }
    }
  }
  return pts;
}

export function nearestNode(nodes: NavNode[], x: number, z: number) {
  let best = 0, bd = Infinity;
  for (let i = 0; i < nodes.length; i++) {
    if (!nodes[i].n.length) continue;
    const d = (nodes[i].x - x) ** 2 + (nodes[i].z - z) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

export function findPath(nodes: NavNode[], from: number, to: number): number[] {
  const prev = new Int32Array(nodes.length).fill(-2);
  const q = [from]; prev[from] = -1;
  for (let h = 0; h < q.length; h++) {
    const c = q[h]; if (c === to) break;
    for (const n of nodes[c].n) if (prev[n] === -2) { prev[n] = c; q.push(n); }
  }
  if (prev[to] === -2) return [];
  const path: number[] = [];
  for (let c = to; c !== -1; c = prev[c]) path.push(c);
  return path.reverse();
}
