// Room registry + matchmaking for the Node.js servers (dev-node / prod-node). Mirrors the Cloudflare worker:
// one isolated Game per room, public rooms pub-1..pub-N, /mm picks the room to join.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { WebSocket } from 'ws';
import { Game } from './src/game';
import { chooseRoom, sanitizeRoom } from './src/worker';
import { TDM } from '../shared/tdm';

const TEST = process.env.ARENA_TEST === '1';
export class Rooms {
  rooms = new Map<string, Game>();
  constructor(private max = 200) {}
  get(room: string, q?: URLSearchParams): Game | null {
    let g = this.rooms.get(room);
    if (!g) {
      if (this.rooms.size >= this.max) return null;
      // timeScale is honoured on ARENA_TEST=1 servers only (never in production)
      const ts = TEST ? Number(q?.get('ts') || 1) : 1;
      // bots fill the teams in production; test servers start without them unless asked (?bots=1)
      const bots = TEST ? q?.get('bots') === '1' : true;
      g = new Game(room, { pub: room.startsWith('pub-'), test: TEST, timeScale: ts > 0 && ts <= 50 ? ts : 1, bots });
      this.rooms.set(room, g);
    }
    return g;
  }
  /** GET /mm */
  mm(res: ServerResponse) {
    const list = Array.from({ length: TDM.PUBLIC_ROOMS }, (_, i) => 'pub-' + (i + 1)).map((room) => ({ room, st: this.get(room)?.status() ?? null }));
    const room = chooseRoom(list);
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ room, busy: !room, rooms: list.map((r) => [r.room, r.st?.s ?? '?', r.st?.n ?? 0]) }));
  }
  socket(ws: WebSocket, req: IncomingMessage) {
    const q = new URL(req.url || '/', 'http://x').searchParams;
    const room = sanitizeRoom(q.get('room'));
    const game = room ? this.get(room, q) : null;
    if (!game) { ws.close(1013, 'unavailable'); return; }
    const conn = { send: (s: string) => { if (ws.readyState === 1) ws.send(s); }, close: () => ws.close() };
    const onMsg = game.connect(conn);
    (ws as unknown as { alive: boolean }).alive = true;
    ws.on('pong', () => ((ws as unknown as { alive: boolean }).alive = true));
    ws.on('message', (d, bin) => { if (!bin) try { onMsg(d.toString()); } catch (e) { console.warn('bad message', e); } });
    ws.on('close', () => game.disconnect(conn));
    ws.on('error', () => game.disconnect(conn));
  }
  /** drop idle rooms (the game stops its own timer once empty) */
  sweep() { for (const [id, g] of this.rooms) if (!g.connected().length && g.state === 'lobby') { g.stop(); this.rooms.delete(id); } }
  players() { let n = 0; for (const g of this.rooms.values()) n += g.connected().length; return n; }
  stopAll() { for (const g of this.rooms.values()) g.stop(); }
}
