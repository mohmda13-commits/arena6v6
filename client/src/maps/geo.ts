// Geometry accumulator for the map visuals: indexed triangles written straight into compact typed
// arrays (Float32 position/uv, Int8 normal, Uint8 colour + texture-array layer), a transform stack,
// AO-graded boxes with per-face layers/UV modes, cylinders, tubes, prisms, plus spatial bins that
// turn accumulated geometry into one mesh per material per chunk.
import * as THREE from 'three';

export type RGB = [number, number, number];
export type V3 = [number, number, number];
export const rgb = (hex: number, k = 1): RGB => [((hex >> 16) & 255) / 255 * k, ((hex >> 8) & 255) / 255 * k, (hex & 255) / 255 * k];
export const mulc = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];
export const mixc = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const WHITE: RGB = [1, 1, 1];

/** face options: texture layer, colour, uv scale (m per repeat) or mode, AO gradient bands */
export interface FO {
  l: number; c: RGB;
  /** meters per texture repeat (world mode), default 2 */
  s?: number;
  /** 'w' world (default), 'f' 0..1 per face, 'r' sub-rect of the layer */
  m?: 'w' | 'f' | 'r';
  r?: [number, number, number, number];
  /** bottom gradient height and its darkness factor; top gradient height and factor */
  ao?: number; aoK?: number; tp?: number; tpK?: number;
  /** uv offsets (world mode) */
  uo?: number; vo?: number;
  /** rotate face uvs by 90 degrees */
  rot?: boolean;
}
export type FaceKey = 'px' | 'nx' | 'py' | 'ny' | 'pz' | 'nz';
export type FaceSpec = FO | ({ all?: FO } & Partial<Record<FaceKey, FO | null>>);

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export class Acc {
  P = new Float32Array(3 * 2048); N = new Int8Array(3 * 2048); U = new Float32Array(2 * 2048); C = new Uint8Array(3 * 2048); L = new Uint8Array(2048);
  I = new Uint32Array(4096);
  nv = 0; ni = 0;
  layer = 0;
  // affine transform (column-major 4x4 like THREE) + normal matrix
  private m: number[] | null = null; private nm: number[] | null = null;
  private stack: { m: number[] | null; nm: number[] | null; M: THREE.Matrix4 | null }[] = [];
  private M: THREE.Matrix4 | null = null;

  get tris() { return this.ni / 3; }

  private growV(n: number) {
    let cap = this.L.length; if (this.nv + n <= cap) return;
    while (cap < this.nv + n) cap *= 2;
    const P = new Float32Array(cap * 3); P.set(this.P); this.P = P;
    const N = new Int8Array(cap * 3); N.set(this.N); this.N = N;
    const U = new Float32Array(cap * 2); U.set(this.U); this.U = U;
    const C = new Uint8Array(cap * 3); C.set(this.C); this.C = C;
    const L = new Uint8Array(cap); L.set(this.L); this.L = L;
  }
  private growI(n: number) {
    let cap = this.I.length; if (this.ni + n <= cap) return;
    while (cap < this.ni + n) cap *= 2;
    const I = new Uint32Array(cap); I.set(this.I); this.I = I;
  }

  push(mat: THREE.Matrix4) {
    this.stack.push({ m: this.m, nm: this.nm, M: this.M });
    const M = this.M ? this.M.clone().multiply(mat) : mat.clone();
    this.M = M; this.m = M.elements.slice();
    const n = new THREE.Matrix3().getNormalMatrix(M); this.nm = n.elements.slice();
  }
  pop() { const s = this.stack.pop()!; this.m = s.m; this.nm = s.nm; this.M = s.M; }

  /** add one vertex, returns its index */
  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, w: number, c: RGB): number {
    if (this.nv >= this.L.length) this.growV(1);
    const i = this.nv, m = this.m;
    let X = x, Y = y, Z = z, NX = nx, NY = ny, NZ = nz;
    if (m) {
      X = m[0] * x + m[4] * y + m[8] * z + m[12]; Y = m[1] * x + m[5] * y + m[9] * z + m[13]; Z = m[2] * x + m[6] * y + m[10] * z + m[14];
      const n = this.nm!;
      NX = n[0] * nx + n[3] * ny + n[6] * nz; NY = n[1] * nx + n[4] * ny + n[7] * nz; NZ = n[2] * nx + n[5] * ny + n[8] * nz;
      const l = Math.hypot(NX, NY, NZ) || 1; NX /= l; NY /= l; NZ /= l;
    }
    this.P[i * 3] = X; this.P[i * 3 + 1] = Y; this.P[i * 3 + 2] = Z;
    this.N[i * 3] = Math.round(NX * 127); this.N[i * 3 + 1] = Math.round(NY * 127); this.N[i * 3 + 2] = Math.round(NZ * 127);
    this.U[i * 2] = u; this.U[i * 2 + 1] = w;
    this.C[i * 3] = Math.round(clamp01(c[0]) * 255); this.C[i * 3 + 1] = Math.round(clamp01(c[1]) * 255); this.C[i * 3 + 2] = Math.round(clamp01(c[2]) * 255);
    this.L[i] = this.layer;
    return this.nv++;
  }
  tri(a: number, b: number, c: number) { if (this.ni + 3 > this.I.length) this.growI(3); const I = this.I; I[this.ni++] = a; I[this.ni++] = b; I[this.ni++] = c; }
  /** a,b,c,d counter-clockwise seen from the front */
  q(a: number, b: number, c: number, d: number) { if (this.ni + 6 > this.I.length) this.growI(6); const I = this.I; I[this.ni++] = a; I[this.ni++] = b; I[this.ni++] = c; I[this.ni++] = a; I[this.ni++] = c; I[this.ni++] = d; }

  /** planar quad with explicit corners (ccw from front), flat normal computed */
  quad(p0: V3, p1: V3, p2: V3, p3: V3, uv: [number, number][], c: RGB | RGB[], layer?: number) {
    if (layer !== undefined) this.layer = layer;
    const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az = p1[2] - p0[2], bx = p3[0] - p0[0], by = p3[1] - p0[1], bz = p3[2] - p0[2];
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const cs = (Array.isArray(c[0]) ? c : [c, c, c, c]) as RGB[];
    const a = this.v(p0[0], p0[1], p0[2], nx, ny, nz, uv[0][0], uv[0][1], cs[0]);
    const b = this.v(p1[0], p1[1], p1[2], nx, ny, nz, uv[1][0], uv[1][1], cs[1]);
    const cc = this.v(p2[0], p2[1], p2[2], nx, ny, nz, uv[2][0], uv[2][1], cs[2]);
    const d = this.v(p3[0], p3[1], p3[2], nx, ny, nz, uv[3][0], uv[3][1], cs[3]);
    this.q(a, b, cc, d);
  }
  /** single flat triangle */
  tri3(p0: V3, p1: V3, p2: V3, uv: [number, number][], c: RGB, layer?: number, both = false) {
    if (layer !== undefined) this.layer = layer;
    const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az = p1[2] - p0[2], bx = p2[0] - p0[0], by = p2[1] - p0[1], bz = p2[2] - p0[2];
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const a = this.v(p0[0], p0[1], p0[2], nx, ny, nz, uv[0][0], uv[0][1], c), b = this.v(p1[0], p1[1], p1[2], nx, ny, nz, uv[1][0], uv[1][1], c), d = this.v(p2[0], p2[1], p2[2], nx, ny, nz, uv[2][0], uv[2][1], c);
    this.tri(a, b, d);
    if (both) {
      const a2 = this.v(p0[0], p0[1], p0[2], -nx, -ny, -nz, uv[0][0], uv[0][1], c), b2 = this.v(p1[0], p1[1], p1[2], -nx, -ny, -nz, uv[1][0], uv[1][1], c), d2 = this.v(p2[0], p2[1], p2[2], -nx, -ny, -nz, uv[2][0], uv[2][1], c);
      this.tri(a2, d2, b2);
    }
  }

  // ------------------------------------------------------------------ boxes
  /** one face of an axis-aligned box (in the current transform) */
  face(k: FaceKey, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, o: FO) {
    this.layer = o.l;
    const s = o.s ?? 2, mode = o.m ?? 'w', c = o.c, uo = o.uo ?? 0, vo = o.vo ?? 0;
    const R = o.r;
    if (k === 'py' || k === 'ny') {
      const y = k === 'py' ? y1 : y0, ny = k === 'py' ? 1 : -1;
      const uv = (x: number, z: number, fx: number, fz: number): [number, number] => {
        let u: number, w: number;
        if (mode === 'f') { u = fx; w = fz; } else if (mode === 'r') { u = R![0] + (R![2] - R![0]) * fx; w = R![1] + (R![3] - R![1]) * fz; } else { u = (x + uo) / s; w = (ny > 0 ? -z : z) / s + vo; }
        return o.rot ? [w, u] : [u, w];
      };
      let a: number, b: number, cc: number, d: number;
      if (ny > 0) {
        const t0 = uv(x0, z1, 0, 0), t1 = uv(x1, z1, 1, 0), t2 = uv(x1, z0, 1, 1), t3 = uv(x0, z0, 0, 1);
        a = this.v(x0, y, z1, 0, 1, 0, t0[0], t0[1], c); b = this.v(x1, y, z1, 0, 1, 0, t1[0], t1[1], c); cc = this.v(x1, y, z0, 0, 1, 0, t2[0], t2[1], c); d = this.v(x0, y, z0, 0, 1, 0, t3[0], t3[1], c);
      } else {
        const t0 = uv(x0, z0, 0, 0), t1 = uv(x1, z0, 1, 0), t2 = uv(x1, z1, 1, 1), t3 = uv(x0, z1, 0, 1);
        a = this.v(x0, y, z0, 0, -1, 0, t0[0], t0[1], c); b = this.v(x1, y, z0, 0, -1, 0, t1[0], t1[1], c); cc = this.v(x1, y, z1, 0, -1, 0, t2[0], t2[1], c); d = this.v(x0, y, z1, 0, -1, 0, t3[0], t3[1], c);
      }
      this.q(a, b, cc, d); return;
    }
    // vertical faces: corners along the face (left -> right seen from outside) and rows in y
    let ax: number, az: number, bx: number, bz: number, nx = 0, nz = 0, ua: number, ub: number;
    switch (k) {
      case 'px': ax = x1; az = z1; bx = x1; bz = z0; nx = 1; ua = -z1; ub = -z0; break;
      case 'nx': ax = x0; az = z0; bx = x0; bz = z1; nx = -1; ua = z0; ub = z1; break;
      case 'pz': ax = x0; az = z1; bx = x1; bz = z1; nz = 1; ua = x0; ub = x1; break;
      default: ax = x1; az = z0; bx = x0; bz = z0; nz = -1; ua = -x1; ub = -x0; break;
    }
    const H = y1 - y0; if (H <= 1e-6) return;
    const ao = Math.min(o.ao ?? 0, H), tp = Math.min(o.tp ?? 0, H - ao);
    const aoK = o.aoK ?? 0.6, tpK = o.tpK ?? 0.8;
    const rows: number[] = [y0]; if (ao > 0.01) rows.push(y0 + ao); if (tp > 0.01) rows.push(y1 - tp); rows.push(y1);
    const colAt = (y: number): RGB => {
      let k2 = 1;
      if (ao > 0.01 && y < y0 + ao) k2 *= aoK + (1 - aoK) * ((y - y0) / ao);
      if (tp > 0.01 && y > y1 - tp) k2 *= tpK + (1 - tpK) * ((y1 - y) / tp);
      return k2 === 1 ? c : [c[0] * k2, c[1] * k2, c[2] * k2];
    };
    const uvAt = (t: number, y: number): [number, number] => {
      let u: number, w: number;
      if (mode === 'f') { u = t; w = (y - y0) / H; } else if (mode === 'r') { u = R![0] + (R![2] - R![0]) * t; w = R![1] + (R![3] - R![1]) * ((y - y0) / H); } else { u = (ua + (ub - ua) * t + uo) / s; w = (y + vo) / s; }
      return o.rot ? [w, u] : [u, w];
    };
    let pa = -1, pb = -1;
    for (let r = 0; r < rows.length; r++) {
      const y = rows[r], col = colAt(y), t0 = uvAt(0, y), t1 = uvAt(1, y);
      const ia = this.v(ax, y, az, nx, 0, nz, t0[0], t0[1], col), ib = this.v(bx, y, bz, nx, 0, nz, t1[0], t1[1], col);
      if (r > 0) this.q(pa, pb, ib, ia);
      pa = ia; pb = ib;
    }
  }

  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, spec: FaceSpec) {
    const all = (spec as FO).l !== undefined ? (spec as FO) : (spec as { all?: FO }).all;
    const sp = spec as Partial<Record<FaceKey, FO | null>>;
    for (const k of FACES) {
      const o = (spec as FO).l !== undefined ? all : sp[k] === undefined ? all : sp[k];
      if (o) this.face(k, x0, y0, z0, x1, y1, z1, o);
    }
  }

  // ------------------------------------------------------------------ round things
  /** cylinder / frustum along +y from y0, radius r0 (bottom) r1 (top); smooth sides */
  cyl(cx: number, y0: number, cz: number, r0: number, r1: number, h: number, seg: number, o: FO & { caps?: 'both' | 'top' | 'bottom' | 'none'; cTop?: RGB; a0?: number; capL?: number }) {
    this.layer = o.l;
    const s = o.s ?? 1, c = o.c, cTop = o.cTop ?? c, caps = o.caps ?? 'top', a0 = o.a0 ?? 0;
    const ao = Math.min(o.ao ?? 0, h), aoK = o.aoK ?? 0.6;
    const rows = ao > 0.01 ? [0, ao, h] : [0, h];
    const slope = (r0 - r1) / h, nl = Math.hypot(1, slope);
    const circ = Math.PI * (r0 + r1);
    const base: number[] = [];
    for (let ri = 0; ri < rows.length; ri++) {
      const hy = rows[ri], r = r0 + (r1 - r0) * (hy / h), k = ri === 0 && ao > 0.01 ? aoK : 1;
      const col: RGB = hy >= h ? cTop : [c[0] * k, c[1] * k, c[2] * k];
      base.push(this.nv);
      for (let i = 0; i <= seg; i++) {
        const a = a0 + (i / seg) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
        this.v(cx + ca * r, y0 + hy, cz + sa * r, ca / nl, slope / nl, sa / nl, o.m === 'r' ? o.r![0] + (o.r![2] - o.r![0]) * (i / seg) : (i / seg) * circ / s, o.m === 'r' ? o.r![1] + (o.r![3] - o.r![1]) * (hy / h) : (y0 + hy) / s, col);
      }
    }
    for (let ri = 1; ri < rows.length; ri++) for (let i = 0; i < seg; i++) {
      const a = base[ri - 1] + i, b = base[ri] + i;
      this.q(a, b, b + 1, a + 1);
    }
    if (o.capL !== undefined) this.layer = o.capL;
    const cap = (top: boolean) => {
      const y = top ? y0 + h : y0, r = top ? r1 : r0, ny = top ? 1 : -1, col = top ? cTop : c;
      if (r <= 1e-4) return;
      const ctr = this.v(cx, y, cz, 0, ny, 0, cx / s, -cz / s, col), st = this.nv;
      for (let i = 0; i <= seg; i++) { const a = a0 + (i / seg) * Math.PI * 2; const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r; this.v(x, y, z, 0, ny, 0, x / s, -z / s, col); }
      for (let i = 0; i < seg; i++) top ? this.tri(ctr, st + i + 1, st + i) : this.tri(ctr, st + i, st + i + 1);
    };
    if (caps === 'both' || caps === 'top') cap(true);
    if (caps === 'both' || caps === 'bottom') cap(false);
  }

  /** tube along a polyline (wires, hoses, pipes, branches); radius per point or constant */
  tube(pts: V3[], rad: number | number[], seg: number, o: FO & { closeEnds?: boolean }) {
    this.layer = o.l;
    const n = pts.length; if (n < 2) return;
    const s = o.s ?? 1, c = o.c;
    let px = 0, py = 1, pz = 0; // reference perpendicular
    const first = this.nv; let len = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2]; const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
      if (i === 0) { if (Math.abs(ty) > 0.9) { px = 1; py = 0; pz = 0; } }
      // u = normalize(p - t * dot(p,t)); w = t x u
      const d = px * tx + py * ty + pz * tz; let ux = px - tx * d, uy = py - ty * d, uz = pz - tz * d; const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
      px = ux; py = uy; pz = uz;
      const wx = ty * uz - tz * uy, wy = tz * ux - tx * uz, wz = tx * uy - ty * ux;
      const r = typeof rad === 'number' ? rad : rad[i];
      if (i > 0) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
      for (let k = 0; k <= seg; k++) {
        const an = (k / seg) * Math.PI * 2, ca = Math.cos(an), sa = Math.sin(an);
        const nx = ux * ca + wx * sa, ny = uy * ca + wy * sa, nz = uz * ca + wz * sa;
        this.v(pts[i][0] + nx * r, pts[i][1] + ny * r, pts[i][2] + nz * r, nx, ny, nz, (k / seg) * Math.PI * 2 * Math.max(r, 0.02) / s, len / s, c);
      }
    }
    for (let i = 1; i < n; i++) for (let k = 0; k < seg; k++) {
      const a = first + (i - 1) * (seg + 1) + k, b = first + i * (seg + 1) + k;
      this.q(a, a + 1, b + 1, b);
    }
  }

  /** prism: convex-or-not profile (x,y pairs, ccw seen from +z) extruded along z from z0 to z1 (side faces flat shaded, caps fan) */
  prism(profile: [number, number][], z0: number, z1: number, o: FO & { caps?: boolean; capFO?: FO; smooth?: boolean }) {
    this.layer = o.l;
    const s = o.s ?? 2, c = o.c, n = profile.length;
    let area = 0; for (let i = 0; i < n; i++) { const a = profile[i], b = profile[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
    if (area < 0) profile = profile.slice().reverse();
    let acc = 0;
    for (let i = 0; i < n; i++) {
      const a = profile[i], b = profile[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
      if (l < 1e-6) continue;
      const nx = dy / l, ny = -dx / l;
      const ca = o.ao ? mulc(c, (o.aoK ?? 0.6) + (1 - (o.aoK ?? 0.6)) * clamp01(a[1] / o.ao)) : c;
      const cb = o.ao ? mulc(c, (o.aoK ?? 0.6) + (1 - (o.aoK ?? 0.6)) * clamp01(b[1] / o.ao)) : c;
      const i0 = this.v(a[0], a[1], z1, nx, ny, 0, z1 / s, acc / s, ca), i1 = this.v(b[0], b[1], z1, nx, ny, 0, z1 / s, (acc + l) / s, cb);
      const i2 = this.v(b[0], b[1], z0, nx, ny, 0, z0 / s, (acc + l) / s, cb), i3 = this.v(a[0], a[1], z0, nx, ny, 0, z0 / s, acc / s, ca);
      this.q(i0, i3, i2, i1);
      acc += l;
    }
    if (o.caps === false) return;
    const cf = o.capFO ?? o;
    this.layer = cf.l;
    const cs = cf.s ?? s;
    const tris = THREE.ShapeUtils.triangulateShape(profile.map(([x, y]) => new THREE.Vector2(x, y)), []);
    for (const [z, nz] of [[z1, 1], [z0, -1]] as const) {
      const base = this.nv;
      for (const [x, y] of profile) {
        const cc = o.ao ? mulc(cf.c, (o.aoK ?? 0.6) + (1 - (o.aoK ?? 0.6)) * clamp01(y / o.ao)) : cf.c;
        if (cf.m === 'r') { this.v(x, y, z, 0, 0, nz, cf.r![0], cf.r![1], cc); } else this.v(x, y, z, 0, 0, nz, (nz > 0 ? x : -x) / cs, y / cs, cc);
      }
      for (const t of tris) nz > 0 ? this.tri(base + t[0], base + t[1], base + t[2]) : this.tri(base + t[0], base + t[2], base + t[1]);
    }
  }

  /** append a THREE geometry (non-indexed or indexed) with flat colour and world-ish uvs */
  geo(g: THREE.BufferGeometry, o: FO, keepUV = false) {
    this.layer = o.l;
    const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, s = o.s ?? 2;
    const base = this.nv;
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i), y = P.getY(i), z = P.getZ(i), nx = N.getX(i), ny = N.getY(i), nz = N.getZ(i);
      let u: number, w: number;
      if (keepUV && U) { u = U.getX(i); w = U.getY(i); } else {
        const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
        if (ay >= ax && ay >= az) { u = x / s; w = z / s; } else if (ax >= az) { u = z / s; w = y / s; } else { u = x / s; w = y / s; }
      }
      this.v(x, y, z, nx, ny, nz, u, w, o.c);
    }
    if (g.index) { const I = g.index; for (let i = 0; i < I.count; i += 3) this.tri(base + I.getX(i), base + I.getX(i + 1), base + I.getX(i + 2)); }
    else for (let i = 0; i < P.count; i += 3) this.tri(base + i, base + i + 1, base + i + 2);
  }

  /** build a BufferGeometry (null when empty); withLayer=false drops the layer attribute */
  build(withLayer = true): THREE.BufferGeometry | null {
    if (!this.ni) return null;
    const g = new THREE.BufferGeometry(), nv = this.nv;
    g.setAttribute('position', new THREE.BufferAttribute(this.P.slice(0, nv * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.N.slice(0, nv * 3), 3, true));
    g.setAttribute('uv', new THREE.BufferAttribute(this.U.slice(0, nv * 2), 2));
    g.setAttribute('color', new THREE.BufferAttribute(this.C.slice(0, nv * 3), 3, true));
    if (withLayer) g.setAttribute('layer', new THREE.BufferAttribute(this.L.slice(0, nv), 1));
    const I = this.I.slice(0, this.ni);
    g.setIndex(new THREE.BufferAttribute(nv < 65535 ? Uint16Array.from(I) : I, 1));
    g.computeBoundingBox(); g.computeBoundingSphere();
    return g;
  }
}
const FACES: FaceKey[] = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];

/** rotation-y + translation (+ uniform/non-uniform scale) matrix */
export function at(x: number, y: number, z: number, ry = 0, sx = 1, sy = sx, sz = sx) {
  const m = new THREE.Matrix4().makeRotationY(ry);
  if (sx !== 1 || sy !== 1 || sz !== 1) m.scale(new THREE.Vector3(sx, sy, sz));
  return m.setPosition(x, y, z);
}

// ------------------------------------------------------------------ spatial bins
/** geometry accumulators keyed by grid cell (cell size in meters) */
export class Bins {
  map = new Map<number, Acc>();
  constructor(public cell: number) {}
  at(x: number, z: number): Acc {
    const i = Math.floor(x / this.cell) + 64, k = Math.floor(z / this.cell) + 64, key = i * 256 + k;
    let a = this.map.get(key); if (!a) { a = new Acc(); this.map.set(key, a); }
    return a;
  }
  get tris() { let t = 0; for (const a of this.map.values()) t += a.tris; return t; }
}
