// Procedural texture painters for the Pinewood Outpost map (forest.ts). All deterministic (seeded rnd).
import { blotches, noise, Painter, shade } from './kit';

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Grass/forest floor: olive base, blade strokes, needle litter. */
export const grass: Painter = (g, s, r) => {
  g.fillStyle = '#56663a'; g.fillRect(0, 0, s, s);
  blotches(g, s, 'rgba(110,120,50,.22)', 50, s / 30, s / 7, r);
  blotches(g, s, 'rgba(30,45,20,.25)', 40, s / 40, s / 9, r);
  blotches(g, s, 'rgba(95,75,45,.18)', 25, s / 40, s / 12, r);
  for (let i = 0; i < s * 5; i++) {
    const x = r() * s, y = r() * s, l = 2 + r() * s / 70, a = -Math.PI / 2 + (r() - 0.5) * 1.2;
    const v = r();
    g.strokeStyle = v < 0.45 ? `rgba(${60 + r() * 40},${85 + r() * 50},${30 + r() * 25},.7)` : v < 0.8 ? `rgba(${120 + r() * 50},${130 + r() * 40},${60 + r() * 30},.5)` : `rgba(25,35,15,.55)`;
    g.lineWidth = 1 + r() * 1.2; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  // needles / twigs
  for (let i = 0; i < s * 0.8; i++) { const x = r() * s, y = r() * s, a = r() * 6.3, l = 3 + r() * 6; g.strokeStyle = `rgba(${100 + r() * 40},${70 + r() * 20},40,.55)`; g.lineWidth = 1; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); }
  noise(g, s, 0.14, s * 12, r);
};

/** Dirt road strip: u across (alpha edges, ruts), v along. */
export const road: Painter = (g, s, r) => {
  g.clearRect(0, 0, s, s);
  const img = g.createImageData(s, s), d = img.data;
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const u = x / s, i = (y * s + x) * 4;
    const rut = Math.exp(-(((u - 0.3) / 0.06) ** 2)) + Math.exp(-(((u - 0.7) / 0.06) ** 2));
    const crown = Math.exp(-(((u - 0.5) / 0.07) ** 2));
    const n = (Math.sin(x * 0.21 + y * 0.05) + Math.sin(y * 0.17 - x * 0.07)) * 0.5;
    let R = 112 + n * 8 - rut * 22, G = 92 + n * 7 - rut * 20, B = 66 + n * 5 - rut * 15;
    R = lerp(R, 92, crown * 0.5); G = lerp(G, 98, crown * 0.5); B = lerp(B, 58, crown * 0.5);
    const edge = Math.min(u, 1 - u), wob = Math.sin(y * 0.09) * 0.02 + Math.sin(y * 0.031 + 2) * 0.025;
    const a = Math.max(0, Math.min(1, (edge - 0.02 - wob) / 0.14));
    d[i] = R; d[i + 1] = G; d[i + 2] = B; d[i + 3] = a * 255;
  }
  g.putImageData(img, 0, 0);
  g.globalCompositeOperation = 'source-atop';
  for (let i = 0; i < s * 6; i++) { const v = r() < 0.5 ? 50 : 170; g.fillStyle = `rgba(${v},${v - 10},${v - 25},${r() * 0.5})`; const z = 1 + r() * 2.5; g.fillRect(r() * s, r() * s, z, z); }
  blotches(g, s, 'rgba(50,40,30,.25)', 10, s / 40, s / 14, r); // damp patches
  for (let i = 0; i < 60; i++) { g.fillStyle = `rgba(${70 + r() * 40},${100 + r() * 40},40,.6)`; const x = s * (0.46 + r() * 0.08), y = r() * s; g.fillRect(x, y, 1.5, 3 + r() * 5); }
  g.globalCompositeOperation = 'source-over';
};

