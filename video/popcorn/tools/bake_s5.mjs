// Offline Rapier rigid-body bake for scene 5 (deterministic, fixed timestep).
//   node tools/bake_s5.mjs   ->  assets/bake/kettle.{json,bin}, assets/bake/bucket.{json,bin}
// A) kettle eruption: kernels pop at staggered times inside a steel kettle and erupt as popcorn,
//    colliding with the kettle, each other, the cabinet glass and the cabinet floor.
// B) bucket fill: popcorn pre-settled in a tapered cardboard bucket, then a pour piles a dome on top.
import fs from 'fs';
import path from 'path';
import RAPIER from '@dimforge/rapier3d-compat';

await RAPIER.init();
const OUT = path.resolve('assets/bake');
fs.mkdirSync(OUT, { recursive: true });

function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// lathe trimesh (profile [[r,y],...]) with `seg` segments; faces inward+outward via two-sided trimesh
function latheTrimesh(profile, seg = 48) {
  const v = [], idx = [];
  for (let s = 0; s <= seg; s++) { const a = s / seg * Math.PI * 2; for (const [r, y] of profile) v.push(Math.cos(a) * r, y, Math.sin(a) * r); }
  const n = profile.length;
  for (let s = 0; s < seg; s++) for (let i = 0; i < n - 1; i++) {
    const a = s * n + i, b = (s + 1) * n + i;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  return { v: new Float32Array(v), i: new Uint32Array(idx) };
}

function popcornCollider(world, body, s, r) {
  // irregular popcorn: 3 overlapping balls
  const R = 0.0105 * s;
  const offs = [[0, 0, 0, 1.0], [0.75, 0.25, 0.1, 0.78], [-0.45, 0.35, -0.55, 0.7]];
  for (const [x, y, z, k] of offs) {
    const c = RAPIER.ColliderDesc.ball(R * k).setTranslation(x * R, y * R, z * R).setFriction(0.85).setRestitution(0.28).setDensity(60);
    world.createCollider(c, body);
  }
}

function record(world, bodies, dur, hz, sub, onStep) {
  const nS = Math.round(dur * hz) + 1;
  const data = new Float32Array(bodies.length * nS * 7);
  const dt = 1 / (hz * sub);
  world.timestep = dt;
  let t = 0;
  for (let si = 0; si < nS; si++) {
    for (let b = 0; b < bodies.length; b++) {
      const B = bodies[b]; const o = (b * nS + si) * 7;
      if (!B.body) { data[o] = 0; data[o + 1] = -100; data[o + 2] = 0; data[o + 6] = 1; continue; }
      const p = B.body.translation(), q = B.body.rotation();
      data[o] = p.x; data[o + 1] = p.y; data[o + 2] = p.z; data[o + 3] = q.x; data[o + 4] = q.y; data[o + 5] = q.z; data[o + 6] = q.w;
    }
    if (si === nS - 1) break;
    for (let k = 0; k < sub; k++) { onStep && onStep(t); world.step(); t += dt; }
  }
  return { data, nS };
}

// ------------------------------------------------------------------------------------------ A) kettle
{
  const r = mulberry32(11);
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  // kettle: inner floor y=0, rim y=0.13, radius 0.14 (slightly flared)
  const kprof = [[0.0, 0.0], [0.12, 0.0], [0.135, 0.01], [0.14, 0.05], [0.145, 0.13], [0.152, 0.135]];
  const km = latheTrimesh(kprof, 64);
  world.createCollider(RAPIER.ColliderDesc.trimesh(km.v, km.i).setFriction(0.6).setRestitution(0.3));
  // outer kettle skin (so popcorn rolls off the outside)
  const kout = latheTrimesh([[0.0, -0.03], [0.15, -0.03], [0.16, 0.13]], 64);
  world.createCollider(RAPIER.ColliderDesc.trimesh(kout.v, kout.i).setFriction(0.6).setRestitution(0.3));
  // cabinet floor and glass walls
  world.createCollider(RAPIER.ColliderDesc.cuboid(1, 0.02, 1).setTranslation(0, -0.42, 0).setFriction(0.9).setRestitution(0.2));
  const W = 0.36, D = 0.27, HH = 0.5;
  for (const [x, z, hx, hz] of [[W, 0, 0.01, D], [-W, 0, 0.01, D], [0, D, W, 0.01], [0, -D, W, 0.01]]) world.createCollider(RAPIER.ColliderDesc.cuboid(hx, HH, hz).setTranslation(x, 0.0, z).setRestitution(0.35));
  world.createCollider(RAPIER.ColliderDesc.cuboid(W, 0.01, D).setTranslation(0, 0.5, 0)); // roof
  const bodies = [];
  // existing pile on the cabinet floor (spawned early, settled during pre-roll)
  const PRE = 2.0; // pre-roll seconds
  const nPile = 260, nPop = 240;
  for (let i = 0; i < nPile; i++) bodies.push({ kind: 'pile', variant: Math.floor(r() * 6), scale: 0.85 + r() * 0.35, spawn: r() * 1.2, pos: [(r() - 0.5) * 0.66, -0.3 + r() * 0.15, (r() - 0.5) * 0.48], vel: [0, 0, 0] });
  // kernels in the kettle that pop during the shot window: pop times biased toward later (accelerating)
  for (let i = 0; i < nPop; i++) {
    const a = r() * Math.PI * 2, rad = Math.sqrt(r()) * 0.11;
    const u = r(); const tp = PRE - 0.35 + Math.pow(u, 0.7) * 1.25; // sim time of the pop
    const up = 2.0 + r() * 1.4, hs = 0.25 + r() * 0.7, ha = r() * Math.PI * 2;
    bodies.push({ kind: 'pop', variant: Math.floor(r() * 6), scale: 0.85 + r() * 0.4, spawn: tp, pos: [Math.cos(a) * rad, 0.03 + r() * 0.02, Math.sin(a) * rad], vel: [Math.cos(ha) * hs - Math.cos(a) * rad * 2, up, Math.sin(ha) * hs - Math.sin(a) * rad * 2], kpos: [Math.cos(a) * rad, 0.006, Math.sin(a) * rad], kyaw: r() * 6.28, spin: [(r() - 0.5) * 40, (r() - 0.5) * 40, (r() - 0.5) * 40] });
  }
  // extra unpopped kernels (stay in the oil)
  const kernels = bodies.filter((b) => b.kind === 'pop').map((b) => ({ p: b.kpos, yaw: b.kyaw, pop: b.spawn }));
  for (let i = 0; i < 90; i++) { const a = r() * Math.PI * 2, rad = Math.sqrt(r()) * 0.115; kernels.push({ p: [Math.cos(a) * rad, 0.006, Math.sin(a) * rad], yaw: r() * 6.28, pop: 99 }); }
  const spawnAt = (B) => {
    const d = RAPIER.RigidBodyDesc.dynamic().setTranslation(...B.pos).setLinvel(...B.vel).setCanSleep(true).setLinearDamping(0.15).setAngularDamping(0.4);
    if (B.spin) d.setAngvel({ x: B.spin[0], y: B.spin[1], z: B.spin[2] });
    const rot = [r() - 0.5, r() - 0.5, r() - 0.5, r() - 0.5]; const l = Math.hypot(...rot); d.setRotation({ x: rot[0] / l, y: rot[1] / l, z: rot[2] / l, w: rot[3] / l });
    B.body = world.createRigidBody(d); popcornCollider(world, B.body, B.scale);
  };
  const HZ = 240, SUB = 2, DUR = PRE + 1.1;
  const res = record(world, bodies, DUR, HZ, SUB, (t) => { for (const B of bodies) if (!B.body && t >= B.spawn) spawnAt(B); });
  const meta = { hz: HZ, t0: 0, pre: PRE, dur: DUR, nS: res.nS, bodies: bodies.map((b) => ({ kind: b.kind, variant: b.variant, scale: b.scale, spawn: b.spawn })), kernels };
  fs.writeFileSync(path.join(OUT, 'kettle.json'), JSON.stringify(meta));
  fs.writeFileSync(path.join(OUT, 'kettle.bin'), Buffer.from(res.data.buffer));
  console.log('kettle baked', bodies.length, 'bodies', res.nS, 'samples', (res.data.byteLength / 1e6).toFixed(1), 'MB');
}

// ------------------------------------------------------------------------------------------ B) bucket
{
  const r = mulberry32(23);
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const H = 0.26, RB = 0.073, RT = 0.103;
  const bprof = [[0.0, 0.004], [RB, 0.004], [RB + (RT - RB) * 0.5, H * 0.5], [RT, H], [RT + 0.004, H + 0.004]];
  const bm = latheTrimesh(bprof, 64);
  world.createCollider(RAPIER.ColliderDesc.trimesh(bm.v, bm.i).setFriction(0.8).setRestitution(0.2));
  const bo = latheTrimesh([[RB + 0.002, 0.0], [RT + 0.002, H]], 64);
  world.createCollider(RAPIER.ColliderDesc.trimesh(bo.v, bo.i).setFriction(0.8).setRestitution(0.2));
  world.createCollider(RAPIER.ColliderDesc.cuboid(2, 0.02, 2).setTranslation(0, -0.02, 0).setFriction(0.9).setRestitution(0.25)); // counter top
  const bodies = [];
  const PRE = 3.0, nPre = 250, nPour = 115;
  for (let i = 0; i < nPre; i++) { const a = r() * Math.PI * 2, rad = Math.sqrt(r()) * 0.075; bodies.push({ kind: 'pre', variant: Math.floor(r() * 6), scale: 0.85 + r() * 0.35, spawn: (i / nPre) * 1.8, pos: [Math.cos(a) * rad, 0.3 + r() * 0.08, Math.sin(a) * rad], vel: [0, -0.5, 0] }); }
  // pour: stream from a tilted scoop above, slightly off-centre, over ~1.0 s of the shot
  for (let i = 0; i < nPour; i++) {
    const tp = PRE + 0.05 + Math.pow(i / nPour, 0.9) * 1.0 + r() * 0.03;
    bodies.push({ kind: 'pour', variant: Math.floor(r() * 6), scale: 0.85 + r() * 0.4, spawn: tp, pos: [-0.07 + (r() - 0.5) * 0.05, 0.5 + r() * 0.04, 0.02 + (r() - 0.5) * 0.06], vel: [0.25 + r() * 0.25, -0.6 - r() * 0.4, (r() - 0.5) * 0.25], spin: [(r() - 0.5) * 20, (r() - 0.5) * 20, (r() - 0.5) * 20] });
  }
  const spawnAt = (B) => {
    const d = RAPIER.RigidBodyDesc.dynamic().setTranslation(...B.pos).setLinvel(...B.vel).setCanSleep(true).setLinearDamping(0.2).setAngularDamping(0.5);
    if (B.spin) d.setAngvel({ x: B.spin[0], y: B.spin[1], z: B.spin[2] });
    const rot = [r() - 0.5, r() - 0.5, r() - 0.5, r() - 0.5]; const l = Math.hypot(...rot); d.setRotation({ x: rot[0] / l, y: rot[1] / l, z: rot[2] / l, w: rot[3] / l });
    B.body = world.createRigidBody(d); popcornCollider(world, B.body, B.scale);
  };
  const HZ = 120, SUB = 4, DUR = PRE + 1.6;
  const res = record(world, bodies, DUR, HZ, SUB, (t) => { for (const B of bodies) if (!B.body && t >= B.spawn) spawnAt(B); });
  const meta = { hz: HZ, pre: PRE, dur: DUR, nS: res.nS, bucket: { H, RB, RT }, bodies: bodies.map((b) => ({ kind: b.kind, variant: b.variant, scale: b.scale, spawn: b.spawn })) };
  fs.writeFileSync(path.join(OUT, 'bucket.json'), JSON.stringify(meta));
  fs.writeFileSync(path.join(OUT, 'bucket.bin'), Buffer.from(res.data.buffer));
  // fill level report
  let top = 0; const nS = res.nS; for (let b = 0; b < bodies.length; b++) { const y = res.data[(b * nS + nS - 1) * 7 + 1]; if (Math.hypot(res.data[(b * nS + nS - 1) * 7], res.data[(b * nS + nS - 1) * 7 + 2]) < RT && y > top) top = y; }
  console.log('bucket baked', bodies.length, 'bodies', res.nS, 'samples; pile top y =', top.toFixed(3), 'rim', H);
}
