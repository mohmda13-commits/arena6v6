// Battle royale rules: deterministic tests against the authoritative Game with an injected clock (no network).
// Run: npx tsx tests/br.test.ts
import { Game } from '../server/src/game';
import { BR, HEALS, ARMOR, AMMO, K_WEAPON, K_AMMO, K_HEAL, K_ARMOR, F_ALIVE, F_DC, ZONE_PHASES, zoneCircle, outside, type Inv } from '../shared/br';
import { WEAPONS, PISTOL } from '../shared/weapons';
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
  me() { return this.snap()?.p.find((q: number[]) => q[0] === this.id); }
}
function adv(g: Game, ms: number) { for (let t = 0; t < ms; t += 50) { T += 50; g.tick(); } }
const mk = (o: Record<string, unknown> = {}) => new Game('t', { now, manual: true, test: true, seed: 7, ...o });
/** test-only item drop; returns the new item */
function put(g: Game, p: P, k: number, s: number, r: number, q: number, x: number, y: number, z: number) {
  p.send({ t: 'dbg', c: 'item', k, s, r, q, x, y, z }); adv(g, 50);
  return [...g.items.values()].reduce((m, it) => (it.id > m.id ? it : m));
}

/** start a private match with n players (host presses start) */
function match(n: number, o: Record<string, unknown> = {}) {
  const g = mk(o), ps: P[] = [];
  for (let i = 0; i < n; i++) ps.push(new P(g, 'P' + (i + 1)));
  ps[0].send({ t: 'go' }); adv(g, BR.PRIVATE_SECONDS * 1000 + 100);
  adv(g, BR.START_SECONDS * 1000 + 100);
  return { g, ps };
}
// two open spots 9 m apart with a clear line of sight (found on the real map)
function openPair(g: Game) {
  const w = g.world;
  for (let x = -70; x <= 70; x += 3) for (let z = -70; z <= 70; z += 3) {
    const y = w.terrainAt(x, z), y2 = w.terrainAt(x + 9, z);
    if (Math.abs(y) > 0.01 || Math.abs(y2) > 0.01) continue;
    if (w.collidesAt(x, y, z) || w.collidesAt(x + 9, y2, z)) continue;
    let clear = true;
    for (const h of [0.5, 1.0, 1.6]) if (w.raycast(x, y + h, z, 1, 0, 0, 9) < 9) clear = false;
    if (clear) return [[x, y, z], [x + 9, y2, z]] as const;
  }
  throw new Error('no open pair');
}
const aim = (a: P, b: P, h = 1.0) => {
  const pa = a.me(), pb = b.me();
  const ox = pa[1], oy = pa[2] + C.EYE_H, oz = pa[3];
  const dx = pb[1] - ox, dy = pb[2] + h - oy, dz = pb[3] - oz, l = Math.hypot(dx, dy, dz);
  return [dx / l, dy / l, dz / l];
};
const yawTo = (a: number[], b: number[]) => Math.atan2(-(b[0] - a[0]), -(b[2] - a[2]));

