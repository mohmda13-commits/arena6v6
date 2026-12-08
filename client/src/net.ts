// One WebSocket per room with automatic reconnection (never more than one socket alive), server-clock sync,
// ping measurement and dead-socket detection. Matchmaking (/mm) picks a public room.
import type { C2S, S2C } from '../../shared/protocol';

export type NetState = 'connecting' | 'open' | 'reconnecting' | 'lost' | 'closed';

function wsBase() {
  // server address: <meta name="arena-server" content="wss://host/ws"> (game files and game server on different hosts)
  // > build-time VITE_WS_URL > same host as the page (default: Cloudflare Worker serves both)
  const meta = document.querySelector<HTMLMetaElement>('meta[name="arena-server"]')?.content.trim();
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_WS_URL;
  return meta || env || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
}
const httpBase = () => wsBase().replace(/^ws/, 'http').replace(/\/ws\/?$/, '');

/** Ask the server for the public room to join. Returns null when every public room is in a match. */
export async function findRoom(signal?: AbortSignal): Promise<{ room: string | null; busy: boolean }> {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 6000);
  signal?.addEventListener('abort', () => ctl.abort());
  try {
    const r = await fetch(httpBase() + '/mm', { signal: ctl.signal, cache: 'no-store' });
    if (!r.ok) throw new Error('mm ' + r.status);
    const j = await r.json() as { room: string | null; busy: boolean };
    return { room: typeof j.room === 'string' ? j.room : null, busy: !!j.busy };
  } finally { clearTimeout(t); }
}

const tokKey = (room: string) => 'tok:' + room;
export function clearToken(room: string) { try { sessionStorage.removeItem(tokKey(room)); } catch { /* */ } }

export class Net {
  private ws: WebSocket | null = null;
  private closed = false;
  private retry = 0; private timer = 0; private pinger = 0; private lostSince = 0;
  private lastRx = 0;
  state: NetState = 'connecting';
  ping = 0;
  /** serverTime ≈ performance.now() + offset */
  offset = 0; private hasOffset = false; private bestRtt = 1e9;
  onMsg: (m: S2C) => void = () => {};
  onState: (s: NetState) => void = () => {};

  constructor(public room: string, private name: string) { this.open(); }

  private url() { return `${wsBase()}?room=${encodeURIComponent(this.room)}`; }
  private set(s: NetState) { if (s !== this.state) { this.state = s; this.onState(s); } }

  private open() {
    if (this.closed) return;
    if (this.ws) { this.ws.onclose = null; this.ws.onmessage = null; try { this.ws.close(); } catch { /* */ } }
    let ws: WebSocket;
    try { ws = new WebSocket(this.url()); } catch { this.scheduleRetry(); return; }
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0; this.lastRx = performance.now();
      let token = ''; try { token = sessionStorage.getItem(tokKey(this.room)) || ''; } catch { /* */ }
      ws.send(JSON.stringify({ t: 'join', name: this.name, token } satisfies C2S));
      this.sendPing();
    };
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string') return;
      let m: S2C; try { m = JSON.parse(e.data); } catch { return; }
      this.lastRx = performance.now();
      if (m.t === 'welcome') { try { sessionStorage.setItem(tokKey(this.room), m.token); } catch { /* */ } this.lostSince = 0; this.set('open'); }
      else if (m.t === 'pong') this.onPong(m.c, m.st);
      else if (m.t === 'snap' && !this.hasOffset) { this.offset = m.st - performance.now(); this.hasOffset = true; }
      else if (m.t === 'reject') { this.closed = true; clearToken(this.room); this.set('closed'); }
      this.onMsg(m);
    };
    ws.onclose = () => { if (this.ws === ws) this.scheduleRetry(); };
    ws.onerror = () => { /* onclose follows */ };
    clearInterval(this.pinger);
    this.pinger = window.setInterval(() => {
      if (this.closed) return;
      // a silent socket (phone lost signal, proxy dropped it) is replaced
      if (this.ws?.readyState === 1 && performance.now() - this.lastRx > 6000) { this.ws.onclose = null; try { this.ws.close(); } catch { /* */ } this.scheduleRetry(); return; }
      this.sendPing();
    }, 2000);
  }
  private sendPing() { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ t: 'ping', c: Math.round(performance.now() * 10) / 10 } satisfies C2S)); }
  private onPong(c: number, st: number) {
    const now = performance.now(), rtt = Math.max(0, now - c);
    this.ping = Math.round(this.ping ? this.ping * 0.6 + rtt * 0.4 : rtt);
    // clock sync: trust the lowest-latency samples most
    const est = st + rtt / 2 - now;
    this.bestRtt = Math.min(this.bestRtt * 1.02 + 1, rtt);
    if (!this.hasOffset) { this.offset = est; this.hasOffset = true; }
    else this.offset += (est - this.offset) * (rtt <= this.bestRtt * 1.3 ? 0.35 : 0.05);
  }
  private scheduleRetry() {
    if (this.closed) return;
    if (!this.lostSince) this.lostSince = performance.now();
    // keep trying for 45 s (the server keeps a disconnected player's body for 30 s)
    if (performance.now() - this.lostSince > 45000) { this.set('lost'); return; }
    this.set('reconnecting');
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.open(), Math.min(4000, 400 * 2 ** this.retry++));
  }
  /** manual retry after 'lost' */
  reconnect() { if (this.closed) return; this.lostSince = 0; this.retry = 0; this.set('reconnecting'); this.open(); }
  serverNow() { return performance.now() + this.offset; }
  send(m: C2S) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m)); }
  /** leave the room on purpose (eliminated if alive) and forget the reconnect token */
  leave() { this.send({ t: 'leave' }); clearToken(this.room); this.close(); }
  close() {
    this.closed = true; clearTimeout(this.timer); clearInterval(this.pinger);
    if (this.ws) { const ws = this.ws; ws.onclose = null; ws.onmessage = null; setTimeout(() => { try { ws.close(); } catch { /* */ } }, 50); }
    this.ws = null; this.set('closed');
  }
}
