// Unit test: match end -> winner -> automatic restart; disconnect grace -> bot backfill.
import { Game } from '../server/src/game';
const msgs: any[] = [];
const g = new Game('unit');
const on = g.connect({ send: (s) => msgs.push(JSON.parse(s)), close() {} });
on(JSON.stringify({ t: 'join', name: 'U', token: '' }));
g.stop();
const okPre = g.phase === 'pre' && g.playAt - Date.now() > 4000;
console.log(okPre ? 'PASS' : 'FAIL', 'match starts with a pre-match countdown');
g.playAt = Date.now() - 1; g.tick();
const okPlay = g.phase === 'play';
console.log(okPlay ? 'PASS' : 'FAIL', 'countdown ends -> play');
g.score = [3, 7]; g.endTime = Date.now() - 1; g.tick();
const end = msgs.find((m) => m.t === 'end');
let ok = !!end && end.winner === 1 && g.phase === 'end';
console.log(ok ? 'PASS' : 'FAIL', 'match ends after timer, red wins 3:7');
g.restartAt = Date.now() - 1; g.tick();
const ok2 = g.phase === 'pre' && g.score[0] === 0 && g.score[1] === 0 && g.endTime - g.playAt > 299000;
console.log(ok2 ? 'PASS' : 'FAIL', 'match restarts automatically (countdown + 5:00) with reset score');
const me = [...g.players.values()].find((p) => !p.bot)!;
g.disconnect((me as any).conn); (me as any).dcAt = Date.now() - 60000; g.tick();
const ok3 = g.players.size === 12 && [...g.players.values()].every((p) => p.bot);
console.log(ok3 ? 'PASS' : 'FAIL', 'disconnected human replaced by bot after grace period');
g.stop();
// assists: two teammates damage the same enemy -> killer +100, helper +50, nobody counted twice
const g2 = new Game('assist'); const m1: any[] = [], m2: any[] = [];
g2.connect({ send: (s) => m1.push(JSON.parse(s)), close() {} })(JSON.stringify({ t: 'join', name: 'K', token: '', w: 0 }));
g2.connect({ send: (s) => m2.push(JSON.parse(s)), close() {} })(JSON.stringify({ t: 'join', name: 'H', token: '', w: 0 }));
g2.stop(); g2.phase = 'play';
const ps = [...g2.players.values()];
const K = ps.find((p) => p.name === 'K')!, Hh = ps.find((p) => p.name === 'H')!;
Hh.team = K.team;
const T = ps.find((p) => p.bot && p.team !== K.team)!;
for (const p of ps) if (p !== K && p !== Hh && p !== T) { p.alive = false; p.respawnAt = Infinity; p.x = 25; p.z = 25; }
Object.assign(T, { x: -29, y: 0, z: -11, hp: 100, alive: true, bot: false }); // make target passive
Object.assign(K, { x: -29, y: 0, z: -15 }); Object.assign(Hh, { x: -28.6, y: 0, z: -16 });
const shoot = (p: any, msgs: any[]) => { const dx = T.x - p.x, dz = T.z - p.z, dy = 1.1 - 1.62, l = Math.hypot(dx, dy, dz); (g2 as any).fire(p, [dx / l, dy / l, dz / l], Date.now(), Date.now()); p.nextFire = 0; };
shoot(Hh, m2);
for (let i = 0; i < 6 && T.alive; i++) shoot(K, m1);
const kx = m1.filter((m) => m.t === 'xp'), ax = m2.filter((m) => m.t === 'xp');
const ok4 = !T.alive && kx.length === 1 && kx[0].xp === 100 && ax.length === 1 && ax[0].kind === 'assist' && ax[0].xp === 50 && K.score === 100 && Hh.score === 50 && Hh.assists === 1 && K.kills === 1;
console.log(ok4 ? 'PASS' : 'FAIL', `assist: killer +${kx[0]?.xp}, helper +${ax[0]?.xp} (${ax[0]?.kind}), scores ${K.score}/${Hh.score}`);
shoot(K, m1); // shooting the corpse
const ok5 = K.kills === 1 && m1.filter((m) => m.t === 'xp').length === 1;
console.log(ok5 ? 'PASS' : 'FAIL', 'no double count after death');
// shotgun: 8 pellets in one trigger pull -> one hit message, one kill max
const g3 = new Game('sg'); const m3: any[] = [];
g3.connect({ send: (s) => m3.push(JSON.parse(s)), close() {} })(JSON.stringify({ t: 'join', name: 'S', token: '', w: 3 })); g3.stop(); g3.phase = 'play';
const S = [...g3.players.values()].find((p) => p.name === 'S')!, V = [...g3.players.values()].find((p) => p.bot && p.team !== S.team)!;
Object.assign(S, { x: -29, y: 0, z: -14 }); Object.assign(V, { x: -29, y: 0, z: -12, hp: 100, alive: true });
const dd: number[] = []; for (let i = 0; i < 8; i++) dd.push(0, (1.1 - 1.62) / 2, 1);
(g3 as any).fire(S, dd, Date.now(), Date.now());
const hm = m3.filter((m) => m.t === 'hit');
const ok6 = hm.length === 1 && hm[0].kill && !V.alive && S.kills === 1 && m3.filter((m) => m.t === 'xp').length === 1;
console.log(ok6 ? 'PASS' : 'FAIL', `shotgun 8 pellets at 2m: one hit msg (${hm[0]?.dmg} dmg), one kill`);
// pre-match: shooting is ignored
const g4 = new Game('pre'); const m4: any[] = [];
g4.connect({ send: (s) => m4.push(JSON.parse(s)), close() {} })(JSON.stringify({ t: 'join', name: 'P', token: '', w: 3 })); g4.stop();
const P4 = [...g4.players.values()].find((p) => p.name === 'P')!, V4 = [...g4.players.values()].find((p) => p.bot && p.team !== P4.team)!;
Object.assign(P4, { x: -29, y: 0, z: -14 }); Object.assign(V4, { x: -29, y: 0, z: -12, hp: 100, alive: true });
(g4 as any).fire(P4, dd, Date.now(), Date.now());
const ok7 = V4.hp === 100 && !m4.some((m) => m.t === 'hit');
console.log(ok7 ? 'PASS' : 'FAIL', 'no damage during pre-match countdown');
// crouching shrinks the hitbox: a shot at standing head height misses a crouched target
g4.phase = 'play'; V4.stance = 1; P4.nextFire = 0;
const hd: number[] = []; const hy = (1.6 - 1.62) / 2; hd.push(0, hy, 1);
(g4 as any).fire(P4, hd, Date.now(), Date.now());
const ok8 = V4.hp === 100;
V4.stance = 0; P4.nextFire = 0; (g4 as any).fire(P4, hd, Date.now(), Date.now());
const ok8b = V4.hp < 100;
console.log(ok8 && ok8b ? 'PASS' : 'FAIL', `crouch hitbox: head-height shot misses crouched (${ok8}), hits standing (${ok8b})`);
// bots mode options: exact bot count, single human, difficulty, duration, chosen map
const g5 = new Game('local', { map: 'desert', bots: 5, difficulty: 'hard', duration: 180 }); const m5: any[] = [];
g5.connect({ send: (s) => m5.push(JSON.parse(s)), close() {} })(JSON.stringify({ t: 'join', name: 'Solo', token: '', w: 1 })); g5.stop();
const bots5 = [...g5.players.values()].filter((p) => p.bot), w5 = m5.find((m) => m.t === 'welcome');
const ok9 = bots5.length === 5 && g5.players.size === 6 && w5?.map === 'desert' && w5?.mode === 'bots' && Math.round((g5.endTime - g5.playAt) / 1000) === 180
  && [...g5.players.values()].filter((p) => p.team === 0).length === 3;
