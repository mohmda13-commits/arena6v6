// Procedural canvas textures (no downloaded assets -> tiny bundle).
import * as THREE from 'three';

function canvas(size = 256): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas'); c.width = c.height = size;
  return [c, c.getContext('2d')!];
}
function noise(g: CanvasRenderingContext2D, s: number, amt: number, n = 6000) {
  for (let i = 0; i < n; i++) {
    const v = Math.random() < 0.5 ? 0 : 255;
    g.fillStyle = `rgba(${v},${v},${v},${Math.random() * amt})`;
    g.fillRect(Math.random() * s, Math.random() * s, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
}
function tex(c: HTMLCanvasElement, aniso = 4) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso;
  return t;
}

export function makeTextures() {
  const S = 256;
  // concrete wall with panels
  let [c, g] = canvas(S);
  g.fillStyle = '#9a9a94'; g.fillRect(0, 0, S, S); noise(g, S, 0.12, 9000);
  for (let i = 0; i < 6; i++) { g.fillStyle = `rgba(60,55,50,${0.05 + Math.random() * 0.06})`; g.beginPath(); g.ellipse(Math.random() * S, Math.random() * S, 30 + Math.random() * 50, 15 + Math.random() * 30, 0, 0, 7); g.fill(); }
  g.strokeStyle = 'rgba(40,40,40,.35)'; g.lineWidth = 2; g.strokeRect(1, 1, S - 2, S - 2);
  g.fillStyle = 'rgba(30,30,30,.25)'; for (const [x, y] of [[20, 20], [S - 20, 20], [20, S - 20], [S - 20, S - 20]]) { g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill(); }
  const concrete = tex(c);
  // corrugated container metal (white, tinted by vertex color)
  [c, g] = canvas(S);
  for (let x = 0; x < S; x++) { const v = 200 + Math.sin((x / S) * Math.PI * 2 * 10) * 40; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(x, 0, 1, S); }
  noise(g, S, 0.1, 4000);
  g.fillStyle = 'rgba(90,50,20,.18)'; for (let i = 0; i < 30; i++) g.fillRect(Math.random() * S, Math.random() * S, 2 + Math.random() * 6, 6 + Math.random() * 30);
  g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(0, 0, S, 6); g.fillRect(0, S - 6, S, 6);
  const metal = tex(c);
  // wooden crate
  [c, g] = canvas(S);
  g.fillStyle = '#a7773f'; g.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 32) { g.fillStyle = `rgba(${80 + Math.random() * 40},45,15,.25)`; g.fillRect(0, y, S, 31); g.fillStyle = 'rgba(40,20,5,.6)'; g.fillRect(0, y + 30, S, 2); }
  noise(g, S, 0.12, 5000);
  g.strokeStyle = '#5d3c19'; g.lineWidth = 22; g.strokeRect(11, 11, S - 22, S - 22);
  g.beginPath(); g.moveTo(16, 16); g.lineTo(S - 16, S - 16); g.stroke();
  const crate = tex(c);
  // asphalt ground
  [c, g] = canvas(512);
  g.fillStyle = '#55575a'; g.fillRect(0, 0, 512, 512); noise(g, 512, 0.18, 40000);
  for (let i = 0; i < 14; i++) { g.fillStyle = `rgba(30,30,30,${Math.random() * 0.12})`; g.beginPath(); g.ellipse(Math.random() * 512, Math.random() * 512, 40 + Math.random() * 80, 20 + Math.random() * 50, Math.random() * 3, 0, 7); g.fill(); }
  g.strokeStyle = 'rgba(20,20,20,.35)'; g.lineWidth = 1.5;
  for (let i = 0; i < 6; i++) { g.beginPath(); let x = Math.random() * 512, y = Math.random() * 512; g.moveTo(x, y); for (let k = 0; k < 8; k++) { x += (Math.random() - 0.5) * 40; y += (Math.random() - 0.5) * 40; g.lineTo(x, y); } g.stroke(); }
  const ground = tex(c, 8);
  // hazard barrier
  [c, g] = canvas(S);
  g.fillStyle = '#c9c6bd'; g.fillRect(0, 0, S, S); noise(g, S, 0.1, 6000);
  for (let x = -S; x < S * 2; x += 48) { g.fillStyle = '#e8b417'; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 24, 0); g.lineTo(x + 24 - 60, 60); g.lineTo(x - 60, 60); g.fill(); }
  g.fillStyle = '#222'; g.fillRect(0, 60, S, 4);
  const barrier = tex(c);
  return { concrete, metal, crate, ground, barrier };
}

export function glowSprite(color = '#ffd27a') {
  const [c, g] = canvas(64);
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, '#fff'); gr.addColorStop(0.25, color); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
