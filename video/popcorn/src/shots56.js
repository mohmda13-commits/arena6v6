// Scenes 5 & 6: kettle eruption (Rapier bake), bucket fill (Rapier bake), cinema reveal + punchline.
import * as THREE from 'three';
import { CinemaSet } from './scenes/cinemaSet.js';
import { buildBucket, BUCKET } from './assets/bucket.js';
import { buildPopcornGeometry, makePopcornMaterial } from './assets/popcorn.js';
import { getKernelAssets, makeKernelMaterial } from './assets/kernel.js';
import { makeVapor } from './assets/fx.js';
import { buildCharacter } from './assets/character.js';
import { clamp, lerp, smoothstep } from './engine/noise.js';

const easeInOut = (x) => x * x * (3 - 2 * x);
const easeOut = (x) => 1 - Math.pow(1 - x, 3);
const easeOut5 = (x) => 1 - Math.pow(1 - x, 5);

async function loadBake(name) {
  const meta = await (await fetch(`/assets/bake/${name}.json`)).json();
  const bin = new Float32Array(await (await fetch(`/assets/bake/${name}.bin`)).arrayBuffer());
  const q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion();
  meta.sample = (b, t, outP, outQ) => {
    const f = clamp(t * meta.hz, 0, meta.nS - 1.0001); const i = Math.floor(f), k = f - i;
    const o0 = (b * meta.nS + i) * 7, o1 = o0 + 7;
    outP.set(lerp(bin[o0], bin[o1], k), lerp(bin[o0 + 1], bin[o1 + 1], k), lerp(bin[o0 + 2], bin[o1 + 2], k));
    q0.set(bin[o0 + 3], bin[o0 + 4], bin[o0 + 5], bin[o0 + 6]); q1.set(bin[o1 + 3], bin[o1 + 4], bin[o1 + 5], bin[o1 + 6]);
    outQ.copy(q0).slerp(q1, k);
  };
  return meta;
}

// instanced popcorn crowd driven by a bake; variants share 6 procedural geometries
function popcornCrowd(bake, parent, { butterRatio = 0.4, lights }) {
  const geosHi = [1, 2, 3, 4, 5, 6].map((s) => buildPopcornGeometry(s + 10, 52));
  const geosLo = [1, 2, 3, 4, 5, 6].map((s) => buildPopcornGeometry(s + 10, 28));
  const mats = [makePopcornMaterial({ butter: false, key: 'crowdA' }), makePopcornMaterial({ butter: true, key: 'crowdB' })];
  for (const m of mats) { const U = m.userData.uniforms; U.uDetail.value = 0.6; if (lights) { U.uL0Dir.value.copy(lights.l0); U.uL0Col.value.copy(lights.c0); U.uL1Dir.value.copy(lights.l1); U.uL1Col.value.copy(lights.c1); } }
  const groups = new Map();
  bake.bodies.forEach((b, i) => { const butter = (i * 2654435761 % 1000) / 1000 < butterRatio ? 1 : 0; const key = b.variant * 2 + butter; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(i); });
  const meshes = [];
  for (const [key, ids] of groups) {
    const im = new THREE.InstancedMesh(geosHi[key >> 1], mats[key & 1], ids.length);
    im.castShadow = im.receiveShadow = true; im.frustumCulled = false; im.userData.ids = ids; im.userData.v = key >> 1;
    parent.add(im); meshes.push(im);
  }
  const P = new THREE.Vector3(), Q = new THREE.Quaternion(), Sv = new THREE.Vector3(), M = new THREE.Matrix4();
  return {
    meshes, mats,
    setLod(hi, shadows = true) { for (const im of meshes) { im.geometry = hi ? geosHi[im.userData.v] : geosLo[im.userData.v]; im.castShadow = shadows; } },
    update(simT, growDur = 0.03) {
      for (const im of meshes) {
        im.userData.ids.forEach((b, j) => {
          const B = bake.bodies[b];
          const age = simT - B.spawn;
          if (age < 0) { M.makeScale(0, 0, 0); im.setMatrixAt(j, M); return; }
          bake.sample(b, simT, P, Q);
          const g = B.kind === 'pop' ? 0.35 + 0.65 * easeOut(clamp(age / growDur, 0, 1)) : 1;
          const s = 0.0128 * B.scale * g; Sv.set(s, s, s);
          M.compose(P, Q, Sv); im.setMatrixAt(j, M);
        });
        im.instanceMatrix.needsUpdate = true;
      }
    }
  };
}

