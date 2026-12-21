// Offline deterministic renderer: headless Chromium draws frame f (fixed 60 fps timestep),
// the composited page (WebGL + DOM captions) is captured losslessly and streamed to FFmpeg.
//   node tools/render.mjs --stills 0.5,3.0 --dir out/stills
//   node tools/render.mjs --from 0 --to 1464 --out out/parts/p0.mkv
import { createRequire } from 'node:module';
import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from './serve.mjs';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require(execSync('npm root -g').toString().trim() + '/playwright')); }

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, arr) => {
  if (v.startsWith('--')) a.push([v.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]);
  return a;
}, []));
const FPS = 60, W = 1080, H = 1920;
const scale = Number(args.scale || 1);

const { srv, port } = await startServer(0);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-watchdog', '--disable-background-timer-throttling', '--font-render-hinting=none'] });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
page.setDefaultTimeout(0);
page.on('console', (m) => { const t = m.text(); if (!/GPU stall|GL Driver|Automatic fallback/.test(t)) console.log('[page]', t); });
page.on('pageerror', (e) => console.error('[pageerror]', e.message));
await page.goto(`http://127.0.0.1:${port}/src/index.html${args.q ? '?' + args.q : ''}`);
await page.waitForFunction(() => window.__engineReady === true || window.__engineError, null, { timeout: 0 });
const err = await page.evaluate(() => window.__engineError);
if (err) { console.error('engine error', err); process.exit(1); }
if (args.vars) await page.evaluate((v) => Object.assign(window, JSON.parse(v)), args.vars);

async function grab(f) {
  await page.evaluate((x) => window.renderFrame(x), f);
  return page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: W, height: H }, animations: 'disabled', caret: 'hide' });
}

const t0 = Date.now();
if (args.stills) {
  const dir = args.dir || 'out/stills';
  fs.mkdirSync(dir, { recursive: true });
  for (const t of String(args.stills).split(',').map(Number)) {
    const ts = Date.now();
    const png = await grab(Math.round(t * FPS));
    const file = path.join(dir, `st_${t.toFixed(2).padStart(5, '0')}.png`);
    if (scale !== 1) execSync(`ffmpeg -v error -y -i - -vf scale=${Math.round(W * scale)}:-2 ${file}`, { input: png });
    else fs.writeFileSync(file, png);
    console.log(`still t=${t} -> ${file} (${((Date.now() - ts) / 1000).toFixed(2)}s)`);
  }
} else {
  const from = Number(args.from || 0), to = Number(args.to || 60);
  const out = args.out || 'out/part.mkv';
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const vf = scale !== 1 ? ['-vf', `scale=${Math.round(W * scale)}:-2`] : [];
  const enc = out.endsWith('.mkv') ? ['-c:v', 'ffv1', '-level', '3', '-pix_fmt', 'rgb24'] : ['-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p'];
  const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'png', '-r', String(FPS), '-i', '-', ...vf, ...enc, '-r', String(FPS), out], { stdio: ['pipe', 'inherit', 'inherit'] });
  for (let f = from; f < to; f++) {
    const buf = await grab(f);
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
    const done = f - from + 1, el = (Date.now() - t0) / 1000;
    if (done % 30 === 0 || done === 1) console.log(`frame ${f} ${done}/${to - from} ${(el / done).toFixed(2)}s/f eta ${((el / done) * (to - from - done) / 60).toFixed(1)} min`);
  }
  ff.stdin.end(); await new Promise((r) => ff.on('close', r));
  console.log('wrote', out);
}
console.log(`total ${((Date.now() - t0) / 1000).toFixed(1)}s`);
await browser.close(); srv.close();
