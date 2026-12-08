// Dune Village procedural textures (tileable canvas painters) for desert.ts.
import type { Painter } from './kit';

/** fast per-pixel grain (ImageData) instead of thousands of fillRects */
function grain(g: CanvasRenderingContext2D, s: number, amt: number, r: () => number) {
  const im = g.getImageData(0, 0, s, s), d = im.data;
  let seed = Math.floor(r() * 2 ** 31) | 1;
  for (let i = 0; i < d.length; i += 4) {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    const v = ((seed >>> 0) / 4294967296 - 0.5) * amt * 255;
    d[i] += v; d[i + 1] += v; d[i + 2] += v;
  }
  g.putImageData(im, 0, 0);
}

type G = CanvasRenderingContext2D;
/** call fn at (x,y) and at its wrapped copies when it lies within m of an edge (keeps textures tileable) */
function wrap(s: number, x: number, y: number, m: number, fn: (x: number, y: number) => void) {
  for (const dx of [-s, 0, s]) for (const dy of [-s, 0, s]) {
    const X = x + dx, Y = y + dy;
    if (X > -m && X < s + m && Y > -m && Y < s + m) fn(X, Y);
  }
}
function blobs(g: G, s: number, color: string, n: number, rmin: number, rmax: number, r: () => number) {
  g.fillStyle = color;
  for (let i = 0; i < n; i++) {
    const rx = rmin + r() * (rmax - rmin), ry = rx * (0.5 + r() * 0.5), a = r() * 3;
    wrap(s, r() * s, r() * s, rx, (x, y) => { g.beginPath(); g.ellipse(x, y, rx, ry, a, 0, 7); g.fill(); });
  }
}
function cracks(g: G, s: number, n: number, color: string, r: () => number, len = 10) {
  g.strokeStyle = color; g.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    let x = r() * s, y = r() * s; g.lineWidth = 0.6 + r() * 1.1;
    const pts: [number, number][] = [[x, y]];
    for (let k = 0; k < len; k++) { x += (r() - 0.5) * s / 14; y += (r() - 0.3) * s / 16; pts.push([x, y]); }
    wrap(s, pts[0][0], pts[0][1], s / 2, (ox, oy) => {
      const dx = ox - pts[0][0], dy = oy - pts[0][1];
      g.beginPath(); g.moveTo(pts[0][0] + dx, pts[0][1] + dy); for (const [px, py] of pts) g.lineTo(px + dx, py + dy); g.stroke();
    });
  }
}

