// First-person weapons: detailed procedural models with gloved hands, rendered in their own scene.
// Each weapon = a handful of merged meshes (body, glass, magazine, moving part, two arms) sharing one
// palette material, so the whole viewmodel stays well under 15 draw calls. Models are built lazily and cached.
import * as THREE from 'three';
import { glowSprite } from './textures';
import { WEAPONS, SWITCH_MS } from '../../shared/weapons';
import { Geo, paletteMaterial, studioEnv } from './weapon-kit';
import { design, handGeo, buildShowcase, type WeaponDesign } from './weapon-models';

/** Per-frame state the game passes to the viewmodel. */
export interface VMState {
  move: number; // 0..1 horizontal speed fraction
  run: number; // 0..1 sprint blend
  ads: number; // 0..1 aim-down-sights blend
  air: boolean; // airborne
  lookX: number; lookY: number; // mouse/touch delta this frame (radians)
  visible: boolean;
  crouch?: number; // 0..1 crouch blend
  slide?: number; // 0..1 slide blend
  land?: number; // 0..1 landing impact impulse (decays in the game)
}

/**
 * Standalone, detailed weapon model (no hands) for menus / loadout showcases.
 * Centred at the origin, barrel toward -Z, ~1 unit long for rifles (all weapons share one scale, so the
 * pistol is ~0.3). Children: 'body' (opaque, palette material) and optionally 'glass' (sight lenses).
 * Metal looks best with an environment map: `scene.environment = model.userData.envMap` (shared texture).
 * Dispose: model.traverse(o => { if ((o as THREE.Mesh).isMesh) { (o as THREE.Mesh).geometry.dispose(); ((o as THREE.Mesh).material as THREE.Material).dispose(); } });
 * Geometry and materials are owned by the model; textures are shared caches (do not dispose them).
 */
export function createWeaponModel(idx: number, team: number): THREE.Group {
  return buildShowcase(idx, team);
}

// ------------------------------------------------------------------ feel tuning per weapon
interface Feel {
  hip: [number, number, number]; // sight point in camera space at hip
  hipRot: [number, number, number]; // hip cant (x, y, z)
  ads: number; // eye relief (camera -> sight point distance) when aiming
  scale: number; weight: number; // weight: sway inertia (higher = slower, heavier)
  rec: [number, number, number, number]; // recoil peaks: kick back (m), muzzle rise, side, roll (rad)
  k: number; // recoil spring stiffness
  flash: number; sup?: boolean; // flash size, suppressed
  sprint: [number, number, number, number, number, number]; // pos xyz, rot xyz
}
const RIFLE_SPRINT: Feel['sprint'] = [-0.025, -0.028, 0.025, -0.3, 0.42, 0.55];
const FEEL: Feel[] = [
  { hip: [0.072, -0.038, -0.235], hipRot: [0.0, 0.06, -0.02], ads: 0.22, scale: 0.5, weight: 1, rec: [0.03, 0.055, 0.014, 0.035], k: 330, flash: 0.26, sprint: RIFLE_SPRINT },
  { hip: [0.076, -0.052, -0.21], hipRot: [0.0, 0.06, -0.02], ads: 0.215, scale: 0.5, weight: 0.8, rec: [0.017, 0.03, 0.012, 0.025], k: 470, flash: 0.1, sup: true, sprint: RIFLE_SPRINT },
  { hip: [0.08, -0.042, -0.22], hipRot: [0.0, 0.06, -0.02], ads: 0.14, scale: 0.5, weight: 1.55, rec: [0.075, 0.17, 0.02, 0.07], k: 150, flash: 0.5, sprint: RIFLE_SPRINT },
  { hip: [0.08, -0.05, -0.22], hipRot: [0.0, 0.06, -0.02], ads: 0.22, scale: 0.5, weight: 1.3, rec: [0.07, 0.15, 0.022, 0.08], k: 170, flash: 0.46, sprint: RIFLE_SPRINT },
  { hip: [0.062, -0.052, -0.245], hipRot: [0.02, 0.05, 0.0], ads: 0.25, scale: 0.6, weight: 0.6, rec: [0.03, 0.14, 0.016, 0.045], k: 270, flash: 0.17, sprint: [-0.03, -0.05, 0.03, -0.55, 0.25, 0.3] },
];

