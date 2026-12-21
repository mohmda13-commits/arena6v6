// Offline frame-by-frame renderer: drives the Three.js page in headless Chromium,
// renders each frame deterministically (fixed timestep), streams raw RGBA to FFmpeg.
//
//   node tools/render.mjs --from 0 --to 1662 --out out/parts/all.mkv
//   node tools/render.mjs --stills 1.0,4.2,9.5 --dir out/stills [--scale 0.5]
//   node tools/render.mjs --from 900 --to 960 --out out/test.mp4 --scale 0.5
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require(execSync('npm root -g').toString().trim() + '/playwright')); }
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from './serve.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, arr) => {
  if (v.startsWith('--')) a.push([v.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]);
  return a;
}, []));

const FPS = 60;
const scale = Number(args.scale || 1);
const W = Math.round(1080 * scale), H = Math.round(1920 * scale);

const { srv, port } = await startServer(0);
const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
    '--disable-gpu-watchdog', '--disable-background-timer-throttling', '--js-flags=--max-old-space-size=8192']
});
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.setDefaultTimeout(0);
page.on('console', (m) => { const t = m.text(); if (!/GPU stall|GL Driver/.test(t)) console.log('[page]', t); });
page.on('pageerror', (e) => console.error('[pageerror]', e.message));
await page.goto(`http://127.0.0.1:${port}/src/index.html`);
await page.waitForFunction(() => window.__engineReady === true || window.__engineError, null, { timeout: 0 });
const err = await page.evaluate(() => window.__engineError);
if (err) { console.error('engine error', err); process.exit(1); }
if (args.lab) await page.evaluate((l) => { window.__lab = l; }, args.lab);
if (args.labvars) await page.evaluate((v) => Object.assign(window, JSON.parse(v)), args.labvars);
await page.evaluate(([w, h, q]) => window.engineInit(w, h, q), [W, H, args.quality || 'final']);
if (args.rig) await page.evaluate((r) => { window.__rigOverride = JSON.parse(r); }, args.rig);
if (args.post) await page.evaluate((r) => { window.__postOverride = JSON.parse(r); }, args.post);

async function grab(frame) {
  const b64 = await page.evaluate((f) => window.renderFrame(f), frame);
  return Buffer.from(b64, 'base64');
}

function ffmpegPng(file) {
  return spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-i', '-', '-frames:v', '1', file], { stdio: ['pipe', 'inherit', 'inherit'] });
}

const t0 = Date.now();
if (args.stills) {
  const dir = args.dir || 'out/stills';
  fs.mkdirSync(dir, { recursive: true });
  const times = String(args.stills).split(',').map(Number);
  for (const t of times) {
    const f = Math.round(t * FPS);
    const ts = Date.now();
    const buf = await grab(f);
    const file = path.join(dir, `still_${t.toFixed(2).padStart(6, '0')}.png`);
    const p = ffmpegPng(file); p.stdin.end(buf);
    await new Promise((r) => p.on('close', r));
    console.log(`still t=${t} f=${f} -> ${file} (${((Date.now() - ts) / 1000).toFixed(1)}s)`);
  }
} else {
  const from = Number(args.from || 0), to = Number(args.to || 60);
  const out = args.out || 'out/part.mkv';
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const enc = out.endsWith('.mkv')
    ? ['-c:v', 'ffv1', '-level', '3', '-pix_fmt', 'rgb24']
    : ['-c:v', 'libx264', '-preset', 'slow', '-crf', '14', '-pix_fmt', 'yuv420p'];
  const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-', ...enc, out], { stdio: ['pipe', 'inherit', 'inherit'] });
  for (let f = from; f < to; f++) {
    const ts = Date.now();
    const buf = await grab(f);
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
    const el = (Date.now() - t0) / 1000, done = f - from + 1;
    if (done % 10 === 0 || done === 1) console.log(`frame ${f} (${((Date.now() - ts) / 1000).toFixed(2)}s) ${done}/${to - from} eta ${((el / done) * (to - from - done) / 60).toFixed(1)} min`);
  }
  ff.stdin.end();
  await new Promise((r) => ff.on('close', r));
  console.log('wrote', out);
}
console.log(`total ${((Date.now() - t0) / 1000).toFixed(1)}s`);
await browser.close();
srv.close();
