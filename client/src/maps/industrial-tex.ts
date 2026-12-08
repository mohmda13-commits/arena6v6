// Procedural texture painters for the industrial map ("Foundry Yard").
// All painters are deterministic (rnd comes from kit.rng) and tile horizontally (most also vertically).
import type { Painter } from './kit';
import { noise, blotches } from './kit';

const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
const grey = (v: number, a = 1) => `rgba(${clamp(v)},${clamp(v)},${clamp(v)},${a})`;

/** vertical drips/streaks starting at the top edge (canvas y = 0 is the texture top) */
function streaks(g: CanvasRenderingContext2D, s: number, n: number, color: (a: number) => string, rnd: () => number, maxLen = 0.7, wMax = 4) {
  for (let i = 0; i < n; i++) {
    const x = rnd() * s, w = 1 + rnd() * wMax, len = s * (0.1 + rnd() * maxLen), y0 = rnd() < 0.7 ? 0 : rnd() * s * 0.6;
    const gr = g.createLinearGradient(0, y0, 0, y0 + len);
    gr.addColorStop(0, color(0.25 + rnd() * 0.25)); gr.addColorStop(1, color(0));
    g.fillStyle = gr; g.fillRect(x, y0, w, len);
  }
}
function scratches(g: CanvasRenderingContext2D, s: number, n: number, col: string, rnd: () => number) {
  g.strokeStyle = col; g.lineWidth = 1;
  for (let i = 0; i < n; i++) { const x = rnd() * s, y = rnd() * s, a = rnd() * 6.28, l = 4 + rnd() * s / 10; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); }
}

/** corrugated cladding: sinusoidal vertical ribs, lap seam, streaks (tint with vertex colours) */
export const corrugated = (ribs = 15): Painter => (g, s, r) => {
  for (let x = 0; x < s; x++) {
    const t = (x / s) * ribs, f = t - Math.floor(t);
    const prof = Math.sin(f * Math.PI * 2);
    g.fillStyle = grey(205 + prof * 38); g.fillRect(x, 0, 1, s);
  }
  // horizontal lap seam with fastener dots
  g.fillStyle = 'rgba(40,40,40,.55)'; g.fillRect(0, s - 3, s, 2);
  g.fillStyle = 'rgba(255,255,255,.25)'; g.fillRect(0, s - 5, s, 1);
  for (let i = 0; i < ribs; i++) { const x = ((i + 0.75) / ribs) * s; g.fillStyle = 'rgba(30,30,30,.7)'; g.fillRect(x - 1, s - 12, 3, 3); g.fillRect(x - 1, s * 0.5, 3, 3); }
  streaks(g, s, 55, (a) => `rgba(70,45,25,${a * 0.6})`, r, 0.8, 3);
  streaks(g, s, 30, (a) => `rgba(20,20,20,${a * 0.5})`, r, 0.5, 6);
  blotches(g, s, 'rgba(255,255,255,.05)', 14, s / 14, s / 5, r);
  noise(g, s, 0.08, s * 30, r);
};

/** ISO container side panel: trapezoid corrugation, rust from the top edge, grime at the bottom */
export const containerSide: Painter = (g, s, r) => {
  const ribs = 10;
  for (let x = 0; x < s; x++) {
    const f = ((x / s) * ribs) % 1;
    const v = f < 0.36 ? 226 : f < 0.5 ? 168 : f < 0.86 ? 206 : 246;
    g.fillStyle = grey(v); g.fillRect(x, 0, 1, s);
  }
  // top & bottom rail shadow lines (texture spans exactly one container height)
  let gr = g.createLinearGradient(0, s, 0, s * 0.78); gr.addColorStop(0, 'rgba(25,20,15,.55)'); gr.addColorStop(1, 'rgba(25,20,15,0)');
  g.fillStyle = gr; g.fillRect(0, s * 0.78, s, s * 0.22);
  gr = g.createLinearGradient(0, 0, 0, s * 0.08); gr.addColorStop(0, 'rgba(20,15,10,.45)'); gr.addColorStop(1, 'rgba(20,15,10,0)');
  g.fillStyle = gr; g.fillRect(0, 0, s, s * 0.08);
  streaks(g, s, 70, (a) => `rgba(120,55,20,${a})`, r, 0.55, 3);
  streaks(g, s, 25, (a) => `rgba(30,22,18,${a * 0.7})`, r, 0.85, 5);
  // paint chips + rust spots
  for (let i = 0; i < 90; i++) { g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,.18)' : 'rgba(110,50,20,.45)'; g.fillRect(r() * s, r() * s, 1 + r() * 4, 1 + r() * 3); }
  scratches(g, s, 40, 'rgba(255,255,255,.18)', r);
  noise(g, s, 0.07, s * 25, r);
};

