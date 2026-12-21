// Launch headed Chromium on Mesa llvmpipe (software OpenGL) inside a private Xvfb display.
// llvmpipe is ~2x faster than Chromium's built-in SwiftShader for our fragment-heavy shaders.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const require = createRequire('/opt/node-tools/node_modules/');
const { chromium } = require('playwright');

let xvfb = null;
async function ensureDisplay() {
  if (process.env.DISPLAY) return;
  await new Promise((resolve, reject) => {
    xvfb = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1400x2100x24', '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
    let buf = '';
    xvfb.stdio[3].on('data', (d) => { buf += d; if (buf.includes('\n')) { process.env.DISPLAY = ':' + buf.trim(); resolve(); } });
    xvfb.on('error', reject);
    xvfb.on('exit', (c) => reject(new Error('Xvfb exited ' + c)));
  });
  process.on('exit', () => { try { xvfb.kill(); } catch {} });
}

export async function launch({ width = 1080, height = 1920, software = 'llvmpipe', verbose = false } = {}) {
  let args;
  if (software === 'llvmpipe') {
    await ensureDisplay();
    args = ['--use-gl=angle', '--use-angle=gl', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit', '--no-sandbox',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
      '--js-flags=--max-old-space-size=8192', `--window-size=${width + 40},${height + 140}`, '--force-device-scale-factor=1'];
  } else {
    args = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox', '--js-flags=--max-old-space-size=8192'];
  }
  const browser = await chromium.launch({ headless: software !== 'llvmpipe', args });
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.error('[pageerror]', e.message));
  page.on('console', (m) => {
    const t = m.text();
    if (/GPU stall due to ReadPixels|GL_CLOSE_PATH_NV/.test(t)) return;
    if (verbose || m.type() === 'error' || m.type() === 'warning' || t.startsWith('[fors]')) console.log(`[page:${m.type()}]`, t);
  });
  return { browser, page };
}

export function closeAll(browser) {
  return browser.close().finally(() => { try { xvfb && xvfb.kill(); } catch {} });
}
