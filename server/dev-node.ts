// Node.js game server for local development and automated tests (same Game logic as the Durable Object).
// Serves /ws (game socket) and /mm (matchmaking). The client dev server (vite) proxies both.
import http from 'node:http';
import { WebSocketServer } from 'ws';
import { Rooms } from './node-rooms';

const port = Number(process.env.PORT || 8787);
const rooms = new Rooms();
const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://x');
  if (url.pathname === '/mm') return rooms.mm(res);
  if (url.pathname === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, rooms: rooms.rooms.size, players: rooms.players() })); return; }
  res.writeHead(404); res.end();
});
const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024, perMessageDeflate: false });
server.on('upgrade', (req, socket, head) => {
  if (new URL(req.url || '/', 'http://x').pathname !== '/ws') { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => rooms.socket(ws, req));
});
setInterval(() => rooms.sweep(), 30000).unref();
server.listen(port, () => console.log(`dev server http://localhost:${port} (ws /ws, /mm)${process.env.ARENA_TEST === '1' ? ' [TEST MODE]' : ''}`));
