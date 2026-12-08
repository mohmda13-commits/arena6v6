// Authoritative match simulation. Transport-agnostic: used by the Durable Object and the Node dev server.
import * as C from '../../shared/constants';
import { getMap, nextMap } from '../../shared/maps';
import { World, rayPlayer, dirFromAngles } from '../../shared/physics';
import { buildNav, nearestNode, findPath, NavNode } from '../../shared/nav';
import type { C2S, S2C, PState, RosterEntry, Ev, Phase } from '../../shared/protocol';
import { WEAPONS, PRIMARIES, PISTOL, SWITCH_MS, falloffMul, XP_KILL, XP_ASSIST, XP_HEAD } from '../../shared/weapons';

export interface Conn { send(s: string): void; close(): void }
export type Difficulty = 'easy' | 'normal' | 'hard';
export interface GameOptions {
  map?: string;
  /** rotate to the next map after each match (quick play) */
  rotate?: boolean;
  /** local bots mode: exact number of bots (1..11); humans never replace them */
  bots?: number;
  difficulty?: Difficulty;
  /** match length in seconds */
  duration?: number;
  /** test rooms only (server started with ARENA_TEST=1): bots keep their slots but stand still and never shoot */
  passiveBots?: boolean;
}
const DIFF = {
  easy: { aim: 2.2, react: [700, 1200], range: 30, cadence: 1.6, turn: 3.5 },
  normal: { aim: 1, react: [350, 750], range: 45, cadence: 1, turn: 6 },
  hard: { aim: 0.45, react: [180, 380], range: 55, cadence: 0.75, turn: 9 },
};

const BOT_NAMES = ['Viper', 'Rook', 'Nova', 'Ghost', 'Blaze', 'Hex', 'Onyx', 'Raven', 'Jolt', 'Kilo', 'Mako', 'Zed', 'Echo', 'Frost', 'Talon', 'Bolt'];

interface Player {
  id: number; name: string; team: number; bot: boolean; token: string;
  conn?: Conn; dcAt: number; lastInput: number;
  x: number; y: number; z: number; yaw: number; pitch: number; vy: number; onGround: boolean;
  hp: number; alive: boolean; respawnAt: number; kills: number; deaths: number;
  reloadUntil: number; nextFire: number;
  prim: number; nextPrim: number; slot: number; mags: [number, number]; res: [number, number];
  assists: number; score: number; multi: number; lastKillAt: number; dmgBy: Map<number, number>;
  hist: { t: number; x: number; y: number; z: number }[];
  // bot brain
  path: number[]; target: number; reactAt: number; nextScan: number; strafe: number; strafeUntil: number;
  stuckT: number; lastX: number; lastZ: number; jump: boolean; stance: number;
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const angDiff = (a: number, b: number) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };

export class Game {
  players = new Map<number, Player>();
  private nextId = 1;
  phase: Phase = 'pre';
  playAt = Date.now() + C.PRE_SECONDS * 1000;
  endTime = this.playAt + C.MATCH_SECONDS * 1000;
  world: World;
  private nav: NavNode[];
  private opts: GameOptions;
  private diff: typeof DIFF.normal;
  private matchMs: number;
  restartAt = 0;
  score: [number, number] = [0, 0];
  private events: Ev[] = [];
  private rosterDirty = true;
  private lastRoster = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastTick = Date.now();

  constructor(public room: string, opts: GameOptions = {}) {
    this.opts = opts;
    this.world = new World(getMap(opts.map));
    this.nav = buildNav(this.world);
    this.diff = DIFF[opts.difficulty ?? 'normal'] ?? DIFF.normal;
    this.matchMs = Math.max(60, Math.min(1800, opts.duration ?? C.MATCH_SECONDS)) * 1000;
    if (opts.bots !== undefined) {
      const n = Math.max(1, Math.min(11, Math.floor(opts.bots)));
      const mates = Math.floor(n / 2);
      for (let i = 0; i < mates; i++) this.addBot(0);
      for (let i = 0; i < n - mates; i++) this.addBot(1);
    } else for (let t = 0; t < 2; t++) for (let i = 0; i < C.TEAM_SIZE; i++) this.addBot(t);
    this.resetMatch(Date.now());
  }
  get mapId() { return this.world.def.id; }
  get mode(): 'online' | 'bots' { return this.opts.bots !== undefined ? 'bots' : 'online'; }

