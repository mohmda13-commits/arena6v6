// Industrial map surroundings: painted ground overlay (markings, stains, contact AO), close-range
// tanks/silos/halls beyond the walls (map materials) and a fogged factory skyline (one Lambert mesh).
import * as THREE from 'three';
import type { MapDef } from '../../../shared/maps/types';
import { canvas, rng, type Quality } from './kit';
import { Acc, at, rgb, mix, RGB } from './industrial-geo';

// ------------------------------------------------------------------ ground overlay (64 x 64 m)
export function paintOverlay(def: MapDef, S: number): HTMLCanvasElement {
  const [c, g] = canvas(S), k = S / 64, r = rng(77);
  const X = (x: number) => (x + 32) * k, Z = (z: number) => (z + 32) * k;
  const rect = (x0: number, z0: number, x1: number, z1: number) => g.fillRect(X(x0), Z(z0), (x1 - x0) * k, (z1 - z0) * k);
  g.clearRect(0, 0, S, S);
  // epoxy-painted warehouse floors with walkway lines
  for (const sx of [-1, 1]) {
    const xa = sx < 0 ? -29.6 : 17.2, xb = sx < 0 ? -17.2 : 29.6;
    g.fillStyle = 'rgba(104,122,112,.5)'; rect(xa, -9.8, xb, 9.8);
    g.fillStyle = 'rgba(222,176,38,.75)';
    const wx = sx * 23.35; rect(wx - 0.07, -9.8, wx + 0.07, 9.8); const wx2 = sx * 27.8; rect(wx2 - 0.07, -9.8, wx2 + 0.07, 9.8);
    g.fillStyle = 'rgba(255,255,255,.05)'; rect(xa, -9.8, xb, 9.8);
  }
  // soft occlusion under elevated slabs / decks
  g.filter = `blur(${Math.max(2, 1.2 * k)}px)`; g.fillStyle = 'rgba(0,0,0,.16)';
  for (const b of def.boxes) if (b.min[1] > 2.5 && b.min[1] < 3.5 && b.max[0] - b.min[0] > 1 && b.max[2] - b.min[2] > 1) rect(b.min[0], b.min[2], b.max[0], b.max[2]);
  // contact AO around everything standing on the ground (wide soft + tight dark)
  for (const [e, blur, a] of [[0.9, 0.9, 0.16], [0.22, 0.22, 0.42]] as const) {
    g.filter = `blur(${Math.max(1, blur * k)}px)`;
    for (const b of def.boxes) {
      if (b.min[1] > 0.3) continue;
      const h = Math.min(4, b.max[1]), aa = a * Math.min(1, 0.45 + h * 0.2);
      g.fillStyle = `rgba(8,8,6,${aa})`; rect(b.min[0] - e, b.min[2] - e, b.max[0] + e, b.max[2] + e);
    }
  }
  g.filter = 'none';

  // large-scale tonal variation + asphalt repair patches (breaks up the ground tiling)
  g.filter = `blur(${Math.max(2, 2 * k)}px)`;
  for (let i = 0; i < 60; i++) { const x = -31 + r() * 62, z = -31 + r() * 62, rad = 1.5 + r() * 4; g.fillStyle = r() < 0.6 ? `rgba(20,18,15,${0.05 + r() * 0.08})` : `rgba(235,230,215,${0.04 + r() * 0.06})`; g.beginPath(); g.ellipse(X(x), Z(z), rad * k, rad * (0.4 + r() * 0.6) * k, r() * 3, 0, 7); g.fill(); }
  g.filter = 'none';
  for (let i = 0; i < 10; i++) { const x = -28 + r() * 56, z = -28 + r() * 56, w = 1 + r() * 3, d = 0.8 + r() * 2.5; g.fillStyle = 'rgba(38,38,40,.5)'; rect(x, z, x + w, z + d); g.strokeStyle = 'rgba(20,20,20,.5)'; g.lineWidth = 0.05 * k; g.strokeRect(X(x), Z(z), w * k, d * k); }
  const half = (team: 0 | 1) => {
    const tc = team ? '200,70,55' : '60,120,200';
    const yel = (a = 0.82) => `rgba(222,176,38,${a})`, wht = (a = 0.75) => `rgba(232,230,220,${a})`;
    // crane rails (z < 0 half of both rails)
    for (const x of [-14.5, 14.5]) { g.fillStyle = 'rgba(30,28,26,.55)'; rect(x - 0.18, -30, x + 0.18, 0); g.fillStyle = 'rgba(170,172,170,.85)'; rect(x - 0.06, -30, x + 0.06, 0); }
    // assembly (spawn) area border, dashed in team colour + label
    g.strokeStyle = `rgba(${tc},.55)`; g.lineWidth = 0.15 * k; g.setLineDash([1.2 * k, 0.7 * k]);
    g.strokeRect(X(-17), Z(-29.4), 34 * k, 6.6 * k); g.setLineDash([]);
    g.save(); g.translate(X(0), Z(-24.6)); g.rotate(Math.PI); g.fillStyle = `rgba(${tc},.32)`; g.font = `bold ${1.1 * k}px Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(team ? 'ASSEMBLY  B' : 'ASSEMBLY  A', 0, 0); g.restore();
    // parking bays against the back wall
    g.fillStyle = wht(0.6);
    for (let x = -22; x <= 19; x += 2.8) if (Math.abs(x) > 1.6) rect(x - 0.06, -30, x + 0.06, -27.6);
    // hatched no-go zones in front of the roller doors and the tower door
    const hatch = (x0: number, z0: number, x1: number, z1: number) => {
      g.save(); g.beginPath(); g.rect(X(x0), Z(z0), (x1 - x0) * k, (z1 - z0) * k); g.clip();
      g.fillStyle = 'rgba(25,25,25,.35)'; rect(x0, z0, x1, z1);
      g.strokeStyle = yel(0.85); g.lineWidth = 0.22 * k;
      for (let t = -10; t < 20; t += 0.7) { g.beginPath(); g.moveTo(X(x0 + t), Z(z0)); g.lineTo(X(x0 + t - (z1 - z0)), Z(z1)); g.stroke(); }
      g.restore(); g.strokeStyle = yel(); g.lineWidth = 0.12 * k; g.strokeRect(X(x0), Z(z0), (x1 - x0) * k, (z1 - z0) * k);
    };
    hatch(-27.5, -13, -24, -10.3); hatch(24, -13, 27.5, -10.3); hatch(1, -5.4, 3, -3.6);
    // lane edge lines along the warehouse inner walls and the tower front
    g.fillStyle = yel();
    rect(-16.45, -9.8, -16.3, 0); rect(16.3, -9.8, 16.45, 0);
    rect(-16.45, -22, -16.3, -10.6); rect(16.3, -22, 16.45, -10.6);
    rect(-5.0, -6.6, 5.0, -6.45);
    for (let z = -21; z < -12; z += 1.6) rect(-0.06, z, 0.06, z + 0.9);
    // painted arrows + bay labels
    const arrow = (x: number, z: number, rot: number) => { g.save(); g.translate(X(x), Z(z)); g.rotate(rot); g.fillStyle = wht(0.65); g.beginPath(); const s = k;
      g.moveTo(0, -1.4 * s); g.lineTo(0.7 * s, -0.4 * s); g.lineTo(0.25 * s, -0.4 * s); g.lineTo(0.25 * s, 1.2 * s); g.lineTo(-0.25 * s, 1.2 * s); g.lineTo(-0.25 * s, -0.4 * s); g.lineTo(-0.7 * s, -0.4 * s); g.closePath(); g.fill(); g.restore(); };
    arrow(-11.5, -16.5, Math.PI); arrow(16.0, -20.5, Math.PI); arrow(-22.5, -20.5, Math.PI); arrow(-6.5, -4.5, Math.PI / 2);
    const label = (t: string, x: number, z: number, size: number, col: string) => { g.save(); g.translate(X(x), Z(z)); g.rotate(Math.PI); g.fillStyle = col; g.font = `bold ${size * k}px Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, 0, 0); g.restore(); };
    label(team ? 'BAY 02' : 'BAY 01', -25.75, -14.0, 0.9, wht(0.6)); label(team ? 'BAY 01' : 'BAY 02', 25.75, -14.0, 0.9, wht(0.6));
    label('SLOW', 9.0, -24.0, 1.0, yel(0.7));
    // drains and manholes
    const drain = (x: number, z: number, w: number, d: number) => { g.fillStyle = 'rgba(15,15,15,.8)'; rect(x - w / 2, z - d / 2, x + w / 2, z + d / 2); g.fillStyle = 'rgba(120,120,115,.7)';
      for (let t = -w / 2 + 0.08; t < w / 2 - 0.04; t += 0.1) rect(x + t, z - d / 2 + 0.05, x + t + 0.035, z + d / 2 - 0.05); g.strokeStyle = 'rgba(90,90,88,.9)'; g.lineWidth = 0.05 * k; g.strokeRect(X(x - w / 2), Z(z - d / 2), w * k, d * k); };
    drain(-8.5, -13.2, 0.7, 1.0); drain(12.6, -7.5, 1.0, 0.7); drain(-22.0, -21.8, 0.7, 1.0); drain(4.5, -6.9, 0.7, 0.7); drain(-24.0, -4.0, 0.7, 0.7); drain(0, -21.5, 0.6, 2.4);
    for (const [x, z] of [[6.5, -16.8], [-16.5, -19.5], [-26, 2.5]]) {
      g.fillStyle = 'rgba(40,38,35,.85)'; g.beginPath(); g.arc(X(x), Z(z), 0.42 * k, 0, 7); g.fill();
      g.strokeStyle = 'rgba(110,108,100,.8)'; g.lineWidth = 0.04 * k; for (let i = -3; i <= 3; i++) { g.beginPath(); g.moveTo(X(x + i * 0.1), Z(z - 0.35)); g.lineTo(X(x + i * 0.1), Z(z + 0.35)); g.stroke(); }
    }
    // oil stains, puddles, rust run-off, tyre marks
    g.filter = `blur(${Math.max(1, 0.25 * k)}px)`;
    for (let i = 0; i < 26; i++) {
      const x = -28 + r() * 56, z = -28 + r() * 27, rad = 0.25 + r() * 1.1;
      g.fillStyle = `rgba(18,16,12,${0.12 + r() * 0.2})`; g.beginPath(); g.ellipse(X(x), Z(z), rad * k, rad * (0.5 + r() * 0.5) * k, r() * 3, 0, 7); g.fill();
    }
    for (const [x, z] of [[20.6, -13.6], [-19.5, -22.5], [-8.5, -13.2], [12.6, -7.5], [0, -21.5]]) {
      g.fillStyle = 'rgba(15,14,12,.3)'; g.beginPath(); g.ellipse(X(x + 0.3), Z(z + 0.5), 1.4 * k, 0.9 * k, 0.4, 0, 7); g.fill();
    }
    for (const b of def.boxes) if (b.mat === 'container' && b.min[1] < 0.1 && (b.min[0] + b.max[0]) / 2 * 0 + (b.min[2] + b.max[2]) / 2 < 0) {
      g.fillStyle = 'rgba(110,55,25,.22)'; rect(b.min[0] - 0.2, b.min[2] - 0.35, b.max[0] + 0.2, b.max[2] + 0.35);
    }
    g.filter = 'none';
    g.strokeStyle = 'rgba(20,20,18,.13)'; g.lineWidth = 0.22 * k;
    for (const [x, z, rad, a0, a1] of [[17, -19, 5, 3.4, 4.6], [17.3, -19.2, 5, 3.4, 4.5], [-4, -19, 7, 4.9, 5.9], [-4.3, -19.3, 7, 4.9, 5.8], [12, -2, 6, 1.6, 2.6]]) {
      g.beginPath(); g.arc(X(x), Z(z), rad * k, a0, a1); g.stroke();
    }
  };
  half(0);
  g.save(); g.translate(S, S); g.rotate(Math.PI); half(1); g.restore();
  return c;
}

