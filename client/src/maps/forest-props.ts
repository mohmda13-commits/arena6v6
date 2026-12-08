// Man-made props for Pinewood Outpost: vehicles, fuel tank, shed, booth, roofs, fences, window/door trims.
// Everything is merged through one Batcher per material (see forest.ts).
import * as THREE from 'three';
import type { Box } from '../../../shared/maps/types';
import type { Trim } from '../../../shared/maps/forest';
import { Batcher, rng } from './kit';
import { cbox, cyl, finishWorld, place, tint, wbox, Weather, fbm } from './forest-geo';

export interface Mats {
  conc: THREE.Material; wood: THREE.Material; tin: THREE.Material; paint: THREE.Material; crate: THREE.Material;
  cloth: THREE.Material; glass: THREE.Material; fence: THREE.Material; rock: THREE.Material;
}
export interface PropCtx { bat: Batcher; m: Mats; hi: boolean; lo: boolean }

const OLIVE = new THREE.Color(0x5d6340), RUBBER = new THREE.Color(0x1e1e1c), DARKMETAL = new THREE.Color(0x3a3a36);
const C = (h: number) => new THREE.Color(h);

/** Builds parts in a local frame (origin at box centre-bottom, yaw ry) then moves them to world space. */
function local(cx: number, cz: number, ry: number) {
  const parts: { mat: THREE.Material; g: THREE.BufferGeometry; w: Weather | null; uv: number; col?: THREE.Color }[] = [];
  return {
    add(mat: THREE.Material, g: THREE.BufferGeometry, w: Weather | null, uv = 2, col?: THREE.Color) { parts.push({ mat, g, w, uv, col }); },
    box(mat: THREE.Material, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, w: Weather | null, uv = 2, col?: THREE.Color) {
      const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0); g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); parts.push({ mat, g, w, uv, col });
    },
    flush(bat: Batcher) {
      for (const p of parts) { place(p.g, cx, 0, cz, ry); finishWorld(p.g, p.w, p.uv); if (p.col) tint(p.g, p.col); bat.add(p.mat, p.g); }
    },
  };
}
const wPaint = (tintC: THREE.Color, moss = 0.5): Weather => ({ tint: tintC, moss, grime: 0.3, ao: 0.35 });
/** wheel: cylinder with axis along local x (for vehicles facing ±z) */
function wheel(L: ReturnType<typeof local>, m: Mats, x: number, y: number, z: number, r: number, w: number, axis: 'x' | 'z') {
  const t = cyl(r, r, w, 12); if (axis === 'x') t.rotateZ(Math.PI / 2); else t.rotateX(Math.PI / 2); t.translate(x, y, z);
  L.add(m.paint, t, { tint: RUBBER, moss: 0.3, grime: 0.2 }, 1);
  const hub = cyl(r * 0.5, r * 0.5, w + 0.04, 8); if (axis === 'x') hub.rotateZ(Math.PI / 2); else hub.rotateX(Math.PI / 2); hub.translate(x, y, z);
  L.add(m.paint, hub, wPaint(OLIVE.clone().multiplyScalar(0.8)), 1);
}

