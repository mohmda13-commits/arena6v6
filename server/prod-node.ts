// Production Node.js server: serves the built game (public/) AND the realtime game server (WebSocket /ws) on ONE port.
// Runs on any Node 18+ host (Render, Railway, Koyeb, Fly, VPS, Docker, cPanel "Node.js App"). Bundled to server.cjs.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { WebSocketServer } from 'ws';
import { Rooms } from './node-rooms';

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const MAX_ROOMS = Number(process.env.MAX_ROOMS || 100);
const PUBLIC = path.resolve(process.env.PUBLIC_DIR || path.join(__dirname, 'public'));

// ---- static files: loaded once into memory (the whole client is ~1 MB) with gzip variants ----
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8' };
interface File { body: Buffer; gz: Buffer | null; type: string; immutable: boolean }
const files = new Map<string, File>();
function load(dir: string, base = '') {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name), rel = base + '/' + e.name;
    if (e.isDirectory()) { load(full, rel); continue; }
    const body = fs.readFileSync(full), ext = path.extname(e.name).toLowerCase(), type = MIME[ext] || 'application/octet-stream';
    const gz = /text|javascript|json|svg/.test(type) && body.length > 1024 ? zlib.gzipSync(body, { level: 9 }) : null;
    files.set(rel, { body, gz, type, immutable: rel.startsWith('/assets/') });
  }
}
if (!fs.existsSync(path.join(PUBLIC, 'index.html'))) { console.error('public/index.html not found in ' + PUBLIC); process.exit(1); }
load(PUBLIC);

const rooms = new Rooms(MAX_ROOMS);
const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://x');
  if (url.pathname === '/mm') return rooms.mm(res);
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.rooms.size, players: rooms.players(), uptime: Math.round(process.uptime()) }));
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
  let p = decodeURIComponent(url.pathname);
  if (p.endsWith('/')) p += 'index.html';
  const f = files.get(p) ?? files.get('/index.html')!; // SPA fallback (?room= invite links etc.)
  const gzip = !!f.gz && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
  res.writeHead(200, {
    'content-type': f.type, 'content-length': (gzip ? f.gz! : f.body).length, vary: 'accept-encoding',
    'cache-control': f.immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    'x-content-type-options': 'nosniff', ...(gzip ? { 'content-encoding': 'gzip' } : {}),
  });
  res.end(req.method === 'HEAD' ? undefined : gzip ? f.gz : f.body);
});

// ---- realtime: one isolated Game per room (same authoritative code as the Cloudflare Durable Object) ----
const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024, perMessageDeflate: false });
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '/', 'http://x');
  if (url.pathname !== '/ws') { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => rooms.socket(ws, req));
});
// drop dead sockets (phones that lost signal) and remove idle rooms
setInterval(() => {
  for (const ws of wss.clients) { const w = ws as unknown as { alive: boolean }; if (!w.alive) { ws.terminate(); continue; } w.alive = false; try { ws.ping(); } catch { /* */ } }
  rooms.sweep();
}, 30000);

server.listen(PORT, HOST, () => console.log(`ARENA — LAST SURVIVOR server: http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}  (game socket /ws, health /health)`));
const shutdown = () => { console.log('shutting down'); rooms.stopAll(); wss.close(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000); };
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
