// Geometry helpers for the Pinewood Outpost map: weathered boxes, nature meshes, terrain, road ribbons.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng } from './kit';

// ---------------------------------------------------------------- noise
export function hash2(x: number, y: number) { const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return h - Math.floor(h); }
export function vnoise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x: number, y: number, oct = 3) { let s = 0, a = 0.5, f = 1; for (let i = 0; i < oct; i++) { s += vnoise(x * f, y * f) * a; f *= 2.03; a *= 0.5; } return s / (1 - 0.5 ** oct); }
const sstep = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---------------------------------------------------------------- terrain
/** Ground height: flat playable square, a berm right outside it, then rolling hills. */
export function terrainH(x: number, z: number) {
  const d = Math.max(Math.abs(x), Math.abs(z)) - 30.4;
  if (d <= 0) return 0;
  const n = fbm(x * 0.03 + 7, z * 0.03 - 3, 3);
  return sstep(0, 9, d) * (3.2 + n * 2.5) + Math.max(0, d - 8) * (0.16 + n * 0.22) + sstep(20, 80, d) * fbm(x * 0.012, z * 0.012, 2) * 22;
}

/** Non-uniform grid: fine inside the map, coarse far away. Vertex colours via colorAt. */
export function terrainGeo(colorAt: (x: number, z: number, h: number, c: THREE.Color) => void, uvScale: number, fine = 1) {
  const coords: number[] = [];
  for (let v = -230; v < -44; v += 10) coords.push(v);
  for (let v = -44; v < -32; v += 2) coords.push(v);
  for (let v = -32; v < 32; v += fine) coords.push(v);
  for (let v = 32; v < 44; v += 2) coords.push(v);
  for (let v = 44; v <= 230; v += 10) coords.push(v);
  const n = coords.length, pos = new Float32Array(n * n * 3), col = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2), c = new THREE.Color();
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = coords[i], z = coords[j], h = terrainH(x, z), k = j * n + i;
    pos.set([x, h, z], k * 3); uv.set([x / uvScale, z / uvScale], k * 2); colorAt(x, z, h, c); c.toArray(col, k * 3);
  }
  const idx: number[] = [];
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i, b = a + 1, cc = a + n, d = cc + 1; idx.push(a, cc, b, b, cc, d); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals(); return g;
}

