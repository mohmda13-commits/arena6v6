// Cinematic 3D logo reveal: metallic stencil letters "ARENA" assemble, "LAST SURVIVOR" slams in underneath on the
// impact, light sweep across the lettering, dust particles, shockwave ring, letterbox bars. Skippable.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLYPHS, glyphGeometry, layout, fitSpacing, dotTexture, beamTexture, disposeTree, pixelRatioFor } from './glyphs';
import { LOGO_LINE1, LOGO_LINE2, LOGO_SCALE2, LOGO_GAP } from './art';
import { tr } from '../i18n';

export interface IntroOptions {
  short: boolean; quality: string; reduced: boolean;
  /** fired once at the start with (seconds until impact) so audio can sync */
  onStart?: (impactIn: number) => void;
  onImpact?: () => void;
}
export interface IntroHandle { done: Promise<void>; skip(): void; dispose(): void; readonly el: HTMLElement }

const FULL = { start: 0, impact: 2.4, end: 5.6 };
const SHORT = { start: 1.45, impact: 2.4, end: 4.5 };

const ease = {
  out: (t: number) => 1 - Math.pow(1 - t, 3),
  inOut: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  back: (t: number) => { const c1 = 1.5, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
};
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const seg = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));

export function playIntro(host: HTMLElement, o: IntroOptions): IntroHandle {
  const tl = o.short ? SHORT : FULL;
  const el = document.createElement('div'); el.className = 'intro';
  el.innerHTML = `<div class="intro-lb top"></div><div class="intro-lb bot"></div>
    <div class="intro-sub"><span class="ar">${tr('آخر من يبقى ينتصر', 'Last one standing wins')}</span><span class="en">SOLO BATTLE ROYALE · 12 PLAYERS</span></div>
    <div class="intro-flash"></div><div class="intro-vig"></div>`;
  const canvas = document.createElement('canvas'); canvas.className = 'intro-cv';
  el.prepend(canvas); host.appendChild(el);

  const q = o.quality === 'auto' ? 'medium' : o.quality;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: q !== 'low', powerPreference: 'high-performance' });
  renderer.setPixelRatio(pixelRatioFor(q));
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.1;
  renderer.setClearColor(0x05070b, 1);
  const scene = new THREE.Scene();
  const fog = new THREE.FogExp2(0x05070b, 0.045); scene.fog = fog;
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const roomEnv = new RoomEnvironment();
  const envTex = pmrem.fromScene(roomEnv, 0.04).texture;
  roomEnv.traverse((n) => { const m = n as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose(); });
  scene.environment = envTex;

  // ---- logo: "ARENA" (steel) over "LAST SURVIVOR" (amber, justified to the same width) ----
  const root = new THREE.Group(); scene.add(root);
  const steelTex = faceTexture(['#ffffff', '#dfe5ec', '#8c96a2', '#c3cbd4', '#5d6672']);
  const amberTex = faceTexture(['#fff0c8', '#ffc66a', '#e88a1c', '#ffb347', '#9a4c08']);
  const steel = new THREE.MeshStandardMaterial({ color: 0xffffff, map: steelTex, metalness: 0.92, roughness: 0.28, envMapIntensity: 0.75 });
  const steelSide = new THREE.MeshStandardMaterial({ color: 0x2a3038, metalness: 0.9, roughness: 0.45, envMapIntensity: 0.4 });
  const amber = new THREE.MeshStandardMaterial({ color: 0xffffff, map: amberTex, metalness: 0.95, roughness: 0.24, envMapIntensity: 0.8, emissive: 0xff7a00, emissiveIntensity: 0 });
  const amberSide = new THREE.MeshStandardMaterial({ color: 0x5a2c06, metalness: 0.9, roughness: 0.4, emissive: 0xff7a00, emissiveIntensity: 0 });
  const word = [...LOGO_LINE1], tag = [...LOGO_LINE2], K = LOGO_SCALE2;
  const L1 = layout(word, 0.1), W = L1.width;
  const L2 = layout(tag, fitSpacing(tag, W / K));
  const H = 1 + LOGO_GAP + K; // lockup height, centered on y = 0
  const yA = H / 2 - 1, yB = -H / 2; // baselines of line 1 and line 2
  const x0 = -W / 2;
  interface Letter { m: THREE.Mesh; x: number; delay: number; rx: number; ry: number }
  const letters: Letter[] = [];
  word.forEach((c, i) => {
    const { geo } = glyphGeometry(c);
    const m = new THREE.Mesh(geo, [steel, steelSide]);
    const x = x0 + L1.xs[i]; m.position.set(x, yA, 0); root.add(m);
    letters.push({ m, x, delay: 0.15 + i * 0.17, rx: (i % 2 ? 1 : -1) * 0.9, ry: (i - 2) * 0.5 });
  });
  const tagGroup = new THREE.Group(); tagGroup.position.set(0, yB, 0); tagGroup.scale.setScalar(K); root.add(tagGroup);
  tag.forEach((c, i) => {
    if (!GLYPHS[c]) return; // word space
    const { geo } = glyphGeometry(c, 0.5, 0.05);
    const m = new THREE.Mesh(geo, [amber, amberSide]);
    m.position.set(L2.xs[i] - L2.width / 2, 0, 0); tagGroup.add(m);
  });
  // underline bar under the second line
  const barMat = new THREE.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
  const bar = new THREE.Mesh(new THREE.PlaneGeometry(W + 0.5, 0.022), barMat); bar.position.set(0, yB - 0.15, 0.1); root.add(bar);
  // emblem: hexagonal ring behind the lockup
  const hex = new THREE.Shape(); const hexHole = new THREE.Path();
  for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + i * Math.PI / 3; (i ? hex.lineTo : hex.moveTo).call(hex, Math.cos(a) * 2.3, Math.sin(a) * 2.3); (i ? hexHole.lineTo : hexHole.moveTo).call(hexHole, Math.cos(a) * 2.18, Math.sin(a) * 2.18); }
  hex.holes.push(hexHole);
  const emblemMat = new THREE.MeshBasicMaterial({ color: 0x4fc3ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
  const emblem = new THREE.Mesh(new THREE.ShapeGeometry(hex), emblemMat); emblem.position.set(0, 0, -1.4); root.add(emblem);
  // shockwave ring from the second line
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xffc06a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.96, 1, 96), ringMat); ring.position.set(0, yB + K / 2, -0.6); root.add(ring);
  // light sweep plane
  const beamTex = beamTexture(64, 256, true);
  const sweepMat = new THREE.MeshBasicMaterial({ map: beamTex, color: 0xfff1d8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
  const sweep = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 2.4), sweepMat); sweep.rotation.z = -0.35; sweep.position.z = 0.45; root.add(sweep);
  // floor grid fading into the fog
  const grid = new THREE.GridHelper(60, 60, 0x1b2a3a, 0x111a24); grid.position.y = -1.45; scene.add(grid);

  // ---- lights ----
  scene.add(new THREE.AmbientLight(0x334455, 0.6));
  const key = new THREE.DirectionalLight(0xdfe8ff, 1.2); key.position.set(-3, 4, 6); scene.add(key);
  const rim = new THREE.DirectionalLight(0x4fa8ff, 2.2); rim.position.set(2, 3, -6); scene.add(rim);
  const sweepLight = new THREE.PointLight(0xfff0d0, 0, 7, 1.6); sweepLight.position.set(-6, 0.6, 1.6); scene.add(sweepLight);
  const warm = new THREE.PointLight(0xff8a2a, 0, 9, 1.5); warm.position.set(0, yB, 2); scene.add(warm);

  // ---- dust ----
  const dustN = q === 'low' ? 250 : 600;
  const pos = new Float32Array(dustN * 3), seeds = new Float32Array(dustN);
  for (let i = 0; i < dustN; i++) { pos[i * 3] = (Math.random() - 0.5) * 22; pos[i * 3 + 1] = (Math.random() - 0.5) * 9; pos[i * 3 + 2] = (Math.random() - 0.5) * 14 - 1; seeds[i] = Math.random(); }
  const dustGeo = new THREE.BufferGeometry(); dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const dotTex = dotTexture();
  const dustMat = new THREE.PointsMaterial({ size: 0.06, map: dotTex, color: 0xffd9a0, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true });
  const dust = new THREE.Points(dustGeo, dustMat); scene.add(dust);

  // ---- sizing: the lockup fills ~60% of the width on landscape screens, ~84% on portrait, and stays clear of the bars ----
  let fitDist = 8;
  const resize = () => {
    const w = host.clientWidth || innerWidth, h = host.clientHeight || innerHeight;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
    const span = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const fill = camera.aspect >= 1 ? 0.6 : 0.84;
    fitDist = Math.max(6, (W + 0.4) / (fill * span * camera.aspect), H / (0.42 * span));
    // portrait screens push the camera far back: thin the fog so the lockup isn't washed out
    fog.density = 0.045 * Math.min(1, 7.3 / fitDist);
  };
  resize(); addEventListener('resize', resize);

  // ---- timeline ----
  let resolve!: () => void; const done = new Promise<void>((r) => (resolve = r));
  let raf = 0, finished = false, impacted = false, disposed = false;
  const t0 = performance.now();
  o.onStart?.(tl.impact - tl.start);
  const shakeAmt = o.reduced ? 0 : 1;
  const sub = el.querySelector('.intro-sub') as HTMLElement, flash = el.querySelector('.intro-flash') as HTMLElement;
  el.classList.add('bars');

  const frame = () => {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    const t = tl.start + (performance.now() - t0) / 1000;
    // letters assemble
    for (const L of letters) {
      const k = seg(t, L.delay, L.delay + 1.0), e = ease.back(k);
      L.m.position.set(L.x, yA + (1 - ease.out(k)) * 0.4, -7 * (1 - e));
      L.m.rotation.set(L.rx * (1 - e), L.ry * (1 - e), 0);
      L.m.visible = k > 0;
    }
    // "LAST SURVIVOR" slams in under the word
    const sk = seg(t, tl.impact - 0.16, tl.impact);
    tagGroup.visible = sk > 0;
    tagGroup.position.z = 5 * (1 - sk * sk);
    tagGroup.scale.setScalar(K * (1 + (1 - sk) * 0.6 + (t > tl.impact ? Math.max(0, 0.08 - (t - tl.impact) * 0.25) : 0)));
    if (!impacted && t >= tl.impact) { impacted = true; flash.classList.add('on'); o.onImpact?.(); }
    const after = Math.max(0, t - tl.impact);
    const glow = t >= tl.impact ? Math.exp(-after * 2.2) : 0;
    amber.emissiveIntensity = 0.06 + glow * 1.6; amberSide.emissiveIntensity = 0.1 + glow * 2;
    warm.intensity = glow * 25;
    ringMat.opacity = t >= tl.impact ? Math.max(0, 0.9 - after * 0.9) : 0;
    ring.scale.setScalar(0.5 + ease.out(clamp01(after / 1.2)) * 7);
    emblemMat.opacity = t >= tl.impact ? 0.13 * ease.out(clamp01(after / 0.8)) * (0.85 + 0.15 * Math.sin(t * 3)) : 0;
    emblem.scale.setScalar(1.25 - 0.25 * ease.out(clamp01(after / 0.8)));
    emblem.rotation.z = 0.04 * Math.sin(t * 0.7);
    barMat.opacity = 0.85 * ease.out(seg(t, tl.impact + 0.05, tl.impact + 0.55));
    bar.scale.x = Math.max(0.001, ease.out(seg(t, tl.impact + 0.05, tl.impact + 0.55)));
    // light sweep
    const sw = seg(t, tl.impact + 0.5, tl.impact + 1.9);
    sweep.position.x = -W / 2 - 1 + sw * (W + 2);
    sweepMat.opacity = Math.sin(sw * Math.PI) * 0.35;
    sweepLight.position.x = sweep.position.x; sweepLight.intensity = Math.sin(sw * Math.PI) * 14;
    // camera: dolly from a close side angle to a centered wide shot, slow push-in afterwards
    const ck = ease.inOut(seg(t, 0, tl.impact + 0.2));
    const push = after * 0.16;
    const shake = t >= tl.impact ? Math.exp(-after * 5) * 0.12 * shakeAmt : 0;
    camera.position.set(
      THREE.MathUtils.lerp(-2.6, 0, ck) + (Math.random() - 0.5) * shake,
      THREE.MathUtils.lerp(-0.7, 0.12, ck) + (Math.random() - 0.5) * shake,
      THREE.MathUtils.lerp(3.4, fitDist, ck) - push,
    );
    camera.lookAt(THREE.MathUtils.lerp(-1.2, 0, ck), THREE.MathUtils.lerp(yA + 0.3, -0.16, ck), 0);
    // dust drift
    const p = dustGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < dustN; i++) {
      let y = p.getY(i) + 0.004 + seeds[i] * 0.004; if (y > 4.5) y = -4.5;
      p.setY(i, y); p.setX(i, p.getX(i) + Math.sin(t * 0.6 + seeds[i] * 20) * 0.002);
    }
    p.needsUpdate = true;
    dustMat.opacity = 0.35 + glow * 0.5;
    if (t > tl.impact + 0.6) sub.classList.add('on');
    renderer.render(scene, camera);
    if (!finished && t >= tl.end) { finished = true; resolve(); }
  };
  raf = requestAnimationFrame(frame);

  function dispose() {
    if (disposed) return; disposed = true;
    cancelAnimationFrame(raf); removeEventListener('resize', resize);
    disposeTree(scene); dotTex.dispose(); steelTex.dispose(); amberTex.dispose(); beamTex.dispose(); envTex.dispose(); pmrem.dispose();
    for (const m of [steel, steelSide, amber, amberSide]) m.dispose();
    renderer.dispose(); renderer.forceContextLoss();
    el.remove();
    if (!finished) { finished = true; resolve(); }
  }
  return {
    el, done, dispose,
    skip() { if (!finished) { finished = true; resolve(); } },
  };
}

/** Brushed-metal face texture: vertical colour bands (top -> bottom) with fine horizontal streaks. */
function faceTexture(stops: string[]) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 256;
  const g = c.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, 0, 256);
  const pos = [0, 0.38, 0.52, 0.62, 1];
  stops.forEach((col, i) => gr.addColorStop(pos[i] ?? i / (stops.length - 1), col));
  g.fillStyle = gr; g.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 500; i++) {
    const y = Math.random() * 256, a = Math.random() * 0.08;
    g.fillStyle = Math.random() < 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`;
    g.fillRect(0, y, 128, 1);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; return t;
}
