// Node.js fallback server (same Game logic) for local dev/testing without wrangler.
import { WebSocketServer } from 'ws';
import { Game } from './src/game';
const port = Number(process.env.PORT || 8787);
const rooms = new Map<string, Game>();
const wss = new WebSocketServer({ port, path: '/ws' });
wss.on('connection', (ws, req) => {
  const q = new URL(req.url || '/', 'http://x').searchParams;
  const room = q.get('room') || 'main';
  let g = rooms.get(room); if (!g) rooms.set(room, (g = new Game(room, { map: q.get('map') || 'industrial', rotate: room === 'main', passiveBots: process.env.ARENA_TEST === '1' && q.get('test') === 'passive' })));
  const conn = { send: (s: string) => ws.readyState === 1 && ws.send(s), close: () => ws.close() };
  const on = g.connect(conn);
  ws.on('message', (d) => on(d.toString()));
  ws.on('close', () => g!.disconnect(conn));
});
console.log('dev server ws://localhost:' + port + '/ws');
