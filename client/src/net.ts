// Single WebSocket connection with automatic reconnect (never more than one socket alive),
// or LocalNet which runs the authoritative server inside the browser (bots mode / offline build).
import type { C2S, S2C } from '../../shared/protocol';
import type { GameOptions } from '../../server/src/game';

export interface Transport {
  connected: boolean; ping: number;
  onMsg: (m: S2C) => void; onStatus: (s: string) => void;
  send(m: C2S): void; close(): void;
}

export class Net implements Transport {
  private ws: WebSocket | null = null;
  private closed = false;
  private retry = 0;
  private timer = 0;
  connected = false;
  ping = 0;
  onMsg: (m: S2C) => void = () => {};
  onStatus: (s: string) => void = () => {};

  constructor(private room: string, private name: string, private w = 0, private map = '') { this.open(); }

  private url() {
    // server address: <meta name="arena-server" content="wss://host/ws"> in index.html (when the game files and the
    // game server are on different hosts) > build-time VITE_WS_URL > same host as the page (default)
    const meta = document.querySelector<HTMLMetaElement>('meta[name="arena-server"]')?.content.trim();
    const env = (import.meta as any).env?.VITE_WS_URL as string | undefined;
    const base = meta || env || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    return `${base}?room=${encodeURIComponent(this.room)}${this.map ? '&map=' + encodeURIComponent(this.map) : ''}`;
  }

  private open() {
    if (this.closed) return;
    if (this.ws) { this.ws.onclose = null; this.ws.close(); }
    let ws: WebSocket;
    try { ws = new WebSocket(this.url()); } catch { this.onStatus('تعذر الاتصال بالسيرفر'); return; }
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true; this.retry = 0; this.onStatus('');
      let token = ''; try { token = sessionStorage.getItem('tok:' + this.room) || ''; } catch { /* */ }
      this.send({ t: 'join', name: this.name, token, w: this.w });
    };
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data) as S2C;
      if (m.t === 'welcome') try { sessionStorage.setItem('tok:' + this.room, m.token); } catch { /* */ }
      if (m.t === 'pong') this.ping = Math.round(performance.now() - m.c);
      if (m.t === 'full') { this.closed = true; this.onStatus('الغرفة ممتلئة (12/12)'); }
      this.onMsg(m);
    };
    ws.onclose = () => {
      this.connected = false;
      if (this.closed) return;
      this.onStatus('انقطع الاتصال… إعادة المحاولة');
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.open(), Math.min(5000, 500 * 2 ** this.retry++));
    };
  }
  send(m: C2S) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m)); }
  close() { this.closed = true; clearTimeout(this.timer); if (this.ws) { this.ws.onclose = null; this.ws.close(); } this.ws = null; }
}

/** Runs the authoritative server (Game + bots) inside the browser, same protocol (no network cost). */
export class LocalNet implements Transport {
  connected = true; ping = 0;
  onMsg: (m: S2C) => void = () => {};
  onStatus: (s: string) => void = () => {};
  game: any; private handler: ((raw: string) => void) | null = null; private conn: any; private closed = false;
  constructor(private name: string, private w: number, opts: GameOptions) {
    import('../../server/src/game').then(({ Game }) => {
      if (this.closed) return;
      this.game = new Game('local', opts);
      // deliver asynchronously like a socket would (avoids re-entrancy into the client)
      this.conn = { send: (s: string) => queueMicrotask(() => !this.closed && this.onMsg(JSON.parse(s))), close: () => {} };
      this.handler = this.game.connect(this.conn);
      this.handler!(JSON.stringify({ t: 'join', name: this.name, token: '', w: this.w }));
    });
  }
  send(m: C2S) { this.handler?.(JSON.stringify(m)); }
  close() { this.closed = true; this.game?.disconnect(this.conn); this.game?.stop(); this.handler = null; this.game = null; }
}
