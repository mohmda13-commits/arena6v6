// Third-person soldiers: one rigidly-skinned mesh per soldier (body + held weapon merged = 1 draw call, plus the
// name tag). Geometry (one per weapon) and materials (one per team) are built lazily and shared by every soldier.
// Pose is procedural: 2-bone IK legs (run cycle, crouch, slide), IK arms holding the weapon, aim pitch, death fall.
import * as THREE from 'three';
import { Geo, PAL, rbox, limb, paletteMaterial, OUTFIT_COUNT } from './weapon-kit';
import { design } from './weapon-models';

// ------------------------------------------------------------------ skeleton
const B = { hips: 0, spine: 1, chest: 2, head: 3, thighL: 4, shinL: 5, footL: 6, thighR: 7, shinR: 8, footR: 9, uArmL: 10, fArmL: 11, uArmR: 12, fArmR: 13, gun: 14 } as const;
// [parent, x, y, z] (local rest offsets; all rest rotations are identity)
const BONES: [number, number, number, number][] = [
  [-1, 0, 0.95, 0], [B.hips, 0, 0.12, 0], [B.spine, 0, 0.3, 0], [B.chest, 0, 0.16, 0],
  [B.hips, -0.1, -0.04, 0], [B.thighL, 0, -0.43, 0], [B.shinL, 0, -0.42, 0],
  [B.hips, 0.1, -0.04, 0], [B.thighR, 0, -0.43, 0], [B.shinR, 0, -0.42, 0],
  [B.chest, -0.2, 0.06, 0], [B.uArmL, 0, -0.28, 0], [B.chest, 0.2, 0.06, 0], [B.uArmR, 0, -0.28, 0],
  [B.chest, 0.11, -0.06, -0.26],
];
const L_THIGH = 0.43, L_SHIN = 0.42, L_UARM = 0.28, L_FARM = 0.27, HIP_Y = 0.95;
const GUN_REST = new THREE.Vector3(0.11, 1.31, -0.26); // gun bone rest position (character space) = right-hand grip

function restWorld(): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  BONES.forEach(([p, x, y, z], i) => { out[i] = new THREE.Vector3(x, y, z); if (p >= 0) out[i].add(out[p]); });
  return out;
}