/** Cargo truck wreck, long axis x (box 6.4 x 2.5 x 2.4). Cab at +x. */
export function truck(c: PropCtx, b: Box) {
  const { m } = c, cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2, L = local(cx, cz, 0), ol = wPaint(OLIVE);
  L.box(m.paint, -3.1, 0.55, -0.75, 3.05, 0.8, 0.75, { tint: DARKMETAL, moss: 0.4 });               // chassis
  for (const x of [-2.35, -1.25, 2.25]) for (const z of [-0.98, 0.98]) wheel(L, m, x, 0.5 - (x > 2 && z > 0 ? 0.08 : 0), z, 0.5, 0.36, 'z');
  L.box(m.paint, 2.35, 0.8, -0.85, 3.12, 1.65, 0.85, ol);                                          // hood
  L.box(m.paint, 3.12, 0.75, -0.8, 3.18, 1.55, 0.8, { tint: DARKMETAL, moss: 0.2 });               // grille
  L.box(m.paint, 3.1, 0.55, -1.15, 3.2, 0.75, 1.15, { tint: DARKMETAL, moss: 0.2 });               // bumper
  for (const z of [-1.18, 0.72]) L.box(m.paint, 1.9, 1.05, z, 3.05, 1.18, z + 0.46, ol);           // fenders
  L.box(m.paint, 1.15, 0.8, -1.12, 2.35, 2.3, 1.12, ol);                                           // cab
  L.box(m.glass, 1.6, 1.55, -1.125, 2.2, 2.1, 1.125, null);                                         // side windows
  L.box(m.glass, 2.355, 1.7, -0.95, 2.37, 2.15, 0.95, null);                                        // windshield
  L.box(m.paint, 1.1, 2.3, -1.15, 2.4, 2.36, 1.15, ol);                                             // cab roof lip
  for (const z of [-0.6, 0.6]) { const h = cyl(0.11, 0.11, 0.05, 10); h.rotateZ(Math.PI / 2); h.translate(3.2, 1.35, z); L.add(m.glass, h, null); }
  L.box(m.paint, -3.15, 0.8, -1.2, 1.1, 1.0, 1.2, ol);                                              // bed floor
  for (const z of [-1.2, 1.14]) L.box(m.paint, -3.15, 1.0, z, 1.1, 1.5, z + 0.06, ol);              // bed sides
  L.box(m.paint, -3.15, 1.0, -1.2, -3.09, 1.5, 1.2, ol);
  // canvas tarp over hoops, sagging between them
  const tarp = new THREE.CylinderGeometry(1.08, 1.08, 4.15, 12, 6, true, 0, Math.PI);
  const p = tarp.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), x = p.getX(i), z = p.getZ(i), sag = 0.12 * Math.abs(Math.sin((y / 4.15 + 0.5) * Math.PI * 3)) * Math.max(0, x / 1.08);
    const k = 1 - sag - fbm(y * 2, z * 3, 2) * 0.05; p.setXYZ(i, x * k, y, z * k);
  }
  tarp.rotateZ(Math.PI / 2); // axis -> x, the half-shell (+x before rotation) faces +y
  tarp.translate(-1.02, 1.3, 0);
  L.add(m.cloth, tarp, { tint: C(0x7d8058), moss: 0.1, grime: 0.35 }, 2);
  L.box(m.cloth, -3.13, 1.3, -1.05, -3.1, 2.3, 1.05, { tint: C(0x6f7250), moss: 0 }, 2);            // rear flap
  L.flush(c.bat);
}

/** Jeep wreck (box 2.0 x 4.2 x 1.7), long axis z. */
export function jeep(c: PropCtx, b: Box) {
  const { m } = c, cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2, ry = cz < 0 ? 0.0 : Math.PI, L = local(cx, cz, ry);
  const ol = wPaint(C(0x56603c), 0.7);
  for (const z of [-1.35, 1.3]) for (const x of [-0.83, 0.83]) wheel(L, m, x, x > 0 && z > 0 ? 0.3 : 0.4, z, 0.4, 0.3, 'x');
  L.box(m.paint, -0.8, 0.45, -2.0, 0.8, 1.05, 1.45, ol);                                            // tub
  L.box(m.paint, -0.72, 0.62, 1.45, 0.72, 1.0, 2.05, ol);                                           // hood
  L.box(m.paint, -0.98, 0.78, 0.95, 0.98, 0.86, 2.0, ol);                                           // fenders
  L.box(m.paint, -0.74, 0.5, 2.05, 0.74, 0.95, 2.1, { tint: DARKMETAL, moss: 0.3 });                // grille
  L.box(m.paint, -0.8, 1.05, 1.32, 0.8, 1.1, 1.42, ol);                                             // windshield frame (folded)
  L.box(m.paint, -0.75, 0.62, -0.9, 0.75, 0.95, -0.25, { tint: C(0x2f2a22), moss: 0 });             // seats
  for (const x of [-0.75, 0.7]) L.box(m.paint, x, 1.05, -1.4, x + 0.05, 1.68, -1.35, { tint: DARKMETAL, moss: 0 }); // roll bar
  L.box(m.paint, -0.75, 1.63, -1.4, 0.75, 1.68, -1.35, { tint: DARKMETAL, moss: 0 });
  wheel(L, m, 0, 0.75, -2.06, 0.34, 0.2, 'z');                                                     // spare
  L.flush(c.bat);
}