// ------------------------------------------------------------------ lobby / private room
{
  const g = mk();
  const a = new P(g, 'Alice');
  ok(a.id > 0 && a.last('welcome')?.st === 'lobby' && a.last('welcome')?.pub === false, 'join private room -> welcome in lobby');
  ok(a.last('lobby')?.host === a.id, 'first player is the host');
  a.send({ t: 'go' }); adv(g, 100);
  ok(g.state === 'lobby', 'host cannot start alone (minimum 2 players)');
  const b = new P(g, 'Bob<script>');
  ok(a.last('lobby')?.pl.length === 2 && b.last('lobby')?.pl.some((p: any) => p.name === 'Bobscript'), 'lobby list shows both real players (names sanitized)');
  b.send({ t: 'go' }); adv(g, 100);
  ok(g.state === 'lobby', 'non-host cannot start');
  a.send({ t: 'go' }); adv(g, 100);
  ok(g.state === 'countdown' && a.last('lobby')?.st === 'countdown' && a.last('lobby')?.left === BR.PRIVATE_SECONDS, 'host start -> countdown ' + BR.PRIVATE_SECONDS + 's');
  adv(g, BR.PRIVATE_SECONDS * 1000);
  ok(g.state === 'start', 'countdown -> start (players placed, frozen)');
  const sa = a.last('start'), sb = b.last('start');
  ok(!!sa && !!sb && Math.hypot(sa.x - sb.x, sa.z - sb.z) >= 12, `distinct start points (${sa && Math.hypot(sa.x - sb.x, sa.z - sb.z).toFixed(1)} m apart)`);
  ok(a.last('loot')?.it.length > 60, `loot spawned on the map (${a.last('loot')?.it.length} items)`);
  ok(a.inv()?.sl[0]?.[0] === PISTOL && a.inv()?.am[0] === 24 && a.inv()?.sl[1] === null, 'everyone starts with a pistol + 24 light ammo');
  const late = new P(g, 'Late');
  ok(late.last('reject')?.reason === 'started' && late.c.closed && !g.players.has(late.id), 'late join rejected after the match started');
  // frozen during start
  a.send({ t: 'i', x: sa.x + 1, y: sa.y, z: sa.z, yaw: 0, pitch: 0 }); adv(g, 50);
  ok(!!a.last('corr') && Math.abs(a.me()[1] - sa.x) < 0.01, 'movement blocked during the start freeze');
  adv(g, BR.START_SECONDS * 1000);
  ok(g.state === 'play' && !!a.last('zone') && a.last('zone').i === 0, 'GO -> play, safe zone phase 0 sent');
  ok(a.snap()?.ph === 'play' && a.snap()?.al === 2 && a.snap()?.y[0] === 100 && !a.snap()?.sp, 'snapshot: alive count, own hp; no spectator data for the living');
}

// ------------------------------------------------------------------ pickups, swap, armor, heals, race
{
  const { g, ps: [a, b] } = match(2);
  const [pa, pb] = openPair(g);
  a.send({ t: 'dbg', c: 'tp', x: pa[0], y: pa[1], z: pa[2] });
  b.send({ t: 'dbg', c: 'tp', x: pa[0] + 1, y: pa[1], z: pa[2] });
  adv(g, 100);
  // race: both grab the same weapon in the same tick
  const item = put(g, a, K_WEAPON, 0, 2, 30, pa[0] + 0.5, pa[1], pa[2]);
  ok(!!item && a.snap().ev.some((e: any[]) => e[0] === 'L' && e[1] === item.id), 'new ground item broadcast to clients');
  a.clear(); b.clear();
  a.send({ t: 'pk', id: item.id }); b.send({ t: 'pk', id: item.id }); adv(g, 50);
  const aGot = a.inv()?.sl.some((s) => s?.[0] === 0), bGot = b.inv()?.sl.some((s) => s?.[0] === 0);
  ok(aGot !== !!bGot && (!!b.last('note') || !!a.last('note')), 'simultaneous pickup: exactly one player gets the item, the other is told it is gone');
  ok(!g.items.has(item.id) && a.snap().ev.some((e: any[]) => e[0] === 'R' && e[1] === item.id), 'picked item removed for everyone');
  const winner = aGot ? a : b;
  ok(winner.inv().sl[1]?.[0] === 0 && winner.inv().sl[1]?.[1] === 2 && winner.inv().cur === 1, 'weapon goes to the free slot and is equipped (rarity kept)');
  // swap: pick SMG with both slots full -> current weapon dropped
  const smg = put(g, winner, K_WEAPON, 1, 0, 32, pa[0] + 0.5, pa[1], pa[2] + 0.5);
  winner.send({ t: 'pk', id: smg.id }); adv(g, 50);
  ok(winner.inv().sl[1]?.[0] === 1 && [...g.items.values()].some((it) => it.k === K_WEAPON && it.s === 0 && it.r === 2 && Math.hypot(it.x - smg.x, it.z - smg.z) < 0.01), 'swap: new weapon replaces the held one, old one dropped on the ground');
  // ammo (partial pickup when full)
  const sh = put(g, winner, K_AMMO, 2, 0, 50, pa[0], pa[1], pa[2] + 0.4);
  winner.send({ t: 'pk', id: sh.id }); adv(g, 50);
  ok(winner.inv().am[2] === AMMO[2].max && g.items.get(sh.id)?.q === 50 - AMMO[2].max, 'ammo capped by the bag; the rest stays on the ground');
  // armor
  const ar = put(g, winner, K_ARMOR, 2, 2, 75, pa[0], pa[1], pa[2] - 0.4);
  winner.send({ t: 'pk', id: ar.id }); adv(g, 50);
  ok(winner.inv().ar[0] === 2 && winner.inv().ar[1] === 75, 'armor level 2 equipped (75 armor)');
  const ar1 = put(g, winner, K_ARMOR, 1, 1, 50, pa[0], pa[1], pa[2] - 0.6);
  winner.clear(); winner.send({ t: 'pk', id: ar1.id }); adv(g, 50);
  ok(winner.last('note')?.k === 'worse' && g.items.has(ar1.id), 'worse armor is refused');
  // far / blocked pickup
  const far = put(g, winner, K_HEAL, 0, 0, 3, pa[0] + 6, pa[1], pa[2]);
  winner.clear(); winner.send({ t: 'pk', id: far.id }); adv(g, 50);
  ok(winner.last('note')?.k === 'far' && g.items.has(far.id), 'pickup out of reach refused by the server');
  // heals: bandage restores up to its cap, takes time, cancelled by firing
  const band = put(g, winner, K_HEAL, 0, 0, 3, pa[0], pa[1], pa[2] + 0.2);
  winner.send({ t: 'pk', id: band.id }); winner.send({ t: 'dbg', c: 'hp', v: 40 }); adv(g, 50);
  winner.send({ t: 'use', h: 0 }); adv(g, 1000);
  ok(winner.inv().use?.[0] === 0 && winner.snap().y[0] === 40, 'heal in progress (not instant)');
  adv(g, HEALS[0].ms);
  ok(winner.snap().y[0] === 55 && winner.inv().h[0] === 2 && winner.inv().use === null, 'bandage: +15 hp after its use time, one consumed');
  winner.send({ t: 'dbg', c: 'hp', v: 100 }); winner.clear(); winner.send({ t: 'use', h: 0 }); adv(g, 50);
  ok(winner.last('note')?.k === 'noneed', 'cannot heal at full health');
}

