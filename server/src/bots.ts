// Server-side bots that fill the free slots of a team deathmatch room. They play through the same rules as people:
// they move with the shared physics on the navigation grid, see enemies only with a clear line of sight, need a
// reaction time, aim with a human-like error that settles over time, and shoot through the normal weapon code
// (fire rate, magazine, reloads, damage fall-off, lag compensation for the victims).
import * as C from '../../shared/constants';
import { WEAPONS } from '../../shared/weapons';
import { CLASSES, BOT_LEVELS, BOT_LEVEL_DEFAULT } from '../../shared/tdm';
import { dirFromAngles, type World, type Body } from '../../shared/physics';
import type { NavGrid } from '../../shared/nav';
import type { Player } from './game';

export const BOT_NAMES = ['Rami', 'Saif', 'Nasser', 'Fahad', 'Khalid', 'Omar', 'Yousef', 'Hamad', 'Turki', 'Ziad', 'Majed', 'Badr', 'Faisal', 'Sultan'];

export interface BotMind {
  skill: number; // 0..1: reaction, aim and movement quality
  level: number; reactK: number; errK: number; hearK: number; scanK: number; headP: number; aimHead: boolean; // difficulty (BOT_LEVELS)
  body: Body;
  path: number[]; pi: number; goalX: number; goalY: number; goalZ: number; hasGoal: boolean; goalUntil: number; repathAt: number;
  target: number; seenAt: number; visibleAt: number; react: number;
  lastSeenX: number; lastSeenY: number; lastSeenZ: number; lastSeenT: number;
  heardX: number; heardZ: number; heardT: number;
  errYaw: number; errPitch: number;
  strafe: number; strafeUntil: number; crouchUntil: number;
  burst: number; pauseUntil: number;
  nextScan: number;
  stuckSince: number; checkX: number; checkZ: number; checkT: number; jump: boolean; wiggleUntil: number;
}

export interface BotCtx {
  world: World; nav: NavGrid; rnd: () => number; players: Map<number, Player>;
  botFire(p: Player, dirs: number[], now: number): void;
  botReload(p: Player, now: number): void;
}

/** weighted loadout pick: assault 35 %, rusher 30 %, breacher 20 %, sniper 15 % */
export function botClass(rnd: () => number) {
  const r = rnd();
  const id = r < 0.35 ? 'assault' : r < 0.65 ? 'rusher' : r < 0.85 ? 'breacher' : 'sniper';
  return Math.max(0, CLASSES.findIndex((c) => c.id === id));
}

/** set a bot's difficulty: rolls its skill inside the level's range */
export function applyLevel(m: BotMind, level: number, rnd: () => number) {
  const L = BOT_LEVELS[Math.max(0, Math.min(BOT_LEVELS.length - 1, level | 0))];
  m.level = level; m.skill = L.skill[0] + rnd() * (L.skill[1] - L.skill[0]);
  m.reactK = L.react; m.errK = L.err; m.hearK = L.hear; m.scanK = L.scan; m.headP = L.head;
}

export function newMind(rnd: () => number, level = BOT_LEVEL_DEFAULT): BotMind {
  const m: BotMind = {
    skill: 0.5, level: 1, reactK: 1, errK: 1, hearK: 1, scanK: 1, headP: 0, aimHead: false,
    body: { x: 0, y: 0, z: 0, vy: 0, onGround: true },
    path: [], pi: 0, goalX: 0, goalY: 0, goalZ: 0, hasGoal: false, goalUntil: 0, repathAt: 0,
    target: 0, seenAt: 0, visibleAt: 0, react: 0, lastSeenX: 0, lastSeenY: 0, lastSeenZ: 0, lastSeenT: -1e9,
    heardX: 0, heardZ: 0, heardT: -1e9, errYaw: 0, errPitch: 0, strafe: 1, strafeUntil: 0, crouchUntil: 0,
    burst: 0, pauseUntil: 0, nextScan: 0, stuckSince: 0, checkX: 0, checkZ: 0, checkT: 0, jump: false, wiggleUntil: 0,
  };
  applyLevel(m, level, rnd);
  return m;
}

