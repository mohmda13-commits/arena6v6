// Test-only WebSocket client that speaks the game protocol like a browser does (used by the online test suites).
import WebSocket from 'ws';

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const uid = () => Math.random().toString(36).slice(2, 7);

export type Msg = Record<string, any>;
export class Client {
  ws!: WebSocket;
  id = 0; token = ''; msgs: Msg[] = []; keep: Record<string, Msg> = {}; events: any[][] = [];
  snaps = 0; snapBytes = 0; bytes = 0; lastSnap: Msg | null = null; closed = false; closeCode = 0;
  sawSp = 0; snapsSinceMark = 0;
  private waiters: { pred: (m: Msg) => boolean; res: (m: Msg) => void }[] = [];
  constructor(public port: number, public room: string, public name: string, public tokenIn = '', public ts = 1) {}
  open(): Promise<this> {
    return new Promise((resolve, reject) => {
      const q = `room=${encodeURIComponent(this.room)}${this.ts !== 1 ? `&ts=${this.ts}` : ''}`;
      const ws = this.ws = new WebSocket(`ws://127.0.0.1:${this.port}/ws?${q}`, { perMessageDeflate: false });
      ws.on('open', () => { this.send({ t: 'join', name: this.name, token: this.tokenIn }); resolve(this); });
      ws.on('error', (e) => reject(e));
      ws.on('close', (code) => { this.closed = true; this.closeCode = code; });
      ws.on('message', (d) => {
        const s = d.toString(); this.bytes += s.length;
        const m = JSON.parse(s) as Msg;
        if (m.t === 'snap') {
          this.snaps++; this.snapsSinceMark++; this.snapBytes += s.length; this.lastSnap = m;
          if (m.sp) this.sawSp++;
          for (const e of m.ev) this.events.push(e);
        } else {
          this.msgs.push(m);
          if (m.t === 'welcome') { this.id = m.id; this.token = m.token; }
        }
        this.keep[m.t] = m;
        for (const w of [...this.waiters]) if (w.pred(m)) { this.waiters.splice(this.waiters.indexOf(w), 1); w.res(m); }
      });
    });
  }
  send(m: Msg) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); }
  /** next matching message (snapshots included) arriving after this call */
  next(pred: (m: Msg) => boolean, ms = 6000, label = 'message'): Promise<Msg> {
    return new Promise((res, rej) => {
      const w = { pred, res: (m: Msg) => { clearTimeout(t); res(m); } };
      const t = setTimeout(() => { this.waiters.splice(this.waiters.indexOf(w), 1); rej(new Error(`${this.name}: timeout waiting for ${label}`)); }, ms);
      this.waiters.push(w);
    });
  }
  /** a matching message already received, or the next one */
  async any(pred: (m: Msg) => boolean, ms = 6000, label = 'message') { return this.msgs.find(pred) ?? this.next(pred, ms, label); }
  me() { return this.lastSnap?.p.find((q: number[]) => q[0] === this.id) as number[] | undefined; }
  entry(id: number) { return this.lastSnap?.p.find((q: number[]) => q[0] === id) as number[] | undefined; }
  close() { try { this.ws.close(); } catch { /* */ } }
  kill() { try { this.ws.terminate(); } catch { /* */ } }
}

export async function clients(port: number, room: string, n: number, ts = 1, prefix = 'P') {
  const cs = Array.from({ length: n }, (_, i) => new Client(port, room, `${prefix}${i + 1}`, '', ts));
  // connect one after another (the first one becomes the host of a private room)
  for (const c of cs) { await c.open(); await c.any((m) => m.t === 'welcome', 4000, 'welcome'); }
  return cs;
}
/** private match: everyone in the lobby, the host sets bots (production servers fill teams with bots by default), go */
export async function startPrivate(cs: Client[], bots?: boolean) {
  const n = cs.length;
  await Promise.all(cs.map((c) => c.any((m) => m.t === 'lobby' && m.pl.length === n, 5000, `lobby with ${n}`)));
  if (bots !== undefined) { cs[0].send({ t: 'bots', on: bots }); await cs[0].any((m) => m.t === 'lobby' && m.pl.length === n && m.bots === bots, 5000, `lobby bots ${bots}`); }
  const starts = cs.map((c) => c.next((m) => m.t === 'start', 15000, 'start'));
  cs[0].send({ t: 'go' });
  const st = await Promise.all(starts);
  await Promise.all(cs.map((c) => c.next((m) => m.t === 'snap' && m.ph === 'play', 15000, 'play phase')));
  return st;
}
export function getJSON(port: number, path: string) { return fetch(`http://127.0.0.1:${port}${path}`).then((r) => r.json() as Promise<any>); }
