// Build context shared by the town builder modules: quality preset, texture set, geometry bins and a
// spatial probe over the collision boxes (inside/outside tests, free-space checks for props).
import type { Box, MapDef } from '../../../shared/maps/types';
import { terrainHeight } from '../../../shared/physics';
import { Acc, Bins, type RGB } from './geo';
import { hash, type QualityPreset } from './kit';
import type { TexSet } from './tex';

export interface Rect { x0: number; z0: number; x1: number; z1: number; y0?: number; y1?: number }

export interface BuildCtx {
  def: MapDef; q: QualityPreset; tex: TexSet; quality: string;
  /** 40 m chunks, opaque texture-array material (architecture, big props) */
  main: Bins;
  /** 20 m chunks, small opaque details, hidden by distance */
  detail: Bins;
  /** 40 m chunks, polygon-offset flat surfaces (roads, floor finishes) */
  flat: Bins;
  /** 20 m chunks, transparent decals, hidden by distance */
  decal: Bins;
  /** alpha-tested foliage (one mesh) */
  fol: Acc;
  /** flags / animated cloth */
  flag: Acc;
  probe: Probe;
  /** analytic terrain height */
  T: (x: number, z: number) => number;
  /** visual-only obstacles placed so far (clutter avoids them) */
  occ: Rect[];
  /** paved ground (roads, lots, plaza, sidewalks) once the roads are drawn */
  paved?: (x: number, z: number) => boolean;
  /** door / opening positions (clutter keeps clear) */
  openings: { x: number; z: number; y: number; r: number }[];
  /** blinking light positions (radio tower) */
  lights: [number, number, number][];
}

/** world direction of local (u, v) for quarter turns r (matches shared/maps F.p) */
export function dirOf(r: number, u: number, v: number): [number, number] {
  switch (((r % 4) + 4) % 4) {
    case 0: return [u, v];
    case 1: return [-v, u];
    case 2: return [-u, -v];
    default: return [v, -u];
  }
}
/** yaw (rotation about +y) that maps local +x onto world direction (dx, dz) */
export const yawOf = (dx: number, dz: number) => Math.atan2(-dz, dx);

export const H = (x: number, z: number, s = 0) => hash(x, z, s);

/** uniform-grid index over the collision boxes */
export class Probe {
  private cell = 4; private x0: number; private n: number; private cells: Int32Array[];
  private stamp: Uint32Array; private sid = 1;
  constructor(public boxes: readonly Box[], half: number) {
    this.x0 = -half - 16; this.n = Math.ceil((2 * half + 32) / this.cell);
    const lists: number[][] = Array.from({ length: this.n * this.n }, () => []);
    boxes.forEach((b, i) => {
      const [i0, i1] = this.cr(b.min[0], b.max[0]), [k0, k1] = this.cr(b.min[2], b.max[2]);
      for (let k = k0; k <= k1; k++) for (let j = i0; j <= i1; j++) lists[k * this.n + j].push(i);
    });
    this.cells = lists.map((l) => Int32Array.from(l));
    this.stamp = new Uint32Array(boxes.length);
  }
  private cr(a: number, b: number): [number, number] {
    const m = this.n - 1;
    return [Math.max(0, Math.min(m, Math.floor((a - this.x0) / this.cell))), Math.max(0, Math.min(m, Math.floor((b - this.x0) / this.cell)))];
  }
  /** visit boxes overlapping the xz rectangle; return true from fn to stop */
  each(x0: number, z0: number, x1: number, z1: number, fn: (b: Box, i: number) => boolean | void): boolean {
    const [i0, i1] = this.cr(x0, x1), [k0, k1] = this.cr(z0, z1), id = ++this.sid;
    for (let k = k0; k <= k1; k++) for (let j = i0; j <= i1; j++) {
      const c = this.cells[k * this.n + j];
      for (let q = 0; q < c.length; q++) {
        const bi = c[q]; if (this.stamp[bi] === id) continue; this.stamp[bi] = id;
        const b = this.boxes[bi];
        if (b.max[0] < x0 || b.min[0] > x1 || b.max[2] < z0 || b.min[2] > z1) continue;
        if (fn(b, bi)) return true;
      }
    }
    return false;
  }
  /** a 'roof' box above (x, y, z): the point is inside a building */
  roofAbove(x: number, y: number, z: number): Box | null {
    let r: Box | null = null;
    this.each(x, z, x, z, (b) => { if (b.mat === 'roof' && b.min[1] >= y - 0.05 && x > b.min[0] && x < b.max[0] && z > b.min[2] && z < b.max[2]) { r = b; return true; } });
    return r;
  }
  /** any box containing the point (optionally ignoring some) */
  solidAt(x: number, y: number, z: number, ignore?: (b: Box) => boolean): Box | null {
    let r: Box | null = null;
    this.each(x, z, x, z, (b) => {
      if (x >= b.min[0] && x <= b.max[0] && z >= b.min[2] && z <= b.max[2] && y >= b.min[1] && y <= b.max[1] && !(ignore && ignore(b))) { r = b; return true; }
    });
    return r;
  }
  /** any box overlapping the AABB */
  hit(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, ignore?: (b: Box) => boolean): Box | null {
    let r: Box | null = null;
    this.each(x0, z0, x1, z1, (b) => {
      if (b.max[0] > x0 && b.min[0] < x1 && b.max[2] > z0 && b.min[2] < z1 && b.max[1] > y0 && b.min[1] < y1 && !(ignore && ignore(b))) { r = b; return true; }
    });
    return r;
  }
  /** highest support surface at or below y (boxes + terrain) */
  groundAt(x: number, z: number, y: number, T: (x: number, z: number) => number): number {
    let g = T(x, z);
    this.each(x, z, x, z, (b) => { if (x >= b.min[0] && x <= b.max[0] && z >= b.min[2] && z <= b.max[2] && b.max[1] <= y + 0.01 && b.max[1] > g) g = b.max[1]; });
    return g;
  }
}

export function makeT(def: MapDef) { return (x: number, z: number) => terrainHeight(def, x, z); }

/** free-space check for a visual-only prop footprint at floor height y (no boxes, no registered props) */
export function free(c: BuildCtx, x0: number, z0: number, x1: number, z1: number, y: number, h = 0.6, pad = 0.05): boolean {
  if (c.probe.hit(x0 - pad, y + 0.02, z0 - pad, x1 + pad, y + h, z1 + pad)) return false;
  for (const o of c.occ) if (o.x1 > x0 && o.x0 < x1 && o.z1 > z0 && o.z0 < z1 && (o.y0 === undefined || (o.y0 < y + h && (o.y1 ?? 99) > y))) return false;
  return true;
}
export function nearOpening(c: BuildCtx, x: number, z: number, y: number, d: number) {
  for (const o of c.openings) if (Math.abs(o.y - y) < 1.5 && Math.abs(o.x - x) < d && Math.abs(o.z - z) < d) return true;
  return false;
}
export type { RGB };
