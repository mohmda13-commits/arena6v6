// Geometry helpers for the Dune Village visuals: rounded adobe solids, extruded walls with arched
// openings, world-space UVs and vertex-color painting.
import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** smooth deterministic 3D value noise in [0,1] */
function h3(x: number, y: number, z: number) { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); }
export function vnoise(x: number, y: number, z: number) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z), fx = x - ix, fy = y - iy, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  const L = (a: number, b: number, t: number) => a + (b - a) * t;
  return L(L(L(h3(ix, iy, iz), h3(ix + 1, iy, iz), u), L(h3(ix, iy + 1, iz), h3(ix + 1, iy + 1, iz), u), v),
    L(L(h3(ix, iy, iz + 1), h3(ix + 1, iy, iz + 1), u), L(h3(ix, iy + 1, iz + 1), h3(ix + 1, iy + 1, iz + 1), u), v), w);
}

/** world-space UVs (s meters per repeat), projected along the dominant normal axis */
export function worldUV(geo: THREE.BufferGeometry, s: number) {
  const p = geo.attributes.position, n = geo.attributes.normal, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u: number, v: number;
    if (ay >= ax && ay >= az) { u = x; v = z; } else if (ax >= az) { u = z; v = y; } else { u = x; v = y; }
    uv[i * 2] = u / s; uv[i * 2 + 1] = v / s;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); return geo;
}

/** vertex colors: tint * positional noise * optional multiplier(x,y,z,nx,ny,nz) */
export function paint(geo: THREE.BufferGeometry, color: number | THREE.Color, o: { noise?: number; freq?: number; mul?: (x: number, y: number, z: number, nx: number, ny: number, nz: number) => number } = {}) {
  const p = geo.attributes.position, n = geo.attributes.normal, c = new THREE.Color(color), ca = new Float32Array(p.count * 3);
  const amp = o.noise ?? 0.08, f = o.freq ?? 0.9;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    let k = 1 + (vnoise(x * f, y * f, z * f) - 0.5) * 2 * amp;
    if (o.mul) k *= o.mul(x, y, z, n.getX(i), n.getY(i), n.getZ(i));
    ca[i * 3] = c.r * k; ca[i * 3 + 1] = c.g * k; ca[i * 3 + 2] = c.b * k;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(ca, 3)); return geo;
}

function extrude(shape: THREE.Shape, depth: number, bev: number, seg: number, curve = 3) {
  const b = Math.max(0.001, Math.min(bev, depth * 0.45));
  let g: THREE.BufferGeometry = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, depth - 2 * b), bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: seg, curveSegments: curve, steps: 1,
  });
  g.deleteAttribute('uv'); g.clearGroups();
  g = toCreasedNormals(g, 0.9);
  g.translate(0, 0, b);
  return g;
}

export function roundRect(x0: number, y0: number, x1: number, y1: number, r: number, path: THREE.Path = new THREE.Shape()) {
  r = Math.max(0, Math.min(r, (x1 - x0) / 2 - 1e-3, (y1 - y0) / 2 - 1e-3));
  if (r < 0.01) { path.moveTo(x0, y0); path.lineTo(x1, y0); path.lineTo(x1, y1); path.lineTo(x0, y1); path.lineTo(x0, y0); return path; }
  path.moveTo(x0 + r, y0); path.lineTo(x1 - r, y0); path.absarc(x1 - r, y0 + r, r, -Math.PI / 2, 0, false);
  path.lineTo(x1, y1 - r); path.absarc(x1 - r, y1 - r, r, 0, Math.PI / 2, false);
  path.lineTo(x0 + r, y1); path.absarc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI, false);
  path.lineTo(x0, y0 + r); path.absarc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5, false);
  return path;
}

/** rounded solid: plan (rounded rect, optional rect hole inset `ring`) extruded from y0 to y1 with beveled edges */
export function block(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r = 0.12, bev = 0.07, seg = 2, ring = 0, curve = 3) {
  // shape (sx, sy) -> world (sx, w, -sy) after rotateX(-PI/2)
  const sh = roundRect(x0, -z1, x1, -z0, r) as THREE.Shape;
  if (ring > 0) sh.holes.push(roundRect(x0 + ring, -z1 + ring, x1 - ring, -z0 - ring, 0, new THREE.Path()));
  const g = extrude(sh, y1 - y0, bev, seg, curve);
  g.rotateX(-Math.PI / 2); g.translate(0, y0, 0);
  return g;
}

/** elevation shape (u along the wall, v = y) extruded through thickness c0..c1. axis 'x': u = x, thickness on z; axis 'z': u = -z, thickness on x */
export function slab(shape: THREE.Shape, axis: 'x' | 'z', c0: number, c1: number, bev = 0.06, seg = 2) {
  const g = extrude(shape, c1 - c0, bev, seg, 6);
  if (axis === 'x') g.translate(0, 0, c0); else { g.rotateY(Math.PI / 2); g.translate(c0, 0, 0); }
  return g;
}

