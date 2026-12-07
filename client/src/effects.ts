// Pooled tracers, impact sparks and muzzle flashes (no allocations during play).
import * as THREE from 'three';
import { glowSprite } from './textures';

interface Fx { obj: THREE.Object3D; mat: THREE.Material & { opacity: number }; life: number; max: number; grow: number }

export class Effects {
  private tracers: Fx[] = []; private sparks: Fx[] = []; private flashes: Fx[] = [];
  private ti = 0; private si = 0; private fi = 0;
  constructor(scene: THREE.Scene) {
    const tg = new THREE.BoxGeometry(0.025, 0.025, 1).translate(0, 0, -0.5);
    const glow = glowSprite('#ffcf70'), red = glowSprite('#ff3b2f'), dust = glowSprite('#cfc6b4');
    for (let i = 0; i < 40; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffe2a0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
      const m = new THREE.Mesh(tg, mat); m.visible = false; m.frustumCulled = false; scene.add(m);
      this.tracers.push({ obj: m, mat, life: 0, max: 0.07, grow: 0 });
    }
    for (let i = 0; i < 40; i++) {
      const mat = new THREE.SpriteMaterial({ map: dust, transparent: true, depthWrite: false });
      const s = new THREE.Sprite(mat); s.visible = false; scene.add(s);
      this.sparks.push({ obj: s, mat, life: 0, max: 0.35, grow: 1.5 });
    }
    (this as any).maps = { glow, red, dust };
    for (let i = 0; i < 16; i++) {
      const mat = new THREE.SpriteMaterial({ map: glow, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
      const s = new THREE.Sprite(mat); s.visible = false; scene.add(s);
      this.flashes.push({ obj: s, mat, life: 0, max: 0.05, grow: 0 });
    }
  }
  tracer(a: THREE.Vector3, b: THREE.Vector3) {
    const f = this.tracers[this.ti++ % this.tracers.length];
    const len = a.distanceTo(b); if (len < 0.5) return;
    f.obj.position.copy(a); f.obj.lookAt(b); f.obj.rotateY(Math.PI); f.obj.scale.set(1, 1, len);
    f.obj.visible = true; f.life = f.max; f.mat.opacity = 0.9;
  }
  impact(p: THREE.Vector3, flesh: boolean) {
    const f = this.sparks[this.si++ % this.sparks.length];
    (f.mat as THREE.SpriteMaterial).map = flesh ? (this as any).maps.red : (this as any).maps.dust;
    f.obj.position.copy(p); f.obj.scale.setScalar(flesh ? 0.45 : 0.3); f.obj.visible = true; f.life = f.max; f.mat.opacity = 1;
    const g = this.flashes[this.fi++ % this.flashes.length];
    g.obj.position.copy(p); g.obj.scale.setScalar(flesh ? 0.2 : 0.35); g.obj.visible = !flesh; g.life = 0.04;
  }
  muzzle(p: THREE.Vector3) {
    const g = this.flashes[this.fi++ % this.flashes.length];
    g.obj.position.copy(p); g.obj.scale.setScalar(0.55); g.obj.visible = true; g.life = g.max; g.mat.opacity = 1;
  }
  update(dt: number) {
    for (const arr of [this.tracers, this.sparks, this.flashes]) for (const f of arr) {
      if (!f.obj.visible) continue;
      f.life -= dt;
      if (f.life <= 0) { f.obj.visible = false; continue; }
      f.mat.opacity = f.life / f.max;
      if (f.grow) f.obj.scale.multiplyScalar(1 + f.grow * dt);
    }
  }
}