/** Old fuel tank on concrete saddles (box 5 x 2.4 x 2.4), axis x. */
export function fuelTank(c: PropCtx, b: Box) {
  const { m } = c, cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2, L = local(cx, cz, 0);
  const tw = wPaint(C(0xa6ab95), 0.3);
  const body = cyl(1.1, 1.1, 4.4, 18, true); body.rotateZ(Math.PI / 2); body.translate(0, 1.25, 0); L.add(m.paint, body, tw, 2.5);
  for (const s of [-1, 1]) {
    const cap = new THREE.SphereGeometry(1.1, 18, 6, 0, Math.PI * 2, 0, Math.PI / 2); cap.scale(1, 0.25, 1); cap.rotateZ(-s * Math.PI / 2); cap.translate(s * 2.2, 1.25, 0); L.add(m.paint, cap, tw, 2.5);
    L.box(m.conc, s * 1.5 - 0.25, 0, -0.95, s * 1.5 + 0.25, 0.75, 0.95, { tint: C(0x8f8d85), moss: 0.9 }, 2); // saddle
    const band = cyl(1.13, 1.13, 0.12, 18, true); band.rotateZ(Math.PI / 2); band.translate(s * 1.5, 1.25, 0); L.add(m.paint, band, { tint: DARKMETAL, moss: 0 }, 1);
  }
  L.box(m.paint, -0.35, 2.3, -0.35, 0.35, 2.4, 0.35, { tint: DARKMETAL, moss: 0 });                // hatch
  for (const x of [0.75, 1.15]) L.box(m.paint, x, 0.4, -1.18, x + 0.04, 2.3, -1.14, { tint: DARKMETAL, moss: 0.2 }); // ladder
  for (let y = 0.6; y < 2.3; y += 0.35) L.box(m.paint, 0.75, y, -1.18, 1.19, y + 0.04, -1.14, { tint: DARKMETAL, moss: 0 });
  const pipe = cyl(0.07, 0.07, 1.0, 8); pipe.translate(-1.8, 0.5, 0.95); L.add(m.paint, pipe, { tint: DARKMETAL, moss: 0.3 }, 1);
  L.flush(c.bat);
}

/** Tin generator shed (solid box). */
export function shed(c: PropCtx, b: Box) {
  const { m } = c, [x0, , z0] = b.min, [x1, y1, z1] = b.max;
  c.bat.add(m.tin, wbox(x0 + 0.05, 0, z0 + 0.05, x1 - 0.05, y1 - 0.25, z1 - 0.05, { tint: C(0xb0aca2), moss: 0.5 }, 2));
  for (const x of [x0, x1 - 0.16]) for (const z of [z0, z1 - 0.16]) c.bat.add(m.wood, wbox(x, 0, z, x + 0.16, y1 - 0.2, z + 0.16, { tint: C(0x7a6450), moss: 0.6 }, 1));
  const roof = new THREE.BoxGeometry(x1 - x0 + 0.3, 0.06, z1 - z0 + 0.3); roof.rotateX(0.08); roof.translate((x0 + x1) / 2, y1 - 0.12, (z0 + z1) / 2);
  c.bat.add(m.tin, finishWorld(roof, { tint: C(0x9a8f80), moss: 0, topMoss: 0.3 }, 2));
  const side = z0 < 0 ? z1 : z0, sg = Math.sign((z0 + z1) / 2) || 1;
  c.bat.add(m.glass, cbox((x0 + x1) / 2 - 0.5, 0, side - 0.02 * sg - 0.001, (x0 + x1) / 2 + 0.5, 1.9, side + 0.02 * -sg, 0x222222));
}