/** precast concrete panel with seams, tie holes, water stains */
export const concretePanel = (base = '#a8a59d'): Painter => (g, s, r) => {
  g.fillStyle = base; g.fillRect(0, 0, s, s);
  blotches(g, s, 'rgba(60,55,50,.06)', 22, s / 16, s / 4, r);
  blotches(g, s, 'rgba(255,250,240,.05)', 16, s / 20, s / 6, r);
  noise(g, s, 0.16, s * 60, r);
  streaks(g, s, 40, (a) => `rgba(45,42,38,${a * 0.55})`, r, 0.6, 6);
  // seams
  g.fillStyle = 'rgba(30,30,30,.55)'; g.fillRect(0, 0, s, 3); g.fillRect(0, 0, 3, s);
  g.fillStyle = 'rgba(255,255,255,.12)'; g.fillRect(0, 3, s, 1); g.fillRect(3, 0, 1, s);
  // tie holes
  for (const fx of [0.25, 0.75]) for (const fy of [0.25, 0.75]) { g.fillStyle = 'rgba(30,28,25,.6)'; g.beginPath(); g.arc(fx * s, fy * s, s / 90, 0, 7); g.fill(); }
  // hairline cracks
  g.strokeStyle = 'rgba(40,38,35,.35)'; g.lineWidth = 1;
  for (let i = 0; i < 4; i++) { g.beginPath(); let x = r() * s, y = r() * s; g.moveTo(x, y); for (let k = 0; k < 7; k++) { x += (r() - 0.5) * s / 12; y += (r() - 0.3) * s / 14; g.lineTo(x, y); } g.stroke(); }
};

/** yard ground: poured concrete slabs (2x2 per tile) with joints, cracks, patches and tyre marks */
export const groundSlabs: Painter = (g, s, r) => {
  g.fillStyle = '#8e8c86'; g.fillRect(0, 0, s, s);
  // per-slab tone variation
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { const t = (r() - 0.5) * 18; g.fillStyle = grey(128 + t, 0.1); g.fillRect(i * s / 2, j * s / 2, s / 2, s / 2); }
  blotches(g, s, 'rgba(40,38,34,.05)', 40, s / 40, s / 7, r);
  blotches(g, s, 'rgba(230,225,215,.04)', 30, s / 40, s / 8, r);
  // fine aggregate
  for (let i = 0; i < s * 90; i++) { const v = r() < 0.5 ? 70 : 200; g.fillStyle = `rgba(${v},${v},${v},${r() * 0.09})`; g.fillRect(r() * s, r() * s, 1, 1); }
  for (let i = 0; i < s * 3; i++) { const v = 60 + r() * 140; g.fillStyle = `rgba(${v},${v - 4},${v - 8},${0.1 + r() * 0.12})`; g.fillRect(r() * s, r() * s, 1 + r() * 1.5, 1 + r() * 1.5); }
  // trowel swirl marks
  g.strokeStyle = 'rgba(255,255,255,.035)'; g.lineWidth = s / 60;
  for (let i = 0; i < 14; i++) { g.beginPath(); g.arc(r() * s, r() * s, s / 10 + r() * s / 6, r() * 6, r() * 6 + 1.5); g.stroke(); }
  // cracks
  g.strokeStyle = 'rgba(30,28,26,.45)'; g.lineWidth = 1;
  for (let i = 0; i < 5; i++) { g.beginPath(); let x = r() * s, y = r() * s; g.moveTo(x, y); for (let k = 0; k < 10; k++) { x += (r() - 0.5) * s / 16; y += (r() - 0.5) * s / 16; g.lineTo(x, y); } g.stroke(); }
  // slab joints (sawn), slightly chipped
  g.fillStyle = 'rgba(28,28,28,.7)';
  for (const p of [0, s / 2]) { g.fillRect(p, 0, 2, s); g.fillRect(0, p, s, 2); }
  g.fillStyle = 'rgba(255,255,255,.1)';
  for (const p of [0, s / 2]) { g.fillRect(p + 2, 0, 1, s); g.fillRect(0, p + 2, s, 1); }
};
export const groundRough: Painter = (g, s, r) => {
  g.fillStyle = grey(225); g.fillRect(0, 0, s, s); blotches(g, s, 'rgba(90,90,90,.25)', 30, s / 30, s / 8, r); noise(g, s, 0.3, s * 40, r);
};

