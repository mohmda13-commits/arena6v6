// First-person weapons: procedural models (extruded side profiles), rendered in their own scene.
import * as THREE from 'three';
import { glowSprite } from './textures';
import { WEAPONS } from '../../shared/weapons';

type P = [number, number][];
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
const VM_SCALE = 0.68;
interface Model { g: THREE.Group; mag: THREE.Object3D; magHome: THREE.Vector3; slide?: THREE.Object3D; pump?: THREE.Object3D; sightY: number; muzzle: THREE.Vector3; hip: THREE.Vector3 }

/** Side profile (x = forward, y = up) extruded sideways; returns geometry with gun pointing to -Z. */
function prof(pts: P, depth: number, bevel = 0.006) {
  const sh = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: 4 });
  g.translate(0, 0, -depth / 2); g.rotateY(Math.PI / 2);
  return g;
}
function cyl(r: number, len: number, x0: number, y: number, seg = 10) {
  const g = new THREE.CylinderGeometry(r, r, len, seg); g.rotateX(Math.PI / 2); g.translate(0, y, -(x0 + len / 2)); return g;
}
function box(w: number, h: number, d: number, x: number, y: number, fwd: number) { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, -fwd); return g; }

export class Viewmodel {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(60, 1, 0.01, 10);
  private root = new THREE.Group();   // pose (hip/ads/sprint/bob/recoil)
  private holder = new THREE.Group(); // switch animation
  private models = new Map<number, Model>();
  private cur = -1; private pending = -1;
  private flash: THREE.Sprite; private star: THREE.Sprite;
  private flashT = 0; private kickZ = 0; private kickR = 0; private kickRoll = 0;
  private bob = 0; private swayX = 0; private swayY = 0;
  private reloadT = 0; private reloadDur = 1; private switchT = 0; private slideT = 0;
  private mats: Record<string, THREE.Material>;
  private hands: THREE.Group;

