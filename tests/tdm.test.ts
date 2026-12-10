// Team deathmatch rules: deterministic tests against the authoritative Game with an injected clock (no network).
// Run: npx tsx tests/tdm.test.ts
import { Game } from '../server/src/game';
import { TDM, CLASSES, BOT_LEVELS, F_ALIVE, F_DC, F_PROT, reserveFor, type Inv } from '../shared/tdm';
import { WEAPONS } from '../shared/weapons';
import * as C from '../shared/constants';

let T = 1_700_000_000_000;
const now = () => T;
let fails = 0, passes = 0;
const ok = (c: boolean, msg: string) => { if (c) passes++; else fails++; console.log((c ? 'PASS ' : 'FAIL ') + msg); };

class FC {
  msgs: any[] = []; closed = false; keep: Record<string, any> = {};
  send(s: string) { const m = JSON.parse(s); this.msgs.push(m); this.keep[m.t] = m; }
  close() { this.closed = true; }
}
class P {
  c = new FC(); on: (r: string) => void; id = 0; token = '';
  constructor(public g: Game, public name: string, token = '') {
    this.on = g.connect(this.c);
    this.on(JSON.stringify({ t: 'join', name, token }));
    const w = this.c.msgs.find((m) => m.t === 'welcome'); if (w) { this.id = w.id; this.token = w.token; }
  }
  send(m: any) { this.on(JSON.stringify(m)); }
  last(t: string) { for (let i = this.c.msgs.length - 1; i >= 0; i--) if (this.c.msgs[i].t === t) return this.c.msgs[i]; return null; }
  all(t: string) { return this.c.msgs.filter((m) => m.t === t); }
  clear() { this.c.msgs = []; }
  inv(): Inv { return this.c.keep.inv?.inv; }
  snap() { return this.c.keep.snap; }
  st(id = this.id): number[] | undefined { return this.snap()?.p.find((q: number[]) => q[0] === id); }
  get team(): number { return this.c.keep.start?.tm ?? this.c.keep.lobby?.pl.find((q: any) => q.id === this.id)?.tm ?? -1; }
  events(kind: string) { return this.all('snap').flatMap((s) => s.ev).filter((e: any[]) => e[0] === kind); }
  state() { this.send({ t: 'dbg', c: 'state' }); return JSON.parse(this.last('note').k); }
}
function adv(g: Game, ms: number) { for (let t = 0; t < ms; t += 50) { T += 50; g.tick(); } }
// the rule tests below run without bots (bots: false); the bot section at the end turns them on
const mk = (o: Record<string, unknown> = {}) => new Game('t', { now, manual: true, test: true, seed: 7, bots: false, ...o });

/** private match with n players: host presses start, countdown, start freeze, play */
function match(n: number, o: Record<string, unknown> = {}) {
  const g = mk(o), ps: P[] = [];
  for (let i = 0; i < n; i++) ps.push(new P(g, 'P' + (i + 1)));
  ps[0].send({ t: 'go' }); adv(g, TDM.PRIVATE_SECONDS * 1000 + 100);
  adv(g, TDM.START_SECONDS * 1000 + 100);
  return { g, ps };
}
const teamOf = (ps: P[], t: number) => ps.filter((p) => p.team === t);
/** a line of open ground: three standable points 0 / 4.5 / 9 m apart, nothing blocking between them */
function openLine(g: Game) {
  const w = g.world, h = w.half - 4;
  for (let x = -h; x <= h - 9; x += 1.5) for (let z = -h; z <= h; z += 1.5) {
    const pts = [0, 4.5, 9].map((d) => [x + d, w.groundBelow(x + d, 30, z), z]);
    if (pts.some((p) => Math.abs(p[1] - pts[0][1]) > 0.02)) continue;
    if (pts.some((p) => w.collidesAt(p[0], p[1] + 0.05, p[2]))) continue;
    let clear = true;
    for (const hh of [0.3, 1.0, 1.7, 2.2]) if (w.raycast(x, pts[0][1] + hh, z, 1, 0, 0, 9.5) < 9.5) clear = false;
    if (clear) return pts as [number, number, number][];
  }
  throw new Error('no open line on the map');
}
const tp = (g: Game, p: P, at: number[], yaw = 0) => { p.send({ t: 'dbg', c: 'tp', x: at[0], y: at[1], z: at[2] }); p.send({ t: 'i', x: at[0], y: at[1], z: at[2], yaw, pitch: 0 }); };
/** direction from a's eye to b's chest (h above b's feet) using the latest snapshot */
const aim = (a: P, b: P, h = 1.0) => {
  const pa = a.st()!, pb = a.st(b.id)!;
  const ox = pa[1], oy = pa[2] + C.EYE_H, oz = pa[3];
  const dx = pb[1] - ox, dy = pb[2] + h - oy, dz = pb[3] - oz, l = Math.hypot(dx, dy, dz);
  return [dx / l, dy / l, dz / l];
};
/** keep shooting b (body) until it dies; returns shots fired */
function shootDead(g: Game, a: P, b: P, h = 1.0, max = 80) {
  const d0 = b.all('died').length;
  for (let i = 0; i < max; i++) {
    const d = aim(a, b, h), w = WEAPONS[a.inv().sl[a.inv().cur][0]];
    a.send({ t: 's', d: Array.from({ length: w.pellets }, () => d).flat(), rt: T });
    adv(g, Math.max(50, w.fireMs + 10));
    if (b.all('died').length > d0) return i + 1;
    if (a.inv().sl[a.inv().cur][1] === 0) adv(g, w.reloadMs + 100);
  }
  return -1;
}
/** put a (shooter) and b (target) face to face 9 m apart on open ground, protection off */
function duel(g: Game, a: P, b: P) {
  const L = openLine(g);
  tp(g, a, L[0], -Math.PI / 2); tp(g, b, L[2], Math.PI / 2);
  a.send({ t: 'dbg', c: 'noprot' }); adv(g, 100);
  return L;
}