/** Weathered cast concrete: formwork lines, pits, water streaks from the top, lichen. */
export const concrete = (base = '#8f8d85'): Painter => (g, s, r) => {
  g.fillStyle = base; g.fillRect(0, 0, s, s);
  blotches(g, s, 'rgba(60,58,50,.08)', 22, s / 14, s / 4, r);
  blotches(g, s, 'rgba(255,250,235,.06)', 18, s / 18, s / 5, r);
  noise(g, s, 0.2, s * 22, r);
  g.fillStyle = 'rgba(35,35,30,.28)'; for (let k = 1; k < 4; k++) g.fillRect(0, (k * s) / 4 - 1, s, 2); // formwork seams
  g.fillStyle = 'rgba(255,255,255,.08)'; for (let k = 1; k < 4; k++) g.fillRect(0, (k * s) / 4 + 1, s, 1);
  for (let i = 0; i < 26; i++) { // streaks
    const x = r() * s, w = 2 + r() * 10, l = s * (0.15 + r() * 0.55), grd = g.createLinearGradient(0, 0, 0, l);
    grd.addColorStop(0, `rgba(35,32,25,${0.18 + r() * 0.2})`); grd.addColorStop(1, 'rgba(35,32,25,0)'); g.fillStyle = grd; g.fillRect(x, 0, w, l);
  }
  for (let i = 0; i < 140; i++) { g.fillStyle = `rgba(20,20,20,${0.25 + r() * 0.3})`; g.beginPath(); g.arc(r() * s, r() * s, 0.6 + r() * 1.6, 0, 7); g.fill(); }
  blotches(g, s, 'rgba(150,160,95,.13)', 14, s / 60, s / 22, r); // lichen
  g.strokeStyle = 'rgba(30,30,25,.35)'; g.lineWidth = 1;
  for (let i = 0; i < 4; i++) { g.beginPath(); let x = r() * s, y = r() * s; g.moveTo(x, y); for (let k = 0; k < 7; k++) { x += (r() - 0.5) * s / 9; y += r() * s / 14; g.lineTo(x, y); } g.stroke(); }
};

/** Concrete for horizontal surfaces: no streaks/formwork, worn patches and cracks. */
export const concreteFloor = (base = '#9c9a92'): Painter => (g, s, r) => {
  g.fillStyle = base; g.fillRect(0, 0, s, s);
  blotches(g, s, 'rgba(60,58,50,.1)', 26, s / 14, s / 4, r);
  blotches(g, s, 'rgba(255,250,235,.07)', 18, s / 18, s / 5, r);
  noise(g, s, 0.22, s * 25, r);
  for (let i = 0; i < 160; i++) { g.fillStyle = `rgba(20,20,20,${0.2 + r() * 0.3})`; g.beginPath(); g.arc(r() * s, r() * s, 0.6 + r() * 1.4, 0, 7); g.fill(); }
  blotches(g, s, 'rgba(120,135,70,.12)', 16, s / 50, s / 16, r);
  g.strokeStyle = 'rgba(30,30,25,.4)'; g.lineWidth = 1;
  for (let i = 0; i < 6; i++) { g.beginPath(); let x = r() * s, y = r() * s; g.moveTo(x, y); for (let k = 0; k < 8; k++) { x += (r() - 0.5) * s / 7; y += (r() - 0.5) * s / 7; g.lineTo(x, y); } g.stroke(); }
};

/** Grey-brown weathered board siding (horizontal boards). */
export const boards: Painter = (g, s, r) => {
  const n = 8, h = s / n;
  g.fillStyle = '#7a6a56'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < n; i++) {
    const t = r() * 26 - 13; g.fillStyle = shade('#80705a', t); g.fillRect(0, i * h, s, h);
    g.strokeStyle = 'rgba(45,35,25,.25)'; g.lineWidth = 1;
    for (let k = 0; k < 7; k++) { const y0 = i * h + r() * h; g.beginPath(); g.moveTo(0, y0); g.bezierCurveTo(s / 3, y0 + (r() - 0.5) * 6, (2 * s) / 3, y0 + (r() - 0.5) * 6, s, y0 + (r() - 0.5) * 4); g.stroke(); }
    g.fillStyle = 'rgba(20,14,8,.85)'; g.fillRect(0, i * h + h - 3, s, 3); // gap
    g.fillStyle = 'rgba(255,240,220,.10)'; g.fillRect(0, i * h, s, 2);
    for (let k = 0; k < 3; k++) { const x = r() * s; g.fillStyle = 'rgba(25,18,10,.7)'; g.fillRect(x, i * h, 2, h - 3); } // butt joints
    for (let k = 0; k < 4; k++) { g.fillStyle = 'rgba(40,30,25,.8)'; g.fillRect(r() * s, i * h + h * 0.45, 2, 2); }
  }
  blotches(g, s, 'rgba(40,45,30,.12)', 12, s / 25, s / 8, r);
  noise(g, s, 0.14, s * 12, r);
};