export async function addLaterShots({ renderer, W, H, aspect, shots, shotT, applyRig, shake }) {
  const set = await new CinemaSet().build(renderer);
  const S = set.scene;
  const cam = new THREE.PerspectiveCamera(40, aspect, 0.005, 200);
  const l0 = set.key.position.clone().normalize(), l1 = new THREE.Vector3(3, 2.5, -3).normalize();
  const lights = { l0, c0: new THREE.Color(1, 0.94, 0.86).multiplyScalar(0.8), l1, c1: new THREE.Color(1, 0.75, 0.5).multiplyScalar(0.5) };

  // ------------------------------------------------ kettle eruption inside the machine
  const kb = await loadBake('kettle');
  const kettleCrowd = popcornCrowd(kb, set.kettleGroup, { butterRatio: 0.3, lights });
  // unpopped kernels in the oil
  const { geometry: kgeo, radiusMap } = getKernelAssets(48);
  const kmat = makeKernelMaterial(radiusMap, { key: 'small' });
  kmat.userData.uniforms.uSssStrength.value = 0.8;
  const kernels = new THREE.InstancedMesh(kgeo, kmat, kb.kernels.length); kernels.castShadow = true; kernels.frustumCulled = false; set.kettleGroup.add(kernels);
  kernels.onBeforeRender = (r, s, c) => { const U = kmat.userData.uniforms; U.uProj.value.copy(c.projectionMatrix); U.uView.value.copy(c.matrixWorldInverse); U.uNM.value.getNormalMatrix(new THREE.Matrix4().multiplyMatrices(c.matrixWorldInverse, kernels.matrixWorld)); U.uObjInv.value.copy(kernels.matrixWorld).invert(); };
  const KM = new THREE.Matrix4(), KQ = new THREE.Quaternion(), KS = new THREE.Vector3();
  const setKernels = (simT, t) => {
    kb.kernels.forEach((k, i) => {
      const alive = simT < k.pop;
      const jitter = alive ? Math.sin(t * 90 + i * 7.1) * 0.0008 * smoothstep(-0.4, 0, simT - k.pop) : 0;
      KQ.setFromEuler(new THREE.Euler(-Math.PI / 2 + 0.05 + jitter * 20, k.yaw, 0, 'YXZ'));
      const s = alive ? 0.0095 : 0; KS.set(s, s, s);
      KM.compose(new THREE.Vector3(k.p[0], 0.0045 + Math.abs(jitter), k.p[2]), KQ, KS); kernels.setMatrixAt(i, KM);
    });
    kernels.instanceMatrix.needsUpdate = true;
  };
  // at rest state for later shots (machine visible in background): end of bake
  const kettleRest = () => { kettleCrowd.update(kb.dur); setKernels(kb.dur, 0); };

  // ------------------------------------------------ bucket on the counter
  const bk = await loadBake('bucket');
  const bucket = buildBucket();
  const BPOS = new THREE.Vector3(0.14, set.counterTop, 0.1);
  bucket.position.copy(BPOS); bucket.rotation.y = 0.35; S.add(bucket);
  const bucketCrowd = popcornCrowd(bk, bucket, { butterRatio: 0.45, lights });
  const steamSrc = []; for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2; steamSrc.push(new THREE.Vector3(BPOS.x + Math.cos(a) * 0.05, BPOS.y + 0.29, BPOS.z + Math.sin(a) * 0.05)); }
  const steam = makeVapor(steamSrc, 10, 17); steam.material.uniforms.uViewH.value = H; steam.material.uniforms.uSize.value = 0.06; steam.material.uniforms.uRise.value = 0.12; steam.material.uniforms.uAlpha.value = 0.22; S.add(steam);
  const setSteam = (t, emit) => { const u = steam.material.uniforms; u.uTime.value = t; u.uEmit.value = emit; };

  // ------------------------------------------------ customer
  const man = await buildCharacter();
  const MPOS = new THREE.Vector3(0.86, 1.53, 0.74);
  man.position.copy(MPOS); man.rotation.y = Math.PI + 0.25; S.add(man);
  man.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  man.updateMatrixWorld(true);
  const eyeWorld = () => man.localToWorld(man.userData.eyeLocal.clone());
  const tmpInv = new THREE.Matrix4();
  function aim(target, headShare = 0.75) {
    man.updateMatrixWorld(true);
    tmpInv.copy(man.matrixWorld).invert();
    const tl = target.clone().applyMatrix4(tmpInv), el = man.userData.eyeLocal.clone();
    const d = tl.sub(el);
    const yaw = Math.atan2(d.x, d.z), pitch = Math.atan2(-d.y, Math.hypot(d.x, d.z));
    return { yaw: yaw * headShare, pitch: pitch * headShare, gazeYaw: yaw * (1 - headShare), gazePitch: pitch * (1 - headShare) };
  }
  const mix = (a, b, k) => ({ yaw: lerp(a.yaw, b.yaw, k), pitch: lerp(a.pitch, b.pitch, k), gazeYaw: lerp(a.gazeYaw, b.gazeYaw, k), gazePitch: lerp(a.gazePitch, b.gazePitch, k) });
  const posScreenWorld = () => set.posScreen.getWorldPosition(new THREE.Vector3());
  const bucketTop = BPOS.clone().add(new THREE.Vector3(0, 0.25, 0));
  const lookBucket = () => aim(bucketTop, 0.7), lookPos = () => aim(posScreenWorld(), 0.7);
  const lookAhead = () => aim(new THREE.Vector3(-0.6, 1.62, -1.4), 0.8);

  function cinemaWorld(t, o = {}) {
    // bucket fill state / kettle rest / steam / POS highlight / customer pose
    bucketCrowd.update(o.bucketSim ?? bk.dur); bucketCrowd.setLod(o.bucketHi ?? true, true);
    if (o.kettle !== false) { kettleRest(); kettleCrowd.setLod(false, false); } else kettleCrowd.setLod(true, true);
    setSteam(t, o.steam ?? 0.6);
    set.setPosHighlight(t >= 25.5);
    man.visible = (o.man ?? true) && !window.__hideMan;
    if (window.__hideCrowd) { for (const m of [...bucketCrowd.meshes, ...kettleCrowd.meshes]) m.visible = false; }
    if (window.__noShadow) { set.key.castShadow = false; set.spot.castShadow = false; }
    const P = o.pose || lookAhead();
    // subtle breathing / idle
    man.userData.pose({ ...P, roll: (P.roll || 0) + Math.sin(t * 1.3) * 0.01, brow: o.brow || 0 });
  }

  // ---------------------------------------- S5a: hundreds of kernels erupt in the kettle
  {
    const s = shotT('S5a_popping');
    const dur = s.end - s.start;
    shots.push({ ...s, scene: S, camera: cam, samples: 2, shutter: 0.6,
      pose(t) {
        const k = clamp((t - s.start) / dur, 0, 1);
        const simT = kb.pre - 0.12 + 0.55 * Math.pow(k, 1.15);
        cinemaWorld(t, { kettle: false, man: true });
        kettleCrowd.update(simT); setKernels(simT, t);
        // camera inside the cabinet at kettle rim height, slowly craning up with the eruption
        const kg = set.kettleGroup; kg.updateMatrixWorld(true);
        const c = kg.localToWorld(new THREE.Vector3(lerp(0.05, 0.02, k), lerp(0.2, 0.27, easeInOut(k)), lerp(0.22, 0.25, k)));
        const look = kg.localToWorld(new THREE.Vector3(-0.01, lerp(0.02, 0.12, easeInOut(k)), -0.02));
        cam.position.copy(c); cam.up.set(0, 1, 0); cam.lookAt(look); cam.rotateZ(THREE.MathUtils.degToRad(lerp(-6, 3, k)));
        if (cam.fov !== 46) { cam.fov = 46; cam.updateProjectionMatrix(); } cam.updateMatrixWorld();
        shake(cam, t, 0.002, 16);
      },
      post(t) { const lt = t - s.start; const kg = set.kettleGroup; const f = cam.position.distanceTo(kg.getWorldPosition(new THREE.Vector3())) - 0.02;
        return { exposure: 1.0, focus: f, aperture: 5, maxCoc: 18, bloom: 0.08, vignette: 0.3, saturation: 1.12, contrast: 1.08, temperature: 0.12, whip: lt < 0.06 ? [0.03 * (1 - lt / 0.06), 0] : [0, 0] }; }
    });
  }
  // ---------------------------------------- S5b: popcorn piles into the red/white bucket
  {
    const s = shotT('S5b_bucket');
    const dur = s.end - s.start;
    shots.push({ ...s, scene: S, camera: cam, samples: 2, shutter: 0.6,
      pose(t) {
        const lt = t - s.start; const k = clamp(lt / dur, 0, 1);
        cinemaWorld(t, { bucketSim: bk.pre + lt * 1.0, steam: smoothstep(0.3, 1.0, k) * 0.6, pose: lookBucket() });
        const top = BPOS.clone().add(new THREE.Vector3(0, BUCKET.H, 0));
        // from looking down into the bucket to a heroic 3/4 low angle of the full bucket
        const e = easeInOut(k);
        const dir = new THREE.Vector3(Math.sin(lerp(-0.2, -0.75, e)), 0, Math.cos(lerp(-0.2, -0.75, e)));
        const dist = lerp(0.42, 0.62, e), h = lerp(0.36, 0.06, e);
        cam.position.copy(top).addScaledVector(dir, dist).add(new THREE.Vector3(0, h, 0));
        cam.up.set(0, 1, 0); cam.lookAt(top.clone().add(new THREE.Vector3(0, lerp(0.0, -0.08, e), 0)));
        cam.rotateZ(THREE.MathUtils.degToRad(lerp(4, -2, k)));
        if (cam.fov !== 34) { cam.fov = 34; cam.updateProjectionMatrix(); } cam.updateMatrixWorld();
      },
      post(t) { const f = cam.position.distanceTo(BPOS.clone().add(new THREE.Vector3(0, BUCKET.H, 0)));
        return { exposure: 1.0, focus: f, aperture: 12, maxCoc: 24, bloom: 0.07, vignette: 0.3, saturation: 1.14, contrast: 1.08, temperature: 0.08 }; }
    });
  }
  // ---------------------------------------- S6a: pull back to reveal the cinema counter
  {
    const s = shotT('S6a_reveal');
    const dur = s.end - s.start;
    const p0 = BPOS.clone().add(new THREE.Vector3(-0.42, 0.32, 0.45)), p1 = new THREE.Vector3(1.32, 1.8, 1.95);
    const t0 = BPOS.clone().add(new THREE.Vector3(0, 0.18, 0)), t1 = new THREE.Vector3(-0.28, 1.3, -0.62);
    shots.push({ ...s, scene: S, camera: cam, samples: 2,
      pose(t) {
        const k = clamp((t - s.start) / dur, 0, 1); const e = easeOut5(k);
        cinemaWorld(t, { pose: lookBucket() });
        cam.position.lerpVectors(p0, p1, e); cam.position.y += Math.sin(e * Math.PI) * 0.12; cam.position.z += Math.sin(e * Math.PI) * 0.35;
        cam.up.set(0, 1, 0); cam.lookAt(new THREE.Vector3().lerpVectors(t0, t1, easeOut(k)));
        const fov = lerp(34, 42, e); if (cam.fov !== fov) { cam.fov = fov; cam.updateProjectionMatrix(); } cam.updateMatrixWorld();
      },
      post(t) { const k = clamp((t - s.start) / dur, 0, 1); const f = cam.position.distanceTo(BPOS) ;
        return { exposure: 1.0, focus: f, aperture: lerp(12, 5, k), bloom: 0.06, vignette: 0.26, saturation: 1.08, contrast: 1.06 }; }
    });
  }
  // ---------------------------------------- S6b: he looks down at the bucket ("الكيس يستاهل")
  {
    const s = shotT('S6b_look');
    const dur = s.end - s.start;
    shots.push({ ...s, scene: S, camera: cam, samples: 2,
      pose(t) {
        const k = clamp((t - s.start) / dur, 0, 1);
        const lb = lookBucket(), la = lookAhead();
        const kk = smoothstep(0.05, 0.35, k);
        cinemaWorld(t, { pose: mix(la, lb, kk), brow: 0.2 * kk });
        const head = eyeWorld();
        cam.position.set(lerp(-0.26, -0.2, k), lerp(1.55, 1.56, k), lerp(0.56, 0.54, k));
        cam.up.set(0, 1, 0); cam.lookAt(head.clone().add(new THREE.Vector3(0.0, -0.07, 0)));
        if (cam.fov !== 32) { cam.fov = 32; cam.updateProjectionMatrix(); } cam.updateMatrixWorld();
      },
      post(t) { return { exposure: 1.0, focus: cam.position.distanceTo(eyeWorld()), aperture: 9, bloom: 0.05, vignette: 0.28, saturation: 1.06, contrast: 1.06 }; }
    });
  }
  // ---------------------------------------- S6c: crash zoom on the price (music cuts at 25.50, POS beep 25.98)
  {
    const s = shotT('S6c_crash');
    shots.push({ ...s, scene: S, camera: cam, samples: 3, shutter: 0.8,
      pose(t) {
        const lt = t - s.start;
        cinemaWorld(t, { pose: lookPos(), brow: 0.4 });
        const sp = posScreenWorld();
        const n = new THREE.Vector3(0, 0, 1).applyQuaternion(set.posScreen.getWorldQuaternion(new THREE.Quaternion()));
        const z = easeOut5(clamp(lt / 0.16, 0, 1));
        cam.position.copy(sp).addScaledVector(n, lerp(0.95, 0.42, z)).add(new THREE.Vector3(0.06, lerp(0.22, 0.05, z), 0));
        cam.up.set(0, 1, 0); cam.lookAt(sp.clone().add(new THREE.Vector3(0, -0.035 * z, 0)));
        const fov = lerp(38, 13, z) - 0.6 * clamp((lt - 0.2) / 0.6, 0, 1); if (cam.fov !== fov) { cam.fov = fov; cam.updateProjectionMatrix(); } cam.updateMatrixWorld();
        shake(cam, t, lt < 0.25 ? 0.02 * (1 - lt / 0.25) : 0.0015, 24);
        if (Math.abs(t - 25.98) < 0.04) shake(cam, t * 3, 0.006, 40);
      },
      post(t) { const lt = t - s.start; return { exposure: 1.0, focus: cam.position.distanceTo(posScreenWorld()), aperture: 6, bloom: 0.08, vignette: 0.34, saturation: 1.1, contrast: 1.1, zoomBlur: lt < 0.16 ? 0.12 * Math.sin(lt / 0.16 * Math.PI) : 0, flash: Math.abs(t - 25.98) < 0.05 ? 0.12 * (1 - Math.abs(t - 25.98) / 0.05) : 0 }; }
    });
  }
  // ---------------------------------------- S6d: deadpan — price... then back to the bucket. Silence.
  {
    const s = shotT('S6d_deadpan');
    shots.push({ ...s, scene: S, camera: cam, samples: 2,
      pose(t) {
        const lt = t - s.start;
        const lp = lookPos(), lb = lookBucket();
        const k = smoothstep(0.35, 0.95, lt); // slow turn back to the bucket
        const P = mix(lp, lb, k);
        cinemaWorld(t, { pose: P, brow: 0.55 + 0.25 * smoothstep(1.0, 1.25, lt) });
        const head = eyeWorld();
        const push = easeInOut(clamp(lt / 1.4, 0, 1));
        cam.position.set(lerp(-0.12, -0.02, push), 1.6, lerp(0.56, 0.6, push));
        cam.up.set(0, 1, 0); cam.lookAt(head.clone().add(new THREE.Vector3(0.0, -0.04, 0)));
        if (cam.fov !== 30) { cam.fov = 30; cam.updateProjectionMatrix(); } cam.updateMatrixWorld();
      },
      post(t) { return { exposure: 1.0, focus: cam.position.distanceTo(eyeWorld()), aperture: 10, bloom: 0.05, vignette: 0.3, saturation: 1.05, contrast: 1.06 }; }
    });
  }
}
