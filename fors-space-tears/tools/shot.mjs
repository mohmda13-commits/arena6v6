// Generic still grabber for look-dev pages.
//   node tools/shot.mjs --url "/test/foo.html?x=1" --out out/stills/foo.png [--w 1080 --h 1920] [--t 1.5,2.0] [--timeout 600]
// The page must expose a <canvas id="c"> (preserveDrawingBuffer:true) and either
//   window.renderAt = async (t) => {...}   (called for every --t value), or set window.__done = true when finished.
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from './serve.mjs';
import { launch, closeAll } from './browser.mjs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const url = arg('url'); const out = arg('out', 'out/stills/shot.png');
const W = Number(arg('w', 1080)), H = Number(arg('h', 1920));
const times = arg('t') ? arg('t').split(',').map(Number) : null;
const timeout = Number(arg('timeout', 900)) * 1000;
const { server, port } = await startServer(0);
const { browser, page } = await launch({ width: W, height: H, software: arg('gl', 'llvmpipe'), verbose: !!arg('verbose') });
const t0 = Date.now();
try {
  await page.goto(`http://127.0.0.1:${port}${url}`, { timeout });
  await page.waitForFunction(() => window.__done || window.renderAt, null, { timeout });
  const grab = async (file) => {
    const b64 = await page.evaluate(() => document.getElementById('c').toDataURL('image/png').split(',')[1]);
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.from(b64, 'base64'));
    console.log('wrote', file, ((Date.now() - t0) / 1000).toFixed(1) + 's');
  };
  if (times) {
    for (const t of times) {
      await page.evaluate((tt) => window.renderAt(tt), t);
      await grab(times.length > 1 ? out.replace(/\.png$/, `_${t.toFixed(2)}.png`) : out);
    }
  } else {
    await page.waitForFunction(() => window.__done, null, { timeout });
    await grab(out);
  }
  const info = await page.evaluate(() => window.__info || null); if (info) console.log('info', JSON.stringify(info));
} catch (e) { console.error('shot failed:', String(e).slice(0, 2000)); process.exitCode = 1; }
await closeAll(browser); server.close();
