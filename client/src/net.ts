// Single WebSocket connection with automatic reconnect (never more than one socket alive).
import type { C2S, S2C } from '../../shared/protocol';

export class Net {
  private ws: WebSocket | null = null;
  private closed = false;
  private retry = 0;
  private timer = 0;
  connected = false;
  ping = 0;
  onMsg: (m: S2C) => void = () => {};
  onStatus: (s: string) => void = () => {};

  constructor(private room: string, private name: string) { this.open(); }

  private url() {
    const env = (import.meta as any).env?.VITE_WS_URL as string | undefined;
    const base = env || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    return `${base}?room=${encodeURIComponent(this.room)}`;
  }

  private open() {
    if (this.closed) return;
    if (this.ws) { this.ws.onclose = null; this.ws.close(); }
    const ws = new WebSocket(this.url());
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true; this.retry = 0; this.onStatus('');
      const token = sessionStorage.getItem('tok:' + this.room) || '';
      this.send({ t: 'join', name: this.name, token });
    };
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data) as S2C;
      if (m.t === 'welcome') sessionStorage.setItem('tok:' + this.room, m.token);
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