// ------------------------------------------------------------------ combat, armor absorption, fire rate, elimination, win
{
  const { g, ps: [a, b] } = match(2);
  const [pa, pb] = openPair(g);
  a.send({ t: 'dbg', c: 'tp', x: pa[0], y: pa[1], z: pa[2] });
  b.send({ t: 'dbg', c: 'tp', x: pb[0], y: pb[1], z: pb[2] });
  adv(g, 700); // history settles
  a.send({ t: 'i', x: pa[0], y: pa[1], z: pa[2], yaw: yawTo(pa as any, pb as any), pitch: 0 });
  b.send({ t: 'dbg', c: 'armor', l: 1, v: 50 }); adv(g, 100);
  a.clear(); b.clear();
  a.send({ t: 's', d: aim(a, b, 1.0), rt: T }); adv(g, 50);
  const hit = a.last('hit');
  ok(!!hit && hit.dmg === WEAPONS[PISTOL].dmg && hit.ab === WEAPONS[PISTOL].dmg && b.snap().y[0] === 100 && b.snap().y[1] === 50 - WEAPONS[PISTOL].dmg, 'armor absorbs damage before health');
  ok(!!b.last('dmg') && b.last('dmg').from === a.id, 'victim gets a damage indicator with the shooter position');
  ok(a.snap().ev.some((e: any[]) => e[0] === 'f' && e[1] === a.id && e[8] === 1), 'shot event (tracer, flesh hit) broadcast');
  // fire rate: 10 pistol shots in the same instant -> server only accepts what the weapon can fire
  const mag0 = a.inv().sl[0]![2];
  for (let i = 0; i < 10; i++) a.send({ t: 's', d: aim(a, b, 1.0), rt: T });
  adv(g, 50);
  const fired = mag0 - a.inv().sl[0]![2];
  ok(fired >= 1 && fired <= 2, `fire-rate limit enforced (${fired} of 10 burst shots accepted)`);
  // shooting through a wall is impossible: server raycasts the world
  // headshot kill with a sniper
  a.send({ t: 'dbg', c: 'give', w: 2, r: 0 }); adv(g, 50);
  a.send({ t: 'sw', s: 1 }); adv(g, 500);
  b.send({ t: 'dbg', c: 'armor', l: 0, v: 0 }); adv(g, 1300);
  a.clear(); b.clear();
  a.send({ t: 's', d: aim(a, b, 1.62), rt: T }); adv(g, 50);
  ok(a.last('hit')?.kill === true && a.last('hit')?.head === true, 'sniper headshot eliminates');
  const el = b.last('elim');
  ok(!!el && el.by === a.id && el.place === 2 && el.n === 2, 'eliminated player told who/placement (#2 of 2)');
  ok(a.snap()?.ev.some((e: any[]) => e[0] === 'k' && e[1] === a.id && e[2] === b.id && e[3] === 1), 'kill feed event');
  const end = a.last('end');
  ok(g.state === 'end' && !!end && end.win.length === 1 && end.win[0] === a.id, 'last survivor wins -> match ends automatically');
  ok(end?.r[0][0] === a.id && end.r[0][2] === 1 && end.r[0][3] === 1 && end.r[1][2] === 2, 'results: placement + kills');
  ok([...g.items.values()].some((it) => it.k === K_WEAPON && it.s === PISTOL && Math.hypot(it.x - pb[0], it.z - pb[2]) < 2), 'eliminated player drops their loot');
  // results -> both press "play again" -> lobby early
  a.send({ t: 'again' }); b.send({ t: 'again' }); adv(g, 4100);
  ok(g.state === 'lobby' && a.last('lobby')?.st === 'lobby', 'everyone ready -> room back to the lobby (rematch)');
  a.send({ t: 'go' }); adv(g, (BR.PRIVATE_SECONDS + BR.START_SECONDS) * 1000 + 200);
  ok(g.state === 'play' && g.matches === 2 && a.inv()?.sl[0]?.[0] === PISTOL && a.snap().y[0] === 100 && g.aliveCount() === 2, 'second match starts fresh (health, inventory, players)');
}

