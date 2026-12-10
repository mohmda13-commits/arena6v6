// Third-person players: one rigidly-skinned mesh per player (body + held weapon merged = 1 draw call, plus the
// name tag). Geometry (one per weapon) and materials (one per outfit) are built lazily and shared by every player.
// Look: a chunky, stylized "arena operator": big rounded helmet with a wraparound visor, broad armoured shoulders,
// tapered chest armour, sturdy gloves and boots. Bright team colour on the big panels (helmet, shoulders, chest,
// sleeves), charcoal for gloves, boots and straps, light neutral trims. Few, large, smooth parts (~4.9k triangles
// for the body; the held gun adds 2-4k).
// Pose is procedural: 2-bone IK legs (run cycle, crouch, slide), IK arms holding the weapon, aim pitch, death fall.
import * as THREE from 'three';
import { Geo, PAL, rbox, rsect, loft, crease, paletteMaterial, OUTFIT_COUNT, type P2 } from './weapon-kit';
import { design, DESIGN_COUNT } from './weapon-models';

// ------------------------------------------------------------------ skeleton
const B = { hips: 0, spine: 1, chest: 2, head: 3, thighL: 4, shinL: 5, footL: 6, thighR: 7, shinR: 8, footR: 9, uArmL: 10, fArmL: 11, uArmR: 12, fArmR: 13, gun: 14 } as const;
const L_THIGH = 0.4, L_SHIN = 0.4, L_UARM = 0.3, L_FARM = 0.29, HIP_Y = 0.9, HIP_X = 0.105, SH_X = 0.215, SH_Y = 0.07;
// [parent, x, y, z] (local rest offsets; all rest rotations are identity)
const BONES: [number, number, number, number][] = [
  [-1, 0, 0.9, 0], [B.hips, 0, 0.14, 0], [B.spine, 0, 0.33, 0], [B.chest, 0, 0.16, 0],
  [B.hips, -HIP_X, -0.04, 0], [B.thighL, 0, -L_THIGH, 0], [B.shinL, 0, -L_SHIN, 0],
  [B.hips, HIP_X, -0.04, 0], [B.thighR, 0, -L_THIGH, 0], [B.shinR, 0, -L_SHIN, 0],
  [B.chest, -SH_X, SH_Y, 0], [B.uArmL, 0, -L_UARM, 0], [B.chest, SH_X, SH_Y, 0], [B.uArmR, 0, -L_UARM, 0],
  [B.chest, 0.11, -0.06, -0.26],
];
const GUN_REST = new THREE.Vector3(0.11, 1.31, -0.26); // gun bone rest position (character space) = right-hand grip

function restWorld(): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  BONES.forEach(([p, x, y, z], i) => { out[i] = new THREE.Vector3(x, y, z); if (p >= 0) out[i].add(out[p]); });
  return out;
}

// ------------------------------------------------------------------ shape helpers (character space: y up, front = -z)
/** rbox takes a forward distance; characters are authored in plain z (back = +z). */
const rb = (w: number, h: number, d: number, r: number, x: number, y: number, z: number, seg = 2) => rbox(w, h, d, r, x, y, -z, seg);
/** Ellipsoid, or the slice of one between polar angles t0..t1 (from +y), rolled by `roll` about z. */
const ell = (rx: number, ry: number, rz: number, x: number, y: number, z: number, ws = 12, hs = 8, t0 = 0, t1 = Math.PI, roll = 0) =>
  new THREE.SphereGeometry(1, ws, hs, 0, Math.PI * 2, t0, t1 - t0).scale(rx, ry, rz).rotateZ(roll).translate(x, y, z);
