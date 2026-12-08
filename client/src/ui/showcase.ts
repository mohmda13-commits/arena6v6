// Arsenal 3D weapon showcase: turntable with studio lighting and a rarity-tinted floor disc; drag to rotate. Fully disposable.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { disposeTree, pixelRatioFor } from './glyphs';
import { makeWeapon, fitModel, disposeWeapon } from './weaponModel';

export class WeaponShowcase {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.05, 50);
  private turn = new THREE.Group();
  private model: THREE.Object3D | null = null;
  private old: THREE.Object3D | null = null;
  private swapT = 1;
  private raf = 0; private last = 0; private disposed = false;
  private yaw = -0.6; private vel = 0.35; private drag: { id: number; x: number } | null = null;
  private envTex: THREE.Texture; private pmrem: THREE.PMREMGenerator;
  private ro: ResizeObserver;
  private cleanup: (() => void)[] = [];
  private discMat: THREE.MeshBasicMaterial | null = null;
  private accent = new THREE.Color(0xffb347);
  private accentTo = new THREE.Color(0xffb347);

  constructor(private canvas: HTMLCanvasElement, quality: string, private reduced: boolean) {
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
    r.setPixelRatio(pixelRatioFor(quality === 'auto' ? 'medium' : quality)); // 'ultra' renders like 'high'
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.15;
    r.setClearColor(0x000000, 0);
    this.pmrem = new THREE.PMREMGenerator(r);
    const room = new RoomEnvironment();
    this.envTex = this.pmrem.fromScene(room, 0.03).texture;
    room.traverse((n) => { const m = n as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose(); });
    this.scene.environment = this.envTex;
    this.scene.environmentIntensity = 0.45;
    const key = new THREE.DirectionalLight(0xfff1e0, 2.4); key.position.set(2, 3, 3);
    const rimB = new THREE.DirectionalLight(0x4fa8ff, 3); rimB.position.set(-3, 1.5, -3);
    const rimO = new THREE.DirectionalLight(0xffa04a, 2); rimO.position.set(3, 0.5, -2.5);
    this.scene.add(key, rimB, rimO, new THREE.AmbientLight(0x8090a0, 0.4));
    // floor disc with soft glow + rings, baked in white and tinted with the accent (rarity) colour
    const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d')!;
    const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    gr.addColorStop(0, 'rgba(255,255,255,.42)'); gr.addColorStop(0.5, 'rgba(255,255,255,.1)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
    g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 2; g.beginPath(); g.arc(128, 128, 96, 0, 7); g.stroke();
    g.strokeStyle = 'rgba(255,255,255,.3)'; g.setLineDash([4, 6]); g.beginPath(); g.arc(128, 128, 112, 0, 7); g.stroke();
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    this.discMat = new THREE.MeshBasicMaterial({ map: tex, color: this.accent, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const disc = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 2.2), this.discMat);
    disc.rotation.x = -Math.PI / 2; disc.position.y = -0.34; this.scene.add(disc);
    this.scene.add(this.turn);
    this.camera.position.set(0, 0.32, 2.35); this.camera.lookAt(0, -0.02, 0);
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(canvas); this.resize();
    // drag to rotate
    const down = (e: PointerEvent) => { this.drag = { id: e.pointerId, x: e.clientX }; try { canvas.setPointerCapture(e.pointerId); } catch { /* */ } };
    const move = (e: PointerEvent) => { if (!this.drag || this.drag.id !== e.pointerId) return; const dx = e.clientX - this.drag.x; this.drag.x = e.clientX; this.yaw += dx * 0.012; this.vel = dx * 0.6; };
    const up = (e: PointerEvent) => { if (this.drag?.id === e.pointerId) this.drag = null; };
    canvas.addEventListener('pointerdown', down); canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
    this.cleanup.push(() => { canvas.removeEventListener('pointerdown', down); canvas.removeEventListener('pointermove', move); canvas.removeEventListener('pointerup', up); canvas.removeEventListener('pointercancel', up); });
    this.raf = requestAnimationFrame(this.loop);
  }

  show(idx: number) {
    if (this.old) disposeWeapon(this.old);
    this.old = this.model;
    const m = fitModel(makeWeapon(idx, 0), 1.55);
    m.rotation.y = Math.PI / 2; // barrel (-Z) pointing to screen-left by default
    const holder = new THREE.Group(); holder.add(m);
    this.turn.add(holder); this.model = holder; this.swapT = this.old ? 0 : 1;
    if (!this.old) holder.scale.setScalar(1);
  }

  /** Tint the floor disc (e.g. with the selected rarity colour); fades over ~0.3 s. */
  setAccent(color: number) { this.accentTo.setHex(color); if (this.reduced) this.accent.copy(this.accentTo); }

  private resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight; if (!w || !h) return;
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h;
    this.camera.fov = 30;
    const tanH = Math.tan(THREE.MathUtils.degToRad(15));
    const dist = Math.max(2.35, 0.95 / (tanH * this.camera.aspect), 0.75 / tanH);
    this.camera.position.set(0, 0.32 * dist / 2.35, dist); this.camera.lookAt(0, -0.02, 0);
    this.camera.updateProjectionMatrix();
  }

  private loop = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - (this.last || now)) / 1000); this.last = now;
    if (!this.drag) { this.vel += ((this.reduced ? 0.12 : 0.35) - this.vel) * Math.min(1, dt * 1.5); this.yaw += this.vel * dt; }
    this.turn.rotation.y = this.yaw;
    this.accent.lerp(this.accentTo, Math.min(1, dt * 8));
    if (this.discMat) this.discMat.color.copy(this.accent);
    this.turn.position.y = Math.sin(now / 1000 * 1.2) * (this.reduced ? 0 : 0.015);
    if (this.swapT < 1) {
      this.swapT = Math.min(1, this.swapT + dt * 3.2);
      const k = this.swapT, e = 1 - Math.pow(1 - k, 3);
      if (this.model) { this.model.scale.setScalar(0.6 + 0.4 * e); this.model.position.y = (1 - e) * -0.15; this.model.rotation.y = (1 - e) * 1.2; }
      if (this.old) { this.old.scale.setScalar(Math.max(0.001, 1 - k * 1.6)); this.old.position.y = k * 0.2; }
      if (k >= 1 && this.old) { disposeWeapon(this.old); this.old = null; }
    }
    this.renderer.render(this.scene, this.camera);
  };

  dispose() {
    if (this.disposed) return; this.disposed = true;
    cancelAnimationFrame(this.raf); this.ro.disconnect();
    for (const f of this.cleanup) f();
    if (this.old) disposeWeapon(this.old);
    if (this.model) disposeWeapon(this.model);
    this.old = this.model = null;
    disposeTree(this.scene); this.envTex.dispose(); this.pmrem.dispose();
    this.renderer.dispose(); this.renderer.forceContextLoss();
  }
}