// ------------------------------------------------------------------ spectators, leave, reconnect, disconnect timeout
{
  const { g, ps: [a, b, c] } = match(3);
  c.send({ t: 'dbg', c: 'kill' }); adv(g, 50);
  ok(!!c.snap()?.sp && c.snap().sp.length === 2 && !a.snap()?.sp, 'spectator gets live hp of remaining players; the living do not');
  ok(c.snap().p.length === 3 && (c.snap().p.find((q: number[]) => q[0] === c.id)[6] & F_ALIVE) === 0, 'spectator still receives the match');
  c.send({ t: 's', d: [0, 0, -1], rt: T }); c.send({ t: 'pk', id: [...g.items.keys()][0] }); adv(g, 50);
  ok(g.aliveCount() === 2, 'dead player cannot act');
  // reconnect
  const tok = b.token;
  g.disconnect(b.c); adv(g, 100);
  ok((a.me() && a.snap().p.find((q: number[]) => q[0] === b.id)[6] & F_DC) !== 0 && g.aliveCount() === 2, 'disconnected player keeps their body (flag DC) during the grace period');
  const b2 = new P(g, 'Bob', tok);
  ok(b2.id === b.id && !!b2.last('start') && !!b2.last('loot') && !!b2.last('inv') && !!b2.last('zone'), 'reconnect with token restores the match (start/loot/inventory/zone)');
  adv(g, 100);
  ok((a.snap().p.find((q: number[]) => q[0] === b.id)[6] & F_DC) === 0, 'reconnected: DC flag cleared');
  g.disconnect(b2.c); adv(g, BR.RECONNECT_MS - 1000);
  ok(g.aliveCount() === 2, 'still alive before the reconnect deadline');
  adv(g, 1500);
  ok(g.state === 'end' && a.last('end')?.win[0] === a.id, 'not back within 30 s -> eliminated, last survivor wins');
  ok(a.last('end').r.find((r: any[]) => r[0] === b.id)[2] === 2 && a.last('end').r.find((r: any[]) => r[0] === c.id)[2] === 3, 'placements #2 and #3 correct');
}
{
  const { g, ps: [a, b] } = match(2);
  b.send({ t: 'leave' }); adv(g, 50);
  ok(g.state === 'end' && a.last('end')?.win[0] === a.id && b.c.closed, 'leaving mid-match = immediate elimination; opponent wins');
}

