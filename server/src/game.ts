// Authoritative battle royale room ("ARENA — LAST SURVIVOR"). Transport-agnostic: used by the Durable Object
// (Cloudflare) and the Node servers. Real players only: no bots, one life, last survivor wins.
// Room lifecycle: lobby -> countdown -> start (frozen at start points) -> play -> end (results) -> lobby.
import * as C from '../../shared/constants';
import { getMap, DEFAULT_MAP } from '../../shared/maps';
import { World, rayPlayer } from '../../shared/physics';
import { WEAPONS, PISTOL, SWITCH_MS, falloffMul } from '../../shared/weapons';
import {
  BR, RARITY, AMMO, HEALS, ARMOR, K_WEAPON, K_AMMO, K_HEAL, K_ARMOR, encItem, ZONE_PHASES, ZONE_FINAL_DPS, zoneCircle, outside,
  F_ALIVE, F_DC, F_HEAL, F_RELOAD, OUTFITS, type Item, type Inv, type ZoneState, type Circle,
} from '../../shared/br';
import type { C2S, S2C, PState, Ev, RoomState, ResultRow } from '../../shared/protocol';

export const VERSION = '4.0.0';
export interface Conn { send(s: string): void; close(): void }
export interface GameOptions {
  map?: string;
  /** public matchmaking room: automatic countdown once enough players wait */
  pub?: boolean;
  /** test servers only (ARENA_TEST=1): accepts 'dbg' messages */
  test?: boolean;
  /** test only: speeds up every timer */
  timeScale?: number;
  /** test only: injected clock */
  now?: () => number;
  /** test only: no internal timer, the test calls tick() */
  manual?: boolean;
  /** test only: deterministic randomness */
  seed?: number;
}

