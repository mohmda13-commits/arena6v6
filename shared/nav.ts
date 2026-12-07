// Simple waypoint graph auto-generated from a map's ground level (used by server bots).
import type { World } from './physics';

export interface NavNode { x: number; z: number; n: number[] }
const cache = new Map<string, NavNode[]>();

function clear(w: World, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
  const ux = dx / len, uz = dz / len, px = -uz * 0.45, pz = ux * 0.45;
  for (const o of [-1, 0, 1]) if (w.raycast(ax + px * o, 0.6, az + pz * o, ux, 0, uz, len + 0.5) < len) return false;
  return true;
}

export function buildNav(w: World): NavNode[] {
  const hit = cache.get(w.def.id); if (hit) return hit;
  const step = 2.5, R = Math.floor((w.half - 1.5) / step), pts: NavNode[] = [], idx = new Map<string, number>();
  for (let i = -R; i <= R; i++) for (let j = -R; j <= R; j++) {
    const x = i * step, z = j * step;
    if (!w.collidesAt(x, 0.05, z, 0.75)) { idx.set(i + ',' + j, pts.length); pts.push({ x, z, n: [] }); }
  }
  for (let i = -R; i <= R; i++) for (let j = -R; j <= R; j++) {
    const a = idx.get(i + ',' + j); if (a === undefined) continue;
    for (const [di, dj] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
      const b = idx.get(i + di + ',' + (j + dj)); if (b === undefined) continue;
      if (clear(w, pts[a].x, pts[a].z, pts[b].x, pts[b].z)) { pts[a].n.push(b); pts[b].n.push(a); }
    }
  }
  cache.set(w.def.id, pts);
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
