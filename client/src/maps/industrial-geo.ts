// Geometry accumulator for the industrial map: writes triangles (position/normal/uv/color) straight into
// arrays per material, with a transform stack, fake-AO gradients and world/face/atlas UV modes.
import * as THREE from 'three';

export type V3 = [number, number, number];
export type RGB = [number, number, number];
export const rgb = (hex: number, k = 1): RGB => [((hex >> 16) & 255) / 255 * k, ((hex >> 8) & 255) / 255 * k, (hex & 255) / 255 * k];
export const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const mul = (a: RGB, k: number): RGB => [a[0] * k, a[1] * k, a[2] * k];

export interface BoxOpt {
  /** meters per texture repeat (world mode) */
  uv?: number;
  col?: RGB | number;
  /** height of the dark bottom gradient (0 = none) and its darkness factor */
  ao?: number; aoK?: number;
  /** faces to emit, subset of 'XxYyZz' (upper = +, lower = -) */
  faces?: string;
  /** 'world' (default) | 'face' (0..1 per face) | 'atlas' (u repeats per uv meters, v inside vr) */
  mode?: 'world' | 'face' | 'atlas';
  vr?: [number, number];
  /** fixed u range for atlas sign slots (no repeat) */
  ur?: [number, number];
  /** override uv offsets (world mode) */
  uo?: [number, number];
}

