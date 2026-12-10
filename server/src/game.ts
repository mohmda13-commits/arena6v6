// Authoritative team deathmatch room (ARENA 6v6). Transport-agnostic: used by the Durable Object (Cloudflare)
// and the Node servers. Two teams of 6: real players, and bots filling the free slots (a bot leaves when a person
// joins its team). Respawns; first team to the score limit (or the higher score when time runs out) wins.
// Players may join a match in progress.
// Room lifecycle: lobby -> countdown -> start (frozen at team start points) -> play -> end (results) -> lobby.
import * as C from '../../shared/constants';
import { getMap, DEFAULT_MAP } from '../../shared/maps';
import { World, rayPlayer } from '../../shared/physics';
import { WEAPONS, SWITCH_MS, falloffMul } from '../../shared/weapons';
import { TDM, BOT_LEVELS, BOT_LEVEL_DEFAULT, CLASSES, reserveFor, F_ALIVE, F_DC, F_RELOAD, F_PROT, CAUSE_GUN, CAUSE_SELF, type Inv } from '../../shared/tdm';
import type { C2S, S2C, PState, Ev, RoomState, ResultRow, RosterEntry } from '../../shared/protocol';
import { navFor, type NavGrid } from '../../shared/nav';
import { BOT_NAMES, applyLevel, botClass, botThink, hearShot, newMind, resetMind, type BotCtx, type BotMind } from './bots';

export const VERSION = '5.3.0';
export interface Conn { send(s: string): void; close(): void }
export interface GameOptions {
  map?: string;
  /** public matchmaking room: automatic countdown once enough players wait, joining in progress */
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
  /** bots fill the free team slots (default true; private room hosts can switch them off in the lobby) */
  bots?: boolean;
}