type Key = number[]; // [k, px, py, pz, rx, ry, rz]
interface Model {
  idx: number; d: WeaponDesign; feel: Feel;
  g: THREE.Group; mag: THREE.Group; mov: THREE.Group; stk: THREE.Group; armL: THREE.Group; armR: THREE.Group;
  wristL: THREE.Vector3; wristR: THREE.Vector3; muzzle: THREE.Object3D; eject: THREE.Object3D;
  keysGun: Key[]; keysL: Key[]; keysR: Key[]; magAttach: [number, number]; magRef: number; magHide: [number, number];
}

const sm = (a: number, b: number, k: number) => { const t = Math.min(1, Math.max(0, (k - a) / (b - a))); return t * t * (3 - 2 * t); };
const bump = (a: number, b: number, c: number, d: number, k: number) => sm(a, b, k) * (1 - sm(c, d, k));
function samplePath(keys: Key[], k: number, p: THREE.Vector3, r: THREE.Vector3) {
  let a = keys[0], b = keys[0], t = 0;
  if (k > a[0]) {
    b = keys[keys.length - 1]; a = b;
    for (let i = 1; i < keys.length; i++) if (k <= keys[i][0]) { a = keys[i - 1]; b = keys[i]; t = (k - a[0]) / Math.max(1e-6, b[0] - a[0]); t = t * t * (3 - 2 * t); break; }
  }
  p.set(a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t);
  r.set(a[4] + (b[4] - a[4]) * t, a[5] + (b[5] - a[5]) * t, a[6] + (b[6] - a[6]) * t);
}
const K = (k: number, p: THREE.Vector3 | number[], r: number[] = [0, 0, 0]): Key => {
  const v = Array.isArray(p) ? p : [p.x, p.y, p.z];
  return [k, v[0], v[1], v[2], r[0], r[1], r[2]];
};
const add = (a: THREE.Vector3, x: number, y: number, z: number) => [a.x + x, a.y + y, a.z + z];

const SHELLS = 16;
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _m = new THREE.Matrix4();
const _gp = new THREE.Vector3(), _gr = new THREE.Vector3(), _lp = new THREE.Vector3(), _lr = new THREE.Vector3(), _rp = new THREE.Vector3(), _rr = new THREE.Vector3();
const SHELL_COL = [new THREE.Color(0xd9a54a), new THREE.Color(0xd9a54a), new THREE.Color(0xb02a1e), new THREE.Color(0xd9a54a)];
const SHELL_SIZE = [[0.003, 0.02], [0.003, 0.011], [0.0058, 0.027], [0.0042, 0.034]];

export class Viewmodel {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(60, 1, 0.01, 10);
  private root = new THREE.Group(); // pose: hip/ads/sprint/bob/recoil (pivot = sight point)
  private holder = new THREE.Group(); // per-weapon scale
  private models = new Map<number, Model>();
  private cur = -1; private pending = -1;
  private mat: THREE.MeshStandardMaterial; private glassMat: THREE.MeshStandardMaterial;
  private flash: THREE.Sprite; private star: THREE.Sprite; private stars: THREE.Texture[] = [];
  private light = new THREE.PointLight(0xffb060, 0, 1.4, 2);
  private flashT = 0; private time = 0;
  // springs: recoil [back, rise, side, roll] x (pos, vel); sway [yaw, pitch]; landing
  private rc = new Float32Array(8); private sw = new Float32Array(4); private landX = 0; private landV = 0;
  private bob = 0; private bobAmp = 0; private runAmp = 0; private airT = 0;
  private reloadT = 0; private reloadDur = 1; private switchT = 0;
  private boltT = -1; private pumpT = -1; private slideT = 0; private ejected = false;
  // shells (pooled instanced mesh, camera space)
  private shells: THREE.InstancedMesh; private sh = Array.from({ length: SHELLS }, () => ({ life: 0, p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Vector3(), w: new THREE.Vector3(), t: 0 }));
  private shI = 0;

