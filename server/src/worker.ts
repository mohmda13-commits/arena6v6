import { Game } from './game';

export interface Env { MATCH: DurableObjectNamespace; ASSETS: Fetcher }

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected websocket', { status: 426 });
      const room = (url.searchParams.get('room') || 'main').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'main';
      const stub = env.MATCH.get(env.MATCH.idFromName(room));
      return stub.fetch(req);
    }
    return env.ASSETS.fetch(req);
  },
};

/** One Durable Object instance = one 6v6 match room. */
export class MatchRoom {
  game: Game | null = null;
  constructor(private state: DurableObjectState) {}
  async fetch(req: Request): Promise<Response> {
    const q = new URL(req.url).searchParams;
    const room = q.get('room') || 'main';
    // first connection decides the room's map; quick play ('main') rotates maps between matches
    this.game ??= new Game(room, { map: q.get('map') || 'industrial', rotate: room === 'main' });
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