// ------------------------------------------------------------------ shared assets (lazy)
interface Shared { body: Geo; geos: (THREE.BufferGeometry | undefined)[]; mats: THREE.Material[]; inverses: THREE.Matrix4[]; weap: WeapInfo[] }
interface WeapInfo { grip: THREE.Vector3; support: THREE.Vector3; muzzle: THREE.Vector3; gunPos: THREE.Vector3; pistol: boolean }
let S: Shared | null = null;
function shared(): Shared {
  if (S) return S;
  const W = restWorld(), g = new Geo(10);
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const add = (geo: THREE.BufferGeometry, pal: number, bone: number) => g.add(geo, pal, undefined, bone);
  // pelvis + belt
  add(rb(0.34, 0.18, 0.22, 0.06, 0, 0.93, 0), PAL.pants, B.hips);
  add(rb(0.36, 0.05, 0.24, 0.02, 0, 1.0, 0), PAL.strap, B.hips);
  for (const x of [-0.16, 0.16]) add(rb(0.06, 0.09, 0.09, 0.015, x, 0.93, 0.02), PAL.webbing, B.hips);
  add(rb(0.1, 0.1, 0.05, 0.015, 0.1, 0.92, 0.12), PAL.webbing, B.hips); // dump pouch
  // torso, plate carrier, pouches
  add(rb(0.3, 0.2, 0.19, 0.06, 0, 1.11, 0), PAL.sleeve, B.spine);
  add(rb(0.38, 0.32, 0.22, 0.08, 0, 1.31, 0), PAL.sleeve, B.chest);
  add(rb(0.41, 0.34, 0.27, 0.04, 0, 1.3, -0.005), PAL.vest, B.chest);
  for (const x of [-0.1, 0, 0.1]) { add(rb(0.085, 0.11, 0.05, 0.012, x, 1.21, -0.15), PAL.webbing, B.chest); add(rb(0.087, 0.03, 0.054, 0.008, x, 1.265, -0.15), PAL.olive, B.chest); }
  add(rb(0.17, 0.07, 0.04, 0.01, 0, 1.38, -0.145), PAL.webbing, B.chest);
  add(rb(0.06, 0.045, 0.01, 0.004, -0.09, 1.39, -0.168), PAL.accent, B.chest); // chest team patch
  for (const x of [-0.14, 0.14]) add(rb(0.08, 0.04, 0.29, 0.012, x, 1.47, 0), PAL.strap, B.chest);
  for (const x of [-0.215, 0.215]) add(rb(0.05, 0.16, 0.12, 0.015, x, 1.24, 0.01), PAL.webbing, B.chest); // side pouches
  // backpack + bedroll + antenna
  add(rb(0.32, 0.38, 0.15, 0.04, 0, 1.3, 0.2), PAL.pack, B.chest);
  add(rb(0.26, 0.14, 0.05, 0.02, 0, 1.2, 0.29), PAL.olive, B.chest);
  add(new THREE.CylinderGeometry(0.05, 0.05, 0.3, 10).rotateZ(Math.PI / 2).translate(0, 1.5, 0.22), PAL.olive, B.chest);
  add(new THREE.CylinderGeometry(0.006, 0.006, 0.34, 5).translate(0.12, 1.66, 0.24), PAL.strap, B.chest);
  add(rb(0.03, 0.03, 0.03, 0.01, 0.12, 1.83, 0.24), PAL.glow, B.chest);
  // neck + head + helmet + goggles
  add(new THREE.CylinderGeometry(0.07, 0.075, 0.1, 10).translate(0, 1.55, 0), PAL.mask, B.head);
  add(new THREE.SphereGeometry(0.105, 14, 10).scale(1, 1.08, 1.05).translate(0, 1.645, 0), PAL.skin, B.head);
  add(new THREE.SphereGeometry(0.108, 12, 6, 0, Math.PI * 2, Math.PI * 0.55, Math.PI * 0.45).translate(0, 1.645, -0.004), PAL.mask, B.head); // lower face mask
  add(new THREE.SphereGeometry(0.135, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.5).scale(1, 0.92, 1.08).translate(0, 1.67, 0.005), PAL.helmet, B.head);
  add(new THREE.TorusGeometry(0.135, 0.008, 4, 24).rotateX(Math.PI / 2).scale(1, 1, 1.08).translate(0, 1.672, 0.005), PAL.strap, B.head);
  add(rb(0.036, 0.045, 0.22, 0.01, 0, 1.772, 0.01), PAL.accent, B.head); // helmet team stripe
  for (const x of [-0.128, 0.128]) { add(new THREE.CylinderGeometry(0.042, 0.042, 0.04, 12).rotateZ(Math.PI / 2).translate(x, 1.635, 0.005), PAL.strap, B.head); add(rb(0.018, 0.03, 0.12, 0.006, x * 1.04, 1.7, 0.01), PAL.gunmetal, B.head); }
  add(rb(0.235, 0.036, 0.05, 0.015, 0, 1.642, -0.083), PAL.strap, B.head);
  for (const x of [-0.045, 0.045]) add(rb(0.068, 0.04, 0.03, 0.012, x, 1.642, -0.106), PAL.glow, B.head);
  add(rb(0.05, 0.035, 0.035, 0.008, 0, 1.775, -0.12), PAL.gunmetal, B.head); // NVG mount
  // arms (rest: hanging down from the shoulders)
  for (const [s, ua, fa] of [[-1, B.uArmL, B.fArmL], [1, B.uArmR, B.fArmR]] as const) {
    const sh = W[ua], el = W[fa];
    add(limb(sh, V(sh.x, sh.y - L_UARM + 0.02, 0), 0.06, 0.055, 10, true), PAL.sleeve, ua);
    add(rb(0.075, 0.07, 0.1, 0.02, sh.x + s * 0.035, sh.y - 0.08, 0), PAL.accent, ua); // shoulder team patch
    add(limb(V(el.x, el.y + 0.01, 0), V(el.x, el.y - L_FARM + 0.07, 0), 0.052, 0.045, 10, true), PAL.sleeve, fa);
    add(new THREE.CylinderGeometry(0.048, 0.05, 0.05, 10).translate(el.x, el.y - L_FARM + 0.07, 0), PAL.glove, fa);
    add(rb(0.05, 0.1, 0.09, 0.022, el.x, el.y - L_FARM + 0.005, 0), PAL.glove, fa);
    add(rb(0.06, 0.06, 0.07, 0.015, el.x, el.y - 0.01, 0.02), PAL.pads, fa); // elbow pad
  }
  // legs
  for (const [s, th, sn, ft] of [[-1, B.thighL, B.shinL, B.footL], [1, B.thighR, B.shinR, B.footR]] as const) {
    const h = W[th], k = W[sn], a = W[ft];
    add(limb(V(h.x, h.y + 0.02, 0), V(h.x, k.y + 0.03, 0), 0.085, 0.07, 10, true), PAL.pants, th);
    add(rb(0.04, 0.13, 0.11, 0.015, h.x + s * 0.085, h.y - 0.2, -0.005), PAL.webbing, th); // cargo pocket
    add(limb(V(k.x, k.y + 0.02, 0), V(a.x, a.y + 0.07, 0), 0.068, 0.058, 10, true), PAL.pants, sn);
    add(rb(0.11, 0.13, 0.07, 0.03, k.x, k.y - 0.01, -0.06), PAL.pads, sn); // knee pad
    add(rb(0.06, 0.05, 0.02, 0.008, k.x, k.y - 0.01, -0.095), PAL.accent, sn);
    add(new THREE.CylinderGeometry(0.066, 0.07, 0.11, 10).translate(a.x, a.y + 0.03, 0), PAL.boots, ft);
    add(rb(0.12, 0.09, 0.27, 0.035, a.x, a.y - 0.015, -0.05), PAL.boots, ft);
    add(rb(0.125, 0.025, 0.28, 0.01, a.x, a.y - 0.055, -0.05), PAL.rubber, ft);
  }
  // inverse bind matrices from the rest pose (bones are translation-only at rest)
  const inverses = W.map((p) => new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z));
  const weap: WeapInfo[] = [];
  for (let i = 0; i < 5; i++) {
    const d = design(i); d.body.build().dispose(); d.glass.build().dispose(); d.mag.build().dispose(); d.mov.build().dispose(); d.stk.build().dispose();
    const grip = d.handR.q.clone(), pistol = d.id === 'pistol';
    // put the butt in the shoulder pocket; the pistol is held out at arm's length
    const gunPos = pistol ? new THREE.Vector3(0.05, -0.03, -0.44) : new THREE.Vector3(0.11, 0.02 + (grip.y - d.stock.y), 0.03 - (d.stock.z - grip.z));
    weap.push({ grip, support: d.handL.q.clone().sub(grip).addScaledVector(d.handL.palm, -0.03), muzzle: d.muzzle.clone().sub(grip), gunPos, pistol });
  }
  return (S = { body: g, geos: [], mats: [] as THREE.Material[], inverses, weap });
}
/** Body + weapon merged geometry (cached per weapon). */
function geometryFor(w: number) {
  const s = shared();
  if (s.geos[w]) return s.geos[w]!;
  const d = design(w), g = new Geo(10), grip = d.handR.q;
  g.addGeo(s.body);
  const M = new THREE.Matrix4(), T = (p: THREE.Vector3) => M.makeTranslation(GUN_REST.x - grip.x + p.x, GUN_REST.y - grip.y + p.y, GUN_REST.z - grip.z + p.z);
  g.addGeo(d.body, T(new THREE.Vector3()), B.gun); g.addGeo(d.glass, T(new THREE.Vector3()), B.gun);
  if (d.id !== 'shotgun') g.addGeo(d.mag, T(d.magPivot), B.gun);
  g.addGeo(d.mov, T(d.movPivot), B.gun); g.addGeo(d.stk, T(d.stkPivot), B.gun);
  for (const p of [d.body, d.glass, d.mag, d.mov, d.stk]) p.build().dispose();
  return (s.geos[w] = g.build());
}