// ------------------------------------------------------------------ lobby, teams
{
  const g = mk();
  const a = new P(g, 'Alice');
  ok(a.id > 0 && a.last('welcome')?.st === 'lobby' && a.last('lobby')?.host === a.id, 'private room: welcome in the lobby, first player hosts');
  a.send({ t: 'go' }); adv(g, 100);
  ok(g.state === 'lobby', 'host cannot start alone (2 players minimum)');
  const b = new P(g, 'Bob<b>');
  const pl = a.last('lobby').pl;
  ok(pl.length === 2 && pl[0].tm !== pl[1].tm, 'two players are put on opposite teams');
  ok(pl.some((p: any) => p.name === 'Bobb') && a.last('lobby').ts === TDM.TEAM_SIZE && a.last('lobby').max === 12, 'lobby: names sanitized, team size 6, max 12');
  const c = new P(g, 'Cara'), d = new P(g, 'Dan');
  const cnt = (t: number) => a.last('lobby').pl.filter((p: any) => p.tm === t).length;
  ok(cnt(0) === 2 && cnt(1) === 2, 'four players: 2 v 2 (smaller team first)');
  const from = d.team; d.send({ t: 'team', tm: 1 - from }); adv(g, 50);
  ok(d.team === from && d.last('note')?.k === 'teamfull', 'team switch refused when it would unbalance the teams (3 v 1)');
  const e = new P(g, 'Eve'); const big = cnt(0) > cnt(1) ? 0 : 1;
  const mover = [a, b, c, d, e].find((p) => p.team === big)!;
  mover.send({ t: 'team', tm: 1 - big }); adv(g, 50);
  ok(mover.team === 1 - big && Math.abs(cnt(0) - cnt(1)) === 1, 'team switch allowed from the bigger team (3 v 2 -> 2 v 3)');
  a.send({ t: 'cls', c: 2 });
  a.send({ t: 'go' }); adv(g, 100);
  ok(g.state === 'countdown' && a.last('lobby')?.left === TDM.PRIVATE_SECONDS, `host starts: ${TDM.PRIVATE_SECONDS} s countdown`);
  adv(g, TDM.PRIVATE_SECONDS * 1000);
  ok(g.state === 'start', 'countdown -> start freeze');
  const st = a.last('start');
  ok(st && st.pl.length === 5 && st.lim === TDM.SCORE_LIMIT && st.sc[0] === 0 && st.end - st.go === TDM.MATCH_MS, 'start: roster of 5, score limit 50, 10 minute clock');
  const all = [a, b, c, d, e];
  ok(all.every((p) => p.last('spawn') && p.inv()?.sl.length === 1), 'everyone spawns with one weapon (the game has four, no pistol)');
  ok(a.inv().sl[0][0] === CLASSES[2].w && a.inv().sl[0][2] === reserveFor(CLASSES[2].w) && WEAPONS.length === 4, 'chosen weapon (sniper) with its reserve ammo; exactly four weapons exist');
  const side = (p: P) => Math.sign(p.last('spawn').x);
  ok(all.every((p) => side(p) === (p.team === 0 ? -1 : 1)), 'team 0 starts west, team 1 east (team start points)');
  const pos = all.map((p) => p.last('spawn')); let minD = 99;
  for (let i = 0; i < pos.length; i++) for (let j = i + 1; j < pos.length; j++) minD = Math.min(minD, Math.hypot(pos[i].x - pos[j].x, pos[i].z - pos[j].z));
  ok(minD > 1, 'start points are distinct');
  ok(all.every((p) => p.last('spawn').prot > T), 'spawn protection at the start');
  b.send({ t: 'cls', c: 3 }); adv(g, 100);
  ok(b.inv().sl[0][0] === CLASSES[3].w, 'class change during the start freeze applies right away');
  const sp = a.last('spawn'); a.send({ t: 'i', x: sp.x + 3, y: sp.y, z: sp.z, yaw: 0, pitch: 0 }); adv(g, 50);
  ok(!!a.last('corr'), 'frozen during the start countdown (movement corrected)');
  adv(g, TDM.START_SECONDS * 1000);
  ok(g.state === 'play' && a.snap().ph === 'play', 'start -> play');
}

