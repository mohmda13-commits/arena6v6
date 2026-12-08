// Main menu 3D backdrop: an operator silhouette on a lit pedestal, volumetric-looking light shafts,
// a distant glowing safe-zone wall, fog and drifting dust, with a slow orbiting camera. Cheap to render; fully disposable.
import * as THREE from 'three';
import { dotTexture, disposeTree, pixelRatioFor } from './glyphs';
import { makeWeapon, fitModel, disposeWeapon } from './weaponModel';
import { isAr, onLang } from '../i18n';

const shaftVS = `varying vec3 vN; varying vec3 vV; varying float vH;
void main(){ vec4 wp = modelMatrix * vec4(position,1.0); vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - wp.xyz); vH = uv.y; gl_Position = projectionMatrix * viewMatrix * wp; }`;
const shaftFS = `uniform vec3 uColor; uniform float uI; uniform float uT; varying vec3 vN; varying vec3 vV; varying float vH;
void main(){ float f = pow(abs(dot(normalize(vN), normalize(vV))), 2.2); float h = (0.3 + 0.7 * smoothstep(0.0, 0.7, vH)) * (0.8 + 0.2*sin(uT*0.7 + vH*6.0));
  gl_FragColor = vec4(uColor * f * h * uI, 1.0); }`;
// safe-zone wall: a huge open cylinder seen from inside, glowing at the ground and fading upward, with rising bands
const zoneVS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const zoneFS = `uniform vec3 uColor; uniform float uI; uniform float uT; varying vec2 vUv;
void main(){ float h = vUv.y; float base = (1.0 - smoothstep(0.0, 0.42, h)) * smoothstep(0.0, 0.01, h);
  float band = 0.72 + 0.28 * sin(h * 38.0 - uT * 1.2); float hatch = 0.92 + 0.08 * sin(vUv.x * 900.0 + uT * 0.4);
  float edge = exp(-h * 60.0) * 0.9;
  gl_FragColor = vec4(uColor * uI * (base * base * band * hatch + edge), 1.0); }`;