/** after a (re)spawn: forget the previous life */
export function resetMind(m: BotMind, p: Player, now: number) {
  Object.assign(m.body, { x: p.x, y: p.y, z: p.z, vy: 0, onGround: true });
  m.path = []; m.pi = 0; m.hasGoal = false; m.target = 0; m.lastSeenT = -1e9; m.heardT = -1e9;
  m.burst = 0; m.pauseUntil = 0; m.crouchUntil = 0; m.checkX = p.x; m.checkZ = p.z; m.checkT = now; m.stuckSince = 0;
  m.nextScan = now + 100 + Math.random() * 150;
}

/** an enemy fired nearby: bots without a target turn toward the sound */
export function hearShot(ctx: BotCtx, shooter: Player, now: number) {
  for (const b of ctx.players.values()) {
    const m = b.bot; if (!m || !b.alive || b.team === shooter.team) continue;
    if (Math.hypot(b.x - shooter.x, b.z - shooter.z) < 45 * m.hearK) { m.heardX = shooter.x; m.heardZ = shooter.z; m.heardT = now; }
  }
}

const wrap = (a: number) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const gauss = (rnd: () => number) => (rnd() + rnd() + rnd() - 1.5) / 1.5; // ~[-1, 1], peaked at 0

function eyeY(p: Player) { return p.y + (p.stance ? C.CROUCH_EYE : C.EYE_H); }
/** a clear line from the bot's eyes to the body (chest, then head) of q */
function canSee(ctx: BotCtx, p: Player, q: Player) {
  const ox = p.x, oy = eyeY(p), oz = p.z;
  for (const ty of q.stance ? [0.85, 1.05] : [1.2, 1.55]) {
    const dx = q.x - ox, dy = q.y + ty - oy, dz = q.z - oz, l = Math.hypot(dx, dy, dz);
    if (l < 0.1) return true;
    if (ctx.world.raycast(ox, oy, oz, dx / l, dy / l, dz / l, l) >= l - 0.05) return true;
  }
  return false;
}

function perceive(ctx: BotCtx, p: Player, m: BotMind, now: number) {
  const w = WEAPONS[p.sl[p.cur]?.w ?? 0];
  const maxD = w.id === 'sniper' ? 130 : w.id === 'shotgun' ? 45 : 85;
  let best: Player | null = null, bd = Infinity;
  for (const q of ctx.players.values()) {
    if (!q.inMatch || !q.alive || q.team === p.team || now < q.protUntil) continue;
    const dx = q.x - p.x, dz = q.z - p.z, d = Math.hypot(dx, dz, q.y - p.y);
    if (d > maxD) continue;
    // field of view (~150 deg) unless very close or the enemy is shooting at the bot
    const ang = Math.abs(wrap(Math.atan2(-dx, -dz) - p.yaw));
    const hurtBy = (p.dmgBy.get(q.id)?.t ?? -1e9) > now - 1500;
    if (ang > 1.3 && d > 7 && !hurtBy) continue;
    if (!canSee(ctx, p, q)) continue;
    const score = d * (q.id === m.target ? 0.6 : 1) * (hurtBy ? 0.5 : 1);
    if (score < bd) { bd = score; best = q; }
  }
  if (best) {
    if (best.id !== m.target) {
      // new target: reaction time and an initial aim error that settles while the bot tracks
      const d = Math.hypot(best.x - p.x, best.z - p.z);
      m.target = best.id; m.seenAt = now; m.aimHead = ctx.rnd() < m.headP;
      m.react = ((520 - m.skill * 260) + ctx.rnd() * 160 + (d > 40 ? 120 : 0)) * m.reactK;
      const e = (0.07 + 0.2 * (1 - m.skill)) * m.errK;
      m.errYaw = (ctx.rnd() < 0.5 ? -1 : 1) * e * (0.5 + ctx.rnd() * 0.5);
      m.errPitch = gauss(ctx.rnd) * e * 0.5;
      m.burst = 0;
    }
    m.visibleAt = now;
    m.lastSeenX = best.x; m.lastSeenY = best.y; m.lastSeenZ = best.z; m.lastSeenT = now;
  } else if (m.target && now - m.visibleAt > 700) {
    m.target = 0; // lost: go where it was last seen
    setGoal(ctx, p, m, m.lastSeenX, m.lastSeenY, m.lastSeenZ, now, 7000);
  }
}