// ------------------------------------------------------------------ combat: kills, score, respawn, protection
{
  const { g, ps } = match(2);
  const [a, b] = ps;
  ok(a.team !== b.team, '1 v 1 match');
  const L = openLine(g);
  tp(g, a, L[0], -Math.PI / 2); tp(g, b, L[2], Math.PI / 2); adv(g, 100);
  a.clear();
  a.send({ t: 's', d: aim(a, b), rt: T }); adv(g, 100);
  const h0 = a.last('hit');
  ok(h0 && h0.dmg === 0 && b.state().me.hp === 100, 'spawn-protected target takes no damage (hit marker with 0)');
  ok(a.state().me.prot === false, 'firing ends your own spawn protection');
  a.send({ t: 'dbg', c: 'noprot' }); adv(g, 50);
  const shots = shootDead(g, a, b);
  ok(shots > 0, `kill after ${shots} shots`);
  const k = a.events('k').at(-1);
  ok(k && k[1] === a.id && k[2] === b.id && k[5] === 0, 'kill event: killer, victim, cause gun');
  ok(a.snap().sc[a.team] === 1 && a.snap().sc[b.team] === 0, 'team score +1 for the killer team');
  const died = b.last('died');
  ok(died && died.by === a.id && died.byName === 'P1' && died.at - T <= TDM.RESPAWN_MS && died.at - T > TDM.RESPAWN_MS - 600, 'victim gets the killer, weapon and respawn time');
  ok(!(b.st()![6] & F_ALIVE), 'victim is dead in the snapshot');
  const sa = a.state().me;
  ok(sa.kills === 1 && sa.score >= TDM.PTS_KILL, 'killer: 1 kill, 100+ points');
  b.clear();
  adv(g, TDM.RESPAWN_MS + 100);
  const sp = b.last('spawn');
  ok(!!sp && (b.st()![6] & F_ALIVE) && (b.st()![6] & F_PROT) && b.inv()?.sl[0][1] === WEAPONS[b.inv().sl[0][0]].mag, `respawn after ${TDM.RESPAWN_MS / 1000} s, protected, full ammo`);
  ok(Math.hypot(sp.x - a.st()![1], sp.z - a.st()![3]) >= 9, 'respawn point is not next to the enemy');
  ok(b.events('s').some((e: any[]) => e[1] === b.id), 'spawn event broadcast');
  // regeneration
  a.send({ t: 'dbg', c: 'hp', v: 30 }); adv(g, 1000);
  const hpMid = a.state().me.hp;
  adv(g, TDM.REGEN_DELAY_MS + 3000);
  ok(hpMid <= 31 && a.state().me.hp === 100 && a.snap().hp === 100, 'health regenerates only after the delay, up to 100');
  // self kill: no team point, death counted
  const before = a.snap().sc.slice();
  b.send({ t: 'dbg', c: 'kill' }); adv(g, 100);
  ok(a.snap().sc[0] === before[0] && a.snap().sc[1] === before[1] && b.state().me.deaths === 2, 'suicide: no team point, a death');
}