/** light, hand-plastered mud render with exposed mud-brick patches (tinted by vertex colors) */
export const adobe: Painter = (g, s, r) => {
  g.fillStyle = '#efe3cf'; g.fillRect(0, 0, s, s);
  blobs(g, s, 'rgba(150,105,60,.06)', 46, s / 16, s / 4, r);
  blobs(g, s, 'rgba(255,252,240,.09)', 36, s / 18, s / 5, r);
  // trowel sweeps
  for (let i = 0; i < 90; i++) {
    const dark = r() < 0.5, x = r() * s, y = r() * s, rad = s / 12 + r() * s / 5, a = r() * 6, sw = 0.5 + r() * 0.9;
    g.strokeStyle = dark ? `rgba(120,85,50,${0.03 + r() * 0.05})` : `rgba(255,248,232,${0.05 + r() * 0.07})`;
    g.lineWidth = s / 70 + r() * s / 28;
    wrap(s, x, y, rad + 10, (X, Y) => { g.beginPath(); g.arc(X, Y, rad, a, a + sw); g.stroke(); });
  }
  cracks(g, s, 9, 'rgba(85,60,35,.35)', r);
  // straw flecks
  for (let i = 0; i < s * 0.9; i++) {
    const x = r() * s, y = r() * s, a = r() * 6, l = 2 + r() * 5;
    g.strokeStyle = r() < 0.5 ? 'rgba(190,150,90,.4)' : 'rgba(110,80,45,.28)'; g.lineWidth = 0.7;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  grain(g, s, 0.07, r);
};
export const adobeRough: Painter = (g, s, r) => {
  g.fillStyle = '#e6e6e6'; g.fillRect(0, 0, s, s); blobs(g, s, 'rgba(255,255,255,.2)', 30, s / 20, s / 6, r); grain(g, s, 0.12, r);
};

/** wind-rippled sand with pebbles */
export const sand: Painter = (g, s, r) => {
  g.fillStyle = '#e8cfa6'; g.fillRect(0, 0, s, s);
  blobs(g, s, 'rgba(190,140,85,.08)', 50, s / 14, s / 4, r);
  blobs(g, s, 'rgba(255,245,225,.08)', 40, s / 16, s / 5, r);
  // ripples: periodic sine curves (integer frequencies keep the tile seamless), broken up along their length
  const N = 30, step = s / N;
  for (let i = 0; i < N; i++) {
    const y0 = i * step + r() * step * 0.4, k1 = 1 + Math.floor(r() * 2), k2 = 3 + Math.floor(r() * 3), k3 = 2 + Math.floor(r() * 4);
    const a1 = step * (0.15 + r() * 0.3), a2 = step * 0.1, p1 = r() * 6, p2 = r() * 6, p3 = r() * 6;
    const yAt = (x: number) => y0 + Math.sin((x / s) * Math.PI * 2 * k1 + p1) * a1 + Math.sin((x / s) * Math.PI * 2 * k2 + p2) * a2;
    for (const [off, rgb, al, lw] of [[-step * 0.14, '255,248,232', 0.2, step * 0.24], [step * 0.14, '150,105,60', 0.15, step * 0.18]] as const) {
      g.lineWidth = lw;
      const sx = s / 64;
      for (const dy of [-s, 0, s]) {
        if ((dy < 0 && y0 > step * 2) || (dy > 0 && y0 < s - step * 2)) continue;
        for (let x = 0; x < s; x += sx) {
          const fade = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(((x + sx / 2) / s) * Math.PI * 2 * k3 + p3));
          g.strokeStyle = `rgba(${rgb},${(al * fade).toFixed(3)})`; g.beginPath(); g.moveTo(x, yAt(x) + off + dy);
          for (let q = 1; q <= 4; q++) g.lineTo(x + (sx * q) / 4, yAt(x + (sx * q) / 4) + off + dy);
          g.stroke();
        }
      }
    }
  }
  grain(g, s, 0.09, r);
  // pebbles
  for (let i = 0; i < s / 7; i++) {
    const x = r() * s, y = r() * s, rad = 0.8 + r() * r() * 3.2, v = 110 + r() * 70;
    wrap(s, x, y, 6, (X, Y) => {
      g.fillStyle = `rgba(${v},${v * 0.82},${v * 0.62},.85)`; g.beginPath(); g.ellipse(X, Y, rad, rad * 0.75, r() * 3, 0, 7); g.fill();
      g.fillStyle = 'rgba(255,240,215,.35)'; g.beginPath(); g.ellipse(X - rad * 0.3, Y - rad * 0.3, rad * 0.4, rad * 0.3, 0, 0, 7); g.fill();
    });
  }
};

/** weathered vertical planks (light, tinted by vertex colors) */
export const wood: Painter = (g, s, r) => {
  g.fillStyle = '#cfb08a'; g.fillRect(0, 0, s, s);
  const n = 5, w = s / n;
  for (let i = 0; i < n; i++) {
    const x0 = i * w; g.fillStyle = `rgba(${90 + r() * 60},${60 + r() * 30},${30 + r() * 20},${0.12 + r() * 0.2})`; g.fillRect(x0, 0, w, s);
    for (let k = 0; k < 14; k++) {
      g.strokeStyle = `rgba(70,45,22,${0.08 + r() * 0.16})`; g.lineWidth = 0.6 + r() * 1.4;
      let x = x0 + r() * w; g.beginPath(); g.moveTo(x, 0);
      for (let y = 0; y <= s; y += s / 16) { x += (r() - 0.5) * 2.2; g.lineTo(Math.min(x0 + w - 2, Math.max(x0 + 2, x)), y); }
      g.stroke();
    }
    // knots
    for (let k = 0; k < 2; k++) if (r() < 0.6) {
      const kx = x0 + w * (0.25 + r() * 0.5), ky = r() * s;
      g.fillStyle = 'rgba(60,35,15,.45)'; g.beginPath(); g.ellipse(kx, ky, 2 + r() * 3, 5 + r() * 6, 0, 0, 7); g.fill();
    }
    g.fillStyle = 'rgba(35,20,8,.75)'; g.fillRect(x0, 0, 2.5, s);
    g.fillStyle = 'rgba(255,240,215,.18)'; g.fillRect(x0 + 2.5, 0, 1.5, s);
    for (const ny of [s * 0.12, s * 0.88]) { g.fillStyle = 'rgba(40,30,25,.8)'; g.fillRect(x0 + w * 0.3, ny, 3, 3); g.fillRect(x0 + w * 0.7, ny, 3, 3); }
  }
  grain(g, s, 0.06, r);
};