  constructor(team: number) {
    this.mat = paletteMaterial(team, { normalScale: 0.25, envIntensity: 0.85 });
    this.glassMat = new THREE.MeshStandardMaterial({ color: 0x9fd8ff, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.18, depthWrite: false, envMapIntensity: 1.4 });
    this.scene.environment = studioEnv();
    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowSprite('#ffb340'), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    for (let i = 0; i < 3; i++) this.stars.push(starTex(i));
    this.star = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.stars[0], blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.flash.visible = this.star.visible = false; this.flash.renderOrder = this.star.renderOrder = 3;
    const sg = new THREE.CylinderGeometry(1, 1, 1, 8); sg.rotateX(Math.PI / 2);
    this.shells = new THREE.InstancedMesh(sg, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.32, metalness: 0.75 }), SHELLS);
    this.shells.frustumCulled = false; this.shells.visible = false;
    for (let i = 0; i < SHELLS; i++) { this.shells.setMatrixAt(i, _m.makeScale(0, 0, 0)); this.shells.setColorAt(i, SHELL_COL[0]); }
    this.root.add(this.holder);
    this.scene.add(this.root, this.camera, this.shells, this.light);
    this.scene.add(new THREE.HemisphereLight(0xdde8ff, 0x4a3b2c, 1.1));
    const d = new THREE.DirectionalLight(0xfff0dd, 2.4); d.position.set(1.5, 2, 1); this.scene.add(d);
    const rim = new THREE.DirectionalLight(0x9fc4ff, 1.3); rim.position.set(-2, 0.6, -1); this.scene.add(rim);
  }

  // ---------------------------------------------------------------- build (lazy, cached)
  private build(idx: number): Model {
    const d = design(idx), feel = FEEL[idx] ?? FEEL[0], mat = this.mat;
    const mesh = (geo: THREE.BufferGeometry, m: THREE.Material = mat) => { const me = new THREE.Mesh(geo, m); me.frustumCulled = false; return me; };
    const g = new THREE.Group(); g.position.copy(d.sight).negate();
    g.add(mesh(d.body.build()));
    if (!d.glass.empty) { const gm = mesh(d.glass.build(), this.glassMat); gm.renderOrder = 2; g.add(gm); }
    const mag = new THREE.Group(); mag.add(mesh(d.mag.build()));
    const mov = new THREE.Group(); mov.position.copy(d.movPivot); mov.add(mesh(d.mov.build())); g.add(mov);
    const stk = new THREE.Group(); stk.position.copy(d.stkPivot); g.add(stk);
    if (!d.stk.empty) stk.add(mesh(d.stk.build()));
    const arm = (h: typeof d.handR) => {
      const ag = new Geo(), wrist = handGeo(ag, h); ag.translate(-wrist.x, -wrist.y, -wrist.z);
      const grp = new THREE.Group(); grp.position.copy(wrist); grp.add(mesh(ag.build())); g.add(grp); return { grp, wrist };
    };
    const R = arm(d.handR), L = arm(d.handL);
    if (d.id === 'shotgun') { mag.position.copy(d.handL.q).sub(L.wrist).add(_v.set(0.006, 0.014, -0.01)); L.grp.add(mag); mag.visible = false; }
    else { mag.position.copy(d.magPivot); g.add(mag); }
    const muzzle = new THREE.Object3D(); muzzle.position.copy(d.muzzle); g.add(muzzle);
    const eject = new THREE.Object3D(); eject.position.copy(d.eject); g.add(eject);
    const m: Model = { idx, d, feel, g, mag, mov, stk, armL: L.grp, armR: R.grp, wristL: L.wrist, wristR: R.wrist, muzzle, eject, keysGun: [], keysL: [], keysR: [], magAttach: [0, 0], magRef: 0, magHide: [2, 2] };
    this.reloadKeys(m);
    return m;
  }

  /** Reload choreography (keyframes in gun space, k = reload progress 0..1). */
  private reloadKeys(m: Model) {
    const d = m.d, qL = d.handL.q, gb = _v.copy(d.magGrab).sub(qL).clone(), hd = _v.copy(d.handleGrab).sub(qL).clone();
    const zero = [0, 0, 0];
    if (d.id === 'ar' || d.id === 'smg') {
      const handleRot = d.id === 'ar' ? [0.25, 0.1, -0.45] : [0.1, 0.25, -0.35];
      const hd2 = add(hd, 0, d.id === 'ar' ? 0.03 : 0.0, 0);
      const rp = [-0.045, 0.04, -0.045], rr = [0.1, 0.06, -0.55], hp = d.id === 'ar' ? [-0.02, -0.025, -0.07] : [-0.035, 0.02, 0.0], hr = d.id === 'ar' ? [0.3, -0.05, 0.25] : [0.05, -0.1, 0.35];
      m.keysGun = [K(0, zero), K(0.1, rp, rr), K(0.62, rp, rr), K(0.66, [rp[0], rp[1] + 0.012, rp[2]], [rr[0] + 0.05, rr[1], rr[2] - 0.03]),
        K(0.7, rp, rr), K(0.78, hp, hr), K(0.9, hp, hr), K(1, zero)];
      m.keysL = [K(0, zero), K(0.07, zero), K(0.19, gb, [0, 0, 0.25]), K(0.28, add(gb, 0, -0.1, 0.02), [0.1, 0, 0.3]), K(0.4, add(gb, 0.03, -0.42, 0.14), [0.5, 0, 0.6]),
        K(0.47, add(gb, 0.03, -0.42, 0.14), [0.5, 0, 0.6]), K(0.58, add(gb, 0, -0.1, 0.0), [0.1, 0, 0.3]), K(0.66, gb, [0, 0, 0.25]), K(0.7, gb, [0, 0, 0.25]),
        K(0.79, hd2, handleRot), K(0.86, [hd2[0], hd2[1], hd2[2] + 0.07], handleRot), K(0.9, [hd2[0], hd2[1], hd2[2] + 0.07], handleRot), K(1, zero)];
      m.keysR = [K(0, zero)]; m.magAttach = [0.19, 0.66];
    } else if (d.id === 'sniper') {
      m.keysGun = [K(0, zero), K(0.1, [-0.02, -0.02, 0.01], [0.1, 0.08, -0.32]), K(0.9, [-0.02, -0.025, 0.01], [0.12, 0.08, -0.36]), K(1, zero)];
      m.keysL = [K(0, zero), K(0.22, zero), K(0.32, gb, [0, 0, 0.25]), K(0.4, add(gb, 0, -0.1, 0.02), [0.1, 0, 0.3]), K(0.48, add(gb, 0.03, -0.42, 0.14), [0.5, 0, 0.6]),
        K(0.53, add(gb, 0.03, -0.42, 0.14), [0.5, 0, 0.6]), K(0.62, add(gb, 0, -0.1, 0), [0.1, 0, 0.3]), K(0.68, gb, [0, 0, 0.25]), K(0.72, gb, [0, 0, 0.25]), K(0.84, zero), K(1, zero)];
      m.keysR = [K(0, zero)]; m.magAttach = [0.32, 0.68];
    } else if (d.id === 'shotgun') {
      const off = add(gb, 0.03, -0.32, 0.05), up = add(gb, 0, -0.035, 0.01), push = add(gb, 0, 0.012, 0), r0 = [0.15, 0, 0.35];
      m.keysGun = [K(0, zero), K(0.08, [-0.02, 0.0, 0.0], [0.16, 0.1, -0.62]), K(0.8, [-0.02, 0.0, 0.0], [0.18, 0.1, -0.66]), K(0.86, [0, -0.01, 0], [0.04, 0.04, -0.1]), K(1, zero)];
      m.keysL = [K(0, zero), K(0.08, off, r0)];
      for (let i = 0; i < 4; i++) {
        const s = 0.08 + i * 0.18;
        m.keysL.push(K(s + 0.06, up, r0), K(s + 0.1, push, r0), K(s + 0.12, push, r0), K(s + 0.18, off, r0));
      }
      m.keysL.push(K(0.86, zero), K(1, zero));
      m.keysR = [K(0, zero)]; m.magAttach = [0, 0];
    } else {
      const off = add(gb, 0.04, -0.36, 0.08);
      // slide is locked back on the empty mag; seat the new mag, support hand re-grips, thumb drops the slide release
      m.keysGun = [K(0, zero), K(0.1, [-0.01, -0.005, 0.01], [0.22, 0.14, -0.36]), K(0.62, [-0.01, -0.01, 0.01], [0.24, 0.14, -0.4]), K(0.7, [0, -0.004, 0], [0.04, 0.02, -0.06]),
        K(0.74, [0, -0.004, 0], [0.04, 0.02, -0.06]), K(0.78, [0, 0.004, 0.012], [0.14, 0, -0.04]), K(0.88, zero), K(1, zero)];
      m.keysL = [K(0, zero), K(0.06, zero), K(0.2, off, [0.4, 0, 0.3]), K(0.32, off, [0.4, 0, 0.3]), K(0.46, add(gb, 0, -0.07, 0), [0.1, 0, 0.1]), K(0.56, gb), K(0.6, gb),
        K(0.7, zero), K(1, zero)];
      m.keysR = [K(0, zero)]; m.magAttach = [0.32, 0.56]; m.magRef = 0.56; m.magHide = [0.24, 0.32];
    }
  }

  // ---------------------------------------------------------------- public API
  get model() { return this.models.get(this.cur)!; }

  /** Instantly show a weapon (spawn) or animate a swap. */
  setWeapon(idx: number, animate: boolean) {
    if (!this.models.has(idx)) this.models.set(idx, this.build(idx));
    if (!animate || this.cur < 0) { this.attach(idx); this.switchT = 0; return; }
    if (idx === this.cur && this.pending < 0) return;
    this.pending = idx; this.switchT = 0.0001; this.cancelReload();
  }
  private attach(idx: number) {
    if (this.cur >= 0) this.holder.remove(this.model.g);
    this.cur = idx; this.pending = -1;
    const m = this.model; this.holder.add(m.g); this.holder.scale.setScalar(m.feel.scale);
    m.muzzle.add(this.flash, this.star);
    this.boltT = this.pumpT = -1; this.slideT = 0; this.reloadT = 0;
    this.applyParts(m, 0);
  }

  fire(idx: number) {
    const f = FEEL[idx] ?? FEEL[0], id = WEAPONS[idx]?.id;
    this.flashT = 0.05;
    this.flash.material.rotation = Math.random() * 6.28;
    this.star.material.map = this.stars[(Math.random() * 3) | 0]; this.star.material.rotation = Math.random() * 6.28;
    const fs = f.flash * (0.85 + Math.random() * 0.3);
    this.flash.scale.setScalar(fs * (f.sup ? 0.8 : 1.1)); this.star.scale.setScalar(fs * (f.sup ? 0.6 : 1.5));
    this.flash.material.opacity = f.sup ? 0.45 : 1; this.star.material.opacity = f.sup ? 0.35 : 1;
    // recoil impulses (velocity for a ~0.55 damping ratio spring to reach the given peak)
    const w0 = Math.sqrt(f.k) * 1.9, r = this.rc, side = Math.random() < 0.5 ? -1 : 1;
    r[1] += f.rec[0] * w0; r[3] += f.rec[1] * w0 * (0.85 + Math.random() * 0.3);
    r[5] += f.rec[2] * w0 * (Math.random() * 2 - 1); r[7] += f.rec[3] * w0 * side * (0.5 + Math.random() * 0.5);
    if (id === 'sniper') { this.boltT = 0; this.ejected = false; }
    else if (id === 'shotgun') { this.pumpT = 0; this.ejected = false; }
    else { if (id === 'pistol') this.slideT = 1; this.ejectShell(idx); }
    if (this.cur >= 0) { this.root.updateMatrixWorld(true); this.model.muzzle.getWorldPosition(this.light.position); }
  }
  reload(ms: number) { this.reloadT = this.reloadDur = Math.max(0.05, ms / 1000); this.boltT = this.pumpT = -1; }
  cancelReload() { this.reloadT = 0; if (this.cur >= 0) this.applyParts(this.model, 0); }
  resize(aspect: number) { this.camera.aspect = aspect; this.camera.updateProjectionMatrix(); }
  reloading() { return this.reloadT > 0; }

  // ---------------------------------------------------------------- shells
  private ejectShell(idx: number) {
    if (this.cur < 0) return;
    const type = WEAPONS[idx]?.id === 'shotgun' ? 2 : (design0Shell[idx] ?? 0);
    const s = this.sh[this.shI]; this.shI = (this.shI + 1) % SHELLS;
    this.root.updateMatrixWorld(true);
    this.model.eject.getWorldPosition(s.p);
    s.v.set(1.0 + Math.random() * 0.5, 0.9 + Math.random() * 0.6, 0.25 + Math.random() * 0.3).applyQuaternion(this.root.quaternion);
    s.r.set(Math.random() * 3, Math.random() * 3, 0); s.w.set(8 + Math.random() * 10, 14 + Math.random() * 10, Math.random() * 6);
    s.life = 0.7; s.t = type;
    this.shells.setColorAt(this.sh.indexOf(s), SHELL_COL[type]); this.shells.instanceColor!.needsUpdate = true;
  }
  private updateShells(dt: number) {
    let any = false;
    for (let i = 0; i < SHELLS; i++) {
      const s = this.sh[i];
      if (s.life <= 0) continue;
      s.life -= dt;
      if (s.life <= 0) { this.shells.setMatrixAt(i, _m.makeScale(0, 0, 0)); any = true; continue; }
      any = true;
      s.v.y -= 7 * dt; s.p.addScaledVector(s.v, dt); s.r.addScaledVector(s.w, dt);
      const sz = SHELL_SIZE[s.t];
      this.shells.setMatrixAt(i, _m.compose(s.p, _q.setFromEuler(_e.set(s.r.x, s.r.y, s.r.z)), _s.set(sz[0], sz[0], sz[1])));
    }
    this.shells.visible = any;
    if (any) this.shells.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------------- parts (mag, bolt/pump/slide/handle, hands)
  private applyParts(m: Model, k: number) {
    const d = m.d;
    m.mag.rotation.set(0, 0, 0); m.mov.rotation.set(0, 0, 0); m.mov.position.copy(d.movPivot);
    m.armL.position.copy(m.wristL); m.armL.rotation.set(0, 0, 0); m.armR.position.copy(m.wristR); m.armR.rotation.set(0, 0, 0);
    if (d.id === 'shotgun') m.mag.visible = false; else { m.mag.position.copy(d.magPivot); m.mag.visible = true; }
    if (k <= 0) return;
  }

  // ---------------------------------------------------------------- per frame
  update(dt: number, s: VMState) {
    this.root.visible = s.visible && this.cur >= 0;
    this.updateShells(dt);
    if (this.cur < 0) return;
    this.time += dt;
    // switch animation: lower -> swap -> raise
    let lower = 0;
    if (this.switchT > 0) {
      this.switchT += dt / (SWITCH_MS / 1000);
      if (this.switchT >= 0.5 && this.pending >= 0) this.attach(this.pending);
      if (this.switchT >= 1) this.switchT = 0;
      const t = this.switchT;
      if (t > 0) lower = t < 0.5 ? sm(0, 0.5, t) : 1 - easeOutBack((t - 0.5) / 0.5);
    }
    const m = this.model, F = m.feel, d = m.d;
    this.applyParts(m, 0);
    _gp.set(0, 0, 0); _gr.set(0, 0, 0); _lp.set(0, 0, 0); _lr.set(0, 0, 0); _rp.set(0, 0, 0); _rr.set(0, 0, 0);
    let rl = 0; // reload blend (forces the gun out of ADS)

    // ---- reload
    if (this.reloadT > 0) {
      this.reloadT = Math.max(0, this.reloadT - dt);
      const k = 1 - this.reloadT / this.reloadDur;
      rl = bump(0, 0.08, 0.9, 1, k);
      samplePath(m.keysGun, k, _gp, _gr); samplePath(m.keysL, k, _lp, _lr);
      if (k >= m.magAttach[0] && k <= m.magAttach[1]) {
        _v.set(m.keysL[0][1], 0, 0); // dummy to keep types simple
        samplePath(m.keysL, m.magRef || m.magAttach[0], _v, _v2);
        m.mag.position.copy(d.magPivot).add(_lp).sub(_v); m.mag.rotation.set(_lr.x * 0.5, 0, (_lr.z - _v2.z) * 0.5);
      }
      if (d.id === 'pistol') {
        if (k > 0.06 && k < m.magHide[0]) { const t = sm(0.06, m.magHide[0], k); m.mag.position.y -= t * t * 0.3; m.mag.rotation.x = t * 0.4; }
        m.mag.visible = !(k >= m.magHide[0] && k < m.magHide[1]);
        m.mov.position.z += bump(0.03, 0.06, 0.735, 0.75, k) * 0.035;
      } else if (d.id === 'ar' || d.id === 'smg') {
        m.mov.position.z += bump(0.79, 0.86, 0.9, 0.92, k) * 0.07;
      } else if (d.id === 'sniper') {
        const lift = bump(0.12, 0.17, 0.77, 0.82, k), back = bump(0.17, 0.23, 0.7, 0.76, k);
        this.boltPose(m, lift, back, bump(0.04, 0.12, 0.84, 0.96, k));
      } else if (d.id === 'shotgun') {
        // one shell per insert cycle, visible while the hand carries it to the port
        let vis = false;
        for (let i = 0; i < 4; i++) { const s0 = 0.08 + i * 0.18; if (k > s0 + 0.01 && k < s0 + 0.105) vis = true; }
        m.mag.visible = vis;
        const rack = bump(0.86, 0.9, 0.92, 0.97, k) * 0.085;
        m.mov.position.z += rack; _lp.z += rack;
      }
      if (this.reloadT === 0) this.applyParts(m, 0);
    }
    // ---- post-shot actions
    if (this.boltT >= 0) {
      this.boltT += dt;
      const u = (this.boltT - 0.2) / 0.72;
      if (u >= 1) this.boltT = -1;
      else if (u > 0) {
        this.boltPose(m, bump(0.14, 0.26, 0.64, 0.74, u), bump(0.26, 0.4, 0.5, 0.62, u), bump(0, 0.14, 0.8, 1, u));
        _gr.z += bump(0, 0.15, 0.8, 1, u) * 0.18; _gp.y -= bump(0, 0.15, 0.8, 1, u) * 0.008;
        if (u > 0.4 && !this.ejected) { this.ejected = true; this.ejectShell(2); }
      }
    }
    if (this.pumpT >= 0) {
      this.pumpT += dt;
      const u = (this.pumpT - 0.13) / 0.4;
      if (u >= 1) this.pumpT = -1;
      else if (u > 0) {
        const p = bump(0, 0.4, 0.55, 1, u) * 0.085;
        m.mov.position.z += p; _lp.z += p; _gr.z += p * 0.6; _gp.z += p * 0.12;
        if (u > 0.42 && !this.ejected) { this.ejected = true; this.ejectShell(3); }
      }
    }
    if (this.slideT > 0) { this.slideT = Math.max(0, this.slideT - dt * 11); if (d.id === 'pistol') m.mov.position.z += Math.sin(this.slideT * Math.PI * 0.5) * 0.03; }
    m.armL.position.add(_lp); m.armL.rotation.set(_lr.x, _lr.y, _lr.z);
    m.armR.position.add(_rp); m.armR.rotation.set(_rr.x, _rr.y, _rr.z);

    // ---- springs
    const steps = Math.min(8, Math.ceil(dt / (1 / 120))), h = dt / Math.max(1, steps), kr = F.k, cr = 2 * 0.55 * Math.sqrt(kr), r = this.rc;
    for (let n = 0; n < steps; n++) for (let i = 0; i < 8; i += 2) { r[i + 1] += (-kr * r[i] - cr * r[i + 1]) * h; r[i] += r[i + 1] * h; }
    const rate = dt > 1e-4 ? 1 / dt : 0, wk = 140 / F.weight, wc = 2 * 0.7 * Math.sqrt(wk), sw = this.sw;
    const tx = THREE.MathUtils.clamp(s.lookX * rate * 0.016, -0.09, 0.09), ty = THREE.MathUtils.clamp(s.lookY * rate * 0.016, -0.07, 0.07);
    for (let n = 0; n < steps; n++) {
      sw[1] += ((tx - sw[0]) * wk - sw[1] * wc) * h; sw[0] += sw[1] * h;
      sw[3] += ((ty - sw[2]) * wk - sw[3] * wc) * h; sw[2] += sw[3] * h;
      this.landV += (-(s.land ?? 0) - this.landX) * 320 * h - this.landV * 9 * h; this.landX += this.landV * h;
    }

    // ---- pose
    const ads = s.ads * (1 - rl), na = 1 - ads, run = s.run * na, cr0 = s.crouch ?? 0, sl = s.slide ?? 0;
    const P = _v.set(F.hip[0] * na, F.hip[1] * na, THREE.MathUtils.lerp(F.hip[2], -F.ads, ads));
    const R = _v2.set(F.hipRot[0] * na, F.hipRot[1] * na, F.hipRot[2] * na);
    // sprint
    const sp = F.sprint;
    P.x += sp[0] * run; P.y += sp[1] * run; P.z += sp[2] * run; R.x += sp[3] * run; R.y += sp[4] * run; R.z += sp[5] * run;
    // figure-8 bob (walk subtle, sprint strong)
    const moving = s.air ? 0 : Math.min(1, s.move * 1.6);
    this.bobAmp += (moving - this.bobAmp) * Math.min(1, dt * 8); this.runAmp += (s.run * moving - this.runAmp) * Math.min(1, dt * 6);
    this.bob += dt * Math.PI * 2 * (0.95 + 0.55 * this.runAmp) * Math.max(0.15, this.bobAmp);
    const bs = Math.sin(this.bob), b2 = Math.sin(this.bob * 2), ba = this.bobAmp * (1 - ads * 0.92), ra = this.runAmp * na;
    P.x += bs * (0.006 + 0.014 * ra) * ba * na; P.y += b2 * (0.0045 + 0.011 * ra) * ba * na;
    R.z += bs * (0.012 + 0.05 * ra) * ba; R.y += bs * 0.03 * ra * ba; R.x += b2 * (0.006 + 0.03 * ra) * ba;
    // idle breathing (rotation keeps the sight centred when aiming)
    const br = Math.sin(this.time * 1.45), br2 = Math.sin(this.time * 0.9 + 1);
    P.y += br * 0.0014 * na; P.x += br2 * 0.0006 * na; R.x += br * 0.004 * (1 - ads * 0.7); R.y += br2 * 0.003 * (1 - ads * 0.7);
    // sway / inertia (lags behind the camera)
    R.y += sw[0] * (1 - ads * 0.6); R.x += sw[2] * (1 - ads * 0.6); P.x -= sw[0] * 0.12 * na; P.y += sw[2] * 0.1 * na;
    // airborne / landing
    this.airT += ((s.air ? 1 : 0) - this.airT) * Math.min(1, dt * 7);
    P.y += this.airT * 0.008 * na; R.x += this.airT * 0.035 * na + this.landX * 0.07; P.y += this.landX * 0.035 * na;
    // crouch / slide
    P.y -= 0.012 * cr0 * na; P.x -= 0.006 * cr0 * na; R.z += 0.06 * cr0 * na;
    R.z += 0.26 * sl * na; R.y += 0.06 * sl * na; R.x += 0.03 * sl * na; P.z += 0.028 * sl * na; P.x -= 0.022 * sl * na; P.y -= 0.008 * sl * na;
    // reload + post-shot gun motion
    P.add(_gp); R.add(_gr);
    // recoil (rotation pivots on the sight, so the dot stays centred while aiming)
    P.z += r[0] * (1 - ads * 0.45); P.y += r[2] * 0.06 * na; R.x += r[2] * (1 - ads * 0.35); R.y += r[4]; R.z += r[6];
    // switch
    P.y -= 0.2 * lower; P.x -= 0.02 * lower; R.x -= 0.75 * lower; R.z += 0.25 * lower;
    // the stock collapses toward the receiver while aiming (it would otherwise fill the bottom of the view)
    m.stk.scale.set(1, 1, 1 - 0.85 * ads); m.stk.position.y = d.stkPivot.y - 0.09 * ads * ads; m.stk.visible = ads < 0.9;
    this.root.position.copy(P);
    this.root.rotation.set(R.x, R.y, R.z, 'YXZ');

    // ---- flash
    this.flashT -= dt;
    const fl = this.flashT > 0;
    this.flash.visible = this.star.visible = fl && !(this.cur === 2 && s.ads > 0.9);
    this.light.intensity = fl ? (this.flashT / 0.05) * (F.sup ? 1.2 : 5) : 0;
    // hide gun when fully scoped with the sniper (scope overlay takes over)
    m.g.visible = !(this.cur === 2 && s.ads > 0.92);
  }

  /** Bolt-action: lift/back amounts (0..1) and right-hand attach weight. */
  private boltPose(m: Model, lift: number, back: number, attach: number) {
    m.mov.rotation.z = lift * 1.05; m.mov.position.z += back * 0.095;
    // knob position follows the bolt; right hand blends to it
    const kn = _s.copy(m.d.handleGrab).sub(m.d.movPivot).applyAxisAngle(Z_AXIS, lift * 1.05).add(m.d.movPivot);
    kn.z += back * 0.095;
    kn.sub(m.d.handR.q).add(KNOB_OFF);
    _rp.addScaledVector(kn, attach); _rr.z += attach * 0.25; _rr.y += attach * 0.15;
  }
}