interface Wpn { w: number; r: number; m: number }
interface Player {
  id: number; name: string; token: string; conn?: Conn; outfit: number;
  inMatch: boolean; alive: boolean; dcAt: number; lastInput: number;
  x: number; y: number; z: number; yaw: number; pitch: number; stance: number; gy: number; again: boolean;
  hp: number; ap: number; apLvl: number;
  sl: (Wpn | null)[]; cur: number; am: number[]; h: number[];
  reloadUntil: number; nextFire: number; useKind: number; useUntil: number; zoneAcc: number;
  kills: number; dmg: number; shots: number; hits: number; place: number; elimAt: number; survMs: number;
  hist: { t: number; x: number; y: number; z: number }[];
  invDirty: boolean; elimMsg: S2C | null;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
function mulberry(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export class Game {
  players = new Map<number, Player>();
  state: RoomState = 'lobby';
  world: World;
  items = new Map<number, Item>();
  zone: ZoneState | null = null;
  host = 0;
  goAt = 0; countdownAt = 0; lobbyAt = 0;
  matchN = 0; matches = 0;
  private nextId = 1; private nextItem = 1;
  private events: Ev[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastTick = 0; private lastLeft = -1; private emptySince = 0;
  private endMsg: S2C | null = null;
  private now: () => number;
  private k: number;
  private rnd: () => number;

  constructor(public room: string, private opts: GameOptions = {}) {
    this.world = new World(getMap(opts.map ?? DEFAULT_MAP));
    this.now = opts.now ?? Date.now;
    this.k = 1 / Math.max(0.01, opts.timeScale ?? 1);
    this.rnd = opts.seed !== undefined ? mulberry(opts.seed) : Math.random;
  }
  get mapId() { return this.world.def.id; }
  private sec(s: number) { return s * 1000 * this.k; }
  /** small status for matchmaking (/mm) */
  status() { return { s: this.state, n: this.connected().length, max: BR.MAX_PLAYERS, pub: !!this.opts.pub }; }
  connected() { return [...this.players.values()].filter((p) => p.conn); }
  inMatch() { return [...this.players.values()].filter((p) => p.inMatch); }
  aliveCount() { let n = 0; for (const p of this.players.values()) if (p.inMatch && p.alive) n++; return n; }

  ensureRunning() {
    if (this.timer || this.opts.manual) return;
    this.lastTick = this.now();
    this.timer = setInterval(() => this.tick(), 1000 / C.TICK_HZ);
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  private send(p: Player, m: S2C) { if (p.conn) try { p.conn.send(JSON.stringify(m)); } catch { /* closed */ } }
  private sendRaw(p: Player, s: string) { if (p.conn) try { p.conn.send(s); } catch { /* closed */ } }
  private broadcast(m: S2C) { const s = JSON.stringify(m); for (const p of this.players.values()) this.sendRaw(p, s); }

  // ------------------------------------------------------------------ connections
  connect(conn: Conn): (raw: string) => void {
    let me: Player | null = null;
    let winT = 0, winN = 0;
    return (raw: string) => {
      if (typeof raw !== 'string' || raw.length > 2048) return;
      const now = this.now();
      if (now - winT > 1000) { winT = now; winN = 0; }
      if (++winN > 90) { if (winN > 300) { try { conn.close(); } catch { /* */ } } return; } // flood guard
      let m: C2S;
      try { m = JSON.parse(raw); } catch { return; }
      if (!m || typeof m !== 'object') return;
      if (m.t === 'join') {
        if (me) return;
        me = this.join(conn, String(m.name || 'Player').replace(/[<>&"]/g, '').trim().slice(0, 16) || 'Player', String(m.token || '').slice(0, 40));
        return;
      }
      if (!me || me.conn !== conn) return;
      this.onMsg(me, m, now);
    };
  }

  private join(conn: Conn, name: string, token: string): Player | null {
    if (token) for (const p of this.players.values()) if (p.token === token) {
      if (p.conn && p.conn !== conn) try { p.conn.close(); } catch { /* */ }
      p.conn = conn; p.dcAt = 0; if (!p.inMatch) p.name = name;
      this.welcome(p);
      if (this.state === 'lobby' || this.state === 'countdown') this.broadcastLobby();
      return p;
    }
    if (this.state !== 'lobby' && this.state !== 'countdown') {
      const left = this.state === 'end' ? Math.max(1, Math.ceil((this.lobbyAt - this.now()) / 1000)) : 0;
      conn.send(JSON.stringify({ t: 'reject', reason: 'started', left } satisfies S2C)); try { conn.close(); } catch { /* */ }
      return null;
    }
    if (this.connected().length >= BR.MAX_PLAYERS) {
      conn.send(JSON.stringify({ t: 'reject', reason: 'full', left: 0 } satisfies S2C)); try { conn.close(); } catch { /* */ }
      return null;
    }
    const tk = Array.from({ length: 3 }, () => Math.floor(this.rnd() * 2 ** 32).toString(36)).join('') + Date.now().toString(36);
    const p = this.mk(name, tk); p.conn = conn;
    if (!this.opts.pub && !this.players.get(this.host)?.conn) this.host = p.id;
    this.welcome(p);
    this.broadcastLobby();
    this.ensureRunning();
    return p;
  }

  private mk(name: string, token: string): Player {
    const p: Player = {
      id: this.nextId++, name, token, outfit: 0, inMatch: false, alive: false, dcAt: 0, lastInput: 0,
      x: 0, y: 0, z: 0, yaw: 0, pitch: 0, stance: 0, gy: 0, again: false, hp: C.MAX_HP, ap: 0, apLvl: 0,
      sl: [null, null], cur: 0, am: [0, 0, 0, 0], h: [0, 0, 0],
      reloadUntil: 0, nextFire: 0, useKind: -1, useUntil: 0, zoneAcc: 0,
      kills: 0, dmg: 0, shots: 0, hits: 0, place: 0, elimAt: 0, survMs: 0, hist: [], invDirty: false, elimMsg: null,
    };
    this.players.set(p.id, p);
    return p;
  }

  private welcome(p: Player) {
    this.send(p, { t: 'welcome', id: p.id, token: p.token, room: this.room, pub: !!this.opts.pub, map: this.mapId, st: this.state, max: BR.MAX_PLAYERS, v: VERSION });
    if (this.state === 'lobby' || this.state === 'countdown') { this.send(p, this.lobbyMsg()); return; }
    if (!p.inMatch) return;
    // reconnecting participant: full state
    this.send(p, this.startMsg(p));
    this.send(p, { t: 'loot', it: [...this.items.values()].map(encItem) });
    this.send(p, { t: 'inv', inv: this.inv(p) });
    if (this.zone) this.send(p, this.zoneMsg());
    if (!p.alive && p.elimMsg) this.send(p, p.elimMsg);
    if (this.state === 'end' && this.endMsg) this.send(p, this.endMsg);
  }

  disconnect(conn: Conn) {
    for (const p of this.players.values()) if (p.conn === conn) {
      p.conn = undefined; p.dcAt = this.now();
      if (this.state === 'lobby' || this.state === 'countdown') {
        this.players.delete(p.id);
        if (this.host === p.id) this.host = this.connected()[0]?.id ?? 0;
        this.broadcastLobby();
      }
    }
  }

  private lobbyMsg(): S2C {
    const left = this.state === 'countdown' ? Math.max(0, Math.ceil((this.countdownAt - this.now()) / 1000)) : 0;
    return { t: 'lobby', st: this.state, left, host: this.opts.pub ? 0 : this.host, pl: this.connected().map((p) => ({ id: p.id, name: p.name })), min: BR.MIN_PLAYERS, max: BR.MAX_PLAYERS };
  }
  private broadcastLobby() { this.broadcast(this.lobbyMsg()); }
  private startMsg(p: Player): S2C {
    return { t: 'start', go: this.goAt, n: this.matchN, pl: this.inMatch().map((q) => [q.id, q.name, q.outfit] as [number, string, number]), x: r2(p.x), y: r2(p.y), z: r2(p.z), yaw: r3(p.yaw) };
  }
  private zoneMsg(): S2C {
    const z = this.zone!;
    return { t: 'zone', i: z.i, a: [r2(z.a.x), r2(z.a.z), r2(z.a.r)], b: [r2(z.b.x), r2(z.b.z), r2(z.b.r)], t0: Math.round(z.t0), t1: Math.round(z.t1), dps: z.dps };
  }
  private inv(p: Player): Inv {
    const use: [number, number] | null = p.useKind >= 0 ? [p.useKind, Math.max(0, Math.round(p.useUntil - this.now()))] : null;
    return { sl: p.sl.map((s) => (s ? [s.w, s.r, s.m] : null)), cur: p.cur, am: [...p.am], ar: [p.apLvl, Math.round(p.ap)], h: [...p.h], use };
  }

  // ------------------------------------------------------------------ messages
  private onMsg(p: Player, m: C2S, now: number) {
    switch (m.t) {
      case 'ping': this.send(p, { t: 'pong', c: Number(m.c) || 0, st: now }); return;
      case 'go':
        if (!this.opts.pub && p.id === this.host && this.state === 'lobby' && this.connected().length >= BR.MIN_PLAYERS) {
          this.state = 'countdown'; this.countdownAt = now + this.sec(BR.PRIVATE_SECONDS); this.lastLeft = -1; this.broadcastLobby();
        }
        return;
      case 'leave': this.leave(p, now); return;
      case 'again': if (this.state === 'end') p.again = true; return;
      case 'dbg': if (this.opts.test) this.debug(p, m, now); return;
    }
    if (!p.inMatch) return;
    switch (m.t) {
      case 'i': this.onInput(p, m, now); break;
      case 's': if (Array.isArray(m.d) && m.d.length <= 30 && Number.isFinite(m.rt) && m.d.every(Number.isFinite)) this.fire(p, m.d, m.rt, now); break;
      case 'sw': this.switchSlot(p, m.s ? 1 : 0, now); break;
      case 'r': this.reload(p, now); break;
      case 'pk': this.pickup(p, Number(m.id), now); break;
      case 'use': this.use(p, Number(m.h), now); break;
      case 'cx': this.cancelUse(p); break;
    }
  }

  private onInput(p: Player, m: Extract<C2S, { t: 'i' }>, now: number) {
    if (![m.x, m.y, m.z, m.yaw, m.pitch].every(Number.isFinite)) return;
    p.yaw = m.yaw % (Math.PI * 2); p.pitch = Math.max(-1.5, Math.min(1.5, m.pitch));
    if (!p.alive) return;
    if (this.state === 'start' || this.state === 'end') {
      if (Math.hypot(m.x - p.x, m.z - p.z) > 0.25) this.send(p, { t: 'corr', x: p.x, y: p.y, z: p.z });
      return;
    }
    const dt = Math.min(1, (now - (p.lastInput || now - 50)) / 1000);
    p.lastInput = now;
    const w = this.world, dist = Math.hypot(m.x - p.x, m.z - p.z);
    const g = w.groundBelow(m.x, m.y + 0.1, m.z);
    const bad = dist > C.RUN_SPEED * 1.6 * dt + 0.6
      || w.collidesAt(m.x, m.y + 0.05, m.z, 0.3, C.CROUCH_H - 0.1)
      || m.y < w.terrainAt(m.x, m.z) - 0.6 || m.y > 40
      || Math.abs(m.x) > w.half || Math.abs(m.z) > w.half
      || (m.y > p.y + 0.02 && m.y > p.gy + 1.7); // rising higher than a jump from the last ground contact (flying)
    if (bad) { this.send(p, { t: 'corr', x: p.x, y: p.y, z: p.z }); return; }
    p.x = m.x; p.y = m.y; p.z = m.z; p.stance = m.c === 1 || m.c === 2 ? m.c : 0;
    if (m.y - g < 0.15) p.gy = m.y;
  }

  private leave(p: Player, now: number) {
    if (p.inMatch && p.alive && (this.state === 'start' || this.state === 'play')) this.eliminate([p], null, 2, false, -1, now);
    const c = p.conn; p.conn = undefined; p.dcAt = now;
    if (this.state === 'lobby' || this.state === 'countdown' || !p.inMatch) {
      this.players.delete(p.id);
      if (this.host === p.id) this.host = this.connected()[0]?.id ?? 0;
      if (this.state === 'lobby' || this.state === 'countdown') this.broadcastLobby();
    }
    if (c) try { c.close(); } catch { /* */ }
  }

  // ------------------------------------------------------------------ weapons
  private wpn(p: Player) { return p.sl[p.cur]; }
  private reload(p: Player, now: number) {
    const s = this.wpn(p); if (!s || !p.alive || p.reloadUntil) return;
    const w = WEAPONS[s.w];
    if (s.m >= w.mag || p.am[w.ammo] <= 0) return;
    this.cancelUse(p);
    p.reloadUntil = now + w.reloadMs;
  }
  private finishReload(p: Player) {
    const s = this.wpn(p); p.reloadUntil = 0; if (!s) return;
    const w = WEAPONS[s.w], take = Math.min(w.mag - s.m, p.am[w.ammo]);
    s.m += take; p.am[w.ammo] -= take; p.invDirty = true;
  }
  private switchSlot(p: Player, s: number, now: number) {
    if (s === p.cur || !p.alive || !p.sl[s]) return;
    p.cur = s; p.reloadUntil = 0; p.nextFire = now + SWITCH_MS; this.cancelUse(p); p.invDirty = true;
  }

  private posAt(p: Player, t: number) {
    const h = p.hist;
    if (!h.length || t >= h[h.length - 1].t) return p;
    for (let i = h.length - 1; i > 0; i--) {
      if (h[i - 1].t <= t) {
        const a = h[i - 1], b = h[i], k = (t - a.t) / Math.max(1, b.t - a.t);
        return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k };
      }
    }
    return h[0];
  }

  /** dirs: flat [dx,dy,dz,...] one per pellet; all hits of one trigger pull are summed (a kill counts once) */
  private fire(p: Player, dirs: number[], rt: number, now: number) {
    const s = this.wpn(p);
    if (!s || !p.alive || this.state !== 'play' || p.reloadUntil) return;
    const w = WEAPONS[s.w];
    // fire-rate limit on a virtual timeline: tolerates network bunching (150 ms credit), never a higher average rate
    const t = Math.max(p.nextFire, now - 150);
    if (t > now + 25) return;
    if (s.m <= 0) { this.reload(p, now); return; }
    this.cancelUse(p);
    s.m--; p.nextFire = t + w.fireMs; p.shots++; p.invDirty = true;
    const ox = p.x, oy = p.y + (p.stance ? C.CROUCH_EYE : C.EYE_H), oz = p.z;
    const rewind = Math.max(now - 300, Math.min(now, rt));
    const dmgTo = new Map<Player, { dmg: number; head: boolean }>();
    const n = Math.min(w.pellets, Math.floor(dirs.length / 3));
    const mul = RARITY[s.r]?.mul ?? 1;
    for (let k = 0; k < n; k++) {
      let dx = dirs[k * 3], dy = dirs[k * 3 + 1], dz = dirs[k * 3 + 2];
      const l = Math.hypot(dx, dy, dz); if (l < 0.5 || l > 1.5) continue;
      dx /= l; dy /= l; dz /= l;
      let tHit = this.world.raycast(ox, oy, oz, dx, dy, dz, C.RANGE);
      let hit: Player | null = null, head = false;
      for (const o of this.players.values()) {
        if (o === p || !o.inMatch || !o.alive) continue;
        const q = this.posAt(o, rewind);
        const r = rayPlayer(ox, oy, oz, dx, dy, dz, q.x, q.y, q.z, o.stance > 0);
        if (r && r.t < tHit) { tHit = r.t; hit = o; head = r.head; }
      }
      if (k < 3 || hit) this.events.push(['f', p.id, r2(ox), r2(oy), r2(oz), r2(ox + dx * tHit), r2(oy + dy * tHit), r2(oz + dz * tHit), hit ? 1 : 0, s.w]);
      if (hit) {
        const e = dmgTo.get(hit) ?? { dmg: 0, head: false };
        e.dmg += w.dmg * mul * (head ? w.headMul : 1) * falloffMul(w, tHit); e.head ||= head; dmgTo.set(hit, e);
      }
    }
    if (dmgTo.size) p.hits++;
    if (s.m === 0) this.reload(p, now);
    for (const [v, { dmg: raw, head }] of dmgTo) {
      if (!v.alive) continue;
      const dmg = Math.max(1, Math.round(raw));
      const ab = Math.min(v.ap, dmg), before = v.hp + v.ap;
      v.ap -= ab; v.hp -= dmg - ab; v.invDirty = true;
      p.dmg += Math.min(dmg, before);
      const kill = v.hp <= 0;
      this.send(p, { t: 'hit', head, kill, dmg, ab, brk: ab > 0 && v.ap <= 0 });
      this.send(v, { t: 'dmg', from: p.id, dmg, x: r2(p.x), z: r2(p.z) });
      if (kill) this.eliminate([v], p, 0, head, s.w, now);
    }
  }

  // ------------------------------------------------------------------ items
  private dropItem(k: number, s: number, r: number, q: number, x: number, y: number, z: number) {
    const it: Item = { id: this.nextItem++, k, s, r, q, x, y, z };
    this.items.set(it.id, it); this.events.push(['L', ...encItem(it)]);
    return it;
  }
  /** free spot near (x,z) at floor height y */
  private spotNear(x: number, y: number, z: number, i: number, n: number) {
    const a = (i / Math.max(1, n)) * Math.PI * 2 + 0.4, rr = n > 1 ? 0.75 : 0;
    const cx = x + Math.cos(a) * rr, cz = z + Math.sin(a) * rr;
    if (rr && !this.world.collidesAt(cx, y + 0.1, cz, 0.18, 0.6) && Math.abs(this.world.groundBelow(cx, y + 0.4, cz, 0.1) - y) < 0.45)
      return { x: cx, y: this.world.groundBelow(cx, y + 0.4, cz, 0.1), z: cz };
    return { x: x + Math.cos(a) * 0.12, y, z: z + Math.sin(a) * 0.12 };
  }

  private pickup(p: Player, id: number, now: number) {
    const it = this.items.get(id);
    if (!it || !p.alive || this.state !== 'play') { this.send(p, { t: 'note', k: 'gone' }); return; }
    const dx = it.x - p.x, dz = it.z - p.z, dy = it.y - p.y;
    if (Math.hypot(dx, dz) > C.PICK_R + 0.3 || dy < -1.3 || dy > 1.9) { this.send(p, { t: 'note', k: 'far' }); return; }
    const ey = p.y + 1.1, ty = it.y + 0.25, d = Math.hypot(dx, ty - ey, dz);
    if (d > 0.3 && this.world.raycast(p.x, ey, p.z, dx / d, (ty - ey) / d, dz / d, d) < d - 0.3) { this.send(p, { t: 'note', k: 'far' }); return; }
    let left = it.q, consumed = true;
    switch (it.k) {
      case K_WEAPON: {
        const slot = p.sl[0] === null ? 0 : p.sl[1] === null ? 1 : -1;
        const nw: Wpn = { w: it.s, r: it.r, m: it.q };
        if (slot >= 0) { p.sl[slot] = nw; p.cur = slot; }
        else { const old = p.sl[p.cur]!; p.sl[p.cur] = nw; this.dropItem(K_WEAPON, old.w, old.r, old.m, it.x, it.y, it.z); }
        p.reloadUntil = 0; p.nextFire = now + SWITCH_MS; this.cancelUse(p);
        break;
      }
      case K_AMMO: { const take = Math.min(left, AMMO[it.s].max - p.am[it.s]); if (take <= 0) { this.send(p, { t: 'note', k: 'full' }); return; } p.am[it.s] += take; left -= take; consumed = left <= 0; break; }
      case K_HEAL: { const take = Math.min(left, HEALS[it.s].max - p.h[it.s]); if (take <= 0) { this.send(p, { t: 'note', k: 'full' }); return; } p.h[it.s] += take; left -= take; consumed = left <= 0; break; }
      case K_ARMOR: {
        if (it.s < p.apLvl || (it.s === p.apLvl && it.q <= p.ap)) { this.send(p, { t: 'note', k: 'worse' }); return; }
        if (p.apLvl > 0 && p.ap > 0) this.dropItem(K_ARMOR, p.apLvl, ARMOR[p.apLvl].rarity, Math.round(p.ap), it.x, it.y, it.z);
        p.apLvl = it.s; p.ap = Math.min(ARMOR[it.s].cap, it.q);
        break;
      }
      default: return;
    }
    p.invDirty = true;
    if (consumed) { this.items.delete(id); this.events.push(['R', id]); }
    else { it.q = left; this.events.push(['L', ...encItem(it)]); }
  }

  private use(p: Player, h: number, now: number) {
    const H = HEALS[h];
    if (!H || !p.alive || this.state !== 'play' || p.useKind >= 0 || p.h[h] <= 0) return;
    if (H.ap ? (p.apLvl === 0 || p.ap >= ARMOR[p.apLvl].cap) : p.hp >= H.cap) { this.send(p, { t: 'note', k: 'noneed' }); return; }
    p.reloadUntil = 0; p.useKind = h; p.useUntil = now + H.ms; p.invDirty = true;
  }
  private cancelUse(p: Player) { if (p.useKind >= 0) { p.useKind = -1; p.useUntil = 0; p.invDirty = true; } }
  private finishUse(p: Player) {
    const H = HEALS[p.useKind]; const h = p.useKind; p.useKind = -1; p.useUntil = 0; p.invDirty = true;
    if (!H || p.h[h] <= 0) return;
    p.h[h]--;
    if (H.ap) p.ap = Math.min(ARMOR[p.apLvl].cap, p.ap + H.ap); else p.hp = Math.min(H.cap, p.hp + H.hp);
  }

  private dropAll(p: Player) {
    const list: [number, number, number, number][] = [];
    for (const s of p.sl) if (s) list.push([K_WEAPON, s.w, s.r, s.m]);
    p.am.forEach((q, i) => { if (q > 0) list.push([K_AMMO, i, 0, q]); });
    p.h.forEach((q, i) => { if (q > 0) list.push([K_HEAL, i, HEALS[i].rarity, q]); });
    if (p.apLvl > 0 && p.ap > 0) list.push([K_ARMOR, p.apLvl, ARMOR[p.apLvl].rarity, Math.round(p.ap)]);
    const y = this.world.groundBelow(p.x, p.y + 0.3, p.z, 0.15);
    list.forEach(([k, s, r, q], i) => { const sp = this.spotNear(p.x, y, p.z, i, list.length); this.dropItem(k, s, r, q, sp.x, sp.y, sp.z); });
    p.sl = [null, null]; p.am = [0, 0, 0, 0]; p.h = [0, 0, 0]; p.ap = 0; p.apLvl = 0;
  }

  private genLoot() {
    this.items.clear();
    const R = this.rnd, pick = <T>(arr: [T, number][]): T => { let t = R() * arr.reduce((a, b) => a + b[1], 0); for (const [v, w] of arr) { if ((t -= w) <= 0) return v; } return arr[0][0]; };
    const chance = [0.62, 0.8, 0.95];
    const WT: [number, number][][] = [[[4, 3], [1, 3], [3, 2.5], [0, 1.5]], [[1, 3], [3, 2.5], [0, 3], [2, 0.6], [4, 1]], [[0, 3.5], [2, 2], [3, 2], [1, 2.5]]];
    const RT: [number, number][][] = [[[0, 7], [1, 3]], [[0, 4], [1, 4], [2, 2]], [[2, 5], [3, 3.5], [4, 1.5]]];
    for (const [x, y, z, tier] of this.world.def.loot) {
      if (R() > chance[tier]) continue;
      const kind = pick<string>(tier === 0 ? [['w', 25], ['a', 33], ['b', 20], ['p', 7], ['v', 9], ['m', 4]]
        : tier === 1 ? [['w', 36], ['a', 20], ['b', 14], ['p', 10], ['v', 12], ['m', 8]]
          : [['w', 44], ['v', 20], ['m', 14], ['p', 10], ['a', 12]]);
      if (kind === 'w') {
        const wi = pick(WT[tier]), r = pick(RT[tier]), W = WEAPONS[wi];
        this.dropItem(K_WEAPON, wi, r, W.mag, x, y, z);
        const sp = this.spotNear(x, y, z, 1, 2);
        this.dropItem(K_AMMO, W.ammo, 0, AMMO[W.ammo].pack, sp.x, sp.y, sp.z);
      } else if (kind === 'a') { const a = Math.floor(R() * 4); this.dropItem(K_AMMO, a, 0, AMMO[a].pack, x, y, z); }
      else if (kind === 'b') this.dropItem(K_HEAL, 0, 0, HEALS[0].pack, x, y, z);
      else if (kind === 'm') this.dropItem(K_HEAL, 1, HEALS[1].rarity, 1, x, y, z);
      else if (kind === 'p') this.dropItem(K_HEAL, 2, HEALS[2].rarity, HEALS[2].pack, x, y, z);
      else { const lvl = tier === 0 ? 1 : tier === 1 ? (R() < 0.6 ? 1 : 2) : (R() < 0.55 ? 2 : 3); this.dropItem(K_ARMOR, lvl, ARMOR[lvl].rarity, ARMOR[lvl].cap, x, y, z); }
    }
    this.events = []; // the full list goes out in the 'loot' message
  }

  // ------------------------------------------------------------------ match flow
  private pickSpawns(n: number): [number, number][] {
    const pts = this.world.def.spawns, chosen = [Math.floor(this.rnd() * pts.length)];
    while (chosen.length < Math.min(n, pts.length)) {
      let best = -1, bd = -1;
      pts.forEach((s, i) => {
        if (chosen.includes(i)) return;
        let md = Infinity; for (const c of chosen) md = Math.min(md, Math.hypot(s[0] - pts[c][0], s[1] - pts[c][1]));
        md += this.rnd() * 6; // variety between matches
        if (md > bd) { bd = md; best = i; }
      });
      chosen.push(best);
    }
    for (let i = chosen.length - 1; i > 0; i--) { const j = Math.floor(this.rnd() * (i + 1)); [chosen[i], chosen[j]] = [chosen[j], chosen[i]]; }
    return chosen.map((i) => pts[i]);
  }

  private startMatch(now: number) {
    const ps = this.connected();
    if (ps.length < BR.MIN_PLAYERS) { this.state = 'lobby'; this.broadcastLobby(); return; }
    for (const p of [...this.players.values()]) if (!p.conn) this.players.delete(p.id);
    this.state = 'start'; this.goAt = now + this.sec(BR.START_SECONDS); this.matchN = ps.length; this.matches++;
    this.zone = null; this.endMsg = null; this.events = [];
    const spots = this.pickSpawns(ps.length);
    ps.forEach((p, i) => {
      const [x, z] = spots[i % spots.length];
      Object.assign(p, {
        inMatch: true, alive: true, again: false, outfit: i % OUTFITS, x, z, y: this.world.groundBelow(x, 60, z), yaw: Math.atan2(x, z), pitch: 0, stance: 0,
        hp: C.MAX_HP, ap: 0, apLvl: 0, sl: [{ w: PISTOL, r: 0, m: WEAPONS[PISTOL].mag }, null], cur: 0, am: [24, 0, 0, 0], h: [0, 0, 0],
        reloadUntil: 0, nextFire: 0, useKind: -1, useUntil: 0, zoneAcc: 0, kills: 0, dmg: 0, shots: 0, hits: 0, place: 0, elimAt: 0, survMs: 0,
        hist: [], invDirty: false, elimMsg: null, lastInput: 0,
      } satisfies Partial<Player>);
      p.gy = p.y;
    });
    this.genLoot();
    const loot: S2C = { t: 'loot', it: [...this.items.values()].map(encItem) };
    const lootS = JSON.stringify(loot);
    for (const p of ps) { this.send(p, this.startMsg(p)); this.sendRaw(p, lootS); this.send(p, { t: 'inv', inv: this.inv(p) }); }
  }

  private pickCircle(a: Circle, r: number): Circle {
    const half = this.world.half;
    for (let i = 0; i < 40; i++) {
      const ang = this.rnd() * Math.PI * 2, d = Math.sqrt(this.rnd()) * Math.max(0, a.r - r);
      const x = a.x + Math.cos(ang) * d, z = a.z + Math.sin(ang) * d, lim = half - Math.max(6, r * 0.6);
      if (Math.abs(x) <= lim && Math.abs(z) <= lim) return { x, z, r };
    }
    return { x: a.x * 0.5, z: a.z * 0.5, r };
  }
  private zonePhase(i: number, a: Circle, now: number) {
    const ph = ZONE_PHASES[i];
    if (!ph) { this.zone = { i, a, b: a, t0: now, t1: now, dps: ZONE_FINAL_DPS }; return; }
    const t0 = now + this.sec(ph[0]);
    this.zone = { i, a, b: this.pickCircle(a, ph[2]), t0, t1: t0 + this.sec(ph[1]), dps: ph[3] };
  }

  /** eliminate victims together (same place); killer gets the kills */
  private eliminate(victims: Player[], killer: Player | null, cause: number, head: boolean, w: number, now: number) {
    victims = victims.filter((v) => v.inMatch && v.alive);
    if (!victims.length) return;
    const place = this.aliveCount() - victims.length + 1;
    for (const v of victims) {
      v.alive = false; v.hp = 0; v.place = place; v.elimAt = now; v.survMs = Math.max(0, now - this.goAt);
      v.reloadUntil = 0; v.useKind = -1; v.invDirty = true;
      this.dropAll(v);
      if (killer && killer !== v) killer.kills++;
      this.events.push(['k', killer && killer !== v ? killer.id : 0, v.id, head ? 1 : 0, w, cause]);
      v.elimMsg = { t: 'elim', by: killer && killer !== v ? killer.id : 0, byName: killer && killer !== v ? killer.name : '', cause, place, n: this.matchN };
      this.send(v, v.elimMsg);
    }
    this.checkEnd(now);
  }

  private checkEnd(now: number) {
    if (this.state !== 'play' && this.state !== 'start') return;
    const ps = this.inMatch(), alive = ps.filter((p) => p.alive);
    if (alive.length > 1) return;
    let win = alive;
    if (!alive.length) { const last = Math.max(...ps.map((p) => p.elimAt)); win = ps.filter((p) => p.elimAt === last); }
    this.endMatch(win, now);
  }

  private endMatch(win: Player[], now: number) {
    this.state = 'end'; this.lobbyAt = now + this.sec(BR.END_SECONDS);
    for (const w of win) { w.place = 1; if (w.alive) w.survMs = Math.max(0, now - this.goAt); }
    const rows: ResultRow[] = this.inMatch().sort((a, b) => a.place - b.place || b.kills - a.kills || b.dmg - a.dmg)
      .map((p) => [p.id, p.name, p.place, p.kills, Math.round(p.dmg), Math.round(p.survMs), p.shots ? Math.round((p.hits / p.shots) * 100) : 0]);
    this.endMsg = { t: 'end', win: win.map((p) => p.id), r: rows, n: this.matchN, dur: Math.max(0, now - this.goAt) };
    this.broadcast(this.endMsg);
  }

  private resetToLobby() {
    for (const p of [...this.players.values()]) {
      if (!p.conn) { this.players.delete(p.id); continue; }
      Object.assign(p, { inMatch: false, alive: false, again: false, sl: [null, null], am: [0, 0, 0, 0], h: [0, 0, 0], ap: 0, apLvl: 0, useKind: -1, reloadUntil: 0, elimMsg: null, hist: [] });
    }
    this.items.clear(); this.zone = null; this.events = []; this.endMsg = null;
    this.state = 'lobby'; this.lastLeft = -1;
    if (!this.opts.pub && !this.players.get(this.host)?.conn) this.host = this.connected()[0]?.id ?? 0;
    this.broadcastLobby();
  }

  // ------------------------------------------------------------------ main loop
  tick() {
    const now = this.now();
    const dt = Math.min(0.25, Math.max(0, (now - (this.lastTick || now)) / 1000));
    this.lastTick = now;
    const conn = this.connected().length;
    // idle room: nobody connected for a while -> back to an empty lobby and stop ticking
    if (!conn) {
      if (!this.emptySince) this.emptySince = now;
      if (this.state === 'lobby' || this.state === 'countdown' || now - this.emptySince > BR.RECONNECT_MS * this.k) {
        this.players.clear(); this.items.clear(); this.zone = null; this.state = 'lobby'; this.host = 0; this.emptySince = 0; this.stop(); return;
      }
    } else this.emptySince = 0;

    switch (this.state) {
      case 'lobby':
        if (conn >= BR.MIN_PLAYERS && (this.opts.pub || conn >= BR.MAX_PLAYERS)) {
          this.state = 'countdown'; this.countdownAt = now + this.sec(this.opts.pub ? BR.LOBBY_SECONDS : BR.LOBBY_FULL); this.lastLeft = -1;
        }
        break;
      case 'countdown': {
        if (conn < BR.MIN_PLAYERS) { this.state = 'lobby'; this.broadcastLobby(); break; }
        const target = conn >= BR.MAX_PLAYERS ? BR.LOBBY_FULL : conn >= BR.BUSY_AT ? BR.LOBBY_BUSY : 1e9;
        if (this.countdownAt - now > this.sec(target)) this.countdownAt = now + this.sec(target);
        if (now >= this.countdownAt) { this.startMatch(now); break; }
        const left = Math.ceil((this.countdownAt - now) / 1000);
        if (left !== this.lastLeft) { this.lastLeft = left; this.broadcastLobby(); }
        break;
      }
      case 'start':
        if (now >= this.goAt) { this.state = 'play'; this.zonePhase(0, { x: 0, z: 0, r: Math.hypot(this.world.half, this.world.half) + 4 }, now); this.broadcast(this.zoneMsg()); }
        this.timers(now);
        break;
      case 'play': {
        const z = this.zone!;
        if (z.i < ZONE_PHASES.length && now >= z.t1) { this.zonePhase(z.i + 1, z.b, now); this.broadcast(this.zoneMsg()); }
        this.timers(now);
        // safe zone damage (armor does not protect); simultaneous deaths share the place
        const c = zoneCircle(this.zone!, now), dying: Player[] = [];
        for (const p of this.players.values()) {
          if (!p.inMatch || !p.alive || !outside(c, p.x, p.z)) continue;
          p.zoneAcc += this.zone!.dps * dt;
          const d = Math.floor(p.zoneAcc);
          if (d > 0) { p.zoneAcc -= d; p.hp -= d; if (p.hp <= 0) dying.push(p); }
        }
        if (dying.length) this.eliminate(dying, null, 1, false, -1, now);
        if (this.state === 'play' && now - this.goAt > BR.MAX_MATCH_MS * this.k) {
          const alive = this.inMatch().filter((p) => p.alive), top = Math.max(...alive.map((p) => p.hp + p.ap));
          this.endMatch(alive.filter((p) => p.hp + p.ap === top), now);
        }
        break;
      }
      case 'end': {
        // results screen; returns early when everyone still connected asked for the next match
        const c = this.connected();
        if (now >= this.lobbyAt || (c.length && c.every((p) => p.again) && now >= this.lobbyAt - this.sec(BR.END_SECONDS - 4))) { this.resetToLobby(); return; }
        break;
      }
    }
    if (this.state === 'start' || this.state === 'play' || this.state === 'end') this.snapshot(now);
  }

  private timers(now: number) {
    for (const p of this.players.values()) {
      if (!p.inMatch) continue;
      if (p.alive) {
        if (p.reloadUntil && now >= p.reloadUntil) this.finishReload(p);
        if (p.useKind >= 0 && now >= p.useUntil) this.finishUse(p);
        if (!p.conn && p.dcAt && now - p.dcAt > BR.RECONNECT_MS * this.k) this.eliminate([p], null, 2, false, -1, now);
      }
      p.hist.push({ t: now, x: p.x, y: p.y, z: p.z }); if (p.hist.length > 12) p.hist.shift();
    }
  }

  private snapshot(now: number) {
    const ps: PState[] = [], sp: [number, number, number][] = [];
    let al = 0;
    for (const p of this.players.values()) {
      if (!p.inMatch) continue;
      const s = p.sl[p.cur];
      const fl = (p.alive ? F_ALIVE : 0) | (p.conn ? 0 : F_DC) | (p.useKind >= 0 ? F_HEAL : 0) | (p.reloadUntil ? F_RELOAD : 0);
      ps.push([p.id, r2(p.x), r2(p.y), r2(p.z), r3(p.yaw), r3(p.pitch), fl, s ? s.w : -1, p.stance, s ? s.r : 0]);
      if (p.alive) { al++; sp.push([p.id, Math.max(0, Math.ceil(p.hp)), Math.round(p.ap)]); }
    }
    const head = `{"t":"snap","st":${now},"ph":"${this.state}","al":${al},"p":${JSON.stringify(ps)},"ev":${JSON.stringify(this.events)}`;
    const spS = JSON.stringify(sp);
    this.events = [];
    for (const p of this.players.values()) {
      if (!p.conn) continue;
      if (p.invDirty) { p.invDirty = false; this.send(p, { t: 'inv', inv: this.inv(p) }); }
      const spect = !p.inMatch || !p.alive || this.state === 'end';
      this.sendRaw(p, `${head},"y":[${Math.max(0, Math.ceil(p.hp))},${Math.round(p.ap)}]${spect ? `,"sp":${spS}` : ''}}`);
    }
  }

  // ------------------------------------------------------------------ test hooks (ARENA_TEST=1 servers only)
  private debug(p: Player, m: Record<string, unknown>, now: number) {
    const n = (k: string, d = 0) => (Number.isFinite(Number(m[k])) ? Number(m[k]) : d);
    switch (m.c) {
      case 'go': if (this.state === 'lobby' || this.state === 'countdown') { if (this.connected().length >= BR.MIN_PLAYERS) this.startMatch(now); } else if (this.state === 'start') this.goAt = now; break;
      case 'tp': p.x = n('x'); p.y = n('y'); p.z = n('z'); p.gy = p.y; p.hist = []; this.send(p, { t: 'corr', x: p.x, y: p.y, z: p.z }); break;
      case 'hp': p.hp = Math.max(1, n('v', 100)); p.invDirty = true; break;
      case 'armor': p.apLvl = Math.max(0, Math.min(3, n('l'))); p.ap = Math.min(ARMOR[p.apLvl].cap, n('v')); p.invDirty = true; break;
      case 'give': p.sl[p.cur === 0 && p.sl[0] ? (p.sl[1] ? 0 : 1) : 0] = { w: n('w'), r: n('r'), m: WEAPONS[n('w')]?.mag ?? 10 }; p.am = p.am.map((a, i) => Math.max(a, AMMO[i].max)); p.invDirty = true; break;
      case 'item': this.dropItem(n('k'), n('s'), n('r'), n('q', 1), n('x', p.x), n('y', p.y), n('z', p.z)); break;
      case 'kill': this.eliminate([p], null, 1, false, -1, now); break;
      case 'zone': if (this.zone) { this.zone.t0 = Math.min(this.zone.t0, now); this.zone.t1 = now; } break;
      case 'end': this.endMatch(this.inMatch().filter((q) => q.alive), now); break;
      case 'state': this.send(p, { t: 'note', k: JSON.stringify({ st: this.state, al: this.aliveCount(), items: this.items.size, zone: this.zone, me: { x: p.x, y: p.y, z: p.z, hp: p.hp, ap: p.ap, alive: p.alive, kills: p.kills, place: p.place } }) }); break;
    }
  }
}