function setGoal(ctx: BotCtx, p: Player, m: BotMind, x: number, y: number, z: number, now: number, ttl: number) {
  const lim = ctx.world.half - 2;
  x = Math.max(-lim, Math.min(lim, x)); z = Math.max(-lim, Math.min(lim, z));
  const a = ctx.nav.nearest(p.x, p.y, p.z, 10), b = ctx.nav.nearest(x, y, z, 12);
  const path = a >= 0 && b >= 0 ? ctx.nav.path(a, b) : null;
  m.goalX = x; m.goalY = y; m.goalZ = z; m.hasGoal = true; m.goalUntil = now + ttl; m.repathAt = now + 2500 + ctx.rnd() * 1500;
  m.path = path ?? []; m.pi = 0;
  if (!path) m.hasGoal = false;
}

function pickGoal(ctx: BotCtx, p: Player, m: BotMind, now: number) {
  // a shot was heard: check it out
  if (now - m.heardT < 3500) { setGoal(ctx, p, m, m.heardX + (ctx.rnd() - 0.5) * 4, p.y, m.heardZ + (ctx.rnd() - 0.5) * 4, now, 7000); m.heardT = -1e9; if (m.hasGoal) return; }
  const foes = [...ctx.players.values()].filter((q) => q.inMatch && q.alive && q.team !== p.team);
  if (foes.length && ctx.rnd() < 0.7) {
    // hunt: head to where an enemy roughly is (the bots know the general direction of the fight)
    const q = foes[Math.floor(ctx.rnd() * foes.length)];
    setGoal(ctx, p, m, q.x + (ctx.rnd() - 0.5) * 10, q.y, q.z + (ctx.rnd() - 0.5) * 10, now, 6000 + ctx.rnd() * 4000);
    if (m.hasGoal) return;
  }
  // roam: a random walkable spot, biased toward the middle of the map
  const list = ctx.nav.mainList;
  for (let i = 0; i < 6; i++) {
    const n = list[Math.floor(ctx.rnd() * list.length)];
    if (i < 3 && Math.abs(ctx.nav.nx[n]) > 30) continue;
    setGoal(ctx, p, m, ctx.nav.nx[n], ctx.nav.ny[n], ctx.nav.nz[n], now, 12000);
    if (m.hasGoal) return;
  }
}