/** diamond (checker) plate */
export const diamondPlate: Painter = (g, s, r) => {
  g.fillStyle = grey(170); g.fillRect(0, 0, s, s);
  const n = 16, c = s / n;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const x = i * c + c / 2, y = j * c + c / 2, rot = (i + j) % 2 ? 0.785 : -0.785;
    g.save(); g.translate(x, y); g.rotate(rot);
    g.fillStyle = grey(205); g.fillRect(-c * 0.32, -c * 0.07, c * 0.64, c * 0.14);
    g.fillStyle = grey(95); g.fillRect(-c * 0.32, c * 0.07, c * 0.64, c * 0.05);
    g.restore();
  }
  blotches(g, s, 'rgba(40,30,20,.04)', 10, s / 12, s / 4, r);
  scratches(g, s, 60, 'rgba(255,255,255,.15)', r);
  noise(g, s, 0.12, s * 30, r);
};

/** painted steel, lightly worn (tint with vertex colours) */
export const paintedSteel: Painter = (g, s, r) => {
  g.fillStyle = grey(222); g.fillRect(0, 0, s, s);
  blotches(g, s, 'rgba(0,0,0,.05)', 20, s / 20, s / 5, r);
  noise(g, s, 0.08, s * 30, r);
  scratches(g, s, 50, 'rgba(255,255,255,.35)', r);
  scratches(g, s, 30, 'rgba(60,40,30,.25)', r);
  for (let i = 0; i < 25; i++) { g.fillStyle = `rgba(110,55,25,${0.2 + r() * 0.3})`; g.beginPath(); g.ellipse(r() * s, r() * s, 1 + r() * 5, 1 + r() * 3, r() * 3, 0, 7); g.fill(); }
  streaks(g, s, 20, (a) => `rgba(70,40,20,${a * 0.5})`, r, 0.4, 2);
};

/** wooden crate face (uv 0..1 per face): planks and a batten frame */
export const crateFace: Painter = (g, s, r) => {
  const n = 5, h = s / n;
  for (let i = 0; i < n; i++) {
    const t = r() * 30 - 15; g.fillStyle = `rgb(${clamp(176 + t)},${clamp(132 + t)},${clamp(82 + t * 0.6)})`; g.fillRect(0, i * h, s, h);
    g.strokeStyle = 'rgba(90,55,25,.22)'; for (let k = 0; k < 6; k++) { g.beginPath(); const y = i * h + r() * h; g.moveTo(0, y); g.bezierCurveTo(s / 3, y + (r() - 0.5) * 8, (2 * s) / 3, y + (r() - 0.5) * 8, s, y + (r() - 0.5) * 6); g.stroke(); }
    g.fillStyle = 'rgba(40,22,8,.7)'; g.fillRect(0, i * h + h - 2, s, 2);
  }
  const b = s * 0.11;
  const batten = (x: number, y: number, w: number, hh: number) => { g.fillStyle = 'rgb(150,108,62)'; g.fillRect(x, y, w, hh); g.strokeStyle = 'rgba(40,22,8,.8)'; g.lineWidth = 2; g.strokeRect(x + 1, y + 1, w - 2, hh - 2); };
  batten(0, 0, s, b); batten(0, s - b, s, b); batten(0, 0, b, s); batten(s - b, 0, b, s);
  // diagonal brace
  g.save(); g.translate(s / 2, s / 2); g.rotate(-Math.atan2(s - 2 * b, s - 2 * b)); g.fillStyle = 'rgb(160,116,66)'; g.fillRect(-s * 0.62, -b / 2, s * 1.24, b); g.strokeStyle = 'rgba(40,22,8,.7)'; g.strokeRect(-s * 0.62, -b / 2, s * 1.24, b); g.restore();
  batten(0, 0, s, b); batten(0, s - b, s, b);
  g.fillStyle = 'rgba(25,20,15,.85)'; for (const [x, y] of [[b / 2, b / 2], [s - b / 2, b / 2], [b / 2, s - b / 2], [s - b / 2, s - b / 2]]) { g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill(); }
  // stencil
  g.fillStyle = 'rgba(30,25,20,.55)'; g.font = `bold ${s / 11}px monospace`; g.textAlign = 'center'; g.fillText('FRAGILE', s / 2, s * 0.62);
  noise(g, s, 0.1, s * 25, r);
};