/** Vertical cylinder: radius rt at the top, rb at the bottom. */
const vcy = (rt: number, rbot: number, h: number, x: number, y: number, z: number, seg = 12) => new THREE.CylinderGeometry(rt, rbot, h, seg).translate(x, y, z);
/** Capsule between two points (2 cap rings: limbs are mostly buried in their neighbours at the ends). */
const _ax = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _qq = new THREE.Quaternion();
function cap(a: THREE.Vector3, b: THREE.Vector3, r: number, seg = 10) {
  _ax.subVectors(b, a); const len = _ax.length();
  return new THREE.CapsuleGeometry(r, Math.max(0.001, len), 2, seg).applyQuaternion(_qq.setFromUnitVectors(_up, _ax.normalize()))
    .translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
}
/** Tapered capsule from a (radius ra) to b (radius rb): a lathe with rounded ends, smooth shaded (~100 triangles). */
function taper(a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number, seg = 10) {
  _ax.subVectors(b, a); const len = _ax.length(), k = Math.SQRT1_2;
  const prof = [[0.0001, -ra], [ra * k, -ra * k], [ra, 0], [rb, len], [rb * k, len + rb * k], [0.0001, len + rb]];
  return new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), seg)
    .applyQuaternion(_qq.setFromUnitVectors(_up, _ax.normalize())).translate(a.x, a.y, a.z);
}
/**
 * Smooth vertical loft through rounded-rect sections [y, front width, depth, corner radius, back width?] centred on
 * z = cz: tapered, soft-cornered armour and body shells in a handful of triangles. Flat caps top and bottom.
 */
function vloft(secs: [number, number, number, number, number?][], cz = 0, seg = 4) {
  const s = secs.map(([y, w, d, r, wb]): [number, P2] => [y, rsect(w, d, r, r, 0, cz, seg, wb ?? w)]);
  return loft(s).rotateX(Math.PI / 2); // loft runs along -z; this stands it up (section y -> z, back = +z)
}
/** Small chamfered box (28 triangles; for trims, straps and badges where a rounded box would be wasted). */
const cbox = (w: number, h: number, d: number, c: number, x: number, y: number, z: number) =>
  crease(vloft([[y - h / 2, w, d, c], [y + h / 2, w, d, c]], z, 2).translate(x, 0, 0), 0.5);