export class Acc {
  p: number[] = []; n: number[] = []; u: number[] = []; c: number[] = [];
  private stack: THREE.Matrix4[] = [];
  private m = new THREE.Matrix4(); private nm = new THREE.Matrix3(); private ident = true;
  private v = new THREE.Vector3(); private w = new THREE.Vector3();
  push(m: THREE.Matrix4) { this.stack.push(this.m.clone()); this.m = this.m.clone().multiply(m); this.nm.getNormalMatrix(this.m); this.ident = false; }
  pop() { this.m = this.stack.pop()!; this.nm.getNormalMatrix(this.m); this.ident = this.stack.length === 0; }
  get tris() { return this.p.length / 9; }

  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, c: RGB) {
    if (this.ident) { this.p.push(x, y, z); this.n.push(nx, ny, nz); }
    else { this.v.set(x, y, z).applyMatrix4(this.m); this.w.set(nx, ny, nz).applyMatrix3(this.nm).normalize(); this.p.push(this.v.x, this.v.y, this.v.z); this.n.push(this.w.x, this.w.y, this.w.z); }
    this.u.push(u, v); this.c.push(c[0], c[1], c[2]);
  }
  /** quad a,b,c,d counter-clockwise seen from the front; uvs and colours per corner */
  quad(a: V3, b: V3, c: V3, d: V3, nrm: V3, uv: [number, number][], col: RGB[]) {
    const P = [a, b, c, d];
    for (const i of [0, 1, 2, 0, 2, 3]) this.vert(P[i][0], P[i][1], P[i][2], nrm[0], nrm[1], nrm[2], uv[i][0], uv[i][1], col[i]);
  }

  /** axis-aligned box (in the current transform) with AO gradient and UV modes */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, o: BoxOpt = {}) {
    const s = o.uv ?? 2, col: RGB = typeof o.col === 'number' ? rgb(o.col) : o.col ?? [1, 1, 1];
    const faces = o.faces ?? 'XxYyZz', ao = o.ao ?? 0, aoK = o.aoK ?? 0.5, mode = o.mode ?? 'world';
    const vr = o.vr ?? [0, 1], uo = o.uo ?? [0, 0];
    const cAt = (y: number): RGB => (ao > 0 ? mul(col, aoK + (1 - aoK) * Math.min(1, Math.max(0, (y - y0) / ao))) : col);
    const side = (nrm: V3, corner: (h: number, t: number) => V3, uAt: (t: number) => number) => {
      // h: 0..1 height fraction, t: 0..1 along face
      const rows = ao > 0 && y1 - y0 > ao ? [0, ao / (y1 - y0), 1] : [0, 1];
      for (let k = 0; k < rows.length - 1; k++) {
        const h0 = rows[k], h1 = rows[k + 1], ya = y0 + (y1 - y0) * h0, yb = y0 + (y1 - y0) * h1;
        const uvp = (t: number, h: number, y: number): [number, number] => {
          if (mode === 'face') return [t, h];
          if (mode === 'atlas') return [o.ur ? o.ur[0] + (o.ur[1] - o.ur[0]) * t : uAt(t) / s, vr[0] + (vr[1] - vr[0]) * h];
          return [(uAt(t) + uo[0]) / s, (y + uo[1]) / s];
        };
        this.quad(corner(h0, 0), corner(h0, 1), corner(h1, 1), corner(h1, 0), nrm,
          [uvp(0, h0, ya), uvp(1, h0, ya), uvp(1, h1, yb), uvp(0, h1, yb)], [cAt(ya), cAt(ya), cAt(yb), cAt(yb)]);
      }
    };
    const Y = (h: number) => y0 + (y1 - y0) * h;
    if (faces.includes('X')) side([1, 0, 0], (h, t) => [x1, Y(h), z1 + (z0 - z1) * t], (t) => -(z1 + (z0 - z1) * t));
    if (faces.includes('x')) side([-1, 0, 0], (h, t) => [x0, Y(h), z0 + (z1 - z0) * t], (t) => z0 + (z1 - z0) * t);
    if (faces.includes('Z')) side([0, 0, 1], (h, t) => [x0 + (x1 - x0) * t, Y(h), z1], (t) => x0 + (x1 - x0) * t);
    if (faces.includes('z')) side([0, 0, -1], (h, t) => [x1 + (x0 - x1) * t, Y(h), z0], (t) => -(x1 + (x0 - x1) * t));
    const flat = (yy: number, up: boolean) => {
      const c = cAt(yy);
      const uvf = (x: number, z: number, fx: number, fz: number): [number, number] => mode === 'face' ? [fx, fz] : mode === 'atlas' ? [o.ur ? o.ur[0] + (o.ur[1] - o.ur[0]) * fx : x / s, vr[0] + (vr[1] - vr[0]) * fz] : [(x + uo[0]) / s, (-z + uo[1]) / s];
      if (up) this.quad([x0, yy, z1], [x1, yy, z1], [x1, yy, z0], [x0, yy, z0], [0, 1, 0], [uvf(x0, z1, 0, 0), uvf(x1, z1, 1, 0), uvf(x1, z0, 1, 1), uvf(x0, z0, 0, 1)], [c, c, c, c]);
      else this.quad([x0, yy, z0], [x1, yy, z0], [x1, yy, z1], [x0, yy, z1], [0, -1, 0], [uvf(x0, z0, 0, 0), uvf(x1, z0, 1, 0), uvf(x1, z1, 1, 1), uvf(x0, z1, 0, 1)], [c, c, c, c]);
    };
    if (faces.includes('Y')) flat(y1, true);
    if (faces.includes('y')) flat(y0, false);
  }

  /** cylinder along an axis; r0 bottom radius, r1 top radius */
  cyl(cx: number, cy: number, cz: number, r0: number, len: number, o: { seg?: number; axis?: 'x' | 'y' | 'z'; col?: RGB | number; r1?: number; uv?: number; caps?: boolean; ao?: number; aoK?: number; colTop?: RGB } = {}) {
    const seg = o.seg ?? 12, r1 = o.r1 ?? r0, s = o.uv ?? 1, axis = o.axis ?? 'y';
    const col: RGB = typeof o.col === 'number' ? rgb(o.col) : o.col ?? [1, 1, 1];
    const cTop = o.colTop ?? col, cBot = o.ao ? mul(col, o.aoK ?? 0.5) : col;
    const map = (a: number, h: number, r: number): V3 => {
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      return axis === 'y' ? [cx + x, cy + h, cz + z] : axis === 'x' ? [cx + h, cy + x, cz - z] : [cx - x, cy + z, cz + h];
    };
    const nmap = (a: number, ny: number): V3 => {
      const x = Math.cos(a), z = Math.sin(a), l = Math.hypot(1, ny);
      return axis === 'y' ? [x / l, ny / l, z / l] : axis === 'x' ? [ny / l, x / l, -z / l] : [-x / l, z / l, ny / l];
    };
    const slope = (r0 - r1) / len;
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const u0 = (a0 * (r0 + r1)) / 2 / s, u1 = (a1 * (r0 + r1)) / 2 / s;
      const P = [map(a0, 0, r0), map(a1, 0, r0), map(a1, len, r1), map(a0, len, r1)];
      const N = [nmap(a0, slope), nmap(a1, slope), nmap(a1, slope), nmap(a0, slope)];
      const UVs: [number, number][] = [[u0, 0], [u1, 0], [u1, len / s], [u0, len / s]];
      const C = [cBot, cBot, cTop, cTop];
      for (const k of [0, 2, 1, 0, 3, 2]) this.vert(P[k][0], P[k][1], P[k][2], N[k][0], N[k][1], N[k][2], UVs[k][0], UVs[k][1], C[k]);
      if (o.caps !== false) {
        const top = map(0, len, 0), t0 = map(a0, len, r1), t1 = map(a1, len, r1), nt = axis === 'y' ? [0, 1, 0] : axis === 'x' ? [1, 0, 0] : [0, 0, 1];
        for (const [P2, uv] of [[top, [0.5, 0.5]], [t1, [0.5 + Math.cos(a1) * 0.5, 0.5 + Math.sin(a1) * 0.5]], [t0, [0.5 + Math.cos(a0) * 0.5, 0.5 + Math.sin(a0) * 0.5]]] as [V3, [number, number]][]) this.vert(P2[0], P2[1], P2[2], nt[0], nt[1], nt[2], uv[0] * r1 / s, uv[1] * r1 / s, cTop);
      }
    }
  }

  /** append a THREE geometry (transformed by m) with a flat colour */
  geo(g: THREE.BufferGeometry, m: THREE.Matrix4 | null, col: RGB | number, uvScale = 1) {
    const c: RGB = typeof col === 'number' ? rgb(col) : col;
    const src = g.index ? g.toNonIndexed() : g;
    const P = src.attributes.position, N = src.attributes.normal, U = src.attributes.uv;
    if (m) this.push(m);
    for (let i = 0; i < P.count; i++) this.vert(P.getX(i), P.getY(i), P.getZ(i), N.getX(i), N.getY(i), N.getZ(i), U ? U.getX(i) / uvScale : 0, U ? U.getY(i) / uvScale : 0, c);
    if (m) this.pop();
    if (src !== g) src.dispose();
    g.dispose();
  }

  /** extrude a 2D profile (x,y pairs CCW) along z from z0 to z1, with caps */
  extrude(profile: [number, number][], z0: number, z1: number, o: { col?: RGB | number; uv?: number; ao?: number; aoK?: number } = {}) {
    const s = o.uv ?? 2, col: RGB = typeof o.col === 'number' ? rgb(o.col) : o.col ?? [1, 1, 1];
    const cAt = (y: number): RGB => (o.ao ? mul(col, (o.aoK ?? 0.5) + (1 - (o.aoK ?? 0.5)) * Math.min(1, y / o.ao)) : col);
    let acc = 0;
    for (let i = 0; i < profile.length; i++) {
      const a = profile[i], b = profile[(i + 1) % profile.length], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
      const nrm: V3 = [dy / l, -dx / l, 0];
      this.quad([a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1], nrm,
        [[z0 / s, acc / s], [z0 / s, (acc + l) / s], [z1 / s, (acc + l) / s], [z1 / s, acc / s]], [cAt(a[1]), cAt(b[1]), cAt(b[1]), cAt(a[1])]);
      acc += l;
    }
    // caps (fan, profile assumed convex)
    for (const [z, nz] of [[z1, 1], [z0, -1]] as const) {
      for (let i = 1; i < profile.length - 1; i++) {
        const tri = nz > 0 ? [profile[0], profile[i], profile[i + 1]] : [profile[0], profile[i + 1], profile[i]];
        for (const q of tri) this.vert(q[0], q[1], z, 0, 0, nz, q[0] / s, q[1] / s, cAt(q[1]));
      }
    }
  }

  build(): THREE.BufferGeometry | null {
    if (!this.p.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

/** rotation-y + translation matrix */
export const at = (x: number, y: number, z: number, ry = 0) => new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z);
