// Pooled tracers, impact sparks and muzzle flashes (no allocations during play).
import * as THREE from 'three';
import { glowSprite } from './textures';

interface Fx { obj: THREE.Object3D; mat: THREE.Material & { opacity: number }; life: number; max: number; grow: number }

export class Effects {
  private tracers: Fx[] = []; private sparks: Fx[] = []; private flashes: Fx[] = []; private dusts: (Fx & { vy: number })[] = [];
  private ti = 0; private si = 0; private fi = 0; private di = 0;
  private motes: THREE.Points | null = null; private moteT = 0;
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
    // soft dust puffs (landings, sprint steps on sand, bullet hits on the ground)
    for (let i = 0; i < 36; i++) {
      const mat = new THREE.SpriteMaterial({ map: dust, color: 0xd9c7a6, transparent: true, depthWrite: false, opacity: 0 });
      const s = new THREE.Sprite(mat); s.visible = false; scene.add(s);
      this.dusts.push({ obj: s, mat, life: 0, max: 0.9, grow: 0.9, vy: 0 });
    }
    this.scene = scene;
  }
  private scene: THREE.Scene;
  /** light airborne dust around the camera (medium quality and up); cheap single Points object */
  ambient(on: boolean) {
    if (!on) { if (this.motes) { this.motes.geometry.dispose(); (this.motes.material as THREE.Material).dispose(); this.motes.removeFromParent(); this.motes = null; } return; }
    if (this.motes) return;
    const N = 260, pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) { pos[i * 3] = (Math.random() - 0.5) * 30; pos[i * 3 + 1] = Math.random() * 8; pos[i * 3 + 2] = (Math.random() - 0.5) * 30; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({ map: (this as any).maps.dust, color: 0xf3e3c3, size: 0.05, transparent: true, opacity: 0.4, depthWrite: false, sizeAttenuation: true });
    this.motes = new THREE.Points(g, m); this.motes.frustumCulled = false; this.scene.add(this.motes);
  }
  dust(p: THREE.Vector3, size = 0.6, rise = 0.5) {
    const f = this.dusts[this.di++ % this.dusts.length];
    f.obj.position.copy(p); f.obj.scale.setScalar(size); f.obj.visible = true; f.life = f.max; f.mat.opacity = 0.55; f.vy = rise;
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
  update(dt: number, cam?: THREE.Vector3) {
    for (const f of this.dusts) {
      if (!f.obj.visible) continue;
      f.life -= dt;
      if (f.life <= 0) { f.obj.visible = false; continue; }
      const k = f.life / f.max; f.mat.opacity = 0.5 * k * k; f.obj.scale.multiplyScalar(1 + f.grow * dt); f.obj.position.y += f.vy * dt; f.vy *= 1 - dt * 2;
    }
    if (this.motes && cam) {
      // drift with a light wind; wrap around the camera so the cloud follows the player
      this.moteT += dt;
      const a = this.motes.geometry.attributes.position as THREE.BufferAttribute, arr = a.array as Float32Array;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i] += dt * (0.7 + Math.sin(this.moteT * 0.3 + i) * 0.2); arr[i + 1] += Math.sin(this.moteT + i * 0.37) * dt * 0.05;
        let dx = arr[i] - cam.x, dz = arr[i + 2] - cam.z;
        if (dx > 15) arr[i] -= 30; else if (dx < -15) arr[i] += 30;
        if (dz > 15) arr[i + 2] -= 30; else if (dz < -15) arr[i + 2] += 30;
        dx = arr[i + 1] - cam.y; if (dx > 5) arr[i + 1] -= 9; else if (dx < -4) arr[i + 1] += 9;
      }
      a.needsUpdate = true;
    }
    for (const arr of [this.tracers, this.sparks, this.flashes]) for (const f of arr) {
      if (!f.obj.visible) continue;
      f.life -= dt;
      if (f.life <= 0) { f.obj.visible = false; continue; }
      f.mat.opacity = f.life / f.max;
      if (f.grow) f.obj.scale.multiplyScalar(1 + f.grow * dt);
    }
  }
}