// ------------------------------------------------------------------ shared assets (lazy)
interface Shared { body: Geo; geos: (THREE.BufferGeometry | undefined)[]; mats: THREE.Material[]; inverses: THREE.Matrix4[]; weap: WeapInfo[] }
interface WeapInfo { grip: THREE.Vector3; support: THREE.Vector3; muzzle: THREE.Vector3; gunPos: THREE.Vector3 }
let S: Shared | null = null;
function shared(): Shared {
  if (S) return S;
  const W = restWorld(), g = new Geo(10);
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const add = (geo: THREE.BufferGeometry, pal: number, bone: number) => g.add(geo, pal, undefined, bone);
  const PI = Math.PI;

  // ---- hips: shorts, belt + buckle, hip pouches
  add(vloft([[0.77, 0.22, 0.17, 0.07], [0.85, 0.345, 0.24, 0.1], [0.97, 0.37, 0.25, 0.1]]), PAL.pants, B.hips);
  add(vloft([[0.95, 0.395, 0.28, 0.11], [1.025, 0.395, 0.28, 0.11]]), PAL.strap, B.hips);
  add(cbox(0.1, 0.058, 0.03, 0.012, 0, 0.988, -0.142), PAL.white, B.hips);
  for (const s of [-1, 1]) add(rb(0.075, 0.105, 0.12, 0.03, s * 0.205, 0.92, 0.035, 1), PAL.webbing, B.hips);
  // ---- waist (jumpsuit between belt and chest armour)
  add(vloft([[1.0, 0.34, 0.225, 0.09], [1.1, 0.34, 0.22, 0.09], [1.18, 0.38, 0.24, 0.1]]), PAL.pants, B.spine);
  // ---- chest armour: tapered two-tone shell, wide at the chest, light collar, pack straps, accent bars
  add(vloft([[1.11, 0.37, 0.255, 0.09], [1.19, 0.435, 0.287, 0.11], [1.235, 0.46, 0.298, 0.115]], 0.005), PAL.sleeveDark, B.chest);
  add(vloft([[1.235, 0.46, 0.298, 0.115], [1.33, 0.5, 0.315, 0.125], [1.43, 0.49, 0.3, 0.125], [1.5, 0.39, 0.24, 0.1]], 0.005), PAL.vest, B.chest);
  add(vcy(0.105, 0.13, 0.055, 0, 1.52, 0.005, 14), PAL.pads, B.chest);
  for (const s of [-1, 1]) add(cbox(0.055, 0.2, 0.03, 0.01, s * 0.13, 1.405, -0.152), PAL.strap, B.chest);
  for (const s of [-1, 1]) add(cbox(0.085, 0.03, 0.02, 0.008, s * 0.034, 1.28, -0.158), PAL.accent, B.chest);
  // pauldrons: big domes over the shoulder joints (the arm swings out underneath)
  for (const s of [-1, 1]) add(ell(0.108, 0.09, 0.122, s * 0.245, 1.455, 0.0, 12, 6, 0, PI * 0.62, -s * 0.3), PAL.helmet, B.chest);
  // compact back pack + lid + glow strip
  add(vloft([[1.15, 0.29, 0.12, 0.045], [1.4, 0.3, 0.125, 0.05]], 0.2), PAL.pack, B.chest);
  add(rb(0.31, 0.06, 0.135, 0.025, 0, 1.42, 0.2, 1), PAL.webbing, B.chest);
  add(cbox(0.075, 0.2, 0.014, 0.012, 0, 1.27, 0.262), PAL.webbing, B.chest);
  add(cbox(0.03, 0.16, 0.012, 0.005, 0, 1.27, 0.268), PAL.glow, B.chest);

  // ---- head: gaiter, face, rounded helmet (tilted up at the front, neck guard) with a crest, wraparound visor, ear cups
  const HC = 1.665; // head centre height
  add(vcy(0.072, 0.085, 0.1, 0, 1.555, 0.005, 10), PAL.webbing, B.head);
  add(ell(0.114, 0.124, 0.118, 0, HC - 0.008, -0.005, 12, 9), PAL.skin, B.head);
  const prof = [[0.162, -0.022], [0.166, 0.012], [0.161, 0.05], [0.145, 0.087], [0.117, 0.118], [0.08, 0.141], [0.038, 0.153], [0.001, 0.156]];
  add(new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 18).scale(0.97, 1, 1.07).rotateX(0.13).translate(0, HC + 0.014, 0.008), PAL.helmet, B.head);
  add(new THREE.TorusGeometry(0.159, 0.018, 5, 10, 1.7).rotateZ(PI / 2 - 0.85).rotateY(PI / 2).scale(1, 1, 1.07).rotateX(0.13).translate(0, HC + 0.014, 0.008), PAL.white, B.head);
  add(new THREE.SphereGeometry(0.164, 14, 3, PI / 2 - 1.55, 3.1, PI * 0.46, PI * 0.25).scale(0.97, 1, 1.07).translate(0, HC + 0.01, 0.012), PAL.helmet, B.head); // neck guard
  add(new THREE.SphereGeometry(0.137, 14, 3, PI * 1.5 - 1.15, 2.3, PI * 0.38, PI * 0.24).scale(1, 1, 1.07).translate(0, HC - 0.01, -0.01), PAL.mask, B.head);
  add(new THREE.TorusGeometry(0.138, 0.005, 3, 14, 2.2).rotateZ(-PI / 2 - 1.1).rotateX(PI / 2).scale(1, 1, 1.07).translate(0, HC - 0.06, -0.01), PAL.glow, B.head);
  for (const s of [-1, 1]) {
    add(vcy(0.052, 0.052, 0.05, 0, 0, 0, 12).rotateZ(PI / 2).translate(s * 0.137, HC - 0.015, 0.005), PAL.webbing, B.head);
    add(vcy(0.032, 0.032, 0.014, 0, 0, 0, 10).rotateZ(PI / 2).translate(s * 0.166, HC - 0.015, 0.005), PAL.accent, B.head);
  }

  // ---- arms (rest: hanging down from the shoulders): sleeve, team armband, elbow pad, bracer, chunky glove
  for (const [s, ua, fa] of [[-1, B.uArmL, B.fArmL], [1, B.uArmR, B.fArmR]] as const) {
    const sh = W[ua], el = W[fa], x = sh.x, wr = el.y - L_FARM;
    add(taper(V(x, sh.y - 0.01, 0), V(x, el.y + 0.02, 0), 0.078, 0.066), PAL.sleeve, ua);
    add(vcy(0.08, 0.08, 0.035, x, sh.y - 0.175, 0, 10), PAL.accent, ua);
    add(ell(0.058, 0.058, 0.052, x, el.y, 0.028, 8, 5), PAL.pads, fa);
    add(taper(V(x, el.y, 0), V(x, wr + 0.05, 0), 0.064, 0.058), PAL.sleeve, fa);
    add(vcy(0.077, 0.07, 0.12, x, wr + 0.1, 0, 10), PAL.sleeveDark, fa);
    add(vcy(0.065, 0.06, 0.04, x, wr + 0.03, 0, 10), PAL.gloveLeather, fa);
    add(rb(0.088, 0.13, 0.118, 0.04, x, wr - 0.035, -0.005, 1), PAL.glove, fa);
    add(cbox(0.03, 0.07, 0.09, 0.01, x + s * 0.04, wr - 0.045, -0.005), PAL.gloveLeather, fa);
    add(cap(V(x - s * 0.012, wr - 0.005, -0.058), V(x - s * 0.016, wr - 0.07, -0.07), 0.024, 6), PAL.glove, fa);
  }
  // ---- legs: trousers, light knee pads, chunky boots with a light sole
  for (const [, th, sn, ft] of [[-1, B.thighL, B.shinL, B.footL], [1, B.thighR, B.shinR, B.footR]] as const) {
    const h = W[th], k = W[sn], a = W[ft], x = h.x;
    add(taper(V(x, h.y + 0.03, 0), V(x, k.y + 0.03, 0), 0.108, 0.088), PAL.pants, th);
    add(taper(V(x, k.y, 0), V(x, a.y + 0.12, 0), 0.088, 0.076), PAL.pants, sn);
    add(ell(0.082, 0.085, 0.062, x, k.y - 0.012, -0.05, 10, 6), PAL.pads, sn); // knee pad: an oval shell half sunk into the leg
    add(vcy(0.093, 0.096, 0.13, x, a.y + 0.105, 0.005, 12), PAL.boots, sn); // boot cuff follows the shin (no poke-through)
    add(rb(0.15, 0.1, 0.3, 0.048, x, 0.077, -0.045), PAL.boots, ft);
    add(cbox(0.158, 0.036, 0.305, 0.014, x, 0.018, -0.045), PAL.white, ft);
  }
  // inverse bind matrices from the rest pose (bones are translation-only at rest)
  const inverses = W.map((p) => new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z));
  const weap: WeapInfo[] = [];
  for (let i = 0; i < DESIGN_COUNT; i++) {
    const d = design(i); d.body.build().dispose(); d.glass.build().dispose(); d.mag.build().dispose(); d.mov.build().dispose(); d.stk.build().dispose();
    const grip = d.handR.q.clone();
    // put the butt in the shoulder pocket
    const gunPos = new THREE.Vector3(0.11, 0.02 + (grip.y - d.stock.y), 0.03 - (d.stock.z - grip.z));
    weap.push({ grip, support: d.handL.q.clone().sub(grip).addScaledVector(d.handL.palm, -0.03), muzzle: d.muzzle.clone().sub(grip), gunPos });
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
    s.mats[o] ??= paletteMaterial(o, { normalScale: 0.1, emissive: 1.4 }); // smooth, clean surfaces (faint detail normal)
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

  /** Weapon held (0 ar, 1 smg, 2 sniper, 3 shotgun; anything else shows the rifle). */
  setWeapon(w: number) {
    w |= 0; if (w < 0 || w >= DESIGN_COUNT) w = 0; this.w = w;
    this.mesh.geometry = geometryFor(w);
    this.muzzle.position.copy(shared().weap[w].muzzle);
  }

  setName(name: string) { const old = this.tag, vis = old.visible; this.tag = makeTag(name); this.tag.position.y = 2.15; this.tag.visible = vis; this.root.remove(old); disposeTag(old); this.root.add(this.tag); }

  /** back to a standing, alive pose (respawn / first sight): clears the death fall. Never set deadT directly. */
  revive() { this.deadT = -1; this.root.visible = true; this.pose.rotation.set(0, 0, 0); this.pose.position.set(0, 0, 0); }

  /** speed: horizontal m/s, pitch: aim (rad, + up), stance: 0 stand, 1 crouch, 2 slide. */
  update(dt: number, speed: number, pitch: number, alive: boolean, stance = 0) {
    const b = this.b, WI = shared().weap[this.w];
    this.t += dt;
    if (!alive) {
      if (this.deadT < 0) { this.deadT = 0; this.fallDir = Math.random() < 0.6 ? 1 : -1; }
      this.deadT += dt;
    } else if (this.deadT >= 0) this.revive();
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
      this.legIK(i === 0 ? B.thighL : B.thighR, s * HIP_X, fy, fz, sl);
    }
    // ---- upper body
    const pr = pitch * (1 - sl * 0.3);
    b[B.spine].rotation.set(-0.12 * run * up - 0.38 * cr + 0.25 * pr + 0.55 * sl, -0.14 * mv * Math.sin(ph) * up, 0.03 * mv * Math.cos(ph) * up);
    b[B.chest].rotation.set(0.35 * pr + 0.2 * cr - 0.45 * sl + 0.15 * spr, 0.3 * spr, 0.05 * Math.sin(ph) * run * up);
    b[B.head].rotation.set(0.35 * pr - 0.15 * spr, -0.25 * spr, 0);
    // gun pose (sprint: lowered and canted across the body)
    const gb = b[B.gun], bob = Math.sin(ph * 2) * 0.012 * mv, dg = dead ? sstep(0.1, 0.8, this.deadT) : 0; // dead: the gun drops across the body
    gb.position.copy(WI.gunPos).add(_a.set(-0.06 * spr - 0.08 * dg, bob - 0.1 * spr - 0.2 * dg, 0.08 * spr + 0.12 * dg));
    gb.rotation.set(0.4 * pr - 0.55 * spr - 1.1 * dg, 0.75 * spr + 0.5 * dg, -0.3 * spr);
    // arms: IK to the grip and support points (left arm swings free while sprinting)
    _b.set(0.03, -0.01, 0).applyQuaternion(gb.quaternion).add(gb.position);
    this.armIK(B.uArmR, _b, POLE_R);
    // support hand: the left shoulder reaches forward toward the gun; if the forend is still out of reach, the hand
    // slides back along the gun instead of floating short of it
    const ls = b[B.uArmL].position.set(-SH_X + 0.02 * (1 - spr), SH_Y, -0.08 * (1 - spr));
    _c.copy(WI.support).applyQuaternion(gb.quaternion).add(gb.position);
    _e.subVectors(_c, ls);
    const R = L_UARM + L_FARM - 0.01, e2 = _e.lengthSq();
    if (e2 > R * R) {
      _d.set(0, 0, 1).applyQuaternion(gb.quaternion); // toward the stock
      const bq = _e.dot(_d), disc = bq * bq - (e2 - R * R);
      _c.addScaledVector(_d, Math.min(disc > 0 ? -bq - Math.sqrt(disc) : -bq, 0.2));
    }
    if (spr > 0.01) {
      const sw = Math.sin(ph) * 0.28;
      _d.set(-0.27, -0.3 + Math.abs(sw) * 0.15, sw - 0.05);
      _c.lerp(_d, spr);
    }
    this.armIK(B.uArmL, _c, POLE_L);

    // ---- death fall
    if (dead) {
      // knees buckle first, then the legs stretch out as the body lands (no legs sticking up off the ground)
      const t = this.deadT, f = sstep(0, 0.75, t), knees = sstep(0, 0.35, t) * (1 - 0.8 * sstep(0.4, 0.85, t));
      b[B.hips].position.y -= 0.25 * knees;
      this.legIK(B.thighL, -HIP_X, 0.06, -0.15 * knees, 0); this.legIK(B.thighR, HIP_X, 0.06, 0.1 * knees, 0);
      b[B.chest].rotation.x += 0.3 * knees * this.fallDir;
      b[B.head].rotation.x += 0.5 * f * this.fallDir;
      this.pose.rotation.set(1.45 * f * this.fallDir, 0, 0.25 * f * this.fallDir);
      this.pose.position.set(0, (this.fallDir > 0 ? 0.2 : 0.13) * f, 0); // backward falls land on the pack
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
