// Screenshot helper for map authors: node tests/shot-map.cjs <map> <outdir> [port]
// Requires a running vite dev server (npx vite --port <port>). Takes 5 views (2 overview + 3 ground level).
const { chromium } = require(require('child_process').execSync('npm root -g').toString().trim() + '/playwright');
const [map, out = '.', port = '5173', views] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } }); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  await p.goto(`http://127.0.0.1:${port}/preview.html?map=${map}`); await p.waitForFunction(() => window.__ready, null, { timeout: 90000 });
  const cams = views ? JSON.parse(views) : [[0, 45, 45, 0, -0.85], [40, 30, 0, 1.57, -0.6], [0, 1.6, 26, 0, -0.02], [-20, 1.6, -5, -2.2, 0], [12, 1.6, 8, 2.6, 0.05]];
  for (let i = 0; i < cams.length; i++) {
    await p.evaluate((c) => window.__preview.setCam(...c), cams[i]); await p.waitForTimeout(1500);
    await p.screenshot({ path: `${out}/${map}-${i}.png` });
  }
  console.log(await p.textContent('#i'), 'errors:', errs);
  await b.close();
})();