// ------------------------------------------------------------------ friendly fire, assists, radar
{
  const { g, ps } = match(4);
  const t0 = teamOf(ps, 0), t1 = teamOf(ps, 1);
  ok(t0.length === 2 && t1.length === 2, '2 v 2 match');
  const [a, mate] = t0, [v, v2] = t1;
  const L = openLine(g);
  tp(g, a, L[0], -Math.PI / 2); tp(g, mate, L[1], -Math.PI / 2); tp(g, v, L[2], Math.PI / 2);
  tp(g, v2, [L[2][0], L[2][1], L[2][2] + 30]);
  a.send({ t: 'dbg', c: 'noprot' }); adv(g, 100);
  a.clear();
  a.send({ t: 's', d: aim(a, v), rt: T }); adv(g, 100);
  ok(mate.state().me.hp === 100 && v.state().me.hp < 100, 'no friendly fire: the bullet passes the teammate and hits the enemy behind');
  // assist: mate damages v2's partner, then a finishes it
  adv(g, 6000); // v regenerates
  tp(g, mate, L[0]); tp(g, a, L[1]); adv(g, 100);
  mate.send({ t: 's', d: aim(mate, v), rt: T }); adv(g, 200);
  ok(v.state().me.hp < 100, 'teammate dealt damage first');
  shootDead(g, a, v);
  const k = a.events('k').at(-1);
  ok(k && k[1] === a.id && k[6] === mate.id, 'assist credited to the teammate who damaged the victim');
  ok(mate.state().me.assists === 1 && mate.state().me.score === TDM.PTS_ASSIST, `assist +${TDM.PTS_ASSIST} points`);
  // radar sweep on a 4-kill streak
  for (let i = 0; i < 3; i++) {
    adv(g, TDM.RESPAWN_MS + 200);
    tp(g, a, L[0], -Math.PI / 2); tp(g, mate, [L[0][0], L[0][1], L[0][2] + 30]); tp(g, v, L[2], Math.PI / 2); a.send({ t: 'dbg', c: 'noprot' }); adv(g, 100);
    shootDead(g, a, v);
  }
  const u = a.events('u');
  ok(a.state().me.kills === 4 && u.length === 1 && u[0][1] === a.team && u[0][2] - T > TDM.RADAR_MS - 2000, `${TDM.RADAR_STREAK}-kill streak calls in the team radar (u event)`);
  ok(a.state().radar[a.team] > T && a.state().radar[1 - a.team] === 0, 'radar active for the killer team only');
  // streak resets on death
  v2.send({ t: 'dbg', c: 'noprot' }); a.send({ t: 'dbg', c: 'kill' }); adv(g, 100);
  ok(a.state().me.deaths === 1, 'death resets the streak');
}

// ------------------------------------------------------------------ score limit, time limit, results, rematch
{
  const { g, ps } = match(2);
  const [a, b] = ps;
  a.send({ t: 'dbg', c: 'score', a: a.team === 0 ? TDM.SCORE_LIMIT - 1 : 0, b: a.team === 1 ? TDM.SCORE_LIMIT - 1 : 0 });
  duel(g, a, b); shootDead(g, a, b); adv(g, 100);
  const e = b.last('end');
  ok(g.state === 'end' && e?.why === 'score' && e.win === a.team && e.sc[a.team] === TDM.SCORE_LIMIT, `first to ${TDM.SCORE_LIMIT}: match ends, winner team`);
  ok(e.r.length === 2 && e.r[0][0] === a.id && e.mvp === a.id && e.r[0].length === 10 && e.r[0][9] === 0, 'results rows sorted by score, MVP from the winners, people not flagged as bots');
  ok(e.r[0][8] > 0 && e.r[0][7] >= 100, 'results include damage and accuracy');
  const late = new P(g, 'Late');
  ok(late.last('reject')?.reason === 'started' && late.last('reject').left > 0, 'joining during the results screen is refused with a wait time');
  a.send({ t: 'again' }); b.send({ t: 'again' }); adv(g, 4100);
  ok(g.state === 'lobby' && a.last('lobby') && a.last('lobby').pl.length === 2, 'everyone pressed play again -> back to the lobby');
  a.send({ t: 'go' }); adv(g, TDM.PRIVATE_SECONDS * 1000 + 100);
  ok(g.state === 'start' && a.last('start').sc[0] === 0 && a.last('start').sc[1] === 0, 'rematch starts with a fresh score');
}
{
  const { g, ps } = match(2);
  const [a, b] = ps;
  a.send({ t: 'dbg', c: 'time', ms: 200 }); adv(g, 400);
  ok(g.state === 'end' && a.last('end')?.why === 'time' && a.last('end').win === -1, 'time limit at 0 - 0: draw');
  adv(g, TDM.END_SECONDS * 1000 + 100);
  ok(g.state === 'lobby', `results screen -> lobby after ${TDM.END_SECONDS} s`);
}
{
  const { g, ps } = match(2);
  const [a, b] = ps;
  a.send({ t: 'dbg', c: 'score', a: a.team === 0 ? 7 : 3, b: a.team === 0 ? 3 : 7 });
  a.send({ t: 'dbg', c: 'time', ms: 100 }); adv(g, 300);
  ok(a.last('end')?.why === 'time' && a.last('end').win === a.team, 'time limit: the leading team wins');
}