// ------------------------------------------------------------------ close surroundings (beyond the walls)
type Mirror = (f: (side: 0 | 1) => void) => void;
export function outskirts(A: { clad: Acc; steel: Acc; conc: Acc; atlas: Acc; beacon: Acc }, R: () => number, q: Quality, mirrored: Mirror) {
  const lo = q === 'low';
  const seg = lo ? 12 : 20;
  mirrored((side) => {
    // storage tanks behind the west warehouse, linked by a pipe bridge
    for (const [x, z, r, h] of [[-37.5, -16, 3.4, 12.5], [-38.5, -6.5, 3.0, 10.5], [-36.5, 4, 2.6, 14], [-41, 13, 3.8, 9]] as const) {
      const c = 0xc7c4ba;
      A.conc.cyl(x, 0, z, r + 0.4, 0.5, { seg, col: 0x9b978e });
      A.steel.cyl(x, 0.5, z, r, h, { seg, col: c, ao: 1, aoK: 0.6 });
      for (const y of [h * 0.35, h * 0.7]) A.steel.cyl(x, y, z, r + 0.03, 0.12, { seg, col: 0x8d8a82, caps: false });
      A.steel.cyl(x, h + 0.5, z, r, 1.0, { seg, r1: 0.6, col: 0xa9a69d });
      A.steel.cyl(x, h + 0.5, z, r + 0.08, 0.1, { seg, col: 0x55595d, caps: false });
      if (!lo) for (let y = 1; y < h; y += 0.4) A.steel.box(x + r + 0.05, y, z - 0.25, x + r + 0.12, y + 0.04, z + 0.25, { col: 0x55595d });
    }
    if (!lo) {
      A.steel.box(-34.5, 9.8, -16.4, -30.5, 10.0, -15.6, { col: 0x55595d });
      for (const zz of [-16.2, -15.8]) { const c = zz < -16 ? 0x9a4b2f : 0x8d959b; A.steel.cyl(-34.2, 10.2, zz, 0.14, 4, { axis: 'x', seg: 8, col: c, caps: false }); }
      for (const x of [-33.5, -31.5]) A.steel.box(x - 0.08, 0, -16.1, x + 0.08, 9.8, -15.9, { col: 0x55595d });
    }
    // silo battery + conveyor behind the spawn wall
    for (const [x, z] of [[-14, -38], [-8.5, -38], [-3, -38]] as const) {
      for (const [lx, lz] of [[-1.8, -1.8], [1.8, -1.8], [-1.8, 1.8], [1.8, 1.8]]) A.steel.box(x + lx - 0.12, 0, z + lz - 0.12, x + lx + 0.12, 4.5, z + lz + 0.12, { col: 0x5f656b });
      A.steel.cyl(x, 2.5, z, 0.4, 2.0, { seg, r1: 2.6, col: 0xb9bcbc });
      A.steel.cyl(x, 4.5, z, 2.6, 13, { seg, col: 0xc3c5c3, ao: 2, aoK: 0.75 });
      A.steel.cyl(x, 17.5, z, 2.6, 1.1, { seg, r1: 0.5, col: 0xa7aaa9 });
    }
    A.steel.box(-15.5, 18.4, -38.8, 2, 19.8, -37.2, { col: 0x8a9096 });
    A.steel.box(1.2, 0, -38.6, 2.4, 18.4, -37.4, { col: 0x5f656b });
    for (let y = 2; y < 18; y += 2.5) A.steel.box(1.1, y, -38.7, 2.5, y + 0.15, -37.3, { col: 0x50565c });
    A.atlas.box(-15.5, 18.5, -37.21, 2, 19.7, -37.2, { mode: 'atlas', vr: [0.5, 0.75], uv: 1.6, faces: 'Z' });
    // tall clad process hall behind the south-east wall + chimney
    A.clad.box(4, 0, -52, 26, 15, -38, { uv: 3, col: side ? 0x8c7c6c : 0x7a8a94, ao: 3, aoK: 0.7 });
    A.steel.box(3.8, 15, -52.2, 26.2, 15.4, -37.8, { col: 0x4a4f54 });
    A.atlas.box(6, 9, -37.99, 24, 10.6, -37.98, { mode: 'atlas', vr: [0.5, 0.75], uv: 2, faces: 'Z' });
    A.conc.cyl(20, 0, -45, 1.9, 34, { seg, r1: 1.3, col: 0x9e9890, ao: 3, aoK: 0.7 });
    A.steel.cyl(20, 30.5, -45, 1.46, 1.2, { seg, col: 0xb03a2a, caps: false });
    A.steel.cyl(20, 32.6, -45, 1.36, 1.2, { seg, col: 0xb03a2a, caps: false });
    A.beacon.cyl(20, 34, -45, 0.2, 0.3, { seg: 6 });
    // low sheds in the far corners
    A.clad.box(-52, 0, -40, -34, 7, -28, { uv: 3, col: 0x8b9298, ao: 2, aoK: 0.7 });
    A.steel.box(-52.2, 7, -40.2, -33.8, 7.3, -27.8, { col: 0x4a4f54 });
    void R;
  });
}

