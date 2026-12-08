// Cloudflare Worker entry: static game files (ASSETS), matchmaking (/mm) and one Durable Object per room (/ws).
import { Game } from './game';
import { TDM } from '../../shared/tdm';

export interface Env { MATCH: DurableObjectNamespace; ASSETS: Fetcher }

export const sanitizeRoom = (s: string | null) => (s || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export interface RoomStatus { s: string; n: number; max: number; pub: boolean; left?: number }
/** choose a public room: a match in progress with free slots and time left (join right away), else the fullest
 *  lobby still waiting for players, else an empty one */
export function chooseRoom(list: { room: string; st: RoomStatus | null }[]): string | null {
  const live = (s: RoomStatus) => (s.s === 'play' || s.s === 'start') && (s.left ?? 0) >= TDM.JOIN_MIN_LEFT_MS;
  const open = list.filter((r) => r.st && r.st.n < r.st.max && (r.st.s === 'lobby' || r.st.s === 'countdown' || live(r.st)));
  const rank = (s: RoomStatus) => (live(s) ? 2 : s.s === 'countdown' ? 1 : 0);
  open.sort((a, b) => (b.st!.n > 0 ? 1 : 0) - (a.st!.n > 0 ? 1 : 0) || rank(b.st!) - rank(a.st!) || b.st!.n - a.st!.n);
  return open[0]?.room ?? null;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected websocket', { status: 426 });
      const room = sanitizeRoom(url.searchParams.get('room'));
      if (!room) return new Response('room required', { status: 400 });
      const u = new URL(req.url); u.search = '?room=' + room;
      return env.MATCH.get(env.MATCH.idFromName(room)).fetch(new Request(u.toString(), req));
    }
    if (url.pathname === '/mm') {
      // matchmaking: ask every public room for its state (each room is its own Durable Object)
      const rooms = Array.from({ length: TDM.PUBLIC_ROOMS }, (_, i) => 'pub-' + (i + 1));
      const list = await Promise.all(rooms.map(async (room) => {
        try {
          const r = await env.MATCH.get(env.MATCH.idFromName(room)).fetch('https://room/status?room=' + room);
          return { room, st: (await r.json()) as RoomStatus };
        } catch { return { room, st: null }; }
      }));
      const room = chooseRoom(list);
      return json({ room, busy: !room, rooms: list.map((r) => [r.room, r.st?.s ?? '?', r.st?.n ?? 0]) });
    }
    return env.ASSETS.fetch(req);
  },
};

/** One Durable Object instance = one isolated team deathmatch room. */
export class MatchRoom {
  game: Game | null = null;
  constructor(private state: DurableObjectState) {}
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const room = sanitizeRoom(url.searchParams.get('room')) || 'room';
    this.game ??= new Game(room, { pub: room.startsWith('pub-') });
    if (url.pathname === '/status') return json(this.game.status());
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected websocket', { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    const conn = { send: (s: string) => server.send(s), close: () => { try { server.close(1000, 'bye'); } catch { /* */ } } };
    const onMsg = this.game.connect(conn);
    server.addEventListener('message', (e) => { if (typeof e.data === 'string') onMsg(e.data); });
    const gone = () => this.game?.disconnect(conn);
    server.addEventListener('close', gone);
    server.addEventListener('error', gone);
    return new Response(null, { status: 101, webSocket: client });
  }
}