// ------------------------------------------------------------------ scratch (no per-frame allocations)
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _e = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), DOWN = new THREE.Vector3(0, -1, 0);
const POLE_R = new THREE.Vector3(0.8, -1, 0.5).normalize(), POLE_L = new THREE.Vector3(-0.9, -1, 0.1).normalize();
/** rbox takes a forward distance; characters are authored in plain z (back = +z). */
const rb = (w: number, h: number, d: number, r: number, x: number, y: number, z: number) => rbox(w, h, d, r, x, y, -z);
const sstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const SPHERE = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 2.1);

export class Character {
  root = new THREE.Group();
  muzzle = new THREE.Object3D();
  tag: THREE.Sprite;
  deadT = -1;
  private pose = new THREE.Group(); // death fall pivot (at the feet)
  private mesh: THREE.SkinnedMesh;
  private b: THREE.Bone[] = [];
  private w = 0; private phase = 0; private spd = 0; private crouchT = 0; private slideT = 0; private sprintT = 0; private fallDir = 1; private t = 0;

  constructor(public outfit: number, name: string) {
    const s = shared();
    const o = ((outfit | 0) % OUTFIT_COUNT + OUTFIT_COUNT) % OUTFIT_COUNT;
    s.mats[o] ??= paletteMaterial(o, { cloth: true, normalScale: 0.6, emissive: 1.2 });
    BONES.forEach(([p, x, y, z], i) => { const bn = new THREE.Bone(); bn.position.set(x, y, z); this.b.push(bn); if (p >= 0) this.b[p].add(bn); });
    this.mesh = new THREE.SkinnedMesh(geometryFor(0), s.mats[o]);
    this.mesh.add(this.b[0]);
    this.mesh.bind(new THREE.Skeleton(this.b, s.inverses), new THREE.Matrix4());
    this.mesh.boundingSphere = SPHERE; this.mesh.castShadow = true; this.mesh.receiveShadow = true;
    this.pose.add(this.mesh); this.root.add(this.pose);
    this.b[B.gun].add(this.muzzle);
    this.tag = makeTag(name); this.tag.position.y = 2.15; this.tag.visible = false; this.root.add(this.tag);
    this.setWeapon(0);
    this.update(0, 0, 0, true, 0);
  }