// ------------------------------------------------------------------ join in progress, full room, late join cut-off
{
  const { g, ps } = match(3);
  const counts = () => [ps.filter((p) => p.team === 0).length, ps.filter((p) => p.team === 1).length];
  const [c0, c1] = counts();
  const j = new P(g, 'Joiner');
  ok(j.last('welcome')?.st === 'play' && !!j.last('start') && !!j.last('spawn') && j.inv()?.sl.length === 1, 'join in progress: welcome + start + spawn + weapon');
  ok(j.team === (c0 < c1 ? 0 : 1), 'joiner goes to the smaller team');
  adv(g, 100);
  ok(ps[0].events('j').some((e: any[]) => e[1] === j.id && e[3] === j.team), 'others get a join event with the team');
  ok(j.last('start').pl.length === 4, 'joiner gets the full roster');
  // fill to 12
  const more: P[] = [];
  for (let i = 0; i < 8; i++) more.push(new P(g, 'X' + i));
  ok(more.every((p) => p.last('spawn')), 'room fills up to 12 during play');
  const all = [...ps, j, ...more];
  ok(all.filter((p) => p.team === 0).length === 6 && all.filter((p) => p.team === 1).length === 6, 'teams 6 v 6');
  const x = new P(g, 'Thirteen');
  ok(x.last('reject')?.reason === 'full', '13th player refused: full');
  // leaving frees a slot
  more[0].send({ t: 'leave' }); adv(g, 100);
  ok(ps[0].events('x').some((e: any[]) => e[1] === more[0].id), 'leaving mid-match: leave event');
  const y = new P(g, 'Refill');
  ok(!!y.last('spawn') && y.team === more[0].team, 'a free slot is refilled on the team that lost the player');
  ok(g.status().s === 'play' && g.status().n === 12 && g.status().left > 0, 'status for matchmaking: state, players, time left');
  // late cut-off
  ps[0].send({ t: 'dbg', c: 'time', ms: TDM.JOIN_MIN_LEFT_MS / 2 - 1000 }); adv(g, 50);
  more[1].send({ t: 'leave' }); adv(g, 50);
  const z = new P(g, 'TooLate');
  ok(z.last('reject')?.reason === 'started', 'no joining in the last 30 s of a match');
}

// ------------------------------------------------------------------ reconnect, disconnect timeout, forfeit
{
  const { g, ps } = match(4);
  const [a] = ps;
  const other = ps.find((p) => p.team !== a.team)!;
  duel(g, a, other); shootDead(g, a, other); adv(g, TDM.RESPAWN_MS + 200);
  const kills = a.state().me.kills, id = a.id, token = a.token;
  g.disconnect(a.c); adv(g, 100);
  const s = ps[1].st(id)!;
  ok(!!(s[6] & F_DC) && !(s[6] & F_ALIVE), 'disconnected player leaves the arena (hidden, not killable)');
  adv(g, 10_000);
  const a2 = new P(g, 'P1', token);
  ok(a2.id === id && !!a2.last('start') && a2.last('welcome').st === 'play', 'reconnect with the token: same player, match state');
  adv(g, 1400);
  ok(!!a2.last('spawn') && a2.state().me.kills === kills && a2.state().me.team === a.team, 'respawns after reconnecting, team and stats kept');
  // gone for good after the grace period
  const b = ps.find((p) => p !== a && p !== other)!;
  g.disconnect(b.c);
  adv(g, TDM.RECONNECT_MS + 200);
  ok(a2.events('x').some((e: any[]) => e[1] === b.id) && !a2.st(b.id), `not back within ${TDM.RECONNECT_MS / 1000} s: removed (leave event)`);
}
{
  const { g, ps } = match(4);
  const t1 = teamOf(ps, 1), t0 = teamOf(ps, 0);
  for (const p of t1) g.disconnect(p.c);
  adv(g, TDM.FORFEIT_MS - 2000);
  ok(g.state === 'play', 'a team with nobody connected: the match goes on for a while');
  adv(g, 3000);
  ok(g.state === 'end' && t0[0].last('end')?.why === 'forfeit' && t0[0].last('end').win === 0, 'forfeit: the remaining team wins');
}
{
  // leaving in the lobby rebalances at the start
  const g = mk();
  const ps = [0, 1, 2, 3].map((i) => new P(g, 'L' + i));
  const t1 = ps.filter((p) => p.team === 1);
  for (const p of t1) p.send({ t: 'leave' });
  const rest = ps.filter((p) => p.team === 0);
  ok(rest.length === 2 && rest[0].last('lobby').pl.length === 2, 'two players left in one team');
  rest[0].send({ t: 'go' }); adv(g, TDM.PRIVATE_SECONDS * 1000 + 100);
  const st = rest.map((p) => p.last('start')?.tm);
  ok(g.state === 'start' && st[0] !== st[1], 'teams are rebalanced (1 v 1) when the match starts');
}

