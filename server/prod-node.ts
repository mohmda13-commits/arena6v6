// Production Node.js server: serves the built game (public/) AND the realtime game server (WebSocket /ws) on ONE port.
// Runs on any Node 18+ host (Render, Railway, Koyeb, Fly, VPS, Docker, cPanel "Node.js App"). Bundled to server.cjs.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { WebSocketServer, WebSocket } from 'ws';
import { Game } from './src/game';
import { MAP_IDS } from '../shared/maps';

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

const rooms = new Map<string, Game>();
const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://x');
  if (url.pathname === '/health') {
    let players = 0; for (const g of rooms.values()) players += g.humans().length;
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size, players, uptime: Math.round(process.uptime()) }));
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

// ---- realtime: one Game per room (same authoritative code as the Cloudflare Durable Object) ----
const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024, perMessageDeflate: false });
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '/', 'http://x');
  if (url.pathname !== '/ws') { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => onSocket(ws, url.searchParams));
});
function onSocket(ws: WebSocket, q: URLSearchParams) {
  const room = (q.get('room') || 'main').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'main';
  let g = rooms.get(room);
  if (!g) {
    if (rooms.size >= MAX_ROOMS) { ws.close(1013, 'server full'); return; }
    const m = q.get('map') || '';
    g = new Game(room, { map: MAP_IDS.includes(m) ? m : 'industrial', rotate: room === 'main', passiveBots: process.env.ARENA_TEST === '1' && q.get('test') === 'passive' });
    rooms.set(room, g);
  }
  const game = g;
  const conn = { send: (s: string) => { if (ws.readyState === 1) ws.send(s); }, close: () => ws.close() };
  const onMsg = game.connect(conn);
  (ws as any).alive = true;
  ws.on('pong', () => ((ws as any).alive = true));
  ws.on('message', (d, isBinary) => { if (!isBinary) try { onMsg(d.toString()); } catch (e) { console.warn('bad message', e); } });
  ws.on('close', () => game.disconnect(conn));
  ws.on('error', () => game.disconnect(conn));
}
// drop dead sockets (phones that lost signal) and remove empty rooms
setInterval(() => {
  for (const ws of wss.clients) { if (!(ws as any).alive) { ws.terminate(); continue; } (ws as any).alive = false; try { ws.ping(); } catch { /* */ } }
  for (const [id, g] of rooms) if (!g.humans().length) { g.stop(); rooms.delete(id); }
}, 30000);

server.listen(PORT, HOST, () => console.log(`ARENA 6v6 online server: http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}  (game socket /ws, health /health)`));
const shutdown = () => { console.log('shutting down'); for (const g of rooms.values()) g.stop(); wss.close(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000); };
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