// ---------------------------------------------------------------- weathered boxes
export interface Weather { tint: THREE.Color; moss?: number; grime?: number; ao?: number; topMoss?: number }
const MOSS = new THREE.Color(0x4a5a2a), tmpC = new THREE.Color();
/** Colour for a vertex at world position with normal ny: moss at the base, grime noise, ground AO. */
export function weatherColor(x: number, y: number, z: number, ny: number, w: Weather, out: THREE.Color) {
  out.copy(w.tint);
  const patch = fbm(x * 0.6 + z * 0.4, y * 0.8 + z * 0.3, 2);
  const m = (w.moss ?? 0.6) * Math.max(0, 1 - y / (0.35 + patch * 0.9)) + (ny > 0.5 ? (w.topMoss ?? 0) * patch : 0);
  out.lerp(MOSS, Math.min(0.85, m));
  const g = 1 - (w.grime ?? 0.18) * (fbm(x * 1.3 + 11, z * 1.3 + y * 1.7, 2) - 0.3);
  const ao = 1 - (w.ao ?? 0.3) * Math.max(0, 1 - y / 0.7);
  return out.multiplyScalar(g * ao);
}
/** Box [x0..x1]x[y0..y1]x[z0..z1] with world-space UVs and weathered vertex colours. */
export function wbox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, w: Weather, uvScale = 3, segs = true) {
  const W = x1 - x0, H = y1 - y0, D = z1 - z0;
  const sx = segs ? Math.min(5, Math.max(1, Math.round(W / 2.5))) : 1, sz = segs ? Math.min(5, Math.max(1, Math.round(D / 2.5))) : 1;
  const sy = segs && y0 < 0.5 && H > 1.2 ? 3 : 1;
  const g = new THREE.BoxGeometry(W, H, D, sx, sy, sz);
  if (sy === 3) { // rows at the ground, +0.3 m and +0.9 m so the moss/AO gradient sits at the base
    const p = g.attributes.position as THREE.BufferAttribute, rows = [y0, Math.min(y1, 0.3), Math.min(y1, 0.95), y1];
    for (let i = 0; i < p.count; i++) { const k = Math.round(((p.getY(i) + H / 2) / H) * 3); p.setY(i, rows[k] - (y0 + y1) / 2); }
  }
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return finishWorld(g, w, uvScale);
}
/** Recompute world UVs (by dominant normal axis) and weather colours for any geometry already in world space. */
export function finishWorld(g: THREE.BufferGeometry, w: Weather | null, uvScale = 3) {
  const p = g.attributes.position as THREE.BufferAttribute; if (!g.attributes.normal) g.computeVertexNormals();
  const nrm = g.attributes.normal as THREE.BufferAttribute, n = p.count, uv = new Float32Array(n * 2), col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), nx = Math.abs(nrm.getX(i)), ny = nrm.getY(i), nz = Math.abs(nrm.getZ(i));
    if (Math.abs(ny) >= nx && Math.abs(ny) >= nz) { uv[i * 2] = x / uvScale; uv[i * 2 + 1] = z / uvScale; }
    else if (nx >= nz) { uv[i * 2] = z / uvScale; uv[i * 2 + 1] = y / uvScale; }
    else { uv[i * 2] = x / uvScale; uv[i * 2 + 1] = y / uvScale; }
    if (w) weatherColor(x, y, z, ny, w, tmpC).toArray(col, i * 3); else col.set([1, 1, 1], i * 3);
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
/** Flat-coloured box (no weathering) in world space with world UVs. */
export function cbox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: number | THREE.Color, uvScale = 2) {
  const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0); g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  finishWorld(g, null, uvScale); return tint(g, color);
}
export function tint(g: THREE.BufferGeometry, color: number | THREE.Color) {
  const c = color instanceof THREE.Color ? color : new THREE.Color(color), a = g.attributes.color as THREE.BufferAttribute;
  if (!a) { const n = g.attributes.position.count, arr = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.toArray(arr, i * 3); g.setAttribute('color', new THREE.BufferAttribute(arr, 3)); return g; }
  for (let i = 0; i < a.count; i++) a.setXYZ(i, a.getX(i) * c.r, a.getY(i) * c.g, a.getZ(i) * c.b);
  return g;
}
/** Apply a transform (position, yaw, optional pitch/roll) to a geometry. */
export function place(g: THREE.BufferGeometry, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0) {
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(1, 1, 1)));
  return g;
}
/** Cylinder between y0 and y1 at (x,z) (or lying along an axis when axis given). */
export function cyl(r0: number, r1: number, len: number, seg = 10, open = false) { return new THREE.CylinderGeometry(r1, r0, len, seg, 1, open); }

/** Jersey barrier profile extruded along x (length L), centred at origin, base at y=0. */
export function jerseyGeo(L: number, H: number, D: number) {
  const s = new THREE.Shape(), hd = D / 2, top = hd * 0.32;
  s.moveTo(-hd, 0); s.lineTo(hd, 0); s.lineTo(hd, H * 0.08); s.lineTo(hd * 0.72, H * 0.3); s.lineTo(top, H); s.lineTo(-top, H); s.lineTo(-hd * 0.72, H * 0.3); s.lineTo(-hd, H * 0.08); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: L, bevelEnabled: false }); g.translate(0, 0, -L / 2); g.rotateY(Math.PI / 2);
  return g;
}