interface Wpn { w: number; m: number; res: number }
export interface Player {
  id: number; name: string; token: string; conn?: Conn; team: number; cls: number; joinN: number;
  inMatch: boolean; alive: boolean; dcAt: number; lastInput: number; respawnAt: number; protUntil: number;
  x: number; y: number; z: number; yaw: number; pitch: number; stance: number; gy: number; again: boolean;
  hp: number; lastDmgAt: number; regenAcc: number; deathX: number; deathZ: number;
  sl: Wpn[]; cur: number; reloadUntil: number; nextFire: number;
  kills: number; deaths: number; assists: number; score: number; dmg: number; shots: number; hits: number; streak: number;
  dmgBy: Map<number, { d: number; t: number }>;
  hist: { t: number; x: number; y: number; z: number }[];
  invDirty: boolean; diedMsg: Extract<S2C, { t: 'died' }> | null;
  /** set for bots (no connection) */
  bot?: BotMind;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
function mulberry(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export class Game {
  players = new Map<number, Player>();
  state: RoomState = 'lobby';
  world: World;
  host = 0;
  goAt = 0; endAt = 0; countdownAt = 0; lobbyAt = 0;
  score: [number, number] = [0, 0];
  radar: [number, number] = [0, 0];
  matches = 0;
  botsOn: boolean;
  /** bot difficulty (BOT_LEVELS index); public rooms stay on the default */
  botLevel: number = BOT_LEVEL_DEFAULT;
  private navGrid: NavGrid | null = null;
  private botCtx: BotCtx;
  private nextId = 1; private joins = 0;
  private events: Ev[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastTick = 0; private lastLeft = -1; private emptySince = 0;
  private teamEmptySince: [number, number] = [0, 0];
  private endMsg: S2C | null = null;
  private spawnPts: { x: number; y: number; z: number }[];
  private now: () => number;
  private k: number;
  private rnd: () => number;

  constructor(public room: string, private opts: GameOptions = {}) {
    this.world = new World(getMap(opts.map ?? DEFAULT_MAP));
    this.now = opts.now ?? Date.now;
    this.k = 1 / Math.max(0.01, opts.timeScale ?? 1);
    this.rnd = opts.seed !== undefined ? mulberry(opts.seed) : Math.random;
    this.spawnPts = this.world.def.spawns.map(([x, z]) => ({ x, y: this.world.groundBelow(x, 60, z), z }));
    this.botsOn = opts.bots ?? true;
    const g = this;
    this.botCtx = {
      world: this.world, get nav() { return g.nav; }, rnd: this.rnd, players: this.players,
      botFire: (p, dirs, now) => this.fire(p, dirs, now, now),
      botReload: (p, now) => this.reload(p, now),
    };
  }
  /** navigation grid for the bots (built on first use, shared per map) */
  get nav() { return (this.navGrid ??= navFor(this.world)); }
  /** people needed to start a match: one when bots fill the teams */
  private minStart() { return this.botsOn ? 1 : TDM.MIN_PLAYERS; }
  bots() { return [...this.players.values()].filter((p) => p.bot); }
  get mapId() { return this.world.def.id; }
  private sec(s: number) { return s * 1000 * this.k; }
  private ms(v: number) { return v * this.k; }
  /** small status for matchmaking (/mm): state, connected players, max, public, ms left in the match */
  status() {
    const left = this.state === 'play' || this.state === 'start' ? Math.max(0, Math.round((this.endAt - this.now()) / this.k)) : 0;
    return { s: this.state, n: this.connected().length, max: TDM.MAX_PLAYERS, pub: !!this.opts.pub, left };
  }
  /** connected people (bots never count) */
  connected() { return [...this.players.values()].filter((p) => p.conn); }
  inMatch() { return [...this.players.values()].filter((p) => p.inMatch); }
  /** people holding a team slot: in the match (also while reconnecting) or waiting connected in the lobby (bots excluded) */
  teamCount(t: number) { let n = 0; for (const p of this.players.values()) if (p.team === t && !p.bot && (p.inMatch || p.conn)) n++; return n; }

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
        me = this.join(conn, String(m.name || 'Player').replace(/[<>&"]/g, '').trim().slice(0, 16) || 'Player', String(m.token || '').slice(0, 40), now);
        return;
      }
      if (!me || me.conn !== conn) return;
      this.onMsg(me, m, now);
    };
  }

  private join(conn: Conn, name: string, token: string, now: number): Player | null {
    if (token) for (const p of this.players.values()) if (p.token === token) {
      if (p.conn && p.conn !== conn) try { p.conn.close(); } catch { /* */ }
      p.conn = conn; p.dcAt = 0; if (!p.inMatch) p.name = name;
      if (p.inMatch && !p.alive && (this.state === 'play' || this.state === 'start') && !p.respawnAt) p.respawnAt = now + this.ms(1200);
      this.welcome(p);
      if (this.state === 'lobby' || this.state === 'countdown') this.broadcastLobby();
      return p;
    }
    const reject = (reason: 'started' | 'full', left = 0) => { conn.send(JSON.stringify({ t: 'reject', reason, left } satisfies S2C)); try { conn.close(); } catch { /* */ } return null; };
    if (this.state === 'end') return reject('started', Math.max(1, Math.ceil((this.lobbyAt - now) / 1000)));
    if ((this.state === 'play' || this.state === 'start') && this.endAt - now < this.ms(TDM.JOIN_MIN_LEFT_MS / 2)) return reject('started', Math.max(1, Math.ceil((this.endAt - now) / 1000) + TDM.END_SECONDS));
    if (this.connected().length >= TDM.MAX_PLAYERS) return reject('full');
    const t0 = this.teamCount(0), t1 = this.teamCount(1);
    if (t0 >= TDM.TEAM_SIZE && t1 >= TDM.TEAM_SIZE) return reject('full');
    // the smaller team; on a tie the team that is behind
    const team = t0 !== t1 ? (t0 < t1 ? 0 : 1) : this.score[0] !== this.score[1] ? (this.score[0] < this.score[1] ? 0 : 1) : (this.rnd() < 0.5 ? 0 : 1);
    const tk = Array.from({ length: 3 }, () => Math.floor(this.rnd() * 2 ** 32).toString(36)).join('') + Date.now().toString(36);
    const p = this.mk(name, tk, team); p.conn = conn;
    if (!this.opts.pub && !this.players.get(this.host)?.conn) this.host = p.id;
    this.ensureRunning();
    if (this.state === 'play' || this.state === 'start') {
      // join in progress: into the match right away
      p.inMatch = true;
      this.resetStats(p);
      this.fillBots(now); // a bot of that team makes room
      this.events.push(['j', p.id, p.name, p.team, 0]);
      this.welcome(p);
      this.spawn(p, now, this.state === 'start' ? this.startPoint(p) : undefined);
      return p;
    }
    this.welcome(p);
    this.broadcastLobby();
    return p;
  }

  private mk(name: string, token: string, team: number): Player {
    const p: Player = {
      id: this.nextId++, name, token, team, cls: 0, joinN: this.joins++, inMatch: false, alive: false, dcAt: 0, lastInput: 0, respawnAt: 0, protUntil: 0,
      x: 0, y: 0, z: 0, yaw: 0, pitch: 0, stance: 0, gy: 0, again: false, hp: C.MAX_HP, lastDmgAt: 0, regenAcc: 0, deathX: 1e9, deathZ: 1e9,
      sl: [], cur: 0, reloadUntil: 0, nextFire: 0,
      kills: 0, deaths: 0, assists: 0, score: 0, dmg: 0, shots: 0, hits: 0, streak: 0, dmgBy: new Map(), hist: [], invDirty: false, diedMsg: null,
    };
    this.players.set(p.id, p);
    return p;
  }
  private resetStats(p: Player) {
    Object.assign(p, { kills: 0, deaths: 0, assists: 0, score: 0, dmg: 0, shots: 0, hits: 0, streak: 0, again: false, diedMsg: null, deathX: 1e9, deathZ: 1e9 });
    p.dmgBy.clear();
  }

  private welcome(p: Player) {
    this.send(p, { t: 'welcome', id: p.id, token: p.token, room: this.room, pub: !!this.opts.pub, map: this.mapId, st: this.state, max: TDM.MAX_PLAYERS, v: VERSION });
    if (this.state === 'lobby' || this.state === 'countdown') { this.send(p, this.lobbyMsg()); return; }
    if (!p.inMatch) return;
    // participant (joining in progress or reconnecting): full state
    this.send(p, this.startMsg(p));
    if (p.alive) { this.send(p, this.spawnMsg(p)); this.send(p, { t: 'inv', inv: this.inv(p) }); }
    else if (p.diedMsg) this.send(p, { ...p.diedMsg, at: Math.round(p.respawnAt) });
    if (this.state === 'end' && this.endMsg) this.send(p, this.endMsg);
  }

  disconnect(conn: Conn) {
    for (const p of this.players.values()) if (p.conn === conn) {
      p.conn = undefined; p.dcAt = this.now();
      if (this.state === 'lobby' || this.state === 'countdown') {
        this.players.delete(p.id);
        if (this.host === p.id) this.host = this.connected()[0]?.id ?? 0;
        this.broadcastLobby();
      } else if (p.inMatch && p.alive) {
        // the body leaves the arena while the connection is down (no free kills); team, score and slot are kept
        p.alive = false; p.respawnAt = 0; p.reloadUntil = 0;
      }
    }
  }

  private lobbyMsg(): S2C {
    const left = this.state === 'countdown' ? Math.max(0, Math.ceil((this.countdownAt - this.now()) / 1000)) : 0;
    return {
      t: 'lobby', st: this.state, left, host: this.opts.pub ? 0 : this.host,
      pl: this.connected().sort((a, b) => a.joinN - b.joinN).map((p) => ({ id: p.id, name: p.name, tm: p.team })), min: this.minStart(), max: TDM.MAX_PLAYERS, ts: TDM.TEAM_SIZE,
      bots: this.botsOn, bl: this.botLevel,
    };
  }
  private broadcastLobby() { this.broadcast(this.lobbyMsg()); }
  private startMsg(p: Player): S2C {
    return {
      t: 'start', go: this.goAt, end: this.endAt, tm: p.team, sc: [this.score[0], this.score[1]], lim: TDM.SCORE_LIMIT, ra: [Math.round(this.radar[0]), Math.round(this.radar[1])],
      pl: this.inMatch().map((q) => [q.id, q.name, q.team, q.kills, q.deaths, q.assists, q.score, q.bot ? 1 : 0] as RosterEntry),
    };
  }
  private spawnMsg(p: Player): S2C { return { t: 'spawn', x: r2(p.x), y: r2(p.y), z: r2(p.z), yaw: r3(p.yaw), prot: Math.round(p.protUntil) }; }
  private inv(p: Player): Inv { return { sl: p.sl.map((s) => [s.w, s.m, s.res] as [number, number, number]), cur: p.cur, cls: p.cls }; }

  // ------------------------------------------------------------------ messages
  private onMsg(p: Player, m: C2S, now: number) {
    switch (m.t) {
      case 'ping': this.send(p, { t: 'pong', c: Number(m.c) || 0, st: now }); return;
      case 'go':
        if (!this.opts.pub && p.id === this.host && this.state === 'lobby' && this.connected().length >= this.minStart()) {
          this.state = 'countdown'; this.countdownAt = now + this.sec(TDM.PRIVATE_SECONDS); this.lastLeft = -1; this.broadcastLobby();
        }
        return;
      case 'team': {
        const t = m.tm ? 1 : 0;
        if ((this.state !== 'lobby' && this.state !== 'countdown') || t === p.team) return;
        const to = this.teamCount(t), from = this.teamCount(p.team);
        if (to >= TDM.TEAM_SIZE || to + 1 - (from - 1) > 1) { this.send(p, { t: 'note', k: 'teamfull' }); return; }
        p.team = t; this.broadcastLobby();
        return;
      }
      case 'cls': {
        p.cls = Math.max(0, Math.min(CLASSES.length - 1, Math.floor(Number(m.c) || 0)));
        // still frozen at the start: change the loadout right away; otherwise it applies at the next spawn
        if (p.inMatch && p.alive && this.state === 'start') { this.giveLoadout(p); p.invDirty = true; }
        else if (p.inMatch && p.alive) p.invDirty = true;
        return;
      }
      case 'bots':
        // private room host, in the lobby: fill the teams with bots or play people only
        if (!this.opts.pub && p.id === this.host && this.state === 'lobby' && this.botsOn !== !!m.on) { this.botsOn = !!m.on; this.broadcastLobby(); }
        return;
      case 'blvl': {
        // private room host, in the lobby: bot difficulty
        const l = Math.floor(Number(m.l));
        if (!this.opts.pub && p.id === this.host && this.state === 'lobby' && l >= 0 && l < BOT_LEVELS.length && l !== this.botLevel) { this.botLevel = l; this.broadcastLobby(); }
        return;
      }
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
    }
  }

  private onInput(p: Player, m: Extract<C2S, { t: 'i' }>, now: number) {
    if (![m.x, m.y, m.z, m.yaw, m.pitch].every(Number.isFinite)) return;
    if (!p.alive) return;
    p.yaw = m.yaw % (Math.PI * 2); p.pitch = Math.max(-1.5, Math.min(1.5, m.pitch));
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
    const c = p.conn;
    if (p.inMatch && this.state === 'end') { p.conn = undefined; p.dcAt = now; } // keeps its results row
    else {
      const live = p.inMatch && (this.state === 'start' || this.state === 'play');
      if (live) this.events.push(['x', p.id]);
      this.players.delete(p.id);
      if (live) this.fillBots(now); // a bot takes the free slot
    }
    if (this.host === p.id) this.host = this.connected()[0]?.id ?? 0;
    if (this.state === 'lobby' || this.state === 'countdown') this.broadcastLobby();
    if (c) try { c.close(); } catch { /* */ }
  }

  // ------------------------------------------------------------------ weapons
  private giveLoadout(p: Player) {
    const w = CLASSES[p.cls]?.w ?? 0;
    p.sl = [{ w, m: WEAPONS[w].mag, res: reserveFor(w) }]; // one weapon: the loadout's
    p.cur = 0; p.reloadUntil = 0; p.nextFire = 0;
  }
  private wpn(p: Player) { return p.sl[p.cur]; }
  private reload(p: Player, now: number) {
    const s = this.wpn(p); if (!s || !p.alive || p.reloadUntil) return;
    if (s.m >= WEAPONS[s.w].mag || s.res <= 0) return;
    p.reloadUntil = now + WEAPONS[s.w].reloadMs;
  }
  private finishReload(p: Player) {
    const s = this.wpn(p); p.reloadUntil = 0; if (!s) return;
    const take = Math.min(WEAPONS[s.w].mag - s.m, s.res);
    s.m += take; s.res -= take; p.invDirty = true;
  }
  private switchSlot(p: Player, s: number, now: number) {
    if (s === p.cur || !p.alive || !p.sl[s]) return;
    p.cur = s; p.reloadUntil = 0; p.nextFire = now + SWITCH_MS; p.invDirty = true;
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
    s.m--; p.nextFire = t + w.fireMs; p.shots++; p.invDirty = true;
    p.protUntil = 0; // firing ends spawn protection
    const ox = p.x, oy = p.y + (p.stance ? C.CROUCH_EYE : C.EYE_H), oz = p.z;
    const rewind = Math.max(now - 300, Math.min(now, rt));
    const dmgTo = new Map<Player, { dmg: number; head: boolean }>();
    const n = Math.min(w.pellets, Math.floor(dirs.length / 3));
    for (let k = 0; k < n; k++) {
      let dx = dirs[k * 3], dy = dirs[k * 3 + 1], dz = dirs[k * 3 + 2];
      const l = Math.hypot(dx, dy, dz); if (l < 0.5 || l > 1.5) continue;
      dx /= l; dy /= l; dz /= l;
      let tHit = this.world.raycast(ox, oy, oz, dx, dy, dz, C.RANGE);
      let hit: Player | null = null, head = false;
      for (const o of this.players.values()) {
        if (o === p || !o.inMatch || !o.alive || o.team === p.team) continue; // bullets pass teammates (no friendly fire)
        const q = this.posAt(o, rewind);
        const r = rayPlayer(ox, oy, oz, dx, dy, dz, q.x, q.y, q.z, o.stance > 0);
        if (r && r.t < tHit) { tHit = r.t; hit = o; head = r.head; }
      }
      if (k === 0) hearShot(this.botCtx, p, now);
      if (k < 3 || hit) this.events.push(['f', p.id, r2(ox), r2(oy), r2(oz), r2(ox + dx * tHit), r2(oy + dy * tHit), r2(oz + dz * tHit), hit ? 1 : 0, s.w]);
      if (hit) {
        const e = dmgTo.get(hit) ?? { dmg: 0, head: false };
        e.dmg += w.dmg * (head ? w.headMul : 1) * falloffMul(w, tHit); e.head ||= head; dmgTo.set(hit, e);
      }
    }
    if (dmgTo.size) p.hits++;
    if (s.m === 0) this.reload(p, now);
    for (const [v, { dmg: raw, head }] of dmgTo) {
      if (!v.alive) continue;
      if (now < v.protUntil) { this.send(p, { t: 'hit', head: false, kill: false, dmg: 0 }); continue; }
      const dmg = Math.max(1, Math.round(raw)), dealt = Math.min(dmg, v.hp);
      v.hp -= dmg; v.lastDmgAt = now; v.regenAcc = 0;
      p.dmg += dealt;
      const rec = v.dmgBy.get(p.id); if (rec) { rec.d += dealt; rec.t = now; } else v.dmgBy.set(p.id, { d: dealt, t: now });
      const kill = v.hp <= 0;
      this.send(p, { t: 'hit', head, kill, dmg });
      this.send(v, { t: 'dmg', from: p.id, dmg, x: r2(p.x), z: r2(p.z) });
      if (kill) this.kill(v, p, head, s.w, CAUSE_GUN, now);
    }
  }

  // ------------------------------------------------------------------ deaths, spawns
  private kill(v: Player, killer: Player | null, head: boolean, w: number, cause: number, now: number) {
    if (!v.alive) return;
    v.alive = false; v.hp = 0; v.deaths++; v.streak = 0; v.reloadUntil = 0; v.protUntil = 0;
    v.deathX = v.x; v.deathZ = v.z;
    v.respawnAt = now + this.ms(TDM.RESPAWN_MS);
    const k = killer && killer !== v && killer.team !== v.team ? killer : null;
    let assister: Player | null = null;
    if (k) {
      k.kills++; k.streak++; k.score += TDM.PTS_KILL + (head ? TDM.PTS_HEAD : 0);
      this.score[k.team]++;
      let best = 0;
      for (const [id, r] of v.dmgBy) {
        const a = this.players.get(id);
        if (!a || a === k || a.team !== k.team || now - r.t > this.ms(TDM.ASSIST_MS) || r.d <= best) continue;
        best = r.d; assister = a;
      }
      if (assister) { assister.assists++; assister.score += TDM.PTS_ASSIST; }
      if (k.streak === TDM.RADAR_STREAK) { this.radar[k.team] = now + this.ms(TDM.RADAR_MS); this.events.push(['u', k.team, Math.round(this.radar[k.team])]); }
    }
    v.dmgBy.clear();
    this.events.push(['k', k ? k.id : 0, v.id, head ? 1 : 0, w, cause, assister ? assister.id : 0]);
    v.diedMsg = { t: 'died', by: k ? k.id : 0, byName: k ? k.name : '', w, head, cause, at: Math.round(v.respawnAt), hp: k ? Math.max(0, Math.ceil(k.hp)) : 0 };
    this.send(v, v.diedMsg);
    if (k && this.score[k.team] >= TDM.SCORE_LIMIT) this.endMatch('score', now);
  }

  private startPoint(p: Player): { x: number; z: number; yaw: number } {
    const pts = this.world.def.teamStart[p.team] ?? [];
    const taken = new Set<number>();
    for (const q of this.players.values()) if (q !== p && q.inMatch && q.alive && q.team === p.team) pts.forEach(([x, z], i) => { if (Math.hypot(q.x - x, q.z - z) < 1) taken.add(i); });
    const i = pts.findIndex((_, j) => !taken.has(j));
    const s = pts[i >= 0 ? i : Math.floor(this.rnd() * pts.length)];
    return s ? { x: s[0], z: s[1], yaw: s[2] } : this.pickSpawn(p);
  }

  /** the safest respawn point: away from living enemies and out of their sight, near teammates, own side preferred */
  pickSpawn(p: Player): { x: number; z: number; yaw: number } {
    const foes = [...this.players.values()].filter((q) => q.inMatch && q.alive && q.team !== p.team);
    const mates = [...this.players.values()].filter((q) => q.inMatch && q.alive && q.team === p.team && q !== p);
    const side = p.team === 0 ? -1 : 1, half = this.world.half;
    let best: { x: number; z: number } | null = null, bs = -Infinity;
    for (const s of this.spawnPts) {
      let sc = 0, dE = 60;
      for (const f of foes) {
        const d = Math.hypot(f.x - s.x, f.z - s.z);
        dE = Math.min(dE, d);
        if (d < 70) {
          const ey = f.y + C.EYE_H, ty = s.y + 1.4, dx = s.x - f.x, dy = ty - ey, dz = s.z - f.z, l = Math.hypot(dx, dy, dz);
          if (this.world.raycast(f.x, ey, f.z, dx / l, dy / l, dz / l, l) >= l - 0.3) sc -= 45; // an enemy can see it
        }
      }
      if (dE < 9) sc -= 1000;
      sc += dE;
      let dT = Infinity; for (const m of mates) dT = Math.min(dT, Math.hypot(m.x - s.x, m.z - s.z));
      if (dT < 30) sc += 8 - Math.abs(dT - 10) * 0.25;
      for (const q of this.players.values()) if (q.inMatch && q.alive && q !== p && Math.hypot(q.x - s.x, q.z - s.z) < 1.6) sc -= 500;
      sc += ((side * s.x) / half) * 6; // mild preference for the own half
      if (Math.hypot(s.x - p.deathX, s.z - p.deathZ) < 10) sc -= 12;
      sc += this.rnd() * 5;
      if (sc > bs) { bs = sc; best = s; }
    }
    const b = best ?? { x: 0, z: 0 };
    return { x: b.x, z: b.z, yaw: Math.atan2(b.x, b.z) }; // face the middle of the map
  }

  private spawn(p: Player, now: number, at?: { x: number; z: number; yaw: number }) {
    const s = at ?? this.pickSpawn(p);
    p.x = s.x; p.z = s.z; p.y = this.world.groundBelow(s.x, 60, s.z); p.gy = p.y; p.yaw = s.yaw; p.pitch = 0; p.stance = 0;
    p.alive = true; p.hp = C.MAX_HP; p.lastDmgAt = 0; p.regenAcc = 0; p.respawnAt = 0; p.dmgBy.clear(); p.lastInput = 0; p.hist = [];
    p.protUntil = Math.max(now, this.state === 'start' ? this.goAt : now) + this.ms(TDM.PROTECT_MS);
    if (p.bot) { if (this.rnd() < 0.15) p.cls = botClass(this.rnd); resetMind(p.bot, p, now); }
    this.giveLoadout(p);
    this.events.push(['s', p.id, r2(p.x), r2(p.y), r2(p.z), r3(p.yaw)]);
    this.send(p, this.spawnMsg(p));
    this.send(p, { t: 'inv', inv: this.inv(p) });
    p.invDirty = false;
  }

  // ------------------------------------------------------------------ match flow
  /** keep the lobby's teams, but never more than one player apart (latest joiners move) */
  private balance(ps: Player[]) {
    const cnt = () => [ps.filter((p) => p.team === 0).length, ps.filter((p) => p.team === 1).length];
    let [a, b] = cnt();
    while (Math.abs(a - b) > 1) {
      const big = a > b ? 0 : 1;
      const mv = ps.filter((p) => p.team === big).sort((x, y) => y.joinN - x.joinN)[0];
      mv.team = 1 - big; [a, b] = cnt();
    }
  }

  private startMatch(now: number) {
    const ps = this.connected();
    if (ps.length < this.minStart()) { this.state = 'lobby'; this.broadcastLobby(); return; }
    for (const p of [...this.players.values()]) if (!p.conn) this.players.delete(p.id);
    this.balance(ps);
    this.state = 'start'; this.goAt = now + this.sec(TDM.START_SECONDS); this.endAt = this.goAt + this.ms(TDM.MATCH_MS); this.matches++;
    this.score = [0, 0]; this.radar = [0, 0]; this.endMsg = null; this.events = []; this.teamEmptySince = [0, 0];
    for (const p of ps) { p.inMatch = true; this.resetStats(p); p.alive = false; }
    this.fillBots(now, false);
    for (const p of ps) this.send(p, this.startMsg(p));
    for (const p of ps.sort((a, b) => a.joinN - b.joinN)) this.spawn(p, now, this.startPoint(p));
    for (const b of this.bots()) this.spawn(b, now, this.startPoint(b));
  }

  /** bots fill each team up to its size (people first); extra bots leave. live = announce to the clients and spawn */
  private fillBots(now: number, live = true) {
    // bots kept from the previous match take the current difficulty
    for (const b of this.bots()) if (b.bot!.level !== this.botLevel) applyLevel(b.bot!, this.botLevel, this.rnd);
    for (const t of [0, 1]) {
      const people = this.teamCount(t);
      const bots = this.bots().filter((b) => b.team === t);
      const want = this.botsOn ? Math.max(0, TDM.TEAM_SIZE - people) : 0;
      if (bots.length > want) {
        // dead bots leave first, then the lowest score
        bots.sort((a, b) => Number(a.alive) - Number(b.alive) || a.score - b.score);
        for (const b of bots.slice(0, bots.length - want)) { this.players.delete(b.id); if (live) this.events.push(['x', b.id]); }
      }
      for (let i = bots.length; i < want; i++) {
        const used = new Set([...this.players.values()].map((p) => p.name));
        const free = BOT_NAMES.filter((n) => !used.has('Bot ' + n));
        const name = 'Bot ' + (free.length ? free[Math.floor(this.rnd() * free.length)] : BOT_NAMES[0] + this.nextId);
        const b = this.mk(name, '', t);
        b.bot = newMind(this.rnd, this.botLevel); b.cls = botClass(this.rnd); b.inMatch = true;
        if (live) { this.events.push(['j', b.id, b.name, b.team, 1]); this.spawn(b, now, this.state === 'start' ? this.startPoint(b) : undefined); }
      }
    }
  }

  private endMatch(why: 'score' | 'time' | 'forfeit', now: number, forfeitWinner = -1) {
    if (this.state === 'end') return;
    this.state = 'end'; this.lobbyAt = now + this.sec(TDM.END_SECONDS);
    const win = why === 'forfeit' ? forfeitWinner : this.score[0] === this.score[1] ? -1 : this.score[0] > this.score[1] ? 0 : 1;
    for (const p of this.players.values()) { p.reloadUntil = 0; p.respawnAt = 0; }
    const order = (a: Player, b: Player) => b.score - a.score || b.kills - a.kills || a.deaths - b.deaths;
    const ps = this.inMatch().sort(order);
    const rows: ResultRow[] = ps.map((p) => [p.id, p.name, p.team, p.kills, p.deaths, p.assists, p.score, Math.round(p.dmg), p.shots ? Math.round((p.hits / p.shots) * 100) : 0, p.bot ? 1 : 0]);
    const mvp = (win >= 0 ? ps.filter((p) => p.team === win) : ps)[0]?.id ?? 0; // bots can be MVP too
    this.endMsg = { t: 'end', win, sc: [this.score[0], this.score[1]], r: rows, dur: Math.max(0, Math.round(now - this.goAt)), mvp, why };
    this.broadcast(this.endMsg);
  }

  private resetToLobby() {
    for (const p of [...this.players.values()]) {
      if (!p.conn) { this.players.delete(p.id); continue; }
      Object.assign(p, { inMatch: false, alive: false, again: false, sl: [], reloadUntil: 0, respawnAt: 0, diedMsg: null, hist: [] });
    }
    this.events = []; this.endMsg = null; this.score = [0, 0]; this.radar = [0, 0];
    this.state = 'lobby'; this.lastLeft = -1;
    if (!this.opts.pub && !this.players.get(this.host)?.conn) this.host = this.connected()[0]?.id ?? 0;
    this.balance(this.connected());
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
      if (this.state === 'lobby' || this.state === 'countdown' || now - this.emptySince > this.ms(TDM.RECONNECT_MS)) {
        this.players.clear(); this.state = 'lobby'; this.host = 0; this.emptySince = 0; this.score = [0, 0]; this.radar = [0, 0]; this.stop(); return;
      }
    } else this.emptySince = 0;

    switch (this.state) {
      case 'lobby':
        if (conn >= this.minStart() && (this.opts.pub || conn >= TDM.MAX_PLAYERS)) {
          this.state = 'countdown'; this.countdownAt = now + this.sec(!this.opts.pub ? TDM.LOBBY_FULL : this.botsOn ? TDM.LOBBY_BOTS : TDM.LOBBY_SECONDS); this.lastLeft = -1;
        }
        break;
      case 'countdown': {
        if (conn < this.minStart()) { this.state = 'lobby'; this.broadcastLobby(); break; }
        const target = conn >= TDM.MAX_PLAYERS ? TDM.LOBBY_FULL : conn >= TDM.BUSY_AT ? TDM.LOBBY_BUSY : 1e9;
        if (this.countdownAt - now > this.sec(target)) this.countdownAt = now + this.sec(target);
        if (now >= this.countdownAt) { this.startMatch(now); break; }
        const left = Math.ceil((this.countdownAt - now) / 1000);
        if (left !== this.lastLeft) { this.lastLeft = left; this.broadcastLobby(); }
        break;
      }
      case 'start':
        if (now >= this.goAt) this.state = 'play';
        this.timers(now, dt);
        break;
      case 'play': {
        this.timers(now, dt);
        if (this.state !== 'play') break;
        if (now >= this.endAt) { this.endMatch('time', now); break; }
        for (const p of this.players.values()) if (p.bot && p.alive) botThink(this.botCtx, p, p.bot, now, dt);
        if (this.botsOn) break; // bots keep both teams playing: no forfeit
        // forfeit (people only): one team has nobody connected for a while
        for (const t of [0, 1]) {
          const here = this.inMatch().some((p) => p.team === t && p.conn);
          if (here) this.teamEmptySince[t] = 0; else if (!this.teamEmptySince[t]) this.teamEmptySince[t] = now;
        }
        for (const t of [0, 1]) {
          if (this.teamEmptySince[t] && !this.teamEmptySince[1 - t] && now - this.teamEmptySince[t] > this.ms(TDM.FORFEIT_MS)) { this.endMatch('forfeit', now, 1 - t); break; }
        }
        break;
      }
      case 'end': {
        // results screen; returns early when everyone still connected asked for the next match
        const c = this.connected();
        if (now >= this.lobbyAt || (c.length && c.every((p) => p.again) && now >= this.lobbyAt - this.sec(TDM.END_SECONDS - 4))) { this.resetToLobby(); return; }
        break;
      }
    }
    if (this.state === 'start' || this.state === 'play' || this.state === 'end') this.snapshot(now);
  }

  private timers(now: number, dt: number) {
    for (const p of [...this.players.values()]) {
      if (!p.inMatch) continue;
      if (!p.conn && !p.bot && p.dcAt && now - p.dcAt > this.ms(TDM.RECONNECT_MS)) { this.players.delete(p.id); this.events.push(['x', p.id]); this.fillBots(now); continue; }
      if (p.alive) {
        if (p.reloadUntil && now >= p.reloadUntil) this.finishReload(p);
        if (p.hp < C.MAX_HP && now - p.lastDmgAt > this.ms(TDM.REGEN_DELAY_MS)) {
          p.regenAcc += (TDM.REGEN_PER_S * dt) / this.k;
          const d = Math.floor(p.regenAcc); if (d > 0) { p.regenAcc -= d; p.hp = Math.min(C.MAX_HP, p.hp + d); }
        }
      } else if ((p.conn || p.bot) && p.respawnAt && now >= p.respawnAt && this.state === 'play') this.spawn(p, now);
      p.hist.push({ t: now, x: p.x, y: p.y, z: p.z }); if (p.hist.length > 12) p.hist.shift();
    }
  }

  private snapshot(now: number) {
    const ps: PState[] = [];
    for (const p of this.players.values()) {
      if (!p.inMatch) continue;
      const s = p.sl[p.cur];
      const fl = (p.alive ? F_ALIVE : 0) | (p.conn || p.bot ? 0 : F_DC) | (p.reloadUntil ? F_RELOAD : 0) | (p.alive && now < p.protUntil ? F_PROT : 0);
      ps.push([p.id, r2(p.x), r2(p.y), r2(p.z), r3(p.yaw), r3(p.pitch), fl, s ? s.w : -1, p.stance]);
    }
    const head = `{"t":"snap","st":${now},"ph":"${this.state}","sc":[${this.score[0]},${this.score[1]}],"p":${JSON.stringify(ps)},"ev":${JSON.stringify(this.events)}`;
    this.events = [];
    for (const p of this.players.values()) {
      if (!p.conn) continue;
      if (p.invDirty) { p.invDirty = false; if (p.alive) this.send(p, { t: 'inv', inv: this.inv(p) }); }
      this.sendRaw(p, `${head},"hp":${p.alive ? Math.max(0, Math.ceil(p.hp)) : 0}}`);
    }
  }

  // ------------------------------------------------------------------ test hooks (ARENA_TEST=1 servers only)
  private debug(p: Player, m: Record<string, unknown>, now: number) {
    const n = (k: string, d = 0) => (Number.isFinite(Number(m[k])) ? Number(m[k]) : d);
    switch (m.c) {
      case 'go':
        if (this.state === 'lobby' || this.state === 'countdown') { if (this.connected().length >= this.minStart()) this.startMatch(now); }
        else if (this.state === 'start') { this.goAt = now; for (const q of this.players.values()) if (q.alive) q.protUntil = Math.min(q.protUntil, now + this.ms(TDM.PROTECT_MS)); }
        break;
      case 'tp': p.x = n('x'); p.y = n('y'); p.z = n('z'); p.gy = p.y; p.hist = []; this.send(p, { t: 'corr', x: p.x, y: p.y, z: p.z }); break;
      case 'hp': p.hp = Math.max(1, n('v', 100)); p.lastDmgAt = now; break;
      case 'noprot': for (const q of this.players.values()) q.protUntil = 0; break;
      case 'kill': this.kill(p, null, false, -1, CAUSE_SELF, now); break;
      case 'respawn': if (!p.alive && p.inMatch) p.respawnAt = now; break;
      case 'score': this.score = [n('a'), n('b')]; break;
      case 'time': this.endAt = now + n('ms'); break;
      case 'end': this.endMatch('time', now); break;
      case 'state': this.send(p, { t: 'note', k: JSON.stringify({ st: this.state, sc: this.score, radar: this.radar, me: { x: p.x, y: p.y, z: p.z, hp: p.hp, alive: p.alive, team: p.team, kills: p.kills, deaths: p.deaths, assists: p.assists, score: p.score, prot: p.protUntil > now, cls: p.cls, sl: p.sl } }) }); break;
    }
  }
}