  /** New match: pre-match countdown, scores reset, everyone respawned. */
  private resetMatch(now: number) {
    this.phase = 'pre'; this.playAt = now + C.PRE_SECONDS * 1000; this.endTime = this.playAt + this.matchMs;
    this.score = [0, 0];
    for (const p of this.players.values()) { p.kills = 0; p.deaths = 0; p.assists = 0; p.score = 0; this.spawn(p); }
    this.rosterDirty = true;
  }

  /** Start ticking (only while humans are connected). */
  ensureRunning() {
    if (this.timer) return;
    this.resetMatch(Date.now()); // room was idle: start a fresh match
    this.lastTick = Date.now();
    this.timer = setInterval(() => this.tick(), 1000 / C.TICK_HZ);
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
  humans() { return [...this.players.values()].filter((p) => !p.bot); }

  private mk(team: number, bot: boolean, name: string, token = '', prim = -1): Player {
    const p: Player = {
      id: this.nextId++, name, team, bot, token, dcAt: 0, lastInput: 0,
      x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vy: 0, onGround: true,
      hp: C.MAX_HP, alive: true, respawnAt: 0, kills: 0, deaths: 0, reloadUntil: 0, nextFire: 0, hist: [],
      prim: 0, nextPrim: bot ? PRIMARIES[Math.floor(Math.random() * 4)] : 0, slot: 0, mags: [0, 0], res: [0, 0], assists: 0, score: 0, multi: 0, lastKillAt: 0, dmgBy: new Map(),
      path: [], target: 0, reactAt: 0, nextScan: 0, strafe: 1, strafeUntil: 0, stuckT: 0, lastX: 0, lastZ: 0, jump: false, stance: 0,
    };
    if (prim >= 0) p.nextPrim = prim;
    this.players.set(p.id, p);
    this.spawn(p);
    this.rosterDirty = true;
    return p;
  }

  private addBot(team: number) {
    const used = new Set([...this.players.values()].map((p) => p.name));
    const name = BOT_NAMES.find((n) => !used.has('BOT ' + n)) ?? 'X' + this.nextId;
    return this.mk(team, true, 'BOT ' + name);
  }

  private spawn(p: Player) {
    const opts = this.world.def.spawns[p.team];
    // pick spawn farthest from enemies
    let best = opts[0], bd = -1;
    for (const s of opts) {
      let md = Infinity;
      for (const o of this.players.values()) if (o.team !== p.team && o.alive) md = Math.min(md, Math.hypot(o.x - s[0], o.z - s[1]));
      md += Math.random() * 4;
      // never stack on a teammate that is standing on this spot
      for (const o of this.players.values()) if (o !== p && o.team === p.team && o.alive && Math.hypot(o.x - s[0], o.z - s[1]) < 2.2) md -= 1000;
      if (md > bd) { bd = md; best = s; }
    }
    Object.assign(p, { x: best[0] + rnd(-0.5, 0.5), y: this.world.groundBelow(best[0], 50, best[1]), z: best[1], vy: 0, stance: 0, hp: C.MAX_HP, alive: true, reloadUntil: 0, path: [], target: 0, hist: [] });
    p.prim = p.nextPrim; p.slot = 0; p.multi = 0; p.dmgBy.clear();
    const w0 = WEAPONS[p.prim], w1 = WEAPONS[PISTOL];
    p.mags = [w0.mag, w1.mag]; p.res = [w0.reserve, w1.reserve];
    // face the enemy side, turned toward the most open direction (spawns often have cover right in front)
    const base = p.team === 0 ? Math.PI : 0;
    let by = base, bc = -1;
    for (const off of [0, 0.45, -0.45, 0.9, -0.9]) {
      const y = base + off, c = Math.min(12, this.world.raycast(p.x, p.y + 1.4, p.z, -Math.sin(y), 0, -Math.cos(y), 12)) - Math.abs(off) * 2;
      if (c > bc) { bc = c; by = y; }
    }
    p.yaw = by;
    p.pitch = 0;
    this.send(p, { t: 'spawn', x: p.x, y: p.y, z: p.z, yaw: p.yaw, w: p.prim });
  }

  private send(p: Player, m: S2C) { if (p.conn) try { p.conn.send(JSON.stringify(m)); } catch { /* closed */ } }
  private broadcast(m: S2C) { const s = JSON.stringify(m); for (const p of this.players.values()) if (p.conn) try { p.conn.send(s); } catch { /* */ } }

  // ---------- connections ----------
  connect(conn: Conn): (raw: string) => void {
    let me: Player | null = null;
    return (raw: string) => {
      let m: C2S;
      try { m = JSON.parse(raw); } catch { return; }
      if (m.t === 'join') {
        if (me) return;
        me = this.join(conn, String(m.name || 'Player').slice(0, 16).replace(/[<>]/g, ''), String(m.token || ''), Number(m.w) || 0);
        if (!me) { conn.send(JSON.stringify({ t: 'full' } satisfies S2C)); conn.close(); }
        return;
      }
      if (!me || me.conn !== conn) return;
      this.onMsg(me, m);
    };
  }

  private join(conn: Conn, name: string, token: string, w: number): Player | null {
    const prim = PRIMARIES.includes(w) ? w : 0;
    // reconnect?
    if (token) for (const p of this.players.values()) if (!p.bot && p.token === token) {
      if (p.conn && p.conn !== conn) try { p.conn.close(); } catch { /* */ }
      p.conn = conn; p.dcAt = 0; p.name = name; this.rosterDirty = true;
      this.welcome(p);
      return p;
    }
    if (this.opts.bots !== undefined) {
      if (this.humans().length) return null; // single-player
      const tk0 = token || 'local';
      const p0 = this.mk(0, false, name, tk0, prim); p0.conn = conn; this.welcome(p0); this.ensureRunning(); return p0;
    }
    const hum = [0, 0];
    for (const p of this.players.values()) if (!p.bot) hum[p.team]++;
    let team = hum[0] < hum[1] ? 0 : hum[1] < hum[0] ? 1 : (this.score[0] <= this.score[1] ? 0 : 1);
    if (hum[team] >= C.TEAM_SIZE) team = 1 - team;
    if (hum[team] >= C.TEAM_SIZE) return null;
    // replace a bot from that team (prefer a dead one)
    const bots = [...this.players.values()].filter((p) => p.bot && p.team === team).sort((a, b) => Number(a.alive) - Number(b.alive));
    if (bots[0]) this.players.delete(bots[0].id);
    const tk = token || Math.random().toString(36).slice(2) + Date.now().toString(36);
    const p = this.mk(team, false, name, tk, prim);
    p.conn = conn;
    this.welcome(p);
    this.ensureRunning();
    return p;
  }

  private welcome(p: Player) {
    this.send(p, { t: 'welcome', id: p.id, team: p.team, token: p.token, room: this.room, map: this.mapId, mode: this.mode });
    this.send(p, { t: 'spawn', x: p.x, y: p.y, z: p.z, yaw: p.yaw, w: p.prim });
    this.send(p, { t: 'roster', r: this.roster() });
  }

  disconnect(conn: Conn) {
    for (const p of this.players.values()) if (p.conn === conn) { p.conn = undefined; p.dcAt = Date.now(); }
  }

  private onMsg(p: Player, m: C2S) {
    const now = Date.now();
    switch (m.t) {
      case 'i': {
        if (![m.x, m.y, m.z, m.yaw, m.pitch].every(Number.isFinite)) return;
        p.yaw = m.yaw; p.pitch = Math.max(-1.5, Math.min(1.5, m.pitch));
        if (!p.alive) return;
        const dt = Math.min(1, (now - (p.lastInput || now - 50)) / 1000);
        p.lastInput = now;
        const dist = Math.hypot(m.x - p.x, m.z - p.z);
        if (dist > C.RUN_SPEED * 1.6 * dt + 0.6 || this.world.collidesAt(m.x, m.y + 0.05, m.z, 0.3, C.CROUCH_H - 0.1) || m.y > 20 || m.y < -0.5 || Math.abs(m.x) > this.world.half || Math.abs(m.z) > this.world.half) {
          this.send(p, { t: 'corr', x: p.x, y: p.y, z: p.z });
          return;
        }
        p.x = m.x; p.y = m.y; p.z = m.z; p.stance = m.c === 1 || m.c === 2 ? m.c : 0;
        break;
      }
      case 's': {
        if (!Array.isArray(m.d) || !Number.isFinite(m.rt) || !m.d.every(Number.isFinite)) return;
        this.fire(p, m.d, m.rt, now);
        break;
      }
      case 'sw': this.switchSlot(p, m.s ? 1 : 0, now); break;
      case 'lo': if (PRIMARIES.includes(m.w)) p.nextPrim = m.w; break;
      case 'r': this.reload(p, now); break;
      case 'ping': this.send(p, { t: 'pong', c: m.c, st: now }); break;
    }
  }

  private wep(p: Player) { return WEAPONS[p.slot ? PISTOL : p.prim]; }
  private reload(p: Player, now: number) {
    const w = this.wep(p);
    if (p.mags[p.slot] < w.mag && p.res[p.slot] > 0 && !p.reloadUntil && p.alive) p.reloadUntil = now + w.reloadMs;
  }
  private switchSlot(p: Player, s: number, now: number) {
    if (s === p.slot || !p.alive) return;
    p.slot = s; p.reloadUntil = 0; p.nextFire = now + SWITCH_MS;
  }
  private finishReload(p: Player) {
    const w = this.wep(p), need = w.mag - p.mags[p.slot], take = Math.min(need, p.res[p.slot]);
    p.mags[p.slot] += take; p.res[p.slot] -= take; p.reloadUntil = 0;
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

  /** dirs: flat [dx,dy,dz,...] one per pellet. All hits of one trigger pull are summed, so a kill is counted once. */
  private fire(p: Player, dirs: number[], rt: number, now: number) {
    const w = this.wep(p);
    if (!p.alive || this.phase !== 'play' || p.reloadUntil || now < p.nextFire - 25) return;
    if (p.mags[p.slot] <= 0) { this.reload(p, now); return; }
    p.mags[p.slot]--; p.nextFire = now + w.fireMs;
    const ox = p.x, oy = p.y + (p.stance ? C.CROUCH_EYE : C.EYE_H), oz = p.z;
    const rewind = p.bot ? now : Math.max(now - 300, Math.min(now, rt));
    const dmgTo = new Map<Player, { dmg: number; head: boolean }>();
    const n = Math.min(w.pellets, Math.floor(dirs.length / 3));
    for (let k = 0; k < n; k++) {
      let dx = dirs[k * 3], dy = dirs[k * 3 + 1], dz = dirs[k * 3 + 2];
      const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
      let tWall = this.world.raycast(ox, oy, oz, dx, dy, dz, C.RANGE);
      let hit: Player | null = null, head = false;
      for (const o of this.players.values()) {
        if (o === p || !o.alive || o.team === p.team) continue;
        const q = this.posAt(o, rewind);
        const r = rayPlayer(ox, oy, oz, dx, dy, dz, q.x, q.y, q.z, o.stance > 0);
        if (r && r.t < tWall) { tWall = r.t; hit = o; head = r.head; }
      }
      if (k < 3 || hit) this.events.push(['f', p.id, +ox.toFixed(2), +oy.toFixed(2), +oz.toFixed(2), +(ox + dx * tWall).toFixed(2), +(oy + dy * tWall).toFixed(2), +(oz + dz * tWall).toFixed(2), hit ? 1 : 0, p.slot ? PISTOL : p.prim]);
      if (hit) {
        const d = w.dmg * (head ? w.headMul : 1) * falloffMul(w, tWall);
        const e = dmgTo.get(hit) ?? { dmg: 0, head: false };
        e.dmg += d; e.head ||= head; dmgTo.set(hit, e);
      }
    }
    if (p.mags[p.slot] === 0) this.reload(p, now);
    for (const [hit, { dmg: raw, head }] of dmgTo) {
      if (!hit.alive) continue;
      const dmg = Math.max(1, Math.round(raw));
      hit.hp -= dmg;
      hit.dmgBy.set(p.id, (hit.dmgBy.get(p.id) ?? 0) + dmg);
      this.events.push(['h', hit.id, p.id, dmg]);
      const kill = hit.hp <= 0;
      if (kill) this.kill(p, hit, head, now);
      else if (hit.bot && !hit.target) { hit.target = p.id; hit.reactAt = now + 250; }
      this.send(p, { t: 'hit', head, kill, dmg });
    }
  }

  private kill(p: Player, hit: Player, head: boolean, now: number) {
    // guarded by caller (hit.alive) -> each death is scored exactly once
    hit.hp = 0; hit.alive = false; hit.respawnAt = now + C.RESPAWN_MS; hit.deaths++;
    p.kills++; this.score[p.team]++; this.rosterDirty = true;
    p.multi = now - p.lastKillAt < 4000 ? p.multi + 1 : 1; p.lastKillAt = now;
    const xp = XP_KILL + (head ? XP_HEAD : 0);
    p.score += xp;
    this.send(p, { t: 'xp', kind: 'kill', xp, head, multi: p.multi, victim: hit.name });
    for (const [aid, d] of hit.dmgBy) {
      const a = this.players.get(aid);
      if (!a || a === p || d < 10 || a.team === hit.team) continue;
      a.assists++; a.score += XP_ASSIST;
      this.send(a, { t: 'xp', kind: 'assist', xp: XP_ASSIST, head: false, multi: 0, victim: hit.name });
    }
    hit.dmgBy.clear();
    this.events.push(['k', p.id, hit.id, head ? 1 : 0, p.slot ? PISTOL : p.prim]);
  }

  roster(): RosterEntry[] {
    return [...this.players.values()].map((p) => ({ id: p.id, name: p.name, team: p.team, bot: p.bot, k: p.kills, d: p.deaths, a: p.assists, s: p.score }));
  }

  // ---------- main loop ----------
  tick() {
    const now = Date.now();
    const dt = Math.min(0.1, (now - this.lastTick) / 1000);
    this.lastTick = now;

    // drop humans whose reconnect grace expired -> backfill with bot
    for (const p of [...this.players.values()]) {
      if (!p.bot && !p.conn && now - p.dcAt > C.RECONNECT_GRACE_MS) {
        this.players.delete(p.id); this.addBot(p.team); this.rosterDirty = true;
      }
    }
    if (!this.humans().length) { this.stop(); return; }

    if (this.phase === 'pre' && now >= this.playAt) { this.phase = 'play'; }
    else if (this.phase === 'play' && now >= this.endTime) {
      this.phase = 'end'; this.restartAt = now + C.END_SECONDS * 1000;
      const winner = this.score[0] === this.score[1] ? -1 : this.score[0] > this.score[1] ? 0 : 1;
      this.broadcast({ t: 'end', sc: this.score, winner, r: this.roster() });
    } else if (this.phase === 'end' && now >= this.restartAt) {
      if (this.opts.rotate) {
        this.world = new World(getMap(nextMap(this.mapId)));
        this.nav = buildNav(this.world);
        this.broadcast({ t: 'map', id: this.mapId });
      }
      this.resetMatch(now);
    }

    for (const p of this.players.values()) {
      if (!p.alive && this.phase !== 'end' && now >= p.respawnAt) this.spawn(p);
      if (p.reloadUntil && now >= p.reloadUntil) this.finishReload(p);
      if (p.bot) this.botThink(p, dt, now);
      p.hist.push({ t: now, x: p.x, y: p.y, z: p.z });
      if (p.hist.length > 12) p.hist.shift();
    }

    const ps: PState[] = [...this.players.values()].map((p) => [p.id, +p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2), +p.yaw.toFixed(3), +p.pitch.toFixed(3), p.hp, p.alive ? 1 : 0, p.mags[p.slot], p.reloadUntil ? 1 : 0, p.slot ? PISTOL : p.prim, p.res[p.slot], p.stance]);
    const left = Math.max(0, ((this.phase === 'pre' ? this.playAt : this.phase === 'play' ? this.endTime : this.restartAt) - now) / 1000);
    this.broadcast({ t: 'snap', st: now, phase: this.phase, left: Math.ceil(left), sc: this.score, p: ps, ev: this.events });
    this.events = [];
    if (this.rosterDirty || now - this.lastRoster > 2000) {
      this.rosterDirty = false; this.lastRoster = now;
      this.broadcast({ t: 'roster', r: this.roster() });
    }
  }

  // ---------- bots ----------
  private visible(a: Player, b: Player) {
    const ox = a.x, oy = a.y + C.EYE_H, oz = a.z;
    const tx = b.x - ox, ty = b.y + 1.2 - oy, tz = b.z - oz, d = Math.hypot(tx, ty, tz);
    if (d > this.diff.range) return false;
    return this.world.raycast(ox, oy, oz, tx / d, ty / d, tz / d, d) >= d - 0.1;
  }

  private botThink(p: Player, dt: number, now: number) {
    if (!p.alive || this.phase !== 'play' || this.opts.passiveBots) return;
    const nav = this.nav, D = this.diff;
    let tgt = p.target ? this.players.get(p.target) : undefined;
    if (tgt && (!tgt.alive || tgt.team === p.team)) { tgt = undefined; p.target = 0; }
    if (now >= p.nextScan) {
      p.nextScan = now + 220;
      if (tgt && !this.visible(p, tgt)) { tgt = undefined; p.target = 0; }
      if (!tgt) {
        let bd = Infinity;
        for (const o of this.players.values()) {
          if (o.team === p.team || !o.alive) continue;
          const d = Math.hypot(o.x - p.x, o.z - p.z);
          if (d < bd && this.visible(p, o)) { bd = d; tgt = o; }
        }
        if (tgt) { p.target = tgt.id; p.reactAt = now + rnd(D.react[0], D.react[1]); }
      }
    }

    let mx = 0, mz = 0, speed = C.WALK_SPEED;
    if (tgt) {
      const dx = tgt.x - p.x, dz = tgt.z - p.z, dist = Math.hypot(dx, dz);
      const wantYaw = Math.atan2(-dx, -dz);
      const wantPitch = Math.atan2(tgt.y + 1.25 - (p.y + C.EYE_H), dist);
      p.yaw += Math.max(-D.turn * dt, Math.min(D.turn * dt, angDiff(p.yaw, wantYaw)));
      p.pitch += (wantPitch - p.pitch) * Math.min(1, 8 * dt);
      if (now > p.strafeUntil) { p.strafe = Math.random() < 0.5 ? -1 : 1; p.strafeUntil = now + rnd(600, 1500); }
      const fx = dx / (dist || 1), fz = dz / (dist || 1);
      mx = -fz * p.strafe; mz = fx * p.strafe;
      if (dist > 16) { mx += fx; mz += fz; } else if (dist < 6) { mx -= fx * 0.7; mz -= fz * 0.7; }
      speed = C.WALK_SPEED * 0.8;
      if (now >= p.reactAt && Math.abs(angDiff(p.yaw, wantYaw)) < 0.2 && now >= p.nextFire && !p.reloadUntil) {
        const w = this.wep(p);
        const aim = (0.03 + dist * 0.0018) * D.aim;
        const ay = p.yaw + (Math.random() - 0.5) * 2 * aim, ap = p.pitch + (Math.random() - 0.5) * 2 * aim;
        const dirs: number[] = [];
        for (let k = 0; k < w.pellets; k++) dirs.push(...dirFromAngles(ay + (Math.random() - 0.5) * 2 * w.ads, ap + (Math.random() - 0.5) * 2 * w.ads));
        if (p.mags[p.slot] === 0 && p.res[p.slot] === 0) this.switchSlot(p, 1 - p.slot, now);
        this.fire(p, dirs, now, now);
        p.nextFire = now + D.cadence * (w.auto ? w.fireMs * rnd(1.6, 3.2) + (Math.random() < 0.12 ? 500 : 0) : w.fireMs * rnd(1.2, 2)); // bursts
      }
      p.path = [];
    } else {
      if (!p.path.length) {
        const from = nearestNode(nav, p.x, p.z);
        // bias goals toward enemy side / center
        const ez = p.team === 0 ? 1 : -1;
        let goal = from;
        for (let k = 0; k < 6; k++) {
          const g = Math.floor(Math.random() * nav.length);
          if (!nav[g].n.length) continue;
          goal = g;
          if (nav[g].z * ez > -6) break;
        }
        p.path = findPath(nav, from, goal);
      }
      const n = nav[p.path[0]];
      if (n) {
        const dx = n.x - p.x, dz = n.z - p.z, d = Math.hypot(dx, dz);
        if (d < 0.9) p.path.shift();
        else { mx = dx / d; mz = dz / d; p.yaw += angDiff(p.yaw, Math.atan2(-dx, -dz)) * Math.min(1, 6 * dt); p.pitch *= 0.9; }
        speed = Math.random() < 0.002 ? C.RUN_SPEED : C.WALK_SPEED * 1.15;
      }
    }
    const ml = Math.hypot(mx, mz);
    if (ml > 0) { mx = (mx / ml) * speed; mz = (mz / ml) * speed; }
    const bx = p.x, bz = p.z;
    this.world.moveBody(p, mx, mz, dt, p.jump);
    p.jump = false;
    // stuck detection
    if (ml > 0 && Math.hypot(p.x - bx, p.z - bz) < speed * dt * 0.3) {
      p.stuckT += dt;
      if (p.stuckT > 0.5) { p.jump = true; }
      if (p.stuckT > 1.2) { p.path = []; p.stuckT = 0; p.strafe *= -1; }
    } else p.stuckT = 0;
  }
}