// ------------------------------------------------------------------ safe zone: shrink, damage, escalation, draw
{
  const { g, ps: [a, b] } = match(2);
  const z0 = a.last('zone');
  ok(z0.t1 - z0.t0 === ZONE_PHASES[0][1] * 1000 && z0.t0 - T <= ZONE_PHASES[0][0] * 1000, 'zone timing from the server (wait, shrink)');
  let total = 0; for (const p of ZONE_PHASES) total += p[0] + p[1];
  ok(total / 60 >= 5 && total / 60 <= 8, `full zone cycle ${(total / 60).toFixed(1)} min (target 5–8)`);
  adv(g, (ZONE_PHASES[0][0] + ZONE_PHASES[0][1]) * 1000 + 100);
  const z1 = a.last('zone');
  ok(z1.i === 1 && z1.a[2] === ZONE_PHASES[0][2] && z1.dps > z0.dps, 'next phase: smaller circle, more damage');
  ok(Math.hypot(z1.b[0] - z1.a[0], z1.b[1] - z1.a[1]) + z1.b[2] <= z1.a[2] + 0.01, 'next circle inside the current one');
  // place a outside, b inside
  const c = { x: z1.a[0], z: z1.a[1], r: z1.a[2] };
  const ang = Math.atan2(-c.z, -c.x);
  let ox = 0, oz = 0;
  for (let d = c.r + 2; d < 200; d += 1) { ox = c.x + Math.cos(ang + Math.PI) * d; oz = c.z + Math.sin(ang + Math.PI) * d; if (Math.abs(ox) < 77 && Math.abs(oz) < 77) break; }
  for (let d = c.r + 2; Math.abs(ox) > 77 || Math.abs(oz) > 77 || !outside(c, ox, oz); d += 1) { ox = c.x + Math.cos(ang) * d; oz = c.z + Math.sin(ang) * d; if (d > 300) break; }
  if (Math.abs(ox) > 77 || Math.abs(oz) > 77) { ox = Math.sign(c.x || 1) * -76; oz = Math.sign(c.z || 1) * -76; }
  a.send({ t: 'dbg', c: 'tp', x: ox, y: g.world.groundBelow(ox, 60, oz), z: oz });
  b.send({ t: 'dbg', c: 'tp', x: c.x, y: g.world.groundBelow(c.x, 60, c.z), z: c.z });
  a.send({ t: 'dbg', c: 'hp', v: 100 }); b.send({ t: 'dbg', c: 'hp', v: 100 }); // the shrinking phase may already have hurt them
  adv(g, 3000);
  const outsideNow = outside(zoneCircle(g.zone!, T), ox, oz);
  ok(outsideNow && a.snap().y[0] <= 100 - 2 * 2 && a.snap().y[0] >= 100 - 2 * 4 && b.snap().y[0] === 100, `outside the zone loses health (${a.snap().y[0]} hp), inside is safe`);
  // draw: both at 1 hp outside -> eliminated in the same tick
  b.send({ t: 'dbg', c: 'tp', x: ox, y: g.world.groundBelow(ox, 60, oz), z: oz });
  a.send({ t: 'dbg', c: 'hp', v: 1 }); b.send({ t: 'dbg', c: 'hp', v: 1 });
  g.players.forEach((p: any) => (p.zoneAcc = 0));
  adv(g, 1500);
  const e = a.last('end');
  ok(g.state === 'end' && e?.win.length === 2 && e.r.every((r: any[]) => r[2] === 1), 'simultaneous elimination = draw: both placed #1');
}