/** 4 fabric bands stacked vertically (v 0..1 => bands 3..0): red/cream, indigo, saffron, canvas */
export const cloth: Painter = (g, s, r) => {
  const bh = s / 4;
  const bands: [string, string, number][] = [['#b8322a', '#efe2c4', 10], ['#283f86', '#e9e4d6', 6], ['#e09a24', '#8e3b1f', 8], ['#e6dcc4', '#c9b48e', 14]];
  bands.forEach(([a, b, n], i) => {
    const y0 = i * bh; g.fillStyle = a; g.fillRect(0, y0, s, bh);
    const sw = s / n;
    for (let k = 0; k < n; k++) {
      if (i === 3) { g.fillStyle = 'rgba(160,130,90,.25)'; g.fillRect(k * sw, y0, 2, bh); continue; }
      g.fillStyle = b; g.fillRect(k * sw + sw * 0.55, y0, sw * (i === 1 ? 0.12 : 0.4), bh);
      if (i === 2) { g.fillStyle = '#f2d27a'; g.fillRect(k * sw + sw * 0.2, y0, sw * 0.08, bh); }
    }
    // weave + dirt toward the front edge
    for (let y = y0; y < y0 + bh; y += 2) { g.fillStyle = `rgba(0,0,0,${0.03 + r() * 0.03})`; g.fillRect(0, y, s, 1); }
    const gr = g.createLinearGradient(0, y0, 0, y0 + bh); gr.addColorStop(0, 'rgba(60,40,20,.25)'); gr.addColorStop(0.3, 'rgba(60,40,20,0)'); gr.addColorStop(1, 'rgba(60,40,20,.12)');
    g.fillStyle = gr; g.fillRect(0, y0, s, bh);
  });
  grain(g, s, 0.05, r);
};

/** palm trunk: leaf-base scars in rings, tiles vertically */
export const bark: Painter = (g, s, r) => {
  g.fillStyle = '#a08667'; g.fillRect(0, 0, s, s);
  // overlapping leaf-base scales in a diamond lattice
  const rows = 8, rh = s / rows, cols = 5, cw = s / cols;
  for (let i = -1; i <= rows; i++) for (let k = -1; k <= cols; k++) {
    const x = k * cw + (i % 2 ? cw / 2 : 0), y = i * rh;
    const gr = g.createLinearGradient(0, y, 0, y + rh); gr.addColorStop(0, '#7a644c'); gr.addColorStop(0.55, '#b29a78'); gr.addColorStop(1, '#8a7258');
    g.fillStyle = gr; g.beginPath(); g.moveTo(x, y); g.lineTo(x + cw / 2, y + rh * 0.55); g.lineTo(x, y + rh * 1.1); g.lineTo(x - cw / 2, y + rh * 0.55); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(60,45,30,.5)'; g.lineWidth = 1.5; g.stroke();
  }
  for (let i = 0; i < s * 3; i++) { g.strokeStyle = `rgba(${r() < 0.5 ? 60 : 200},${r() < 0.5 ? 45 : 175},30,.14)`; const x = r() * s, y = r() * s; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 4, y + 3 + r() * 6); g.stroke(); }
};