// ---------------------------------------------------------------- nature
/** Sandbag: superellipsoid pillow (boxy footprint, round profile), ~0.52 x 0.18 x 0.32, base at y=0. */
export function bagGeo() {
  const g = new THREE.SphereGeometry(0.5, 8, 4), p = g.attributes.position as THREE.BufferAttribute;
  const se = (v: number, e: number) => Math.sign(v) * Math.pow(Math.abs(v), e);
  for (let i = 0; i < p.count; i++) {
    const nx = p.getX(i) * 2, ny = p.getY(i) * 2, nz = p.getZ(i) * 2;
    p.setXYZ(i, se(nx, 0.35) * 0.5, ny * 0.5 * (1 - 0.25 * Math.abs(nx)), se(nz, 0.5) * 0.5);
  }
  g.scale(0.52, 0.2, 0.32); g.translate(0, 0.095, 0); g.computeVertexNormals();
  return g;
}

/** Irregular rock (icosahedron + noise), radius ~1, with moss on upward faces (vertex colours). */
export function rockGeo(seed: number, detail = 1) {
  const g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position as THREE.BufferAttribute, r = rng(seed);
  const ox = r() * 50, oz = r() * 50, flat = 0.25 + r() * 0.25;
  const v = new THREE.Vector3();
  // non-indexed: displace by position so shared corners stay welded
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    const n = fbm(v.x * 1.6 + ox, v.y * 1.6 + v.z * 1.3 + oz, 3);
    let rad = 0.72 + n * 0.55;
    if (v.y > 0.55) rad *= 1 - (v.y - 0.55) * flat; // flattened top
    p.setXYZ(i, v.x * rad, v.y * rad, v.z * rad);
  }
  g.computeVertexNormals();
  const nrm = g.attributes.normal as THREE.BufferAttribute, col = new Float32Array(p.count * 3), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const ny = nrm.getY(i), y = p.getY(i);
    c.setRGB(0.95, 0.94, 0.9).multiplyScalar(0.78 + fbm(p.getX(i) * 2 + seed, p.getZ(i) * 2, 2) * 0.35);
    if (ny > 0.35) c.lerp(new THREE.Color(0x56692e), Math.min(0.85, (ny - 0.35) * 1.6 * (0.5 + vnoise(p.getX(i) * 3 + seed, p.getZ(i) * 3))));
    if (y < -0.2) c.multiplyScalar(0.75);
    c.toArray(col, i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** Pine foliage: stacked open cones with drooping jagged skirts. Unit tree ~10 m tall. */
export function pineFoliageGeo(layers: number, seed: number, seg = 9, slim = 1) {
  const r = rng(seed), parts: THREE.BufferGeometry[] = [];
  const y0 = 2.9, y1 = 10.2;
  for (let i = 0; i < layers; i++) {
    const t = layers === 1 ? 0 : i / (layers - 1);
    const rad = (1.75 - t * 1.35) * slim * (0.92 + r() * 0.16), h = 2.9 - t * 1.1, yb = y0 + (y1 - y0 - 1.6) * Math.pow(t, 0.9);
    const g = new THREE.ConeGeometry(rad, h, seg, 2, true); const p = g.attributes.position as THREE.BufferAttribute;
    const col = new Float32Array(p.count * 3), rot = r() * 6;
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k), y = p.getY(k), z = p.getZ(k), d = Math.hypot(x, z) / rad, a = Math.atan2(z, x) + rot;
      let ny = y;
      if (d > 0.95) ny -= 0.5 + Math.sin(a * seg * 0.5) * 0.22 + Math.sin(a * 3.7 + i) * 0.1; // droop + jag
      const jag = d > 0.95 ? 1 + Math.sin(a * seg) * 0.12 : 1;
      p.setXYZ(k, x * jag, ny, z * jag);
      const lum = (0.45 + 0.55 * d) * (0.68 + t * 0.32);
      col.set([lum * 0.95, lum, lum * 0.9], k * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.translate(0, yb + h / 2, 0); parts.push(g.toNonIndexed());
  }
  const m = mergeGeometries(parts)!;
  // soft normals: radial from the trunk axis, tilted up (cones read as fluffy volumes, not facets)
  const n = m.attributes.normal as THREE.BufferAttribute, p = m.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < n.count; i++) { const v = new THREE.Vector3(p.getX(i), 0, p.getZ(i)); if (v.lengthSq() < 1e-4) v.set(0, 1, 0); v.normalize(); v.y = 0.75; v.normalize(); n.setXYZ(i, v.x, v.y, v.z); }
  return m;
}
/** Tapered trunk with a root flare, base at y=0, height 1 (scaled per instance). */
export function trunkGeo(r0: number, r1: number, seg = 7) {
  const g = new THREE.CylinderGeometry(r1, r0, 1, seg, 2, true); g.translate(0, 0.5, 0);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i); if (y < 0.01) { p.setX(i, p.getX(i) * 1.35); p.setZ(i, p.getZ(i) * 1.35); p.setY(i, -0.05); } }
  g.computeVertexNormals();
  const uv = g.attributes.uv as THREE.BufferAttribute; for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * 5);
  return g;
}
/** Broadleaf crown: a few lumpy blobs. Unit tree ~8 m. */
export function crownGeo(seed: number, detail = 1) {
  const r = rng(seed), parts: THREE.BufferGeometry[] = [];
  const blobs: [number, number, number, number][] = [[0, 6.0, 0, 1.7], [0.9, 5.0, 0.4, 1.3], [-0.8, 4.8, -0.5, 1.25], [0.1, 4.2, -0.9, 1.05], [-0.3, 7.1, 0.3, 1.05]].slice(0, detail ? 3 : 5) as [number, number, number, number][];
  for (const [x, y, z, s] of blobs) {
    const g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position as THREE.BufferAttribute, col = new Float32Array(p.count * 3), o = r() * 20, nn: number[] = [];
    for (let i = 0; i < p.count; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(p, i).normalize(), k = 0.75 + vnoise(v.x * 2 + o, v.y * 2 + v.z * 2) * 0.5;
      p.setXYZ(i, v.x * k * s * 1.1 + x, v.y * k * s * 0.85 + y, v.z * k * s * 1.1 + z);
      nn.push(v.x, v.y + 0.25, v.z);
      const l = 0.55 + 0.45 * (v.y * 0.5 + 0.5); col.set([l, l, l * 0.92], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nn, 3)); g.normalizeNormals(); parts.push(g);
  }
  return mergeGeometries(parts)!;
}
/** Two crossed vertical quads (+ reversed back faces), base at y=0, 1x1 (scaled per instance). Normals point up. */
export function cardGeo() {
  const a = new THREE.PlaneGeometry(1, 1); a.translate(0, 0.5, 0);
  const b = a.clone(); b.rotateY(Math.PI / 2);
  const back = (g: THREE.BufferGeometry) => { const c = g.clone(); c.rotateY(Math.PI); return c; };
  const m = mergeGeometries([a, b, back(a), back(b)])!;
  const n = m.attributes.normal as THREE.BufferAttribute; for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  return m;
}
/** Ribbon along a smoothed polyline (Catmull-Rom), u across, v along (meters / vScale). y from height fn. */
export function ribbonGeo(pts: [number, number][], width: number, vScale: number, yAt: (x: number, z: number) => number, step = 0.6) {
  const curve = new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
  const L = curve.getLength(), n = Math.max(2, Math.ceil(L / step)), pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, p = curve.getPointAt(t), tg = curve.getTangentAt(t), nx = -tg.z, nz = tg.x;
    for (const s of [-1, 1]) { const x = p.x + nx * s * width / 2, z = p.z + nz * s * width / 2; pos.push(x, yAt(x, z), z); uv.push(s < 0 ? 0 : 1, (t * L) / vScale); }
    if (i < n) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return { geo: g, curve, length: L };
}