console.log(ok9 ? 'PASS' : 'FAIL', `bots mode: ${bots5.length} bots, map ${w5?.map}, mode ${w5?.mode}, 3v3, duration ${Math.round((g5.endTime - g5.playAt) / 1000)}s`);
const second = g5.connect({ send: () => {}, close() {} }); second(JSON.stringify({ t: 'join', name: 'X', token: 'zz', w: 0 }));
const ok10 = g5.players.size === 6;
console.log(ok10 ? 'PASS' : 'FAIL', 'bots mode stays single-player');
// quick play map rotation: after a match the next map is announced and loaded
const g6 = new Game('main', { map: 'industrial', rotate: true }); const m6: any[] = [];
g6.connect({ send: (s) => m6.push(JSON.parse(s)), close() {} })(JSON.stringify({ t: 'join', name: 'R', token: '', w: 0 })); g6.stop();
g6.playAt = Date.now() - 1; g6.tick(); g6.endTime = Date.now() - 1; g6.tick(); g6.restartAt = Date.now() - 1; g6.tick();
const mapMsg = m6.find((m) => m.t === 'map');
const ok11 = mapMsg?.id === 'forest' && g6.mapId === 'forest' && g6.phase === 'pre' && m6.filter((m) => m.t === 'spawn').length >= 2;
console.log(ok11 ? 'PASS' : 'FAIL', `map rotation: industrial -> ${mapMsg?.id}, respawned on new map`);
process.exit(okPre && okPlay && ok && ok2 && ok3 && ok4 && ok5 && ok6 && ok7 && ok8 && ok8b && ok9 && ok10 && ok11 ? 0 : 1);
