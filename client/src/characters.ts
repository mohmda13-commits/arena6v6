// Stylized soldier built from shared geometries/materials (one set per team).
import * as THREE from 'three';

const G = {
  leg: new THREE.CapsuleGeometry(0.11, 0.55, 3, 8).translate(0, -0.38, 0),
  boot: new THREE.BoxGeometry(0.2, 0.12, 0.3).translate(0, -0.8, -0.04),
  torso: new THREE.CapsuleGeometry(0.24, 0.32, 4, 10),
  vest: new THREE.BoxGeometry(0.5, 0.42, 0.34),
  pack: new THREE.BoxGeometry(0.34, 0.36, 0.14),
  head: new THREE.SphereGeometry(0.17, 14, 10),
  helmet: new THREE.SphereGeometry(0.2, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55),
  visor: new THREE.BoxGeometry(0.28, 0.07, 0.06),
  arm: new THREE.CapsuleGeometry(0.075, 0.38, 3, 6).rotateX(Math.PI / 2).translate(0, 0, -0.22),
  gun: new THREE.BoxGeometry(0.08, 0.13, 0.72).translate(0, 0, -0.45),
  barrel: new THREE.CylinderGeometry(0.025, 0.025, 0.3, 6).rotateX(Math.PI / 2).translate(0, 0.02, -0.95),
};
const shared = {
  skin: new THREE.MeshLambertMaterial({ color: 0xc89878 }),
  dark: new THREE.MeshLambertMaterial({ color: 0x23272e }),
  gun: new THREE.MeshLambertMaterial({ color: 0x1b1d21 }),
};
const teamMats = [
  { main: new THREE.MeshLambertMaterial({ color: 0x2f6fd0 }), alt: new THREE.MeshLambertMaterial({ color: 0x1d2f4e }), glow: new THREE.MeshBasicMaterial({ color: 0x7fd0ff }) },
  { main: new THREE.MeshLambertMaterial({ color: 0xd2402f }), alt: new THREE.MeshLambertMaterial({ color: 0x4a1f1a }), glow: new THREE.MeshBasicMaterial({ color: 0xffb36b }) },
];

export class Character {
  root = new THREE.Group();
  private legL = new THREE.Group(); private legR = new THREE.Group();
  private upper = new THREE.Group(); private aim = new THREE.Group();
  muzzle = new THREE.Object3D();
  private gunMeshes: THREE.Mesh[] = [];
  tag: THREE.Sprite;
  private phase = 0;
  deadT = -1;

  constructor(public team: number, name: string) {
    const T = teamMats[team];
    const add = (p: THREE.Object3D, g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
      const me = new THREE.Mesh(g, m); me.position.set(x, y, z); me.castShadow = true; p.add(me); return me;
    };
    for (const [leg, x] of [[this.legL, -0.12], [this.legR, 0.12]] as const) {
      leg.position.set(x, 0.92, 0); add(leg, G.leg, T.alt); add(leg, G.boot, shared.dark); this.root.add(leg);
    }
    this.upper.position.y = 1.15; this.root.add(this.upper);
    add(this.upper, G.torso, T.alt, 0, 0.05, 0);
    add(this.upper, G.vest, T.main, 0, 0.08, 0);
    add(this.upper, G.pack, shared.dark, 0, 0.1, 0.22);
    add(this.upper, G.head, shared.skin, 0, 0.52, 0);
    add(this.upper, G.helmet, T.main, 0, 0.55, 0.01);
    add(this.upper, G.visor, T.glow, 0, 0.53, -0.16);
    this.aim.position.set(0, 0.25, 0); this.upper.add(this.aim);
    const aL = add(this.aim, G.arm, T.alt, -0.24, 0, 0); aL.rotation.y = -0.35;
    const aR = add(this.aim, G.arm, T.alt, 0.24, -0.02, 0); aR.rotation.y = 0.2;
    this.gunMeshes.push(add(this.aim, G.gun, shared.gun, 0.12, -0.04, 0), add(this.aim, G.barrel, shared.gun, 0.12, -0.04, 0));
    this.muzzle.position.set(0.12, -0.02, -1.12); this.aim.add(this.muzzle);
    this.tag = makeTag(name, team); this.tag.position.y = 2.15; this.root.add(this.tag);
  }

  /** Remote weapon silhouette: scale the shared gun per weapon type (0 ar,1 smg,2 sniper,3 shotgun,4 pistol). */
  setWeapon(w: number) {
    const len = [1, 0.7, 1.35, 1.05, 0.35][w] ?? 1, thick = [1, 1.05, 0.9, 1.25, 1][w] ?? 1;
    for (const m of this.gunMeshes) m.scale.set(thick, thick, len);
    this.muzzle.position.z = -0.2 - 0.92 * len;
  }

  setName(name: string) { const old = this.tag; this.tag = makeTag(name, this.team); this.tag.position.y = 2.15; this.root.remove(old); disposeTag(old); this.root.add(this.tag); }

  update(dt: number, speed: number, pitch: number, alive: boolean) {
    if (!alive) {
      if (this.deadT < 0) this.deadT = 0;
      this.deadT += dt;
      this.root.rotation.x = -Math.min(1.45, this.deadT * 5);
      this.root.position.y -= Math.max(0, this.deadT - 1.2) * 0.6;
      this.root.visible = this.deadT < 2.6;
      this.tag.visible = false;
      return;
    }
    this.deadT = -1; this.root.rotation.x = 0; this.root.visible = true;
    this.phase += dt * speed * 2.1;
    const sw = Math.sin(this.phase) * Math.min(1, speed / 4) * 0.7;
    this.legL.rotation.x = sw; this.legR.rotation.x = -sw;
    this.upper.position.y = 1.15 + Math.abs(Math.cos(this.phase)) * 0.03 * Math.min(1, speed / 4);
    this.aim.rotation.x = pitch;
  }

  dispose() { disposeTag(this.tag); this.root.removeFromParent(); }
}

function makeTag(name: string, team: number) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 48;
  const g = c.getContext('2d')!;
  g.font = 'bold 28px system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 5; g.strokeStyle = 'rgba(0,0,0,.8)'; g.strokeText(name, 128, 24);
  g.fillStyle = team === 0 ? '#8cc4ff' : '#ff9d8f'; g.fillText(name, 128, 24);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  s.scale.set(1.6, 0.3, 1); s.renderOrder = 10;
  return s;
}
function disposeTag(s: THREE.Sprite) { s.material.map?.dispose(); s.material.dispose(); }