/** Corrugated tin with galvanised grey + rust. */
export const tin: Painter = (g, s, r) => {
  const ribs = 12;
  for (let x = 0; x < s; x++) { const v = Math.round(150 + Math.sin((x / s) * Math.PI * 2 * ribs) * 50); g.fillStyle = `rgb(${v},${v},${v + 4})`; g.fillRect(x, 0, 1, s); }
  g.filter = `blur(${Math.max(2, s / 100)}px)`;
  blotches(g, s, 'rgba(130,60,20,.28)', 40, s / 40, s / 9, r);
  blotches(g, s, 'rgba(90,40,15,.25)', 30, s / 60, s / 14, r);
  g.filter = 'none';
  for (let i = 0; i < 50; i++) { const x = r() * s, l = s * (0.1 + r() * 0.5), grd = g.createLinearGradient(0, 0, 0, l); grd.addColorStop(0, 'rgba(120,55,20,.45)'); grd.addColorStop(1, 'rgba(120,55,20,0)'); g.fillStyle = grd; g.fillRect(x, r() * s * 0.5, 2 + r() * 5, l); }
  noise(g, s, 0.14, s * 12, r);
};

/** Painted military metal: olive paint w/ chips and rust (tinted by vertex colours). */
export const paint: Painter = (g, s, r) => {
  g.fillStyle = '#c4c4b8'; g.fillRect(0, 0, s, s);
  blotches(g, s, 'rgba(90,90,80,.12)', 30, s / 25, s / 6, r);
  for (let i = 0; i < 260; i++) { g.fillStyle = r() < 0.6 ? `rgba(${110 + r() * 40},${55 + r() * 20},25,.7)` : 'rgba(60,55,50,.6)'; g.beginPath(); g.ellipse(r() * s, r() * s, 1 + r() * 5, 1 + r() * 3, r() * 3, 0, 7); g.fill(); }
  for (let i = 0; i < 30; i++) { const x = r() * s, l = s * (0.1 + r() * 0.4), grd = g.createLinearGradient(0, 0, 0, l); grd.addColorStop(0, 'rgba(110,50,20,.4)'); grd.addColorStop(1, 'rgba(110,50,20,0)'); g.fillStyle = grd; g.fillRect(x, r() * s, 2 + r() * 4, l); }
  g.strokeStyle = 'rgba(30,30,25,.4)'; g.lineWidth = 2; g.strokeRect(s * 0.05, s * 0.05, s * 0.9, s * 0.9); // panel seam
  noise(g, s, 0.12, s * 10, r);
};

/** Pine bark: long vertical plates with deep fissures (u wraps around the trunk). */
export const pineBark: Painter = (g, s, r) => {
  g.fillStyle = '#3f2e23'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 160; i++) {
    const w = 3 + r() * 9, h = 20 + r() * 60, x = r() * s, y = r() * s, c = shade('#6a5040', r() * 44 - 22);
    for (const [ox, oy] of [[0, 0], [-s, 0], [0, -s], [-s, -s]]) { g.fillStyle = c; g.beginPath(); g.ellipse(x + ox, y + oy, w, h / 2, 0, 0, 7); g.fill(); }
  }
  g.strokeStyle = 'rgba(15,9,5,.85)'; g.lineWidth = 1.5;
  for (let i = 0; i < 34; i++) { let x = r() * s, y = 0; g.beginPath(); g.moveTo(x, y); while (y < s) { y += 4 + r() * 10; x += (r() - 0.5) * 4; g.lineTo(x, y); } g.stroke(); }
  blotches(g, s, 'rgba(80,100,55,.16)', 8, s / 30, s / 10, r);
  noise(g, s, 0.14, s * 12, r);
};