// ------------------------------------------------------------------ distant skyline (fogged silhouettes)
export function skyline(acc: Acc, rnd: () => number, q: Quality) {
  const n = q === 'low' ? 18 : 34;
  const tones: RGB[] = [rgb(0x4f5660), rgb(0x5c636c), rgb(0x474d55), rgb(0x666a6e)];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rnd() * 0.12, d = 85 + rnd() * 60;
    const x = Math.sin(a) * d, z = Math.cos(a) * d, w = 14 + rnd() * 26, dd = 10 + rnd() * 14, h = 7 + rnd() * 15;
    const col = mix(tones[Math.floor(rnd() * tones.length)], [0.6, 0.6, 0.58], rnd() * 0.2);
    acc.push(at(x, 0, z, a));
    acc.box(-w / 2, 0, -dd / 2, w / 2, h, dd / 2, { col, faces: 'XxZzY' });
    if (rnd() < 0.45) { // sawtooth roof
      const teeth = Math.max(2, Math.round(w / 6)), tw = w / teeth;
      for (let t = 0; t < teeth; t++) { const x0 = -w / 2 + t * tw; acc.extrude([[x0, h], [x0 + tw, h], [x0 + tw, h + 3]], -dd / 2, dd / 2, { col: mix(col, [0.4, 0.42, 0.45], 0.3) }); }
    } else if (rnd() < 0.5) acc.box(-w * 0.2, h, -dd * 0.3, w * 0.25, h + 4 + rnd() * 6, dd * 0.2, { col, faces: 'XxZzY' });
    if (rnd() < 0.3) acc.cyl(w * 0.3, h, 0, 0.8 + rnd() * 0.6, 8 + rnd() * 14, { seg: 8, col: mix(col, [0.3, 0.3, 0.32], 0.3), caps: false });
    acc.pop();
  }
  // chimney stacks with red/white bands
  for (let i = 0; i < 7; i++) {
    const a = rnd() * Math.PI * 2, d = 95 + rnd() * 60, x = Math.sin(a) * d, z = Math.cos(a) * d, r = 1.6 + rnd() * 1.6, h = 38 + rnd() * 30;
    acc.cyl(x, 0, z, r * 1.3, h, { seg: 12, r1: r, col: rgb(0x8a8680), caps: false });
    for (let b = 0; b < 4; b++) acc.cyl(x, h - 2 - b * 3.2, z, r * 1.02 + 0.03, 1.6, { seg: 12, col: b % 2 ? rgb(0xd8d4cc) : rgb(0xa8402e), caps: false });
  }
  // cooling towers (hyperboloid lathes)
  const prof: THREE.Vector2[] = [];
  for (let i = 0; i <= 10; i++) { const t = i / 10, rr = 1 - 0.42 * Math.sin(Math.min(1, t / 0.8) * Math.PI / 2) + (t > 0.8 ? (t - 0.8) * 0.5 : 0); prof.push(new THREE.Vector2(rr, t)); }
  for (const [a, d, s] of [[0.9, 150, 17], [4.1, 160, 15]] as const) {
    const g = new THREE.LatheGeometry(prof, 20, 0, Math.PI * 2);
    acc.geo(g, new THREE.Matrix4().compose(new THREE.Vector3(Math.sin(a) * d, 0, Math.cos(a) * d), new THREE.Quaternion(), new THREE.Vector3(s, s * 2.6, s)), rgb(0xa6a59f));
  }
  // spherical gas tanks on legs
  for (const [a, d] of [[2.2, 105], [5.3, 112]] as const) {
    const x = Math.sin(a) * d, z = Math.cos(a) * d;
    acc.geo(new THREE.SphereGeometry(7, 14, 10), new THREE.Matrix4().makeTranslation(x, 10, z), rgb(0xb8b7b0));
    for (let l = 0; l < 6; l++) { const la = (l / 6) * Math.PI * 2; acc.box(x + Math.cos(la) * 6 - 0.4, 0, z + Math.sin(la) * 6 - 0.4, x + Math.cos(la) * 6 + 0.4, 10, z + Math.sin(la) * 6 + 0.4, { col: rgb(0x5f646a) }); }
  }
}