const Z_AXIS = new THREE.Vector3(0, 0, 1), KNOB_OFF = new THREE.Vector3(0.0, 0.004, 0.03);
const design0Shell = [0, 1, 3, 2, 1];
function easeOutBack(t: number) { const c1 = 1.5, c3 = c1 + 1; t = Math.min(1, Math.max(0, t)); return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); }

function starTex(variant: number) {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!;
  g.translate(64, 64);
  const n = [5, 4, 6][variant], rnd = mulberry(variant * 7 + 3);
  for (let i = 0; i < n; i++) {
    g.rotate((Math.PI * 2) / n + (rnd() - 0.5) * 0.5);
    const len = 40 + rnd() * 22, wd = 4 + rnd() * 4;
    const gr = g.createLinearGradient(0, 0, 0, -len); gr.addColorStop(0, 'rgba(255,245,215,1)'); gr.addColorStop(0.4, 'rgba(255,190,90,0.9)'); gr.addColorStop(1, 'rgba(255,120,30,0)');
    g.fillStyle = gr; g.beginPath(); g.moveTo(-wd, 0); g.quadraticCurveTo(-wd * 0.4, -len * 0.5, 0, -len); g.quadraticCurveTo(wd * 0.4, -len * 0.5, wd, 0); g.fill();
  }
  const core = g.createRadialGradient(0, 0, 0, 0, 0, 22); core.addColorStop(0, 'rgba(255,255,240,1)'); core.addColorStop(1, 'rgba(255,170,60,0)');
  g.fillStyle = core; g.beginPath(); g.arc(0, 0, 22, 0, 7); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function mulberry(a: number) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