  /** Weapon held (0 ar, 1 smg, 2 sniper, 3 shotgun, 4 pistol). */
  setWeapon(w: number) {
    w = Math.max(0, Math.min(4, w | 0)); this.w = w;
    this.mesh.geometry = geometryFor(w);
    this.muzzle.position.copy(shared().weap[w].muzzle);
  }

  setName(name: string) { const old = this.tag, vis = old.visible; this.tag = makeTag(name); this.tag.position.y = 2.15; this.tag.visible = vis; this.root.remove(old); disposeTag(old); this.root.add(this.tag); }

  /** speed: horizontal m/s, pitch: aim (rad, + up), stance: 0 stand, 1 crouch, 2 slide. */
  update(dt: number, speed: number, pitch: number, alive: boolean, stance = 0) {
    const b = this.b, WI = shared().weap[this.w];
    this.t += dt;
    if (!alive) {
      if (this.deadT < 0) { this.deadT = 0; this.fallDir = Math.random() < 0.6 ? 1 : -1; }
      this.deadT += dt;
    } else if (this.deadT >= 0) { this.deadT = -1; this.root.visible = true; this.pose.rotation.set(0, 0, 0); this.pose.position.set(0, 0, 0); }
    const dead = this.deadT >= 0;
    const k = Math.min(1, dt * 10);
    this.spd += ((dead ? 0 : speed) - this.spd) * k;
    this.crouchT += ((stance === 1 && !dead ? 1 : 0) - this.crouchT) * Math.min(1, dt * 12);
    this.slideT += ((stance === 2 && !dead ? 1 : 0) - this.slideT) * Math.min(1, dt * 12);
    const cr = this.crouchT, sl = this.slideT, up = 1 - Math.max(cr, sl);
    const run = Math.min(1, this.spd / 7.4) * (1 - sl);
    this.sprintT += ((this.spd > 6.2 && stance === 0 ? 1 : 0) - this.sprintT) * Math.min(1, dt * 6);
    const spr = this.sprintT * up;
    // gait phase: ~1 cycle/s walking, ~2.3 cycles/s sprinting
    if (this.spd > 0.3) this.phase += dt * Math.PI * 2 * (0.9 + 1.4 * run) * (cr > 0.5 ? 0.8 : 1);
    const mv = sstep(0.3, 1.5, this.spd) * (1 - sl), ph = this.phase;

    // ---- hips
    let hipY = HIP_Y - 0.03 * mv * Math.abs(Math.cos(ph)) - 0.02 * run;
    hipY = hipY * (1 - cr) + 0.46 * cr;
    hipY = hipY * (1 - sl) + 0.36 * sl;
    b[B.hips].position.set(0, hipY, 0.05 * sl);
    b[B.hips].rotation.set(-0.25 * sl, 0.12 * mv * Math.sin(ph) * up, 0);
    // ---- legs (feet targets in character space)
    const A = (0.1 + 0.26 * run) * mv * (1 - cr * 0.5), H = (0.05 + 0.12 * run) * mv;
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1, p = ph + (i ? Math.PI : 0);
      let fz = -Math.cos(p) * A, fy = 0.06 + Math.max(0, -Math.sin(p)) * H;
      // crouch: left foot forward, right foot back (half-kneel feel)
      fz += cr * (i === 0 ? -0.2 : 0.18); fy += cr * (i === 0 ? 0 : 0.02);
      // slide: left leg extended forward, right leg tucked under
      if (sl > 0) { fz = fz * (1 - sl) + sl * (i === 0 ? -0.78 : -0.12); fy = fy * (1 - sl) + sl * (i === 0 ? 0.1 : 0.06); }
      this.legIK(i === 0 ? B.thighL : B.thighR, s * 0.1, fy, fz, sl);
    }
    // ---- upper body
    const pr = pitch * (1 - sl * 0.3);
    b[B.spine].rotation.set(-0.12 * run * up - 0.38 * cr + 0.25 * pr + 0.55 * sl, -0.14 * mv * Math.sin(ph) * up, 0.03 * mv * Math.cos(ph) * up);
    b[B.chest].rotation.set(0.35 * pr + 0.2 * cr - 0.45 * sl + 0.15 * spr, 0.3 * spr, 0.05 * Math.sin(ph) * run * up);
    b[B.head].rotation.set(0.35 * pr - 0.15 * spr, -0.25 * spr, 0);
    // gun pose (sprint: lowered and canted across the body)
    const gb = b[B.gun], bob = Math.sin(ph * 2) * 0.012 * mv;
    gb.position.copy(WI.gunPos).add(_a.set(-0.06 * spr, bob - 0.1 * spr, 0.08 * spr));
    gb.rotation.set(0.4 * pr - 0.55 * spr, 0.75 * spr, -0.3 * spr);
    // arms: IK to the grip and support points (left arm swings free while sprinting)
    _b.set(0.03, -0.01, 0).applyQuaternion(gb.quaternion).add(gb.position);
    this.armIK(B.uArmR, _b, POLE_R);
    _c.copy(WI.support).applyQuaternion(gb.quaternion).add(gb.position);
    if (spr > 0.01) {
      const sw = Math.sin(ph) * 0.28;
      _d.set(-0.27, -0.3 + Math.abs(sw) * 0.15, sw - 0.05);
      _c.lerp(_d, spr);
    }
    this.armIK(B.uArmL, _c, POLE_L);