export class MenuBackground {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, 1, 0.1, 120);
  private raf = 0; private t0 = performance.now(); private last = 0;
  private gunSlot = new THREE.Group();
  private gun: THREE.Object3D | null = null;
  private shafts: THREE.ShaderMaterial[] = [];
  private zone: THREE.ShaderMaterial | null = null;
  private unLang: () => void;
  private dust!: THREE.Points; private dustSeeds!: Float32Array;
  private textures: THREE.Texture[] = [];
  private disposed = false;
  private ro: ResizeObserver | null = null;
  /** 0..1: how far the subject is pushed away from the menu column (toward the inline end: left in RTL, right in LTR) */
  offset = 0.22;
  dim = false;

  constructor(host: HTMLElement, private quality: string, private reduced: boolean, weapon: number) {
    // 'auto' is normally resolved by the caller; 'ultra' renders like 'high' (the backdrop gains nothing beyond it)
    this.quality = quality = quality === 'auto' ? 'medium' : quality === 'ultra' ? 'high' : quality;
    this.canvas = document.createElement('canvas'); this.canvas.className = 'menubg-cv';
    host.prepend(this.canvas);
    const r = this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: quality !== 'low', powerPreference: 'low-power' });
    r.setPixelRatio(pixelRatioFor(quality) * (quality === 'high' ? 1 : 0.9));
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
    r.setClearColor(0x06090e, 1);
    this.scene.fog = new THREE.FogExp2(0x06090e, 0.075);
    this.build();
    this.setWeapon(weapon);
    this.resize();
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(host);
    this.unLang = onLang(() => this.resize());
    this.raf = requestAnimationFrame(this.loop);
  }

  private build() {
    const s = this.scene;
    // floor: dark with a soft light pool and a faint hex/grid pattern (canvas texture)
    const fc = document.createElement('canvas'); fc.width = fc.height = 512;
    const g = fc.getContext('2d')!;
    g.fillStyle = '#07090d'; g.fillRect(0, 0, 512, 512);
    const pool = g.createRadialGradient(256, 256, 10, 256, 256, 250);
    pool.addColorStop(0, 'rgba(120,140,165,.55)'); pool.addColorStop(0.35, 'rgba(60,75,95,.25)'); pool.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = pool; g.fillRect(0, 0, 512, 512);
    g.strokeStyle = 'rgba(120,170,220,.07)'; g.lineWidth = 1;
    for (let i = 0; i <= 512; i += 32) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 512); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(512, i); g.stroke(); }
    const ft = new THREE.CanvasTexture(fc); ft.colorSpace = THREE.SRGBColorSpace; this.textures.push(ft);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), new THREE.MeshStandardMaterial({ map: ft, roughness: 0.85, metalness: 0.2 }));
    floor.rotation.x = -Math.PI / 2; s.add(floor);
    // pedestal
    const steel = new THREE.MeshStandardMaterial({ color: 0x1b2027, metalness: 0.8, roughness: 0.38 });
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.4, 0.22, 48), steel); ped.position.y = 0.11; s.add(ped);
    const ped2 = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.12, 0.08, 48), steel); ped2.position.y = 0.26; s.add(ped2);
    const glowRing = new THREE.Mesh(new THREE.TorusGeometry(1.13, 0.012, 6, 96), new THREE.MeshBasicMaterial({ color: 0xffb347 }));
    glowRing.rotation.x = Math.PI / 2; glowRing.position.y = 0.3; s.add(glowRing);
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(1.42, 0.008, 6, 96), new THREE.MeshBasicMaterial({ color: 0x3aa6ff }));
    ring2.rotation.x = Math.PI / 2; ring2.position.y = 0.01; s.add(ring2);
    // operator silhouette
    s.add(this.buildOperator());
    // light shafts (additive cones with a view-dependent falloff)
    const shaft = (x: number, z: number, rTop: number, rBot: number, h: number, color: number, i: number, tilt: number) => {
      const m = new THREE.ShaderMaterial({ vertexShader: shaftVS, fragmentShader: shaftFS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
        uniforms: { uColor: { value: new THREE.Color(color) }, uI: { value: i }, uT: { value: 0 } } });
      const geo = new THREE.CylinderGeometry(rTop, rBot, h, 32, 1, true);
      const mesh = new THREE.Mesh(geo, m); mesh.position.set(x, h / 2, z); mesh.rotation.z = tilt; s.add(mesh); this.shafts.push(m);
    };
    shaft(0, 0.2, 0.35, 1.5, 6.5, 0xbfd4ff, 0.45, 0);
    shaft(-3.4, 2.2, 0.12, 1.2, 12, 0x4f9dff, 0.55, 0.2);
    shaft(3.6, 2.8, 0.12, 1.3, 12, 0xffa24a, 0.45, -0.22);
    // lights: mostly rim/back light so the operator reads as a lit silhouette
    s.add(new THREE.HemisphereLight(0x4a5a72, 0x07090c, 0.35));
    const top = new THREE.SpotLight(0xdfe9ff, 70, 14, 0.42, 0.7, 1.5); top.position.set(0, 8, 1.4); top.target.position.set(0, 0.9, 0); s.add(top, top.target);
    const rimB = new THREE.DirectionalLight(0x3d8bff, 3.2); rimB.position.set(-4, 3, 4.5); s.add(rimB);
    const rimO = new THREE.DirectionalLight(0xff9a3c, 2.6); rimO.position.set(4.5, 2.2, 3.5); s.add(rimO);
    const fill = new THREE.DirectionalLight(0x8fa3c0, 0.45); fill.position.set(-1, 2.5, -6); s.add(fill);
    // the safe zone closing in: a glowing wall far behind the town silhouettes
    this.zone = new THREE.ShaderMaterial({ vertexShader: zoneVS, fragmentShader: zoneFS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.BackSide,
      uniforms: { uColor: { value: new THREE.Color(0xff7a32) }, uI: { value: 0.24 }, uT: { value: 0 } } });
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(17, 17, 16, 96, 1, true), this.zone); wall.position.y = 8; s.add(wall);
    // background silhouettes: distant blocks/containers fading into fog
    const blockMat = new THREE.MeshStandardMaterial({ color: 0x0e1218, roughness: 0.9 });
    const rnd = mulberry(7);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + rnd() * 0.3, d = 8 + rnd() * 5;
      const w = 1 + rnd() * 2.5, h = 0.8 + rnd() * 3.5, dd = 1 + rnd() * 2;
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, dd), blockMat); b.position.set(Math.cos(a) * d, h / 2, Math.sin(a) * d); b.rotation.y = rnd() * 3; s.add(b);
    }
    // dust
    const n = this.quality === 'low' ? 160 : 380;
    const pos = new Float32Array(n * 3); this.dustSeeds = new Float32Array(n);
    for (let i = 0; i < n; i++) { const a = rnd() * 6.283, d = Math.sqrt(rnd()) * 5; pos[i * 3] = Math.cos(a) * d; pos[i * 3 + 1] = rnd() * 6; pos[i * 3 + 2] = Math.sin(a) * d; this.dustSeeds[i] = rnd(); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const dt = dotTexture(); this.textures.push(dt);
    this.dust = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.045, map: dt, color: 0xcfe0ff, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending }));
    s.add(this.dust);
  }

  private buildOperator() {
    const root = new THREE.Group(); root.position.y = 0.3;
    const armor = new THREE.MeshStandardMaterial({ color: 0x161b22, metalness: 0.45, roughness: 0.5 });
    const cloth = new THREE.MeshStandardMaterial({ color: 0x0f1216, metalness: 0.1, roughness: 0.8 });
    const plate = new THREE.MeshStandardMaterial({ color: 0x232a33, metalness: 0.7, roughness: 0.35 });
    const visor = new THREE.MeshBasicMaterial({ color: 0x5fd4ff });
    const amber = new THREE.MeshBasicMaterial({ color: 0xffb347 });
    const add = (p: THREE.Object3D, geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => {
      const me = new THREE.Mesh(geo, m); me.position.set(x, y, z); me.rotation.set(rx, ry, rz); p.add(me); return me;
    };
    // legs (slightly apart, one forward)
    for (const [x, z, r] of [[-0.13, 0.06, -0.06], [0.14, -0.08, 0.05]] as const) {
      add(root, new THREE.CapsuleGeometry(0.1, 0.42, 4, 10), cloth, x, 0.36, z, r);
      add(root, new THREE.CapsuleGeometry(0.11, 0.3, 4, 10), cloth, x, 0.82, z * 0.6, -r * 0.5);
      add(root, new THREE.BoxGeometry(0.18, 0.1, 0.32), plate, x, 0.05, z - 0.04);
      add(root, new THREE.BoxGeometry(0.15, 0.13, 0.08), plate, x, 0.6, z - 0.1); // knee pad
    }
    add(root, new THREE.BoxGeometry(0.44, 0.16, 0.26), cloth, 0, 1.06, 0);
    // torso + plate carrier
    const up = new THREE.Group(); up.position.y = 1.12; up.rotation.y = 0.35; root.add(up);
    add(up, new THREE.CapsuleGeometry(0.21, 0.36, 4, 12), cloth, 0, 0.3, 0);
    add(up, new THREE.BoxGeometry(0.46, 0.44, 0.3), armor, 0, 0.32, 0);
    add(up, new THREE.BoxGeometry(0.4, 0.12, 0.06), plate, 0, 0.2, -0.17);
    for (const x of [-0.12, 0, 0.12]) add(up, new THREE.BoxGeometry(0.1, 0.13, 0.05), plate, x, 0.42, -0.17);
    add(up, new THREE.BoxGeometry(0.36, 0.42, 0.16), armor, 0, 0.32, 0.22); // pack
    add(up, new THREE.BoxGeometry(0.03, 0.14, 0.03), amber, -0.2, 0.42, -0.16); // IR strobe
    // head + helmet
    add(up, new THREE.CylinderGeometry(0.07, 0.08, 0.1, 10), cloth, 0, 0.6, 0);
    add(up, new THREE.SphereGeometry(0.15, 16, 12), cloth, 0, 0.74, 0);
    add(up, new THREE.SphereGeometry(0.18, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), armor, 0, 0.76, 0.01);
    add(up, new THREE.BoxGeometry(0.26, 0.06, 0.05), visor, 0, 0.75, -0.15);
    add(up, new THREE.BoxGeometry(0.05, 0.08, 0.1), plate, 0.17, 0.78, -0.02);
    // arms holding the weapon at low ready
    const armL = new THREE.Group(); armL.position.set(-0.27, 0.45, 0); armL.rotation.set(-0.9, 0.35, 0.15); up.add(armL);
    add(armL, new THREE.CapsuleGeometry(0.07, 0.26, 4, 8), armor, 0, -0.17, 0);
    add(armL, new THREE.CapsuleGeometry(0.06, 0.26, 4, 8), cloth, 0.06, -0.38, -0.14, -0.9);
    const armR = new THREE.Group(); armR.position.set(0.27, 0.45, 0); armR.rotation.set(-0.45, -0.2, -0.1); up.add(armR);
    add(armR, new THREE.CapsuleGeometry(0.07, 0.26, 4, 8), armor, 0, -0.17, 0);
    add(armR, new THREE.CapsuleGeometry(0.06, 0.24, 4, 8), cloth, -0.04, -0.38, -0.1, -1.1);
    this.gunSlot.position.set(0.02, 0.12, -0.32); this.gunSlot.rotation.set(-0.45, 0.25, 0.05);
    up.add(this.gunSlot);
    return root;
  }

  setWeapon(idx: number) {
    if (this.gun) { disposeWeapon(this.gun); this.gun = null; }
    const w = fitModel(makeWeapon(idx, 0), idx === 2 ? 1.05 : 0.85);
    this.gunSlot.add(w); this.gun = w;
  }

  private resize() {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight;
    if (!w || !h || this.disposed) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // wide screens: push the subject away from the menu column (it sits on the inline-start side: right in Arabic, left in English);
    // portrait: lift the subject into the upper part (the menu fills the bottom)
    const off = w / h > 1.25 ? (w < 1000 ? 0.3 : this.offset) * (isAr() ? 1 : -1) : 0;
    const offY = w / h < 0.9 ? h * 0.2 : 0;
    this.camera.setViewOffset(w, h, w * off, offY, w, h);
    this.camera.updateProjectionMatrix();
  }

  private loop = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    if (this.dim && now - this.last < 60) return; // ~15 fps while hidden behind a panel
    const dt = Math.min(0.05, (now - (this.last || now)) / 1000); this.last = now;
    const t = (now - this.t0) / 1000, speed = this.reduced ? 0.25 : 1;
    const a = -0.35 + Math.sin(t * 0.09 * speed) * 0.55;
    const r = 6.6 + Math.sin(t * 0.13 * speed) * 0.35;
    this.camera.position.set(Math.sin(a) * r, 1.25 + Math.sin(t * 0.21 * speed) * 0.12, -Math.cos(a) * r);
    this.camera.lookAt(0, 1.25, 0);
    for (const m of this.shafts) m.uniforms.uT.value = t;
    if (this.zone) this.zone.uniforms.uT.value = t * speed;
    const p = this.dust.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const sd = this.dustSeeds[i];
      let y = p.getY(i) + dt * (0.05 + sd * 0.12) * speed; if (y > 6) y = 0;
      p.setY(i, y); p.setX(i, p.getX(i) + Math.sin(t * 0.4 + sd * 30) * dt * 0.05);
    }
    p.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
  };

  dispose() {
    if (this.disposed) return; this.disposed = true;
    cancelAnimationFrame(this.raf); this.ro?.disconnect(); this.unLang();
    if (this.gun) { disposeWeapon(this.gun); this.gun = null; }
    disposeTree(this.scene);
    for (const t of this.textures) t.dispose();
    this.renderer.dispose(); this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}

function mulberry(a: number) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