/** chain-link fence on a transparent background (alphaTest) */
export const chainLink: Painter = (g, s) => {
  g.clearRect(0, 0, s, s); g.strokeStyle = 'rgba(170,175,178,1)'; g.lineWidth = Math.max(1.5, s / 110);
  const n = 8, c = s / n;
  for (let i = -n; i <= 2 * n; i++) {
    g.beginPath(); g.moveTo(i * c, 0); g.lineTo(i * c + s, s); g.stroke();
    g.beginPath(); g.moveTo(i * c, 0); g.lineTo(i * c - s, s); g.stroke();
  }
};

// ---- atlas: full-width rows (tile horizontally); v ranges are exported for UV mapping
export const ATLAS = {
  hazard: [0, 0.125] as [number, number],
  slats: [0.125, 0.25] as [number, number],
  cardboard: [0.25, 0.375] as [number, number],
  louver: [0.375, 0.5] as [number, number],
  window: [0.5, 0.75] as [number, number],
  signs: [0.75, 1] as [number, number],
};
/** sign slots in the signs row: u ranges */
export const SIGN = { control: [0, 0.375], whA: [0.375, 0.5], whB: [0.5, 0.625], danger: [0.625, 0.75], code1: [0.75, 0.875], code2: [0.875, 1] } as Record<string, [number, number]>;
export const atlas: Painter = (g, s, r) => {
  // canvas y measured from top; texture v = 1 - y/s
  const row = (v: [number, number]) => [s * (1 - v[1]), s * (v[1] - v[0])] as [number, number];
  // hazard stripes
  let [y, h] = row(ATLAS.hazard);
  g.fillStyle = '#e0b021'; g.fillRect(0, y, s, h);
  g.fillStyle = '#1b1b1b'; const st = h * 1.0;
  for (let x = -h; x < s + h; x += st * 2) { g.beginPath(); g.moveTo(x, y + h); g.lineTo(x + st, y + h); g.lineTo(x + st + h, y); g.lineTo(x + h, y); g.closePath(); g.fill(); }
  for (let i = 0; i < 60; i++) { g.fillStyle = 'rgba(80,70,60,.35)'; g.fillRect(r() * s, y + r() * h, 2 + r() * 6, 1 + r() * 3); }
  // roller door slats
  [y, h] = row(ATLAS.slats);
  for (let k = 0; k < h; k++) { const f = (k / (h / 10)) % 1; g.fillStyle = grey(f < 0.15 ? 120 : f < 0.25 ? 235 : 196 - f * 30); g.fillRect(0, y + k, s, 1); }
  g.save(); g.beginPath(); g.rect(0, y, s, h); g.clip(); streaks(g, s, 40, (a) => `rgba(60,45,30,${a * 0.6})`, r, 0.25, 4); g.restore();
  // cardboard / shrink-wrapped goods: seams every quarter, tape band in the middle
  [y, h] = row(ATLAS.cardboard);
  g.fillStyle = '#b38755'; g.fillRect(0, y, s, h);
  for (let i = 0; i < 4; i++) { const t = r() * 24 - 12; g.fillStyle = `rgba(${clamp(180 + t)},${clamp(140 + t)},${clamp(90 + t)},1)`; g.fillRect(i * s / 4 + 2, y, s / 4 - 4, h); g.fillStyle = 'rgba(60,40,20,.6)'; g.fillRect(i * s / 4, y, 2, h); }
  g.fillStyle = 'rgba(60,40,20,.5)'; g.fillRect(0, y + h * 0.5 - 1, s, 2);
  g.fillStyle = 'rgba(205,190,150,.85)'; g.fillRect(0, y + h * 0.42, s, h * 0.08);
  for (let i = 0; i < 4; i++) { g.fillStyle = 'rgba(40,30,20,.55)'; g.font = `${h * 0.14}px monospace`; g.textAlign = 'left'; g.fillText('THIS SIDE UP  ^^', i * s / 4 + 8, y + h * 0.25); }
  // louver vents
  [y, h] = row(ATLAS.louver);
  g.fillStyle = grey(90); g.fillRect(0, y, s, h);
  for (let k = 0; k < h; k += h / 8) { const gr = g.createLinearGradient(0, y + k, 0, y + k + h / 8); gr.addColorStop(0, grey(215)); gr.addColorStop(0.7, grey(150)); gr.addColorStop(1, grey(40)); g.fillStyle = gr; g.fillRect(0, y + k, s, h / 8 - 1); }
  // window band: dark glass panes with mullions
  [y, h] = row(ATLAS.window);
  const pane = s / 4;
  for (let i = 0; i < 4; i++) {
    const gr = g.createLinearGradient(i * pane, y, i * pane + pane, y + h); gr.addColorStop(0, '#3d4a55'); gr.addColorStop(0.45, '#6f8290'); gr.addColorStop(0.5, '#a7b6c0'); gr.addColorStop(0.55, '#5d6e7b'); gr.addColorStop(1, '#2a333b');
    g.fillStyle = gr; g.fillRect(i * pane, y, pane, h);
    g.fillStyle = 'rgba(20,20,20,.25)'; blotches(g, s, 'rgba(0,0,0,0)', 0, 1, 1, r);
    g.fillStyle = '#2a2d30'; g.fillRect(i * pane, y, 6, h); g.fillRect(i * pane, y + h / 2 - 3, pane, 6);
  }
  g.fillStyle = '#2a2d30'; g.fillRect(0, y, s, 6); g.fillRect(0, y + h - 6, s, 6);
  for (let i = 0; i < 30; i++) { g.fillStyle = 'rgba(200,190,170,.15)'; g.fillRect(r() * s, y + r() * h, 2 + r() * 10, 1 + r() * 5); }
  // signs row
  [y, h] = row(ATLAS.signs);
  const slot = (k: string) => [SIGN[k][0] * s, (SIGN[k][1] - SIGN[k][0]) * s] as [number, number];
  let [x, w] = slot('control');
  g.fillStyle = '#e9e4d6'; g.fillRect(x, y, w, h); g.fillStyle = '#b8321f'; g.fillRect(x, y, w, h * 0.16); g.fillRect(x, y + h * 0.84, w, h * 0.16);
  g.fillStyle = '#1e1e1e'; g.textAlign = 'center'; g.textBaseline = 'middle';
  let fs = h * 0.42; g.font = `bold ${fs}px Arial, sans-serif`; const tw = g.measureText('CONTROL 03').width; if (tw > w * 0.9) { fs *= (w * 0.9) / tw; g.font = `bold ${fs}px Arial, sans-serif`; }
  g.fillText('CONTROL 03', x + w / 2, y + h / 2 + 2);
  for (const [k, t, c] of [['whA', 'A', '#2f6f9e'], ['whB', 'B', '#a8452e']] as const) {
    [x, w] = slot(k); g.fillStyle = c; g.fillRect(x, y, w, h); g.fillStyle = '#f2efe6'; g.fillRect(x + 4, y + 4, w - 8, h - 8); g.fillStyle = c; g.fillRect(x + 9, y + 9, w - 18, h - 18);
    g.fillStyle = '#f2efe6'; g.font = `bold ${h * 0.7}px Arial, sans-serif`; g.fillText(t, x + w / 2, y + h / 2 + 4);
  }
  [x, w] = slot('danger');
  g.fillStyle = '#f0c419'; g.fillRect(x, y, w, h); g.fillStyle = '#111'; g.beginPath(); g.moveTo(x + w / 2, y + h * 0.12); g.lineTo(x + w * 0.88, y + h * 0.85); g.lineTo(x + w * 0.12, y + h * 0.85); g.closePath(); g.fill();
  g.fillStyle = '#f0c419'; g.font = `bold ${h * 0.45}px Arial`; g.fillText('!', x + w / 2, y + h * 0.6);
  for (const [k, t] of [['code1', 'FDYU 41827'], ['code2', 'MSKU 90314']] as const) {
    [x, w] = slot(k); g.fillStyle = 'rgba(0,0,0,0)';
    g.fillStyle = grey(200); g.fillRect(x, y, w, h);
    const fit = (txt: string, px: number, bold: boolean) => { let f = px; g.font = `${bold ? 'bold ' : ''}${f}px monospace`; const tw = g.measureText(txt).width; if (tw > w * 0.88) { f *= (w * 0.88) / tw; g.font = `${bold ? 'bold ' : ''}${f}px monospace`; } };
    g.fillStyle = '#202020';
    fit(t, h * 0.2, true); g.fillText(t, x + w / 2, y + h * 0.3);
    fit('22G1', h * 0.2, true); g.fillText('22G1', x + w / 2, y + h * 0.55);
    fit('MAX GR 30480 KG', h * 0.12, false); g.fillText('MAX GR 30480 KG', x + w / 2, y + h * 0.78);
  }
  noise(g, s, 0.06, s * 20, r);
};
