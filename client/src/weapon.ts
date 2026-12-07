// First-person weapon viewmodel rendered in its own scene (never clips into walls).
import * as THREE from 'three';
import { glowSprite } from './textures';

export class Viewmodel {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(62, 1, 0.01, 10);
  private gun = new THREE.Group();
  private flash: THREE.Sprite;
  private flashT = 0;
  private kick = 0;
  private bob = 0;
  private reloadT = 0;
  muzzleWorld = new THREE.Vector3();

  constructor(team: number) {
    const metal = new THREE.MeshStandardMaterial({ color: 0x4a4f58, roughness: 0.4, metalness: 0.5 });
    const polymer = new THREE.MeshStandardMaterial({ color: 0x5a5f66, roughness: 0.7 });
    const accent = new THREE.MeshStandardMaterial({ color: team === 0 ? 0x2f7de1 : 0xe1473a, roughness: 0.5 });
    const glove = new THREE.MeshStandardMaterial({ color: 0x2b2620, roughness: 0.9 });
    const sleeve = new THREE.MeshStandardMaterial({ color: team === 0 ? 0x1d2f4e : 0x4a1f1a, roughness: 0.9 });
    const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => { const me = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); me.position.set(x, y, z); this.gun.add(me); return me; };
    box(0.07, 0.09, 0.42, metal, 0, 0, -0.05); // receiver
    box(0.065, 0.07, 0.3, polymer, 0, -0.005, -0.38); // handguard
    box(0.072, 0.02, 0.28, accent, 0, 0.035, -0.38);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.22, 8).rotateX(Math.PI / 2), metal); barrel.position.set(0, 0.01, -0.62); this.gun.add(barrel);
    box(0.04, 0.12, 0.06, polymer, 0, -0.1, -0.08).rotation.x = 0.25; // magazine
    box(0.035, 0.09, 0.04, polymer, 0, -0.08, 0.1).rotation.x = -0.3; // grip
    box(0.05, 0.07, 0.2, polymer, 0, -0.01, 0.24); // stock
    box(0.03, 0.04, 0.1, metal, 0, 0.065, -0.02); // sight
    const lens = box(0.022, 0.022, 0.005, new THREE.MeshBasicMaterial({ color: 0xff3030 }), 0, 0.07, -0.07); lens.scale.set(0.5, 0.5, 1);
    // hands & sleeves
    box(0.07, 0.07, 0.1, glove, 0.01, -0.06, 0.1);
    box(0.08, 0.08, 0.32, sleeve, 0.03, -0.09, 0.3).rotation.x = 0.15;
    box(0.07, 0.06, 0.1, glove, -0.02, -0.04, -0.38);
    box(0.08, 0.08, 0.35, sleeve, -0.09, -0.1, -0.18).rotation.y = -0.5;
    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowSprite('#ffb340'), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.flash.position.set(0, 0.01, -0.76); this.flash.scale.setScalar(0.22); this.flash.visible = false; this.gun.add(this.flash);
    this.gun.scale.setScalar(0.8);
    this.scene.add(this.gun, this.camera);
    this.scene.add(new THREE.HemisphereLight(0xdde8ff, 0x554433, 1.6));
    const d = new THREE.DirectionalLight(0xfff0dd, 2.2); d.position.set(1, 2, 1); this.scene.add(d);
  }

  fire() { this.flashT = 0.05; this.kick = 1; this.flash.material.rotation = Math.random() * 6; }
  reload() { this.reloadT = 1.8; }
  resize(aspect: number) { this.camera.aspect = aspect; this.camera.updateProjectionMatrix(); }

  update(dt: number, moving: number, visible: boolean) {
    this.gun.visible = visible;
    this.bob += dt * (4 + moving * 6) ;
    this.kick = Math.max(0, this.kick - dt * 14);
    this.flashT -= dt; this.flash.visible = this.flashT > 0;
    this.reloadT = Math.max(0, this.reloadT - dt);
    const r = this.reloadT > 0 ? Math.sin((1 - this.reloadT / 1.8) * Math.PI) : 0;
    const by = Math.abs(Math.sin(this.bob)) * 0.012 * moving, bx = Math.cos(this.bob) * 0.01 * moving;
    this.gun.position.set(0.2 + bx, -0.2 - by - r * 0.12, -0.45 + this.kick * 0.035);
    this.gun.rotation.set(this.kick * 0.06 + r * 0.5, 0.02, r * 0.6);
  }
}
