// Asset lab: turntable previews for checking models/materials in isolation (node tools/render.mjs --lab popcorn ...)
import * as THREE from 'three';
import { makeStudioEnv, ENV_PRESETS } from './engine/env.js';
import { buildPopcornGeometry, makePopcornMaterial } from './assets/popcorn.js';
import { makeKernelMesh } from './assets/kernel.js';
import { BurstRig } from './assets/burst.js';

export async function buildLab(renderer, ctx, name) {
  const scene = new THREE.Scene();
  scene.environment = makeStudioEnv(renderer, ENV_PRESETS.macroWarm);
  scene.environmentIntensity = 0.6;
  scene.background = new THREE.Color(0.55, 0.5, 0.46);
  const cam = new THREE.PerspectiveCamera(30, ctx.W / ctx.H, 0.01, 100);
  const key = new THREE.DirectionalLight(0xfff2e0, 2.5); key.position.set(-3, 5, 4); key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048); Object.assign(key.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4 }); key.shadow.radius = 4; key.shadow.bias = -0.0005;
  const rim = new THREE.DirectionalLight(0xffb070, 3); rim.position.set(2, 2, -5);
  scene.add(key, rim);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: 0x8a8070, roughness: 0.6 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const items = [];
  if (name === 'popcorn') {
    const seeds = [1, 2, 3, 4, 5, 6];
    seeds.forEach((s, i) => {
      const g = buildPopcornGeometry(s, 112);
      const m = makePopcornMaterial({ butter: i % 2 === 1 });
      m.userData.uniforms.uL0Dir.value.copy(key.position).normalize(); m.userData.uniforms.uL0Col.value.set(0xfff2e0).multiplyScalar(0.9);
      m.userData.uniforms.uL1Dir.value.copy(rim.position).normalize(); m.userData.uniforms.uL1Col.value.set(0xffb070).multiplyScalar(1.0);
      const mesh = new THREE.Mesh(g, m); mesh.castShadow = mesh.receiveShadow = true;
      mesh.position.set((i % 3) * 2.6 - 2.6, 1.2, -Math.floor(i / 3) * 2.8);
      scene.add(mesh); items.push(mesh);
    });
  }
  let burst = null;
  if (name === 'burst') {
    burst = new BurstRig(); burst.group.position.set(0, 1.4, 0); burst.group.rotation.y = -0.6;
    burst.setLights(key.position.clone().normalize(), new THREE.Color(0xfff2e0).multiplyScalar(0.9), rim.position.clone().normalize(), new THREE.Color(0xffb070));
    scene.add(burst.group);
  }
  if (name === 'head') {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const g = await new GLTFLoader().loadAsync('/assets/models/LeePerrySmith/LeePerrySmith.glb');
    const tl = new THREE.TextureLoader();
    const map = await tl.loadAsync('/assets/models/LeePerrySmith/Map-COL.jpg'); map.colorSpace = THREE.SRGBColorSpace; map.flipY = false;
    const nrm = await tl.loadAsync('/assets/models/LeePerrySmith/Infinite-Level_02_Tangent_SmoothUV.jpg'); nrm.flipY = false;
    let mesh; g.scene.traverse((o) => { if (o.isMesh) mesh = o; });
    mesh.material = new THREE.MeshPhysicalMaterial({ map, normalMap: nrm, roughness: 0.5 });
    const views = [[0, 0], [Math.PI / 2, 2.4], [Math.PI, 4.8]];
    views.forEach(([ry, x]) => { const m = mesh.clone(); m.rotation.y = ry; m.position.set(x - 2.4, 1.3, 0); m.scale.setScalar(0.12); scene.add(m); });
  }
  let chars = null;
  if (name === 'char') {
    const { buildCharacter } = await import('./assets/character.js');
    chars = [];
    { const c = await buildCharacter(); c.position.set(0, 1.0, 0); c.rotation.y = window.__labRy || 0; scene.add(c); chars.push(c); }
  }
  return {
    shots: [{
      start: 0, end: 100, scene, camera: cam, samples: 1,
      pose(t) {
        items.forEach((m, i) => (m.rotation.y = t * 0.8 + i));
        if (chars) { chars.forEach((c) => c.userData.pose({ yaw: window.__labYaw || 0, pitch: window.__labPitch || 0, brow: window.__labBrow || 0 })); if (window.__labClose) { cam.position.set(0, 1.08, 1.25); cam.lookAt(0, 1.07, 0); } else { cam.position.set(0, 1.05, 2.2); cam.lookAt(0, 0.95, 0); } cam.fov = 30; cam.updateProjectionMatrix(); return; }
        if (burst) { burst.set(Math.min(1, t / 5), t); cam.position.set(1.0, 2.6, 6.5); cam.lookAt(0, 1.5, 0); return; }
        if (window.__labCam === 'close') { cam.position.set(0, 2.0, 4.2); cam.lookAt(0, 1.2, 0); } else { cam.position.set(0, 3.2, 8.5); cam.lookAt(0, 1.0, -1.2); }
      },
      post() { return { aperture: 0, bloom: 0.04, exposure: 1.0 }; }
    }],
    shotAt() { return this.shots[0]; }
  };
}