/** RGBA atlas: left half palm frond (base at bottom), right half dry twiggy bush */
export function foliage(g: G, s: number, r: () => number) {
  g.clearRect(0, 0, s, s);
  const hw = s / 2;
  // frond: rib from bottom-center of the left half to the top
  const cx = hw / 2;
  for (let i = 0; i < 46; i++) {
    const t = 0.06 + (i / 46) * 0.92, y = s * (1 - t), len = hw * 0.47 * Math.sin(Math.PI * Math.min(1, t * 1.15)) * (0.85 + r() * 0.2);
    for (const side of [-1, 1]) {
      const dry = r() < 0.12, hue = dry ? [150, 120, 60] : [70 + r() * 40, 110 + r() * 40, 40 + r() * 20];
      const gr = g.createLinearGradient(cx, y, cx + side * len, y - len * 0.5);
      gr.addColorStop(0, `rgb(${hue[0] * 0.7},${hue[1] * 0.7},${hue[2] * 0.7})`); gr.addColorStop(1, `rgb(${hue[0] + 50},${hue[1] + 30},${hue[2]})`);
      g.fillStyle = gr; g.beginPath();
      const ex = cx + side * len, ey = y - len * (0.25 + r() * 0.3), wd = 2.2 + t * 2.5;
      g.moveTo(cx, y - wd); g.quadraticCurveTo((cx + ex) / 2, (y + ey) / 2 - wd * 1.6, ex, ey); g.quadraticCurveTo((cx + ex) / 2, (y + ey) / 2 + wd, cx, y + wd); g.fill();
    }
  }
  g.strokeStyle = '#6c6a2e'; g.lineWidth = 4; g.beginPath(); g.moveTo(cx, s); g.lineTo(cx, s * 0.02); g.stroke();
  // bush: recursive twigs
  const twig = (x: number, y: number, a: number, l: number, w: number, d: number) => {
    const x2 = x + Math.cos(a) * l, y2 = y - Math.sin(a) * l;
    g.strokeStyle = d > 2 ? '#9a8262' : '#bba584'; g.lineWidth = w; g.beginPath(); g.moveTo(x, y); g.lineTo(x2, y2); g.stroke();
    if (d <= 0) { g.fillStyle = r() < 0.5 ? 'rgba(196,178,110,.95)' : 'rgba(160,150,90,.95)'; g.beginPath(); g.ellipse(x2, y2, 4, 2.4, a, 0, 7); g.fill(); return; }
    const n = 2 + (r() < 0.4 ? 1 : 0);
    for (let k = 0; k < n; k++) twig(x2, y2, a + (r() - 0.5) * 1.3, l * (0.62 + r() * 0.2), w * 0.7, d - 1);
  };
  for (let k = 0; k < 7; k++) twig(hw + hw / 2 + (r() - 0.5) * 20, s - 2, Math.PI / 2 + (r() - 0.5) * 1.6, s * 0.2, 4, 5);
}

/** RGBA decal atlas, 4 columns: water streak (from top), rising damp (from bottom), soot smudge, fresh plaster patch */
export function decals(g: G, s: number, r: () => number) {
  g.clearRect(0, 0, s, s);
  const cw = s / 4;
  // 0 streaks
  for (let i = 0; i < 14; i++) {
    const x = cw * (0.2 + r() * 0.6), w = 3 + r() * 10, l = s * (0.35 + r() * 0.6);
    const gr = g.createLinearGradient(0, 0, 0, l); gr.addColorStop(0, 'rgba(70,45,25,.5)'); gr.addColorStop(1, 'rgba(70,45,25,0)');
    g.fillStyle = gr; g.beginPath(); g.moveTo(x - w, 0); g.quadraticCurveTo(x - w * 0.3, l * 0.6, x, l); g.quadraticCurveTo(x + w * 0.3, l * 0.6, x + w, 0); g.fill();
  }
  // 1 damp / splash from the bottom
  {
    const x0 = cw; const gr = g.createLinearGradient(0, s, 0, s * 0.35); gr.addColorStop(0, 'rgba(90,60,35,.55)'); gr.addColorStop(1, 'rgba(90,60,35,0)');
    g.fillStyle = gr; g.beginPath(); g.moveTo(x0 + 4, s);
    for (let x = 4; x <= cw - 4; x += 8) g.lineTo(x0 + x, s * (0.35 + r() * 0.3));
    g.lineTo(x0 + cw - 4, s); g.fill();
  }
  // 2 soot smudge
  for (let i = 0; i < 18; i++) {
    const x = cw * 2 + cw * (0.3 + r() * 0.4), y = s * (0.3 + r() * 0.4), rad = 10 + r() * 30;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad); gr.addColorStop(0, 'rgba(50,35,25,.18)'); gr.addColorStop(1, 'rgba(50,35,25,0)');
    g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // 3 exposed mud bricks where the render fell off
  {
    const px = cw * 3.5, py = s * 0.5, pw = cw * 0.4, ph = s * 0.36;
    g.save(); g.beginPath();
    for (let k = 0; k <= 22; k++) { const t = (k / 22) * Math.PI * 2, rr = 0.72 + r() * 0.28; g.lineTo(px + Math.cos(t) * pw * rr, py + Math.sin(t) * ph * rr); }
    g.closePath(); g.fillStyle = 'rgba(120,85,50,1)'; g.fill(); g.clip();
    const bh = s / 16, bw = cw / 2.2;
    for (let y = py - ph, row = 0; y < py + ph; y += bh, row++) for (let x = px - pw - (row % 2) * bw / 2; x < px + pw; x += bw) {
      g.fillStyle = `rgb(${175 + r() * 30},${128 + r() * 25},${88 + r() * 20})`; g.fillRect(x + 2, y + 2, bw - 4, bh - 4);
    }
    g.restore();
    g.strokeStyle = 'rgba(255,240,215,.9)'; g.lineWidth = 3; g.stroke();
  }
}