/** Concrete guard booth with a dark window band. */
export function booth(c: PropCtx, b: Box) {
  const { m } = c, [x0, , z0] = b.min, [x1, y1, z1] = b.max, w: Weather = { tint: C(0xa9a69c), moss: 0.8, topMoss: 0.5 };
  c.bat.add(m.conc, wbox(x0, 0, z0, x1, 1.05, z1, w, 2));
  c.bat.add(m.glass, cbox(x0 + 0.05, 1.05, z0 + 0.05, x1 - 0.05, 1.95, z1 - 0.05, 0x8a9aa0));
  for (const [x, z] of [[x0, z0], [x1 - 0.18, z0], [x0, z1 - 0.18], [x1 - 0.18, z1 - 0.18]]) c.bat.add(m.conc, wbox(x, 1.05, z, x + 0.18, 2.3, z + 0.18, w, 2));
  for (const s of [0, 1]) { const z = s ? z1 - 0.06 : z0; c.bat.add(m.conc, cbox((x0 + x1) / 2 - 0.05, 1.05, z, (x0 + x1) / 2 + 0.05, 1.95, z + 0.06, 0xa9a69c)); }
  c.bat.add(m.conc, wbox(x0, 1.95, z0, x1, 2.3, z1, w, 2));
  c.bat.add(m.conc, wbox(x0 - 0.15, 2.3, z0 - 0.15, x1 + 0.15, y1, z1 + 0.15, { ...w, topMoss: 0.8 }, 2));
}

/** Corrugated roof sheet: a subdivided plane between 4 corner heights, with sag and torn edge. */
function sheet(x0: number, x1: number, z0: number, z1: number, yAt: (u: number, v: number) => number, sag: number, seg = 8) {
  const g = new THREE.PlaneGeometry(1, 1, seg, seg); g.rotateX(-Math.PI / 2); g.translate(0.5, 0, 0.5);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i), v = p.getZ(i);
    p.setXYZ(i, x0 + (x1 - x0) * u, yAt(u, v) - sag * Math.sin(u * Math.PI) * Math.sin(v * Math.PI) - fbm(u * 4, v * 4, 2) * sag * 0.4, z0 + (z1 - z0) * v);
  }
  g.computeVertexNormals(); return g;
}

/** Barracks gable roof over the intact (east) part, exposed rafters over the collapsed part; tower pyramid roof. */
export function roofs(c: PropCtx, b: Box, kind: 'barracks' | 'tower', bx: { x0: number; x1: number; z0: number; z1: number; roofX0: number; top: number }) {
  const { m } = c, rw: Weather = { tint: C(0xb9b3a6), moss: 0, topMoss: 0.25, grime: 0.3 }, ww: Weather = { tint: C(0x7d6a55), moss: 0 };
  const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2, y0 = b.min[1];
  if (kind === 'tower') {
    const pyr = new THREE.ConeGeometry(2.75, 0.85, 4, 1, true); pyr.rotateY(Math.PI / 4); pyr.translate(cx, y0 + 0.5, cz);
    c.bat.add(m.tin, finishWorld(pyr, rw, 2));
    c.bat.add(m.wood, wbox(b.min[0], y0, b.min[2], b.max[0], y0 + 0.15, b.max[2], ww, 2));
    return;
  }
  // gable along x; ridge at z centre. Mirrored barracks: x range given by the box itself.
  const sx = Math.sign(cx), xa = b.min[0], xb = b.max[0], za = b.min[2], zb = b.max[2], zm = (za + zb) / 2, ridge = y0 + 0.75;
  for (const [z0, z1, ya, yb] of [[za - 0.2, zm, y0 - 0.05, ridge], [zm, zb + 0.2, ridge, y0 - 0.05]] as const) {
    c.bat.add(m.tin, finishWorld(sheet(xa, xb, z0, z1, (_u, v) => ya + (yb - ya) * v, 0.12), rw, 2));
  }
  // gable triangle (planks) at the intact outer end
  const outerX = sx * bx.x1, innerX = sx * (bx.x0 + 0.3), roofInner = sx > 0 ? xa : xb, t = 0.15;
  const gtri = new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(za + 0.25, y0), new THREE.Vector2(zb - 0.25, y0), new THREE.Vector2(zm, ridge - 0.05)]), { depth: t, bevelEnabled: false });
  gtri.rotateY(-Math.PI / 2); gtri.translate(outerX + (sx > 0 ? 0 : t), 0, 0);
  c.bat.add(m.wood, finishWorld(gtri, ww, 2));
  // rafters: exposed over the collapsed part (one broken and sagging), hidden under the intact roof
  const raft: number[] = [];
  for (let k = 0; k < 2; k++) raft.push(innerX + (roofInner - innerX) * (k + 0.6) / 2.2);
  for (let k = 1; k < 5; k++) raft.push(roofInner + (outerX - roofInner) * k / 5);
  raft.forEach((x, k) => {
    const g = new THREE.BoxGeometry(0.12, 0.16, zb - za); g.translate(x, bx.top + 0.08, cz);
    if (k === 0) { const p = g.attributes.position as THREE.BufferAttribute; for (let i = 0; i < p.count; i++) if ((p.getZ(i) - cz) * sx > 0) p.setY(i, p.getY(i) - 0.5); }
    c.bat.add(m.wood, finishWorld(g, ww, 2));
  });
  const rb = new THREE.BoxGeometry(Math.abs(outerX - innerX), 0.14, 0.14); rb.translate((outerX + innerX) / 2, ridge - 0.1, zm); c.bat.add(m.wood, finishWorld(rb, ww, 2));
  // fallen sheet lying on the upper floor in the collapsed part
  const fx0 = innerX + sx * 0.4, fx1 = innerX + sx * 1.9, fz0 = zm - 0.4 * sx, fz1 = zm + 1.6 * sx;
  c.bat.add(m.tin, finishWorld(sheet(Math.min(fx0, fx1), Math.max(fx0, fx1), Math.min(fz0, fz1), Math.max(fz0, fz1), () => 3.28, -0.02, 3), { tint: C(0xa49a8a), moss: 0 }, 2));
}

