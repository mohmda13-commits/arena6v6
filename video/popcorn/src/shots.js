// Director: shot list synced to the voice-over (src/timeline.json). Every shot is a pure function of time.
import * as THREE from 'three';
import { gsap } from 'gsap';
import TL from './timeline.json' with { type: 'json' };
import { PanSet } from './scenes/panSet.js';
import { makeKernelMesh } from './assets/kernel.js';
import { mulberry32, Simplex3 } from './engine/noise.js';

export const SN = new Simplex3(3);
export const shotT = (id) => TL.shots.find((s) => s.id === id);

// orbit camera rig helper
export function applyRig(cam, r) {
  if (window.__rigOverride) r = { ...r, ...window.__rigOverride };
  const az = THREE.MathUtils.degToRad(r.az), el = THREE.MathUtils.degToRad(r.el);
  cam.position.set(r.tx + r.dist * Math.cos(el) * Math.sin(az), r.ty + r.dist * Math.sin(el), r.tz + r.dist * Math.cos(el) * Math.cos(az));
  cam.up.set(0, 1, 0);
  cam.lookAt(r.tx, r.ty, r.tz);
  if (r.roll) cam.rotateZ(THREE.MathUtils.degToRad(r.roll));
  if (cam.fov !== r.fov) { cam.fov = r.fov; cam.updateProjectionMatrix(); }
}

// handheld/camera shake (deterministic)
export function shake(cam, t, amp, freq = 9) {
  if (amp <= 0) return;
  cam.rotateX(SN.noise(t * freq, 1.3, 0) * amp);
  cam.rotateY(SN.noise(t * freq, 7.1, 0) * amp);
  cam.rotateZ(SN.noise(t * freq * 0.7, 3.7, 0) * amp * 0.6);
}

export function rigTimeline(init, keys) {
  const rig = { ...init };
  const tl = gsap.timeline({ paused: true });
  for (const k of keys) { const { at, dur, ease, ...vals } = k; tl.to(rig, { ...vals, duration: dur, ease: ease || 'power2.inOut' }, at); }
  return { rig, tl, seek: (lt) => { tl.seek(Math.max(0, lt), false); return rig; } };
}

export async function buildShots(renderer, ctx) {
  if (window.__lab) { const { buildLab } = await import('./lab.js'); return buildLab(renderer, ctx, window.__lab); }
  const W = ctx.W, H = ctx.H;
  const aspect = W / H;
  // ---- shared sets
  const pan = new PanSet(renderer, { W, H });
  const kernel = makeKernelMesh();
  kernel.position.set(0, 0.262, 0);
  pan.scene.add(kernel);
  const kU = kernel.material.userData.uniforms;
  const cam = new THREE.PerspectiveCamera(28, aspect, 0.01, 800);

  const kernelRest = new THREE.Euler(-Math.PI / 2 + 0.05, 0.6, 0.12, 'YXZ');
  function poseKernel(t, tremble) {
    const j = tremble;
    kernel.rotation.set(kernelRest.x + SN.noise(t * 31, 0.1, 0) * 0.05 * j, kernelRest.y + SN.noise(t * 27, 4.1, 0) * 0.06 * j, kernelRest.z + SN.noise(t * 35, 8.1, 0) * 0.07 * j, 'YXZ');
    kernel.position.set(SN.noise(t * 23, 2.2, 0) * 0.012 * j, 0.262 + Math.max(0, SN.noise(t * 40, 5.5, 0)) * 0.02 * j, SN.noise(t * 25, 9.9, 0) * 0.012 * j);
    kU.uTremble.value = j; kU.uTime.value = t;
    pan.panMat.userData.uniforms.uAo.value.set(kernel.position.x, 0, kernel.position.z, 0.42);
    // light directions for SSS
    kU.uL0Dir.value.copy(pan.key.position).normalize(); kU.uL0Col.value.copy(pan.key.color).multiplyScalar(pan.key.intensity * 0.35);
    kU.uL1Dir.value.copy(pan.rim.position).normalize(); kU.uL1Col.value.copy(pan.rim.color).multiplyScalar(pan.rim.intensity * 0.35);
  }

  const shots = [];
  // ===================== S1a hook macro =====================
  {
    const s = shotT('S1a_hook_macro');
    const R = rigTimeline({ dist: 3.4, az: 28, el: 16, tx: 0, ty: 0.25, tz: 0, fov: 26, roll: -3 }, [
      { at: 0, dur: 2.62, dist: 1.05, az: 8, el: 11, fov: 24, roll: 2, ease: 'power2.in' }
    ]);
    shots.push({
      ...s, scene: pan.scene, camera: cam, samples: 2,
      pose(t) {
        const lt = t - s.start; const r = R.seek(lt);
        pan.setTime(t);
        poseKernel(t, 0.15 + 0.85 * Math.pow(lt / 2.62, 2));
        applyRig(cam, r); shake(cam, t, 0.0015 + 0.004 * (lt / 2.62));
      },
      post(t) {
        const lt = t - s.start;
        const d = cam.position.distanceTo(kernel.position);
        return { exposure: 0.9, focus: d - 0.12, aperture: 26, maxCoc: 30, bloom: 0.07, vignette: 0.32, temperature: 0.15, contrast: 1.12, saturation: 1.28 };
      }
    });
  }

  const director = {
    shots,
    shotAt(t) { for (const s of shots) if (t >= s.start && t < s.end) return s; return shots[shots.length - 1]; },
    anchors: null
  };
  return director;
}