/** Birch bark: white with dark horizontal lenticels. */
export const birchBark: Painter = (g, s, r) => {
  g.fillStyle = '#dcd8cc'; g.fillRect(0, 0, s, s);
  blotches(g, s, 'rgba(160,150,130,.2)', 20, s / 20, s / 6, r);
  for (let i = 0; i < 90; i++) { g.fillStyle = `rgba(30,25,20,${0.5 + r() * 0.4})`; g.fillRect(r() * s, r() * s, 4 + r() * 22, 1 + r() * 3); }
  for (let i = 0; i < 10; i++) { g.fillStyle = 'rgba(40,35,30,.7)'; g.beginPath(); g.ellipse(r() * s, r() * s, 4 + r() * 12, 3 + r() * 8, 0, 0, 7); g.fill(); }
  noise(g, s, 0.1, s * 15, r);
};

/** Pine needles (used on foliage cones). */
export const needles: Painter = (g, s, r) => {
  g.fillStyle = '#2f4a2a'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < s * 14; i++) {
    const x = r() * s, y = r() * s, a = Math.PI / 2 + (r() - 0.5) * 1.6, l = 3 + r() * 7;
    const v = r(); g.strokeStyle = v < 0.5 ? `rgba(${40 + r() * 30},${75 + r() * 45},${35 + r() * 20},.8)` : v < 0.85 ? `rgba(${20 + r() * 15},${40 + r() * 20},${20 + r() * 15},.8)` : `rgba(${110 + r() * 40},${140 + r() * 40},${70 + r() * 30},.6)`;
    g.lineWidth = 1; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
};

/** Broadleaf foliage blobs. */
export const leaves: Painter = (g, s, r) => {
  g.fillStyle = '#4f6a2c'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < s * 3; i++) { const v = r(); g.fillStyle = v < 0.4 ? `rgba(${110 + r() * 40},${140 + r() * 40},${50 + r() * 30},.7)` : v < 0.8 ? `rgba(${60 + r() * 30},${90 + r() * 30},${30 + r() * 20},.75)` : 'rgba(25,40,15,.7)'; g.beginPath(); g.ellipse(r() * s, r() * s, 2 + r() * 4, 1 + r() * 2.5, r() * 3, 0, 7); g.fill(); }
};

/** Granite-like rock with cracks and lichen. */
export const rock: Painter = (g, s, r) => {
  g.fillStyle = '#7b7a74'; g.fillRect(0, 0, s, s);
  blotches(g, s, 'rgba(50,48,45,.2)', 40, s / 25, s / 6, r);
  blotches(g, s, 'rgba(190,185,170,.15)', 30, s / 30, s / 7, r);
  noise(g, s, 0.3, s * 28, r);
  g.strokeStyle = 'rgba(25,25,22,.55)';
  for (let i = 0; i < 14; i++) { g.lineWidth = 1 + r() * 2; g.beginPath(); let x = r() * s, y = r() * s; g.moveTo(x, y); for (let k = 0; k < 8; k++) { x += (r() - 0.5) * s / 6; y += (r() - 0.5) * s / 6; g.lineTo(x, y); } g.stroke(); }
  blotches(g, s, 'rgba(170,175,110,.25)', 30, s / 90, s / 30, r);
  blotches(g, s, 'rgba(220,220,200,.18)', 20, s / 90, s / 35, r);
};

/** Sandbag / canvas: olive-tan coarse weave. */
export const canvasCloth = (base = '#9a8f68'): Painter => (g, s, r) => {
  g.fillStyle = base; g.fillRect(0, 0, s, s);
  for (let y = 0; y < s; y += 2) { g.fillStyle = `rgba(0,0,0,${0.05 + r() * 0.05})`; g.fillRect(0, y, s, 1); }
  for (let x = 0; x < s; x += 2) { g.fillStyle = `rgba(255,255,255,${0.03 + r() * 0.04})`; g.fillRect(x, 0, 1, s); }
  blotches(g, s, 'rgba(60,50,35,.2)', 20, s / 20, s / 6, r);
  blotches(g, s, 'rgba(60,75,40,.15)', 10, s / 20, s / 6, r);
  noise(g, s, 0.12, s * 20, r);
};

