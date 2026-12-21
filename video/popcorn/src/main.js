// Engine entry: deterministic frame rendering (fixed 60 fps timestep), driven by tools/render.mjs.
import * as THREE from 'three';
import { Post, DEFAULT_POST } from './engine/post.js';
import { buildShots } from './shots.js';

const FPS = 60;
let R, post, director, W, H, pixels, flipped;

window.engineInit = async (w, h, quality = 'final') => {
  W = w; H = h;
  await Promise.all(['800 100px Cairo', '900 100px Cairo', '800 100px Inter', '700 100px Inter'].map((f) => document.fonts.load(f, 'الضغط 30 ريال')));
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  document.body.appendChild(canvas);
  R = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, alpha: false, powerPreference: 'high-performance' });
  R.setPixelRatio(1); R.setSize(W, H, false);
  R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFShadowMap;
  R.localClippingEnabled = true;
  R.toneMapping = THREE.NoToneMapping;
  post = new Post(R, W, H);
  director = await buildShots(R, { W, H, quality, post });
  pixels = new Uint8Array(W * H * 4); flipped = new Uint8Array(W * H * 4);
  window.__director = director;
  return true;
};

function toBase64(u8) {
  let s = ''; const CH = 0x8000;
  for (let i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
  return btoa(s);
}

window.renderFrame = (frame) => {
  const t = frame / FPS;
  const shot = director.shotAt(t);
  const st = shot.prepare ? shot.prepare(t) : {};
  const scene = st.scene || shot.scene, camera = st.camera || shot.camera;
  const n = st.samples ?? shot.samples ?? 2;
  const shutter = st.shutter ?? shot.shutter ?? 0.5;
  const tex = post.renderScene(scene, camera, n, (i, nn) => {
    const dt = nn > 1 ? ((i + 0.5) / nn - 0.5) * shutter / FPS : 0;
    shot.pose(t + dt, t);
  });
  const P = Object.assign({}, DEFAULT_POST, shot.post ? shot.post(t) : {}, window.__postOverride || {});
  post.process(tex, camera, P, t, frame);
  const gl = R.getContext();
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  const row = W * 4;
  for (let y = 0; y < H; y++) flipped.set(pixels.subarray((H - 1 - y) * row, (H - y) * row), y * row);
  window.__lastAnchors = director.anchors ? director.anchors(t, camera, W, H) : null;
  return toBase64(flipped);
};

window.getAnchors = () => window.__lastAnchors;

window.addEventListener('error', (e) => { window.__engineError = String(e.message || e); });
window.addEventListener('unhandledrejection', (e) => { window.__engineError = String(e.reason && (e.reason.stack || e.reason.message) || e.reason); });
window.__engineReady = true;