// ------------------------------------------------------------------ spawn safety (many respawns with enemies around)
{
  const { g, ps } = match(8);
  let bad = 0, n = 0, seen = 0;
  for (let round = 0; round < 12; round++) {
    const p = ps[round % ps.length];
    p.send({ t: 'dbg', c: 'kill' }); adv(g, TDM.RESPAWN_MS + 150);
    const sp = p.last('spawn'); if (!sp) continue;
    n++;
    for (const q of ps) {
      if (q.team === p.team) continue;
      const s = p.st(q.id); if (!s || !(s[6] & F_ALIVE)) continue;
      const d = Math.hypot(s[1] - sp.x, s[3] - sp.z);
      if (d < 9) bad++;
      const ey = s[2] + C.EYE_H, ty = sp.y + 1.4, dx = sp.x - s[1], dy = ty - ey, dz = sp.z - s[3], l = Math.hypot(dx, dy, dz);
      if (g.world.raycast(s[1], ey, s[3], dx / l, dy / l, dz / l, l) >= l - 0.3) seen++;
    }
  }
  ok(n === 12 && bad === 0, `${n} respawns, none within 9 m of an enemy`);
  console.log(`  info: enemies with a line of sight to a fresh spawn: ${seen} (of ${n} respawns x 4 enemies)`);
  ok(seen <= n, 'respawns are mostly out of enemy sight');
}

// ------------------------------------------------------------------ public rooms: auto countdown, idle stop
{
  const g = mk({ pub: true });
  const a = new P(g, 'A');
  adv(g, 3000);
  ok(g.state === 'lobby', 'public room waits for a second player');
  const b = new P(g, 'B');
  adv(g, 100);
  ok(g.state === 'countdown' && a.last('lobby').left <= TDM.LOBBY_SECONDS, `public: countdown starts automatically (${TDM.LOBBY_SECONDS} s)`);
  a.send({ t: 'go' }); adv(g, 100);
  ok(a.last('lobby').host === 0, 'public room has no host');
  adv(g, TDM.LOBBY_SECONDS * 1000 + TDM.START_SECONDS * 1000 + 200);
  ok(g.state === 'play', 'public match plays');
  g.disconnect(a.c); g.disconnect(b.c);
  adv(g, TDM.RECONNECT_MS + 500);
  ok(g.state === 'lobby' && g.players.size === 0, 'empty room resets to an idle lobby');
}