/** Window/door frames, broken glass and slit lips from the shared trim list. */
export function trims(c: PropCtx, list: Trim[], wallT: (k: Trim) => number) {
  const { m } = c, r = rng(77);
  for (const tr of list) {
    const [x, z, axis, a, b, y0, y1, kind] = tr, t = wallT(tr) + 0.08, f = 0.09;
    const up = y0 >= 3.2 || (y0 > 0.5 && y1 > 4);
    const mat = kind === 'slit' ? m.conc : m.wood, w: Weather = kind === 'slit' ? { tint: C(0x8d8e86), moss: 0.2 } : { tint: up ? C(0x6d5c4a) : C(0x8a7a62), moss: 0.1 };
    const B = (u0: number, v0: number, u1: number, v1: number, d0: number, d1: number) => {
      // u along the wall, v = y, d across the wall
      const g = axis === 'x' ? wbox(u0, v0, z + d0, u1, v1, z + d1, w, 2, false) : wbox(x + d0, v0, u0, x + d1, v1, u1, w, 2, false);
      c.bat.add(mat, g);
    };
    if (kind === 'slit') { B(a - 0.15, y1, b + 0.15, y1 + 0.12, -t / 2 - 0.22, t / 2 + 0.22); continue; }
    B(a - f, y0, a, y1 + f, -t / 2, t / 2); B(b, y0, b + f, y1 + f, -t / 2, t / 2); B(a - f, y1, b + f, y1 + f, -t / 2, t / 2);
    if (kind === 'window') {
      B(a - f - 0.04, y0 - f, b + f + 0.04, y0, -t / 2 - 0.05, t / 2 + 0.05);
      // broken panes: shards hanging from the frame corners
      const n = 3 + Math.floor(r() * 3), tris: number[] = [];
      for (let k = 0; k < n; k++) {
        const top = r() < 0.6, side = r() < 0.5, cu = side ? a : b, cv = top ? y1 : y0;
        const len = (b - a) * (0.2 + r() * 0.35), hgt = (y1 - y0) * (0.25 + r() * 0.45);
        const u2 = cu + (side ? len : -len), v2 = cv + (top ? -hgt * 0.2 : hgt * 0.2), u3 = cu + (side ? len * 0.15 : -len * 0.15), v3 = cv + (top ? -hgt : hgt);
        for (const [u, v] of [[cu, cv], [u2, v2], [u3, v3]]) tris.push(axis === 'x' ? u : x, v, axis === 'x' ? z : u);
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(tris, 3)); g.computeVertexNormals();
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array((tris.length / 3) * 2).fill(0), 2));
      c.bat.add(m.glass, tint(g, 0x9aa6aa));
    }
  }
}