/** plain box (sharp), returns non-indexed geometry with normals */
export function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
  const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0); g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); return g;
}
/** horizontal quad facing up (or down) */
export function quadY(x0: number, z0: number, x1: number, z1: number, y: number, down = false) {
  const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0); g.rotateX(down ? Math.PI / 2 : -Math.PI / 2); g.translate((x0 + x1) / 2, y, (z0 + z1) / 2); return g;
}
/** vertical quad of size w x h centered at (x,y,z) facing normal (nx,nz) */
export function quadV(x: number, y: number, z: number, w: number, h: number, nx: number, nz: number) {
  const g = new THREE.PlaneGeometry(w, h); g.rotateY(Math.atan2(nx, nz)); g.translate(x, y, z); return g;
}
/** log/beam between two points (round, n sides) */
export function beam(a: THREE.Vector3, b: THREE.Vector3, r: number, n = 6) {
  const d = b.clone().sub(a), g = new THREE.CylinderGeometry(r, r, d.length(), n, 1);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2); return g;
}
export function xform(g: THREE.BufferGeometry, x: number, y: number, z: number, ry = 0, sx = 1, sy = sx, sz = sx) {
  g.scale(sx, sy, sz); if (ry) g.rotateY(ry); g.translate(x, y, z); return g;
}
/** lathe (profile [r,y]) around the y axis */
export function lathe(profile: [number, number][], seg = 12) {
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), seg);
}

/** elevation outline of a wall with door notches (bottom), roof-gap notches (top) and window holes */
export interface WallHole { a: number; b: number; y0: number; y1: number; kind: 'door' | 'window' | 'gap' }
export function wallShape(lo: number, hi: number, y0: number, h: number, holes: WallHole[]) {
  const sh = new THREE.Shape();
  const doors = holes.filter((o) => o.kind === 'door' || (o.y0 <= y0 + 1e-3 && o.kind !== 'gap')).sort((p, q) => p.a - q.a);
  const gaps = holes.filter((o) => o.kind === 'gap' || (o.y1 >= h - 1e-3 && o.kind !== 'door')).sort((p, q) => q.a - p.a);
  const wins = holes.filter((o) => !doors.includes(o) && !gaps.includes(o));
  sh.moveTo(lo, y0);
  for (const d of doors) {
    const w = d.b - d.a, rise = Math.min(0.34, w * 0.3), spring = d.y1 - rise, mid = (d.a + d.b) / 2;
    sh.lineTo(d.a, y0); sh.lineTo(d.a, spring);
    for (let k = 1; k < 10; k++) { const t = (k / 10) * Math.PI; sh.lineTo(mid - (w / 2) * Math.cos(t), spring + rise * Math.sin(t)); }
    sh.lineTo(d.b, spring); sh.lineTo(d.b, y0);
  }
  sh.lineTo(hi, y0); sh.lineTo(hi, h);
  for (const g of gaps) { sh.lineTo(g.b, h); sh.lineTo(g.b, g.y0); sh.lineTo(g.a, g.y0); sh.lineTo(g.a, h); }
  sh.lineTo(lo, h); sh.lineTo(lo, y0);
  for (const w of wins) {
    const p = new THREE.Path(), rise = Math.min(0.18, (w.b - w.a) * 0.2), spring = w.y1 - rise, mid = (w.a + w.b) / 2, hw = (w.b - w.a) / 2;
    p.moveTo(w.a, w.y0); p.lineTo(w.b, w.y0); p.lineTo(w.b, spring);
    for (let k = 1; k < 8; k++) { const t = (k / 8) * Math.PI; p.lineTo(mid + hw * Math.cos(t), spring + rise * Math.sin(t)); }
    p.lineTo(w.a, spring); p.lineTo(w.a, w.y0);
    sh.holes.push(p);
  }
  return sh;
}
/** arch elevation: pillars of width pw at both ends of a0..a1, elliptical opening from spring to top */
export function archShape(a0: number, a1: number, pw: number, spring: number, top: number, h: number) {
  const sh = new THREE.Shape(), l = a0 + pw, r = a1 - pw, mid = (l + r) / 2, hw = (r - l) / 2, rise = top - spring;
  sh.moveTo(a0, 0); sh.lineTo(l, 0); sh.lineTo(l, spring);
  for (let k = 1; k < 14; k++) { const t = (k / 14) * Math.PI; sh.lineTo(mid - hw * Math.cos(t), spring + rise * Math.sin(t)); }
  sh.lineTo(r, spring); sh.lineTo(r, 0); sh.lineTo(a1, 0); sh.lineTo(a1, h); sh.lineTo(a0, h); sh.lineTo(a0, 0);
  return sh;
}