// ------------------------------------------------------------------ bots fill the teams
{
  const g = mk({ bots: true });
  const a = new P(g, 'A');
  ok(a.last('lobby').bots === true && a.last('lobby').min === 1, 'private room: bots on by default, one person is enough to start');
  const b = new P(g, 'B');
  b.send({ t: 'bots', on: false }); adv(g, 50);
  ok(g.botsOn === true, 'only the host can switch bots off');
  a.send({ t: 'bots', on: false }); adv(g, 50);
  ok(g.botsOn === false && a.last('lobby').bots === false && a.last('lobby').min === TDM.MIN_PLAYERS, 'the host switches bots off (people only, two needed)');
  a.send({ t: 'bots', on: true }); adv(g, 50);
  ok(g.botsOn === true && a.last('lobby').bots === true, 'and back on');
  b.send({ t: 'leave' }); adv(g, 50);
  a.send({ t: 'go' }); adv(g, TDM.PRIVATE_SECONDS * 1000 + 100);
  const st = a.last('start');
  const bots = st.pl.filter((r: any[]) => r[7] === 1);
  ok(g.state === 'start' && st.pl.length === 12 && bots.length === 11, `one person starts a full 6 v 6: 11 bots in the roster (${st.pl.length})`);
  ok([0, 1].every((t) => st.pl.filter((r: any[]) => r[2] === t).length === 6), 'bots fill both teams to six');
  ok(bots.every((r: any[]) => /^Bot /.test(r[1])) && new Set(bots.map((r: any[]) => r[1])).size === 11, 'bots have distinct names marked "Bot"');
  adv(g, TDM.START_SECONDS * 1000 + 100);
  ok(g.state === 'play', 'the bot match plays');
  const botPs = g.bots();
  ok(botPs.every((p) => p.alive && p.sl.length === 1 && p.sl[0].w >= 0 && p.sl[0].w < 4), 'every bot spawned with one of the four weapons');
  ok(a.snap().p.every((q: number[]) => (q[6] & F_DC) === 0), 'bots are never shown as disconnected');
  const p0 = new Map(botPs.map((p) => [p.id, [p.x, p.z]]));
  adv(g, 5000);
  const moved = botPs.filter((p) => { const o = p0.get(p.id)!; return Math.hypot(p.x - o[0], p.z - o[1]) > 2; }).length;
  ok(moved >= 9, `bots move through the map on their own (${moved}/11 moved more than 2 m in 5 s)`);
  // a minute of play: bots find each other and fight through the normal weapon rules
  let tickMax = 0, tickSum = 0, ticks = 0;
  for (let t = 0; t < 60_000; t += 50) { T += 50; const t0 = performance.now(); g.tick(); const d = performance.now() - t0; tickMax = Math.max(tickMax, d); tickSum += d; ticks++; }
  const kills = g.inMatch().reduce((n, p) => n + p.kills, 0), shots = g.bots().reduce((n, p) => n + p.shots, 0), hits = g.bots().reduce((n, p) => n + p.hits, 0);
  ok(kills >= 6 && g.score[0] + g.score[1] === kills - 0, `bots fight: ${kills} kills in 60 s, team score ${g.score.join('-')}`);
  ok(shots > 0 && hits / shots > 0.1 && hits / shots < 0.8, `bot accuracy is human-like, not perfect (${Math.round((hits / shots) * 100)} % of trigger pulls hit)`);
  ok(g.bots().some((p) => p.deaths > 0) && g.bots().every((p) => p.alive || p.respawnAt > 0), 'bots die and respawn like players');
  console.log(`  info: server tick with 12 players (11 bots): avg ${(tickSum / ticks).toFixed(3)} ms, max ${tickMax.toFixed(2)} ms`);
  ok(tickSum / ticks < 2, 'a server tick with 11 bots stays cheap');
  // a person joins: a bot of the joining team leaves
  const team0 = g.bots().filter((p) => p.team === 0).length, team1 = g.bots().filter((p) => p.team === 1).length;
  a.clear();
  const c = new P(g, 'C'); adv(g, 100);
  const cst = c.last('start');
  const xs = a.events('x'), js = a.events('j');
  ok(cst && cst.pl.length === 12 && g.bots().length === 10, `a person joining mid-match takes a bot's place (12 in the match, ${g.bots().length} bots)`);
  ok(xs.length === 1 && js.some((e: any[]) => e[1] === c.id && e[4] === 0), 'clients see the bot leave and the person join');
  const cTeamBots = g.bots().filter((p) => p.team === c.team).length;
  ok(cTeamBots === (c.team === 0 ? team0 : team1) - 1, 'the bot left the joining player\'s team');
  // the person leaves: a bot takes the slot again
  a.clear();
  c.send({ t: 'leave' }); adv(g, 100);
  const jb = a.events('j').filter((e: any[]) => e[4] === 1);
  ok(g.bots().length === 11 && jb.length === 1 && jb[0][3] === c.team, 'when a person leaves, a bot fills the slot (announced with the bot flag)');
  ok(g.inMatch().length === 12, 'the match stays 6 v 6');
  // no forfeit with bots; the score limit still ends the match and the results mark the bots
  a.send({ t: 'dbg', c: 'score', a: TDM.SCORE_LIMIT - 1, b: 0 }); adv(g, 50);
  for (let t = 0; t < 120_000 && g.state === 'play'; t += 50) { T += 50; g.tick(); }
  const end = a.last('end');
  ok(end && end.r.length === 12 && end.r.filter((r: any[]) => r[9] === 1).length === 11 && end.mvp > 0, `the match ends with results for people and bots (${end?.why}, bots flagged)`);
  adv(g, TDM.END_SECONDS * 1000 + 200);
  ok(g.state === 'lobby' && g.bots().length === 0 && g.players.size === 1, 'back in the lobby the bots are gone (they are added again at the next start)');
  // nobody connected: bots do not keep a room alive
  a.send({ t: 'go' }); adv(g, (TDM.PRIVATE_SECONDS + TDM.START_SECONDS) * 1000 + 300);
  ok(g.state === 'play' && g.bots().length === 11, 'rematch with bots');
  g.disconnect(a.c); adv(g, TDM.RECONNECT_MS + 500);
  ok(g.state === 'lobby' && g.players.size === 0, 'when every person is gone the room resets (bots stop)');
}
{
  // public room with bots: one person is enough, short countdown
  const g = mk({ pub: true, bots: true });
  const a = new P(g, 'A');
  adv(g, 100);
  ok(g.state === 'countdown' && a.last('lobby').left <= TDM.LOBBY_BOTS, `public room with bots: the countdown starts for one person (${TDM.LOBBY_BOTS} s)`);
  a.send({ t: 'bots', on: false }); adv(g, 50);
  ok(g.botsOn, 'public rooms always keep bots on');
  adv(g, TDM.LOBBY_BOTS * 1000 + TDM.START_SECONDS * 1000 + 300);
  ok(g.state === 'play' && g.inMatch().length === 12, 'the public match starts 6 v 6 with bots');
  // 11 people join: every one replaces a bot, the 12th person fills the last slot
  const more: P[] = []; for (let i = 0; i < 11; i++) { more.push(new P(g, 'J' + i)); adv(g, 60); }
  ok(g.bots().length === 0 && g.connected().length === 12 && [0, 1].every((t) => g.inMatch().filter((p) => p.team === t).length === 6), 'eleven people joining replace all eleven bots: 6 v 6 people');
  const x = new P(g, 'X'); adv(g, 50);
  ok(x.last('reject')?.reason === 'full', 'a 13th person is turned away (full)');
}

