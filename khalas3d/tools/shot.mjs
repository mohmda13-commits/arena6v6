// node tools/shot.mjs out-prefix '[[expr,name],...]' [w h]  - opens the page and screenshots after each expression
import { createRequire } from 'module'; import http from 'http'; import fs from 'fs'; import path from 'path';
const { chromium } = createRequire(import.meta.url)('playwright'); const root = path.resolve(import.meta.dirname, '..');
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.bin': 'application/octet-stream' };
const srv = http.createServer((q, s) => { const f = path.join(root, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html')); if (!f.startsWith(root) || !fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(0);
const [, , out, list, w = 1180, h = 820, query = ''] = process.argv;
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await b.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1, hasTouch: !process.env.MOUSE, isMobile: !process.env.MOUSE, locale: 'ar-SA' }), p = await ctx.newPage();
p.on('console', m => { const t = m.text(); if (!/GPU stall|GL Driver/.test(t)) console.log('[page]', t.slice(0, 1500)); }); p.on('pageerror', e => console.log('[error]', e.stack || e));
await p.goto(`http://localhost:${srv.address().port}/${query}`); await p.waitForFunction('window.ready', null, { timeout: 90000 }); console.log('ready ms', await p.evaluate('window.ready'));
for (const [e, n] of JSON.parse(list)) { const t = Date.now(); try { const v = await p.evaluate(e); console.log(n, JSON.stringify(v), Date.now() - t + 'ms'); if (n) await p.screenshot({ path: `${out}${n}.jpg`, quality: 88, type: 'jpeg' }); } catch (x) { console.log(n, 'FAILED', x.message.slice(0, 600)); } }
await b.close(); srv.close();