    // ---- death fall
    if (dead) {
      const t = this.deadT, f = sstep(0, 0.75, t), knees = sstep(0, 0.35, t);
      b[B.hips].position.y -= 0.25 * knees;
      this.legIK(B.thighL, -0.1, 0.06, -0.15 * knees, 0); this.legIK(B.thighR, 0.1, 0.06, 0.1 * knees, 0);
      b[B.chest].rotation.x += 0.3 * knees * this.fallDir;
      b[B.head].rotation.x += 0.5 * f * this.fallDir;
      this.pose.rotation.set(1.45 * f * this.fallDir, 0, 0.25 * f * this.fallDir);
      this.pose.position.set(0, 0.12 * f, 0);
      this.root.position.y -= Math.max(0, t - 1.4) * 0.5 * dt;
      this.root.visible = t < 2.6;
      this.tag.visible = false;
    }
  }

  /** 2-bone leg IK in the sagittal plane; foot target (character space). */
  private legIK(thigh: number, x: number, fy: number, fz: number, sl: number) {
    const b = this.b, hp = b[B.hips], hr = hp.rotation.x;
    // hip joint in character space (hips may pitch back while sliding)
    const hy = hp.position.y - 0.04 * Math.cos(hr), hz = hp.position.z - 0.04 * Math.sin(hr);
    const dy = fy - hy, dz = fz - hz;
    let d = Math.hypot(dy, dz); d = Math.min(Math.max(d, 0.1), L_THIGH + L_SHIN - 1e-3);
    const phi = Math.atan2(-dz, -dy), a = Math.acos(Math.min(1, Math.max(-1, (L_THIGH * L_THIGH + d * d - L_SHIN * L_SHIN) / (2 * L_THIGH * d))));
    const tt = phi + a, ky = hy - L_THIGH * Math.cos(tt), kz = hz - L_THIGH * Math.sin(tt);
    const ts = Math.atan2(-(fz - kz), -(fy - ky));
    b[thigh].rotation.set(tt - hr, 0, 0); b[thigh].position.x = x;
    b[thigh + 1].rotation.set(ts - tt, 0, 0);
    b[thigh + 2].rotation.set(-ts + sl * 0.5, 0, 0);
  }

  /** 2-bone arm IK; target in chest space. */
  private armIK(ua: number, target: THREE.Vector3, pole: THREE.Vector3) {
    const b = this.b, S0 = b[ua].position;
    _e.subVectors(target, S0); let d = _e.length(); _e.normalize();
    d = Math.min(Math.max(d, 0.08), L_UARM + L_FARM - 1e-3);
    const a = (L_UARM * L_UARM - L_FARM * L_FARM + d * d) / (2 * d), h = Math.sqrt(Math.max(0, L_UARM * L_UARM - a * a));
    _d.copy(pole).addScaledVector(_e, -pole.dot(_e)).normalize();
    _a.copy(S0).addScaledVector(_e, a).addScaledVector(_d, h); // elbow
    _q.setFromUnitVectors(DOWN, _d.subVectors(_a, S0).normalize());
    b[ua].quaternion.copy(_q);
    _d.copy(S0).addScaledVector(_e, d).sub(_a).normalize().applyQuaternion(_q2.copy(_q).invert());
    b[ua + 1].quaternion.setFromUnitVectors(DOWN, _d);
  }

  dispose() { disposeTag(this.tag); this.mesh.skeleton.dispose(); this.root.removeFromParent(); }
}

function makeTag(name: string) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 48;
  const g = c.getContext('2d')!;
  g.font = 'bold 28px system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 5; g.strokeStyle = 'rgba(0,0,0,.8)'; g.strokeText(name, 128, 24);
  g.fillStyle = '#ffe2a8'; g.fillText(name, 128, 24);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  s.scale.set(1.6, 0.3, 1); s.renderOrder = 10;
  return s;
}
function disposeTag(s: THREE.Sprite) { s.material.map?.dispose(); s.material.dispose(); }