  constructor(team: number) {
    const S = (color: number, r: number, m = 0) => new THREE.MeshStandardMaterial({ color, roughness: r, metalness: m });
    this.mats = {
      metal: S(0x5a6068, 0.35, 0.6), dark: S(0x2c3036, 0.45, 0.5), poly: S(0x60666e, 0.7), tan: S(0xa68f6c, 0.75),
      accent: S(team === 0 ? 0x2f7de1 : 0xe1473a, 0.45, 0.1), glove: S(0x2e2a25, 0.9), sleeve: S(team === 0 ? 0x22385c : 0x5a2620, 0.95),
      lens: new THREE.MeshBasicMaterial({ color: 0x66d9ff, transparent: true, opacity: 0.35 }), dot: new THREE.MeshBasicMaterial({ color: 0xff2a2a }),
    };
    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowSprite('#ffb340'), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.star = new THREE.Sprite(new THREE.SpriteMaterial({ map: starTex(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.flash.visible = this.star.visible = false;
    this.hands = this.buildHands();
    this.root.add(this.holder); this.holder.scale.setScalar(VM_SCALE);
    this.scene.add(this.root, this.camera);
    this.scene.add(new THREE.HemisphereLight(0xdde8ff, 0x4a3b2c, 1.5));
    const d = new THREE.DirectionalLight(0xfff0dd, 2.6); d.position.set(1.5, 2, 1); this.scene.add(d);
    const rim = new THREE.DirectionalLight(0x9fc4ff, 1.2); rim.position.set(-2, 0.5, -1); this.scene.add(rim);
  }

  private mesh(g: THREE.BufferGeometry, m: string, parent: THREE.Object3D) { const me = new THREE.Mesh(g, this.mats[m]); parent.add(me); return me; }

  private buildHands() {
    const h = new THREE.Group();
    const glove = (name: string) => { const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.05, 3, 8), this.mats.glove); m.name = name; h.add(m); return m; };
    const arm = (name: string) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.055, 1, 8), this.mats.sleeve); m.name = name; h.add(m); return m; };
    glove('right'); glove('left'); arm('rarm'); arm('larm');
    return h;
  }
  /** Place a forearm cylinder from (shoulder side) a to hand b. */
  private orient(m: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3) {
    const d = b.clone().sub(a), len = d.length();
    m.position.copy(a).addScaledVector(d, 0.5); m.scale.set(1, len, 1);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  }

  private build(idx: number): Model {
    const g = new THREE.Group(), id = WEAPONS[idx].id, m = (geo: THREE.BufferGeometry, mat: string) => this.mesh(geo, mat, g);
    const mag = new THREE.Group(); g.add(mag);
    let sightY = 0.08, muzzle = new THREE.Vector3(0, 0.012, -0.66), slide: THREE.Object3D | undefined, pump: THREE.Object3D | undefined, leftZ = -0.3;
    const hip = new THREE.Vector3(0.15, -0.15, -0.33);
    if (id === 'ar') {
      m(prof([[-0.14, -0.035], [0.2, -0.035], [0.22, -0.015], [0.22, 0.03], [0.18, 0.045], [-0.14, 0.045]], 0.05), 'metal');
      m(prof([[0.21, -0.03], [0.46, -0.025], [0.47, 0.0], [0.46, 0.035], [0.21, 0.04]], 0.056), 'poly');
      m(box(0.059, 0.012, 0.22, 0, 0.044, 0.34), 'accent');
      m(cyl(0.011, 0.2, 0.46, 0.012), 'dark'); m(cyl(0.017, 0.05, 0.62, 0.012, 6), 'dark');
      m(prof([[-0.14, 0.03], [-0.38, 0.025], [-0.42, 0.03], [-0.43, -0.07], [-0.36, -0.08], [-0.22, -0.02], [-0.14, -0.02]], 0.042), 'poly');
      m(prof([[-0.06, -0.035], [-0.015, -0.035], [-0.035, -0.13], [-0.085, -0.13]], 0.034), 'poly');
      this.mesh(prof([[0.02, -0.035], [0.08, -0.035], [0.105, -0.17], [0.05, -0.18]], 0.032), 'dark', mag);
      m(box(0.03, 0.008, 0.36, 0, 0.05, 0.12), 'dark'); // rail
      m(box(0.036, 0.01, 0.07, 0, 0.058, 0.0), 'dark'); // reflex base
      m(box(0.005, 0.042, 0.02, 0.019, 0.08, 0.02), 'dark'); m(box(0.005, 0.042, 0.02, -0.019, 0.08, 0.02), 'dark'); m(box(0.043, 0.005, 0.02, 0, 0.102, 0.02), 'dark');
      m(box(0.034, 0.036, 0.002, 0, 0.08, 0.025), 'lens'); m(box(0.003, 0.003, 0.002, 0, 0.08, 0.03), 'dot');
      sightY = 0.08; muzzle.set(0, 0.012, -0.68);
    } else if (id === 'smg') {
      m(prof([[-0.1, -0.03], [0.18, -0.03], [0.2, 0.0], [0.18, 0.045], [-0.1, 0.045]], 0.05), 'poly');
      m(box(0.052, 0.012, 0.2, 0, 0.048, 0.06), 'accent');
      m(cyl(0.022, 0.18, 0.19, 0.014, 12), 'dark'); // integral suppressor
      m(prof([[-0.04, -0.03], [0.0, -0.03], [-0.02, -0.12], [-0.065, -0.12]], 0.032), 'poly');
      m(box(0.012, 0.012, 0.24, 0.018, 0.02, -0.2), 'dark'); m(box(0.012, 0.012, 0.24, -0.018, 0.02, -0.2), 'dark'); m(box(0.05, 0.06, 0.014, 0, -0.005, -0.32), 'poly');
      this.mesh(prof([[0.06, -0.03], [0.1, -0.03], [0.115, -0.2], [0.075, -0.2]], 0.03), 'dark', mag);
      m(box(0.04, 0.008, 0.07, 0, 0.055, 0.02), 'dark');
      m(box(0.006, 0.04, 0.012, 0.022, 0.078, 0.05), 'dark'); m(box(0.006, 0.04, 0.012, -0.022, 0.078, 0.05), 'dark'); m(box(0.05, 0.006, 0.012, 0, 0.1, 0.05), 'dark');
      m(box(0.038, 0.036, 0.002, 0, 0.078, 0.05), 'lens'); m(box(0.003, 0.003, 0.002, 0, 0.078, 0.055), 'dot');
      sightY = 0.078; muzzle.set(0, 0.014, -0.4); leftZ = -0.2; hip.set(0.14, -0.14, -0.3);
    } else if (id === 'sniper') {
      m(prof([[-0.12, -0.035], [0.25, -0.03], [0.26, 0.0], [0.24, 0.035], [-0.12, 0.04]], 0.05), 'tan');
      m(prof([[0.25, -0.02], [0.5, -0.015], [0.5, 0.03], [0.25, 0.032]], 0.05), 'tan');
      m(cyl(0.012, 0.42, 0.45, 0.012), 'dark'); m(prof([[0.86, -0.01], [0.92, -0.012], [0.92, 0.035], [0.86, 0.033]], 0.03), 'dark');
      m(prof([[-0.12, 0.035], [-0.44, 0.04], [-0.45, -0.09], [-0.38, -0.1], [-0.28, -0.04], [-0.2, -0.035], [-0.16, -0.12], [-0.11, -0.12], [-0.1, -0.035]], 0.044), 'tan');
      m(box(0.046, 0.012, 0.3, 0, 0.042, 0.1), 'accent');
      m(cyl(0.024, 0.32, -0.06, 0.1, 14), 'dark'); m(cyl(0.032, 0.06, 0.22, 0.1, 14), 'dark'); m(cyl(0.03, 0.05, -0.1, 0.1, 14), 'dark');
      m(box(0.02, 0.03, 0.02, 0, 0.07, 0.0), 'dark'); m(box(0.02, 0.03, 0.02, 0, 0.07, 0.18), 'dark');
      const bolt = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 6), this.mats.metal); bolt.position.set(0.05, 0.02, 0.06); g.add(bolt); slide = bolt;
      this.mesh(box(0.034, 0.05, 0.06, 0, -0.05, 0.06), 'dark', mag);
      sightY = 0.1; muzzle.set(0, 0.012, -0.94); leftZ = -0.34; hip.set(0.15, -0.155, -0.36);
    } else if (id === 'shotgun') {
      m(prof([[-0.12, -0.035], [0.18, -0.035], [0.18, 0.045], [-0.12, 0.045]], 0.054), 'metal');
      m(cyl(0.016, 0.5, 0.15, 0.02), 'dark'); m(cyl(0.014, 0.4, 0.15, -0.015), 'dark');
      const pg = new THREE.Group(); g.add(pg); this.mesh(prof([[0.24, -0.045], [0.4, -0.045], [0.41, 0.005], [0.24, 0.005]], 0.058), 'poly', pg); this.mesh(box(0.06, 0.008, 0.14, 0, -0.045, 0.32), 'accent', pg); pump = pg;
      m(prof([[-0.12, 0.035], [-0.42, 0.01], [-0.43, -0.09], [-0.36, -0.1], [-0.18, -0.03], [-0.12, -0.03]], 0.046), 'poly');
      m(prof([[-0.06, -0.035], [-0.015, -0.035], [-0.035, -0.12], [-0.085, -0.12]], 0.034), 'poly');
      m(box(0.006, 0.014, 0.01, 0, 0.042, 0.63), 'dark'); m(new THREE.SphereGeometry(0.005, 6, 4).translate(0, 0.052, -0.63), 'dot'); m(box(0.02, 0.012, 0.01, 0, 0.051, -0.1), 'dark');
      this.mesh(box(0.03, 0.025, 0.05, 0, -0.03, 0.05), 'dark', mag);
      sightY = 0.052; muzzle.set(0, 0.02, -0.67); leftZ = -0.32;
    } else {
      const sl = new THREE.Group(); g.add(sl); slide = sl;
      this.mesh(prof([[-0.08, 0.005], [0.12, 0.005], [0.13, 0.02], [0.12, 0.04], [-0.08, 0.04]], 0.03), 'metal', sl);
      this.mesh(box(0.034, 0.006, 0.12, 0, 0.042, 0.03), 'accent', sl);
      this.mesh(box(0.006, 0.01, 0.006, 0, 0.05, 0.12), 'dot', sl); this.mesh(box(0.014, 0.01, 0.006, 0, 0.05, -0.07), 'dark', sl);
      m(prof([[-0.07, -0.02], [0.11, -0.02], [0.11, 0.008], [-0.07, 0.008]], 0.028), 'poly');
      m(prof([[-0.075, 0.0], [-0.03, 0.0], [-0.05, -0.12], [-0.1, -0.115]], 0.032), 'poly');
      this.mesh(box(0.026, 0.02, 0.03, 0, -0.125, -0.07), 'dark', mag);
      sightY = 0.05; muzzle.set(0, 0.024, -0.14); leftZ = 0.03; hip.set(0.12, -0.13, -0.3);
    }
    g.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).frustumCulled = false; });
    (g as any).leftZ = leftZ;
    return { g, mag, magHome: mag.position.clone(), slide, pump, sightY, muzzle, hip };
  }

  get model() { return this.models.get(this.cur)!; }

  /** Instantly show a weapon (spawn) or animate a swap. */
  setWeapon(idx: number, animate: boolean) {
    if (!this.models.has(idx)) this.models.set(idx, this.build(idx));
    if (!animate || this.cur < 0) { this.attach(idx); this.switchT = 0; return; }
    if (idx === this.cur && this.pending < 0) return;
    this.pending = idx; this.switchT = 0.0001; this.reloadT = 0;
  }
  private attach(idx: number) {
    if (this.cur >= 0) this.holder.remove(this.models.get(this.cur)!.g);
    this.cur = idx; this.pending = -1;
    const m = this.model; this.holder.add(m.g); m.g.add(this.hands, this.flash, this.star);
    this.flash.position.copy(m.muzzle); this.star.position.copy(m.muzzle);
    const pistol = idx === 4, lz = (m.g as any).leftZ;
    const R = new THREE.Vector3(pistol ? -0.06 : 0.0, pistol ? -0.08 : -0.08, pistol ? -0.04 : 0.05);
    const L = pistol ? new THREE.Vector3(-0.03, -0.095, -0.06) : new THREE.Vector3(-0.012, -0.05, lz);
    const right = this.hands.getObjectByName('right')!; right.position.copy(R); right.rotation.set(0.5, 0, 0);
    const left = this.hands.getObjectByName('left')!; left.position.copy(L); left.rotation.set(pistol ? 0.5 : 1.4, 0, pistol ? 0.4 : 0.3);
    this.orient(this.hands.getObjectByName('rarm')!, new THREE.Vector3(0.12, -0.32, 0.5), R.clone().add(new THREE.Vector3(0.01, -0.02, 0.04)));
    this.orient(this.hands.getObjectByName('larm')!, new THREE.Vector3(pistol ? -0.24 : -0.3, -0.34, pistol ? 0.45 : 0.15), L.clone().add(new THREE.Vector3(-0.02, -0.02, 0.03)));
    m.mag.position.copy(m.magHome);
  }

  fire(idx: number) {
    const w = WEAPONS[idx];
    this.flashT = 0.045; this.flash.material.rotation = Math.random() * 6; this.star.material.rotation = Math.random() * 6;
    const big = w.id === 'sniper' || w.id === 'shotgun';
    this.flash.scale.setScalar(big ? 0.35 : 0.22); this.star.scale.setScalar(big ? 0.5 : 0.3);
    this.kickZ = Math.min(1.5, this.kickZ + (big ? 1.5 : 0.7));
    this.kickR = Math.min(1.5, this.kickR + (big ? 1.4 : 0.5));
    this.kickRoll = (Math.random() - 0.5) * (big ? 1 : 0.4);
    this.slideT = 1;
  }
  reload(ms: number) { this.reloadT = this.reloadDur = ms / 1000; }
  cancelReload() { this.reloadT = 0; if (this.cur >= 0) this.model.mag.position.copy(this.model.magHome); }
  resize(aspect: number) { this.camera.aspect = aspect; this.camera.updateProjectionMatrix(); }
  reloading() { return this.reloadT > 0; }

  /** ads: 0..1, run: 0..1 sprint blend, look: mouse delta this frame */
  update(dt: number, s: VMState) {
    this.root.visible = s.visible && this.cur >= 0;
    if (this.cur < 0) return;
    // switch animation: lower -> swap -> raise
    if (this.switchT > 0) {
      this.switchT += dt / 0.38;
      if (this.switchT >= 0.5 && this.pending >= 0) this.attach(this.pending);
      if (this.switchT >= 1) this.switchT = 0;
    }
    const sw = this.switchT > 0 ? Math.sin(this.switchT * Math.PI) : 0;
    const m = this.model;
    // springs
    this.kickZ = Math.max(0, this.kickZ - dt * 9); this.kickR = Math.max(0, this.kickR - dt * 7); this.kickRoll *= Math.max(0, 1 - dt * 10);
    this.flashT -= dt; this.flash.visible = this.star.visible = this.flashT > 0 && s.ads < 0.9 || (this.flashT > 0 && this.cur !== 2);
    this.slideT = Math.max(0, this.slideT - dt * 7);
    if (m.slide) m.slide.position.z = this.cur === 4 ? Math.sin(this.slideT * Math.PI) * 0.04 : 0;
    if (m.pump) m.pump.position.z = this.slideT < 0.8 && this.slideT > 0 ? Math.sin((0.8 - this.slideT) / 0.8 * Math.PI) * 0.08 : 0;
    // sway (lags mouse)
    this.swayX += (-s.lookX * 1.6 - this.swayX) * Math.min(1, dt * 10); this.swayY += (-s.lookY * 1.6 - this.swayY) * Math.min(1, dt * 10);
    const sx = THREE.MathUtils.clamp(this.swayX, -0.06, 0.06), sy = THREE.MathUtils.clamp(this.swayY, -0.05, 0.05);
    // bob
    this.bob += dt * (s.run > 0.5 ? 13 : 8.5) * (s.move > 0.05 ? 1 : 0.25);
    const amp = (s.move * (1 - s.ads * 0.85)) * (s.air ? 0.2 : 1) + 0.12 * (1 - s.move);
    const bx = Math.cos(this.bob * 0.5) * 0.011 * amp * (1 + s.run), by = Math.abs(Math.sin(this.bob * 0.5)) * 0.012 * amp * (1 + s.run * 1.5);
    // reload
    let rl = 0, magDrop = 0;
    if (this.reloadT > 0) {
      this.reloadT = Math.max(0, this.reloadT - dt);
      const k = 1 - this.reloadT / this.reloadDur;
      rl = Math.sin(Math.min(1, k * 1.15) * Math.PI);
      magDrop = k < 0.25 ? 0 : k < 0.45 ? (k - 0.25) / 0.2 : k < 0.55 ? 1 : k < 0.75 ? 1 - (k - 0.55) / 0.2 : 0;
      if (k > 0.8 && m.slide && this.cur !== 4) m.slide.position.z = Math.sin((k - 0.8) / 0.2 * Math.PI) * 0.06;
      if (this.reloadT === 0) m.mag.position.copy(m.magHome);
    }
    m.mag.position.set(m.magHome.x, m.magHome.y - magDrop * 0.3, m.magHome.z + magDrop * 0.05);
    m.mag.visible = magDrop < 0.95;
    // poses
    const ads = s.ads * (1 - rl), run = s.run * (1 - ads);
    const hx = m.hip.x, hy = m.hip.y, hz = m.hip.z, az = -0.24 * VM_SCALE / 0.68 - 0.06;
    const px = THREE.MathUtils.lerp(hx, 0, ads) - run * 0.04 + bx + sx * (1 - ads * 0.7);
    const py = THREE.MathUtils.lerp(hy, -m.sightY * VM_SCALE, ads) - run * 0.04 - by + sy * (1 - ads * 0.7) - sw * 0.35 - rl * 0.05;
    const pz = THREE.MathUtils.lerp(hz, az, ads) + this.kickZ * (0.035 - ads * 0.015) + run * 0.04;
    this.root.position.set(px, py, pz);
    this.root.rotation.set(this.kickR * (0.07 - ads * 0.05) - run * 0.35 + rl * 0.45 + sw * 0.6 + sy * 0.8, run * 0.75 + sx * 0.8 + rl * 0.15, run * 0.35 + this.kickRoll * 0.05 + rl * 0.55 + bx * 0.6);
    // hide gun when fully scoped with the sniper (scope overlay takes over)
    m.g.visible = !(this.cur === 2 && s.ads > 0.92);
  }
}

function starTex() {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!;
  g.translate(32, 32);
  for (let i = 0; i < 5; i++) {
    g.rotate((Math.PI * 2) / 5);
    const gr = g.createLinearGradient(0, 0, 0, -30); gr.addColorStop(0, 'rgba(255,240,200,1)'); gr.addColorStop(1, 'rgba(255,150,40,0)');
    g.fillStyle = gr; g.beginPath(); g.moveTo(-3, 0); g.lineTo(0, -30 - Math.random() * 2); g.lineTo(3, 0); g.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