/** Military crate: olive planks, frame, stencil. Face-mapped. */
export const crate: Painter = (g, s, r) => {
  g.fillStyle = '#5c5f3c'; g.fillRect(0, 0, s, s);
  const n = 5, h = s / n;
  for (let i = 0; i < n; i++) { g.fillStyle = shade('#62653f', r() * 20 - 10); g.fillRect(0, i * h, s, h - 2); g.fillStyle = 'rgba(20,20,10,.7)'; g.fillRect(0, i * h + h - 2, s, 2); }
  const f = s * 0.09; g.fillStyle = '#4d4f32'; g.fillRect(0, 0, s, f); g.fillRect(0, s - f, s, f); g.fillRect(0, 0, f, s); g.fillRect(s - f, 0, f, s);
  g.strokeStyle = 'rgba(15,15,8,.6)'; g.lineWidth = 2; g.strokeRect(1, 1, s - 2, s - 2); g.strokeRect(f, f, s - 2 * f, s - 2 * f);
  g.fillStyle = 'rgba(225,215,170,.55)'; g.font = `bold ${Math.round(s * 0.1)}px monospace`; g.fillText('AMMO 7.62', s * 0.22, s * 0.48); g.fillText('A-113', s * 0.3, s * 0.64);
  blotches(g, s, 'rgba(110,70,30,.15)', 8, s / 30, s / 10, r);
  noise(g, s, 0.12, s * 20, r);
};

/** Chain-link fence (alpha). */
export const chainLink: Painter = (g, s) => {
  g.clearRect(0, 0, s, s); g.strokeStyle = 'rgba(120,115,105,1)'; g.lineWidth = Math.max(1.5, s / 110);
  const n = 8, c = s / n;
  for (let i = -n; i <= 2 * n; i++) { g.beginPath(); g.moveTo(i * c, 0); g.lineTo(i * c + s, s); g.stroke(); g.beginPath(); g.moveTo(i * c, 0); g.lineTo(i * c - s, s); g.stroke(); }
};

/** Grass tuft card (alpha), blades from the bottom. */
export const grassCard: Painter = (g, s, r) => {
  g.clearRect(0, 0, s, s);
  for (let i = 0; i < 70; i++) {
    const x = s * (0.1 + r() * 0.8), h = s * (0.35 + r() * 0.6), bend = (r() - 0.5) * s * 0.35, w = s * (0.012 + r() * 0.015);
    const v = r(); g.fillStyle = v < 0.5 ? `rgb(${70 + r() * 30},${95 + r() * 40},${35 + r() * 20})` : v < 0.8 ? `rgb(${130 + r() * 40},${135 + r() * 30},${65 + r() * 20})` : `rgb(${45 + r() * 15},${60 + r() * 20},${25 + r() * 10})`;
    g.beginPath(); g.moveTo(x - w, s); g.quadraticCurveTo(x + bend * 0.3, s - h * 0.6, x + bend, s - h); g.quadraticCurveTo(x + bend * 0.3 + w * 0.5, s - h * 0.6, x + w, s); g.fill();
  }
};

/** Fern frond card (alpha). */
export const fernCard: Painter = (g, s, r) => {
  g.clearRect(0, 0, s, s);
  for (let f = 0; f < 5; f++) {
    const bx = s * 0.5, by = s, ang = -Math.PI / 2 + (f - 2) * 0.38 + (r() - 0.5) * 0.15, len = s * (0.65 + r() * 0.3);
    for (let k = 0; k < 22; k++) {
      const t = k / 22, px = bx + Math.cos(ang) * len * t + Math.sin(t * 3) * (f - 2) * 4, py = by + Math.sin(ang) * len * t + t * t * s * 0.12;
      const l = s * 0.12 * (1 - t) + s * 0.015, c = `rgb(${55 + r() * 25},${95 + r() * 35},${35 + r() * 15})`;
      g.fillStyle = c;
      for (const sd of [-1, 1]) { g.beginPath(); g.ellipse(px + sd * l * 0.5 * Math.cos(ang + Math.PI / 2), py + sd * l * 0.5 * Math.sin(ang + Math.PI / 2), l * 0.55, l * 0.16, ang + Math.PI / 2 + sd * 0.5, 0, 7); g.fill(); }
    }
    g.strokeStyle = 'rgb(60,80,30)'; g.lineWidth = 2; g.beginPath(); g.moveTo(bx, by); g.lineTo(bx + Math.cos(ang) * len, by + Math.sin(ang) * len + s * 0.12); g.stroke();
  }
};