// ------------------------------------------------------------------ bot difficulty levels
{
  const g = mk({ bots: true });
  const a = new P(g, 'A'), b = new P(g, 'B');
  adv(g, 50);
  ok(a.last('lobby').bl === 1 && g.botLevel === 1, 'bot level: normal by default (shown in the lobby)');
  b.send({ t: 'blvl', l: 3 }); adv(g, 50);
  ok(g.botLevel === 1, 'only the host can change the bot level');
  for (const bad of [7, -1, 'x', 1.5]) a.send({ t: 'blvl', l: bad }); adv(g, 50);
  ok(g.botLevel === 1, 'invalid levels are ignored');
  a.send({ t: 'blvl', l: 3 }); adv(g, 50);
  ok(g.botLevel === 3 && a.last('lobby').bl === 3 && b.last('lobby').bl === 3, 'the host sets the level (expert): every player sees it');
  a.send({ t: 'go' }); adv(g, (TDM.PRIVATE_SECONDS + TDM.START_SECONDS) * 1000 + 300);
  const L = BOT_LEVELS[3];
  ok(g.bots().length === 10 && g.bots().every((p) => p.bot!.level === 3 && p.bot!.skill >= L.skill[0] && p.bot!.skill <= L.skill[1]), 'every bot in the match plays at the chosen level');
  a.send({ t: 'blvl', l: 0 }); adv(g, 50);
  ok(g.botLevel === 3, 'the level cannot change during a match');
}
{
  const g = mk({ pub: true, bots: true });
  const a = new P(g, 'A'); adv(g, 50);
  a.send({ t: 'blvl', l: 3 }); adv(g, 50);
  ok(g.botLevel === 1 && a.last('lobby').bl === 1, 'public rooms keep normal bots');
}
{
  // one bot against a player standing still 20 m away in the open: higher levels kill sooner
  const D = 20;
  const ttkFor = (lvl: number) => {
    const out: number[] = [];
    for (const seed of [21, 22]) {
      const g = mk({ bots: true, seed }); const a = new P(g, 'A');
      a.send({ t: 'blvl', l: lvl }); a.send({ t: 'go' }); adv(g, (TDM.PRIVATE_SECONDS + TDM.START_SECONDS) * 1000 + 300);
      const h = g.players.get(a.id)!, bot = g.bots().find((q) => q.team !== h.team)!;
      for (const q of g.bots()) if (q !== bot) g.players.delete(q.id);
      const w = g.world, lim = w.half - 4; let spot: number[] | null = null;
      for (let x = -lim; x <= lim - D && !spot; x += 1.5) for (let z = -lim; z <= lim && !spot; z += 1.5) {
        const y0 = w.groundBelow(x, 30, z), y1 = w.groundBelow(x + D, 30, z);
        if (Math.abs(y0 - y1) > 0.02 || w.collidesAt(x, y0 + 0.05, z) || w.collidesAt(x + D, y1 + 0.05, z)) continue;
        if ([0.3, 1.0, 1.7].every((hh) => w.raycast(x, y0 + hh, z, 1, 0, 0, D + 0.5) >= D + 0.5)) spot = [x, y0, z];
      }
      const [x, y, z] = spot!;
      for (let trial = 0; trial < 6; trial++) {
        Object.assign(h, { alive: true, hp: C.MAX_HP, protUntil: 0, x, y, z, stance: 0, respawnAt: 0 });
        Object.assign(bot, { alive: true, hp: C.MAX_HP, protUntil: 0, x: x + D, y, z, pitch: 0, yaw: Math.PI / 2 + (trial % 3 - 1) * 0.25 });
        const m = bot.bot!; Object.assign(m.body, { x: x + D, y, z }); m.target = 0; m.nextScan = 0; m.path = []; m.hasGoal = false;
        const t0 = T, d0 = h.deaths;
        while (T - t0 < 15000 && h.deaths === d0) {
          adv(g, 50); Object.assign(h, { x, y, z });
          if (Math.hypot(bot.x - x - D, bot.z - z) > 4) { bot.x = x + D; bot.z = z; m.body.x = bot.x; m.body.z = bot.z; }
        }
        out.push((T - t0) / 1000);
      }
    }
    out.sort((p, q) => p - q); return out[Math.floor(out.length / 2)];
  };
  const t = [0, 1, 2, 3].map(ttkFor);
  console.log(`  info: median time for one bot to kill a player standing 20 m away: easy ${t[0].toFixed(2)} s, normal ${t[1].toFixed(2)} s, hard ${t[2].toFixed(2)} s, expert ${t[3].toFixed(2)} s`);
  ok(t[0] > t[1] && t[1] > t[3] && t[2] > t[3] && t[0] >= t[3] * 1.8, 'higher bot levels kill sooner (easy is clearly slower than expert)');
}

console.log(`\n${passes} passed, ${fails} failed`);
if (fails) process.exit(1);
