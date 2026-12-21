// Minimal static file server for the offline renderer.
// Serves the project root, and accepts POSTed frames / baked caches from the page.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream',
  '.hdr': 'application/octet-stream', '.exr': 'application/octet-stream', '.ktx2': 'image/ktx2', '.wasm': 'application/wasm',
  '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.glsl': 'text/plain; charset=utf-8', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8',
};

export function startServer(port = 0) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let rel = decodeURIComponent(url.pathname);
    if (req.method === 'POST' || req.method === 'PUT') {
      // POST /__write/<relative path under out/>  -> writes the request body
      if (!rel.startsWith('/__write/')) { res.writeHead(404); res.end(); return; }
      const target = path.resolve(ROOT, 'out', rel.slice('/__write/'.length));
      if (!target.startsWith(path.resolve(ROOT, 'out'))) { res.writeHead(403); res.end(); return; }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const tmp = target + '.part';
      const ws = fs.createWriteStream(tmp);
      req.pipe(ws);
      ws.on('finish', () => { fs.renameSync(tmp, target); res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }); res.end('ok'); });
      ws.on('error', (e) => { res.writeHead(500); res.end(String(e)); });
      return;
    }
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(ROOT, '.' + rel);
    if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404); res.end('not found: ' + rel); return; }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Content-Length': st.size, 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*',
      });
      fs.createReadStream(file).pipe(res);
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { port } = await startServer(Number(process.argv[2] || 8080));
  console.log(`serving ${ROOT} on http://127.0.0.1:${port}`);
}