/** Visual-only perimeter fence: posts, chain-link panels, barbed wire on outward arms. */
export function fences(c: PropCtx, segs: [number, number, number, number, number][], H = 2.1) {
  const { m } = c, r = rng(91);
  const metal = (g: THREE.BufferGeometry, col: number, moss = 0.3) => c.bat.add(m.paint, finishWorld(g, { tint: C(col), moss, grime: 0.4 }, 1));
  for (const [ax, az, bx, bz, broken] of segs) {
    const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(L / 3));
    const ox = Math.abs(ax - bx) < 0.01 ? Math.sign(ax) : 0, oz = Math.abs(az - bz) < 0.01 ? Math.sign(az) : 0; // outward direction
    let prev: { x: number; z: number; tx: number; tz: number } | null = null;
    for (let i = 0; i <= n; i++) {
      const x = ax + (bx - ax) * (i / n), z = az + (bz - az) * (i / n);
      const lean = broken && i > 0 && i < n && r() < 0.6 ? 0.08 + r() * 0.3 : (r() - 0.5) * 0.04, topY = H + 0.35;
      const post = cyl(0.045, 0.045, topY, 6); post.translate(0, topY / 2, 0); post.rotateX(lean * oz); post.rotateZ(-lean * ox); post.translate(x, 0, z);
      metal(post, 0x6b6a64, 0.4);
      const tx = x + lean * ox * topY, tz = z + lean * oz * topY;
      const arm = new THREE.BoxGeometry(0.03, 0.03, 0.5); arm.translate(0, 0, 0.25); arm.rotateX(-0.7); arm.rotateY(Math.atan2(ox, oz)); arm.translate(tx, topY - 0.05, tz);
      metal(arm, 0x5a5752, 0);
      if (prev) {
        for (let k = 0; k < 3; k++) {
          const o = 0.12 + k * 0.13, droop = broken && k === 2 ? 0.45 : 0;
          const A = new THREE.Vector3(prev.tx + ox * o * 0.76, topY - 0.05 + o * 0.64, prev.tz + oz * o * 0.76);
          const Bv = new THREE.Vector3(tx + ox * o * 0.76, topY - 0.05 + o * 0.64 - droop, tz + oz * o * 0.76);
          const wire = new THREE.BoxGeometry(0.012, 0.012, A.distanceTo(Bv)); wire.lookAt(Bv.clone().sub(A)); wire.translate((A.x + Bv.x) / 2, (A.y + Bv.y) / 2, (A.z + Bv.z) / 2);
          metal(wire, 0x4a4642, 0);
        }
        const rail = new THREE.BoxGeometry(0.035, 0.035, Math.hypot(tx - prev.tx, tz - prev.tz)); rail.lookAt(new THREE.Vector3(tx - prev.tx, 0, tz - prev.tz)); rail.translate((tx + prev.tx) / 2, H, (tz + prev.tz) / 2);
        metal(rail, 0x6b6a64, 0);
        // chain-link panel between the posts (bilinear between bases and leaning tops; sags when broken)
        const sag = broken && r() < 0.6 ? 0.25 + r() * 0.6 : 0, span = Math.hypot(x - prev.x, z - prev.z);
        const g = new THREE.PlaneGeometry(1, 1, 4, 3), p = g.attributes.position as THREE.BufferAttribute, uv = g.attributes.uv as THREE.BufferAttribute;
        for (let k = 0; k < p.count; k++) {
          const u = p.getX(k) + 0.5, v = p.getY(k) + 0.5, h = H / topY;
          const bxp = prev.x + (x - prev.x) * u, bzp = prev.z + (z - prev.z) * u, txp = prev.tx + (tx - prev.tx) * u, tzp = prev.tz + (tz - prev.tz) * u;
          p.setXYZ(k, bxp + (txp - bxp) * v * h, 0.04 + v * (H - 0.04) - sag * v * Math.sin(u * Math.PI), bzp + (tzp - bzp) * v * h);
          uv.setXY(k, (u * span) / 1.0, (v * H) / 1.0);
        }
        g.computeVertexNormals(); c.bat.add(m.fence, tint(g, 0xffffff));
      }
      prev = { x, z, tx, tz };
    }
  }
}