/** one server tick for an alive bot in the 'play' phase */
export function botThink(ctx: BotCtx, p: Player, m: BotMind, now: number, dt: number) {
  if (now >= m.nextScan) { m.nextScan = now + (140 + ctx.rnd() * 80) * m.scanK; perceive(ctx, p, m, now); }
  const tgt = m.target ? ctx.players.get(m.target) : undefined;
  if (m.target && (!tgt || !tgt.alive || !tgt.inMatch)) { m.target = 0; m.hasGoal = false; }
  const slot = p.sl[p.cur]; const w = WEAPONS[slot?.w ?? 0];
  const sp = (C.RUN_SPEED * 0.72 + m.skill * 1.2) * w.speed;

  let vx = 0, vz = 0, wantYaw = p.yaw, wantPitch = 0;
  if (tgt && m.target) {
    // ---- combat: track the target, strafe, keep a range that suits the weapon
    const dx = tgt.x - p.x, dz = tgt.z - p.z, dist = Math.hypot(dx, dz);
    const ty = tgt.y + (tgt.stance ? (m.aimHead ? 1.12 : 0.95) : (m.aimHead ? 1.63 : 1.25)) - eyeY(p);
    wantYaw = Math.atan2(-dx, -dz); wantPitch = Math.atan2(ty, dist);
    if (now >= m.strafeUntil) { m.strafe = ctx.rnd() < 0.5 ? -1 : 1; m.strafeUntil = now + 450 + ctx.rnd() * 900; if (ctx.rnd() < (w.id === 'sniper' ? 0.5 : 0.15)) m.crouchUntil = now + 700 + ctx.rnd() * 900; }
    const fx = dx / Math.max(dist, 0.01), fz = dz / Math.max(dist, 0.01);
    const want = w.id === 'shotgun' ? 7 : w.id === 'smg' ? 14 : w.id === 'sniper' ? 35 : 22;
    const fwd = dist > want * 1.4 ? 0.8 : dist < want * 0.5 ? -0.6 : 0;
    const crouch = now < m.crouchUntil;
    const s = crouch ? 1.9 : 3.3 + m.skill;
    vx = (-fz * m.strafe * 0.9 + fx * fwd) * s; vz = (fx * m.strafe * 0.9 + fz * fwd) * s;
    p.stance = crouch ? 1 : 0;
    // aim error settles while tracking; a small tremor always stays
    const settle = Math.exp(-dt / (0.42 - m.skill * 0.2));
    m.errYaw *= settle; m.errPitch *= settle;
    const tremor = (0.006 + 0.018 * (1 - m.skill)) * m.errK;
    m.errYaw += gauss(ctx.rnd) * tremor * 0.35; m.errPitch += gauss(ctx.rnd) * tremor * 0.2;
    wantYaw += m.errYaw; wantPitch += m.errPitch;
    if (!p.reloadUntil && slot && slot.m === 0) ctx.botReload(p, now);
  } else {
    // ---- moving: follow the path to the goal, look where it goes (or toward a sound)
    p.stance = 0;
    if (!m.hasGoal || now > m.goalUntil || m.pi >= m.path.length) pickGoal(ctx, p, m, now);
    else if (now > m.repathAt && m.lastSeenT < now - 8000) {
      // refresh a hunting path every few seconds (enemies move)
      m.repathAt = now + 3000; if (ctx.rnd() < 0.5) pickGoal(ctx, p, m, now);
    }
    const nav = ctx.nav;
    const reached = (n: number) => Math.hypot(nav.nx[n] - p.x, nav.nz[n] - p.z) < 0.45 && Math.abs(nav.ny[n] - p.y) < 1;
    // the bot may head for a look-ahead node: skip past the furthest of the next few nodes already reached
    for (let k = Math.min(m.path.length - 1, m.pi + 3); k > m.pi; k--) if (reached(m.path[k])) { m.pi = k + 1; break; }
    while (m.pi < m.path.length && reached(m.path[m.pi])) m.pi++;
    if (m.pi < m.path.length) {
      // look a couple of nodes ahead for a smoother line, but only when the straight line there is clear
      const n = m.path[Math.min(m.path.length - 1, m.pi + 2)], n0 = m.path[m.pi];
      let far = n0;
      if (n !== n0 && Math.hypot(nav.nx[n] - p.x, nav.nz[n] - p.z) < 2.2) {
        const y = Math.max(p.y, nav.ny[n]) + 0.05; let clear = true;
        for (const k of [0.35, 0.7]) if (ctx.world.collidesAt(p.x + (nav.nx[n] - p.x) * k, y, p.z + (nav.nz[n] - p.z) * k, C.PLAYER_R + 0.04)) { clear = false; break; }
        if (clear) far = n;
      }
      const dx = nav.nx[far] - p.x, dz = nav.nz[far] - p.z, l = Math.hypot(dx, dz) || 1;
      vx = (dx / l) * sp; vz = (dz / l) * sp;
      wantYaw = Math.atan2(-dx, -dz);
      // stuck on an edge: side-step for a moment
      if (now < m.wiggleUntil) { const sx = -vz * 0.8 * m.strafe, sz = vx * 0.8 * m.strafe; vx += sx; vz += sz; }
    }
    if (now - m.heardT < 1500) wantYaw = Math.atan2(-(m.heardX - p.x), -(m.heardZ - p.z));
    if (slot && !p.reloadUntil && slot.m < WEAPONS[slot.w].mag * 0.4 && slot.res > 0) ctx.botReload(p, now);
  }

  // ---- turn toward the wanted view (limited turn speed)
  const turn = (4 + m.skill * 4) * dt;
  p.yaw = wrap(p.yaw + Math.max(-turn, Math.min(turn, wrap(wantYaw - p.yaw))));
  p.pitch += Math.max(-turn, Math.min(turn, wantPitch - p.pitch));
  p.pitch = Math.max(-1.4, Math.min(1.4, p.pitch));

  // ---- move with the shared physics
  const b = m.body; b.x = p.x; b.y = p.y; b.z = p.z; b.h = p.stance ? C.CROUCH_H : C.PLAYER_H;
  ctx.world.moveBody(b, vx, vz, dt, m.jump); m.jump = false;
  p.x = b.x; p.y = b.y; p.z = b.z; if (b.onGround) p.gy = p.y;
  // stuck: jump, then pick another way
  const moving = Math.hypot(vx, vz) > 1;
  if (now - m.checkT > 700) {
    const moved = Math.hypot(p.x - m.checkX, p.z - m.checkZ);
    if (moving && moved < 0.35) {
      if (!m.stuckSince) m.stuckSince = now;
      m.strafe = -m.strafe; m.wiggleUntil = now + 350;
      if (now - m.stuckSince > 600) m.jump = true;
      if (now - m.stuckSince > 1600) { m.hasGoal = false; m.path = []; m.stuckSince = 0; }
    } else m.stuckSince = 0;
    m.checkX = p.x; m.checkZ = p.z; m.checkT = now;
  }

  // ---- shoot
  if (!tgt || !m.target || !slot || p.reloadUntil || slot.m <= 0) return;
  if (now - m.seenAt < m.react || now - m.visibleAt > 250 || now < m.pauseUntil || now < p.nextFire) return;
  const dist = Math.hypot(tgt.x - p.x, tgt.z - p.z, tgt.y - p.y);
  const range = w.id === 'shotgun' ? 22 : w.id === 'smg' ? 50 : w.id === 'sniper' ? 140 : 90;
  if (dist > range) return;
  // only when the view is roughly on the target (within about a body width)
  const dx = tgt.x - p.x, dz = tgt.z - p.z;
  const offYaw = Math.abs(wrap(Math.atan2(-dx, -dz) - p.yaw)), tol = Math.atan2(0.55, dist) + 0.03;
  if (offYaw > tol * 2.2) return;
  const moving2 = Math.hypot(vx, vz) > 0.5;
  const base = w.ads + (0.006 + 0.016 * (1 - m.skill)) * m.errK + (moving2 ? w.move * 0.35 : 0);
  const dirs: number[] = [];
  for (let k = 0; k < w.pellets; k++) {
    const s = w.pellets > 1 ? w.hip * 0.55 : base;
    const [x, y, z] = dirFromAngles(p.yaw + gauss(ctx.rnd) * s, p.pitch + gauss(ctx.rnd) * s);
    dirs.push(x, y, z);
  }
  ctx.botFire(p, dirs, now);
  if (w.auto) {
    if (++m.burst >= 4 + Math.floor(m.skill * 5 + ctx.rnd() * 3)) { m.burst = 0; m.pauseUntil = now + 220 + ctx.rnd() * 330; }
  } else m.pauseUntil = now + 90 + ctx.rnd() * (w.id === 'sniper' ? 500 : 250);
}