// ------------------------------------------------------------------ public room countdown, capacity, spawns for 12
{
  const g = mk({ pub: true });
  const ps = [new P(g, 'A'), new P(g, 'B')];
  adv(g, 100);
  ok(g.state === 'countdown' && ps[0].last('lobby')?.left <= BR.LOBBY_SECONDS && ps[0].last('lobby')?.host === 0, 'public room: countdown starts automatically with 2 players (no host)');
  for (let i = 0; i < 6; i++) ps.push(new P(g, 'X' + i));
  adv(g, 100);
  ok(Math.ceil((g.countdownAt - T) / 1000) <= BR.LOBBY_BUSY, '8 players: countdown shortened');
  for (let i = 0; i < 4; i++) ps.push(new P(g, 'Y' + i));
  adv(g, 100);
  ok(ps.length === 12 && Math.ceil((g.countdownAt - T) / 1000) <= BR.LOBBY_FULL, '12 players (full): countdown ' + BR.LOBBY_FULL + 's');
  const extra = new P(g, 'Extra');
  ok(extra.last('reject')?.reason === 'full', '13th player rejected: room full');
  g.disconnect(ps[11].c); ps.pop(); adv(g, 100);
  ok(g.connected().length === 11, 'leaving the lobby frees the slot');
  ps.push(new P(g, 'Z')); adv(g, BR.LOBBY_FULL * 1000 + 100);
  ok(g.state === 'start' && g.matchN === 12, 'match starts with 12 real players');
  const st = ps.map((p) => p.last('start'));
  let md = Infinity;
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) md = Math.min(md, Math.hypot(st[i].x - st[j].x, st[i].z - st[j].z));
  ok(md >= 12, `12 start points spread out (min ${md.toFixed(1)} m)`);
  ok(st.every((s) => !g.world.collidesAt(s.x, s.y + 0.05, s.z)), 'no start point inside geometry');
  // loot sanity
  const items = [...g.items.values()];
  ok(items.every((it) => !g.world.collidesAt(it.x, it.y + 0.05, it.z, 0.1, 0.4)), `all ${items.length} items reachable (not inside walls)`);
  const rar = new Set(items.filter((it) => it.k === K_WEAPON).map((it) => it.r));
  ok(rar.size >= 3, `several rarity tiers in the loot (${[...rar].sort().join(',')})`);
}

// ------------------------------------------------------------------ anti-cheat / robustness
{
  const g = new Game('t', { now, manual: true, seed: 3 }); // production options: no test hooks
  const a = new P(g, 'A'), b = new P(g, 'B');
  a.send({ t: 'dbg', c: 'go' }); adv(g, 100);
  ok(g.state === 'lobby', 'debug commands ignored on production rooms');
  a.send({ t: 'go' }); adv(g, (BR.PRIVATE_SECONDS + BR.START_SECONDS) * 1000 + 200);
  const s = a.last('start');
  a.clear();
  a.send({ t: 'i', x: s.x + 15, y: s.y, z: s.z, yaw: 0, pitch: 0 }); adv(g, 50);
  ok(!!a.last('corr') && Math.abs(a.me()[1] - s.x) < 0.01, 'teleport rejected (server correction)');
  a.clear();
  a.send({ t: 'i', x: s.x, y: s.y + 6, z: s.z, yaw: 0, pitch: 0 }); adv(g, 50);
  ok(!!a.last('corr'), 'flying rejected');
  a.send({ t: 'i', x: 1e9, y: NaN, z: s.z, yaw: 0, pitch: 0 } as any); adv(g, 50);
  ok(Number.isFinite(a.me()[1]) && Math.abs(a.me()[1]) <= 80, 'invalid numbers ignored');
  a.on('{bad json'); a.on('x'.repeat(5000)); a.on(JSON.stringify({ t: 'pk', id: 'abc' }));
  ok(g.state === 'play', 'malformed / oversized messages ignored');
  let n = 0; const before = a.c.msgs.length;
  for (let i = 0; i < 200; i++) { a.send({ t: 'ping', c: i }); n++; }
  const pongs = a.c.msgs.slice(before).filter((m) => m.t === 'pong').length;
  ok(pongs <= 90, `flood limited (${pongs}/${n} handled in one second)`);
  ok(b.snap()?.y[0] === 100, 'other player unaffected');
}

// ------------------------------------------------------------------ room isolation (in-process)
{
  const g1 = mk(), g2 = mk();
  const a = new P(g1, 'A'), b = new P(g1, 'B'), c = new P(g2, 'C');
  a.send({ t: 'go' }); adv(g1, (BR.PRIVATE_SECONDS + 1) * 1000);
  ok(g1.state === 'start' && g2.state === 'lobby' && !c.last('start') && c.last('lobby')?.pl.length === 1, 'rooms are isolated');
}

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
