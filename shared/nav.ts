// Walkable navigation grid for server bots: every standable support height on a 0.5 m grid, linked to its 8
// neighbours when the capsule can walk between them (height difference within the auto step-up, nothing in the
// way). Only the main region (reachable from the team start points) is kept. A* finds paths on it.
import { World, STEP_H } from './physics';
import { PLAYER_R } from './constants';

const S = 0.5;
/** wanted clearance between a node's capsule and walls, and the offsets tried to get it */
const CLEAR = 0.07;
const NUDGE: [number, number][] = [];
for (const d of [0.08, 0.15, 0.22]) for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) NUDGE.push([a * d, b * d]);
const DIRS: [number, number, number][] = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];

export class NavGrid {
  readonly n: number; readonly x0: number;
  /** per node: x, y, z */
  nx: Float32Array; ny: Float32Array; nz: Float32Array;
  /** per cell: first node index and count (nodes of one cell are its walkable levels) */
  private cellStart: Int32Array; private cellCount: Uint8Array;
  /** adjacency (CSR) */
  private adjStart: Int32Array; private adj: Int32Array; private adjCost: Float32Array;
  /** node in the main region */
  main: Uint8Array;
  mainList: number[] = [];
  count = 0;

  constructor(private w: World) {
    const lim = w.half - 0.5 - PLAYER_R - 0.2;
    const n = this.n = Math.floor((2 * lim) / S) + 1, x0 = this.x0 = -lim;
    const xs: number[] = [], ys: number[] = [], zs: number[] = [], tb: number[] = [];
    this.cellStart = new Int32Array(n * n); this.cellCount = new Uint8Array(n * n);
    for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) {
      const x = x0 + j * S, z = x0 + k * S, c = k * n + j;
      this.cellStart[c] = xs.length;
      const t0 = w.terrainAt(x, z);
      // candidate levels: the terrain and the tops of the boxes under the footprint
      const tops = w.topsAt(x, z, PLAYER_R, tb).filter((t) => t > t0 && t <= 12); tops.push(t0); tops.sort((a, b) => a - b);
      let last = -1e9;
      for (const g of tops) {
        if (g - last < 0.05) continue;
        last = g;
        if (w.collidesAt(x, g + 0.002, z)) continue;
        // keep a little clearance from walls: nudge the node toward the middle of a doorway or corridor (a capsule
        // pushed exactly against a door jamb can slide on it forever)
        let px = x, pz = z;
        if (w.collidesAt(x, g + 0.002, z, PLAYER_R + CLEAR)) {
          for (const [ox, oz] of NUDGE) if (!w.collidesAt(x + ox, g + 0.002, z + oz, PLAYER_R + CLEAR) && w.groundBelow(x + ox, g + 0.3, z + oz) > g - 0.05) { px = x + ox; pz = z + oz; break; }
        }
        xs.push(px); ys.push(g); zs.push(pz);
        if (++this.cellCount[c] >= 8) break;
      }
    }
    const N = this.count = xs.length;
    this.nx = Float32Array.from(xs); this.ny = Float32Array.from(ys); this.nz = Float32Array.from(zs);
    const as: number[] = [], ac: number[] = []; this.adjStart = new Int32Array(N + 1);
    for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) {
      const c = k * n + j;
      for (let a = this.cellStart[c], ae = a + this.cellCount[c]; a < ae; a++) {
        this.adjStart[a] = as.length;
        const y = this.ny[a];
        for (const [dj, dk, cost] of DIRS) {
          const nj = j + dj, nk = k + dk; if (nj < 0 || nk < 0 || nj >= n || nk >= n) continue;
          const nc = nk * n + nj;
          for (let b = this.cellStart[nc], be = b + this.cellCount[nc]; b < be; b++) {
            const ny = this.ny[b]; if (Math.abs(ny - y) > STEP_H - 0.02) continue;
            const hy = Math.max(y, ny) + 0.002, mx = (this.nx[a] + this.nx[b]) / 2, mz = (this.nz[a] + this.nz[b]) / 2;
            // straight step on one level: the two free footprints already cover the space between them
            if ((dj && dk) || Math.abs(ny - y) > 0.01) { if (w.collidesAt(mx, hy, mz)) continue; }
            if (dj && dk && (w.collidesAt(this.nx[a] + dj * S, hy, this.nz[a], PLAYER_R) || w.collidesAt(this.nx[a], hy, this.nz[a] + dk * S, PLAYER_R))) continue; // no corner cutting
            as.push(b); ac.push(cost * S + Math.abs(ny - y));
          }
        }
      }
    }
    this.adjStart[N] = as.length;
    this.adj = Int32Array.from(as); this.adjCost = Float32Array.from(ac);
    // main region: flood from the team start points
    this.main = new Uint8Array(N);
    const st: number[] = [];
    for (const pts of w.def.teamStart) for (const [x, z] of pts) { const a = this.cellNode(x, w.groundBelow(x, 60, z), z); if (a >= 0 && !this.main[a]) { this.main[a] = 1; st.push(a); } }
    while (st.length) {
      const a = st.pop()!;
      for (let e = this.adjStart[a]; e < this.adjStart[a + 1]; e++) { const b = this.adj[e]; if (!this.main[b]) { this.main[b] = 1; st.push(b); } }
    }
    for (let a = 0; a < N; a++) if (this.main[a]) this.mainList.push(a);
  }

  /** node at the grid cell of (x,z) whose level is closest to y (any region), or -1 */
  private cellNode(x: number, y: number, z: number) {
    const j = Math.round((x - this.x0) / S), k = Math.round((z - this.x0) / S);
    if (j < 0 || k < 0 || j >= this.n || k >= this.n) return -1;
    const c = k * this.n + j; let best = -1, bd = 1e9;
    for (let a = this.cellStart[c], e = a + this.cellCount[c]; a < e; a++) { const d = Math.abs(this.ny[a] - y); if (d < bd) { bd = d; best = a; } }
    return bd < 1.2 ? best : -1;
  }

  /** nearest main-region node to a position (searches a few cells around), or -1 */
  nearest(x: number, y: number, z: number, radius = 6): number {
    const j0 = Math.round((x - this.x0) / S), k0 = Math.round((z - this.x0) / S);
    let best = -1, bd = 1e9;
    for (let r = 0; r <= radius; r++) {
      for (let dk = -r; dk <= r; dk++) for (let dj = -r; dj <= r; dj++) {
        if (Math.max(Math.abs(dj), Math.abs(dk)) !== r) continue;
        const j = j0 + dj, k = k0 + dk; if (j < 0 || k < 0 || j >= this.n || k >= this.n) continue;
        const c = k * this.n + j;
        for (let a = this.cellStart[c], e = a + this.cellCount[c]; a < e; a++) {
          if (!this.main[a] || this.ny[a] > y + 0.7) continue;
          const d = (this.nx[a] - x) ** 2 + (this.nz[a] - z) ** 2 + (this.ny[a] - y) ** 2 * 4;
          if (d < bd) { bd = d; best = a; }
        }
      }
      if (best >= 0) return best;
    }
    return best;
  }

  private closed = new Int32Array(0); private gs = new Float32Array(0); private from = new Int32Array(0); private stamp = new Int32Array(0); private gen = 0;
  /** A* from node a to node b; returns the node list (a excluded, b included) or null */
  path(a: number, b: number, maxExpand = 40000): number[] | null {
    if (a < 0 || b < 0) return null;
    if (a === b) return [b];
    const N = this.count;
    if (this.gs.length !== N) { this.gs = new Float32Array(N); this.from = new Int32Array(N); this.stamp = new Int32Array(N); }
    const gen = ++this.gen, gs = this.gs, from = this.from, stamp = this.stamp;
    const bx = this.nx[b], by = this.ny[b], bz = this.nz[b];
    const h = (i: number) => Math.hypot(this.nx[i] - bx, this.nz[i] - bz) + Math.abs(this.ny[i] - by);
    // binary heap of [f, node]
    const hf: number[] = [], hn: number[] = [];
    const push = (f: number, i: number) => {
      let k = hf.length; hf.push(f); hn.push(i);
      while (k > 0) { const p = (k - 1) >> 1; if (hf[p] <= f) break; hf[k] = hf[p]; hn[k] = hn[p]; k = p; }
      hf[k] = f; hn[k] = i;
    };
    const pop = () => {
      const top = hn[0], lf = hf.pop()!, ln = hn.pop()!;
      if (hf.length) {
        let k = 0; const L = hf.length;
        for (;;) { let c = 2 * k + 1; if (c >= L) break; if (c + 1 < L && hf[c + 1] < hf[c]) c++; if (hf[c] >= lf) break; hf[k] = hf[c]; hn[k] = hn[c]; k = c; }
        hf[k] = lf; hn[k] = ln;
      }
      return top;
    };
    if (this.closed.length !== N) this.closed = new Int32Array(N);
    const closed = this.closed;
    stamp[a] = gen; gs[a] = 0; from[a] = -1; push(h(a), a);
    let expand = 0;
    while (hf.length) {
      const cur = pop();
      if (closed[cur] === gen) continue; // stale heap entry
      closed[cur] = gen;
      if (cur === b) {
        const out: number[] = []; for (let i = b; i !== a && i >= 0; i = from[i]) out.push(i);
        return out.reverse();
      }
      if (++expand > maxExpand) return null;
      const g = gs[cur];
      for (let e = this.adjStart[cur]; e < this.adjStart[cur + 1]; e++) {
        const nb = this.adj[e], ng = g + this.adjCost[e];
        if (closed[nb] === gen || (stamp[nb] === gen && gs[nb] <= ng)) continue;
        stamp[nb] = gen; gs[nb] = ng; from[nb] = cur; push(ng + h(nb) * 1.05, nb);
      }
    }
    return null;
  }
}

const cache = new Map<string, NavGrid>();
/** one grid per map per isolate (built on first use) */
export function navFor(w: World): NavGrid {
  let g = cache.get(w.def.id);
  if (!g) { g = new NavGrid(w); cache.set(w.def.id, g); }
  return g;
}
