// Procedural studio environments ("lightformers" baked to PMREM) for premium product/food lighting.
import * as THREE from 'three';

/**
 * panels: [{pos:[x,y,z], size:[w,h], color:[r,g,b], intensity, lookAt:[x,y,z], shape:'rect'|'disc'}]
 * sky: {top, horizon, bottom} colors (linear, HDR allowed)
 */
export function makeStudioEnv(renderer, { sky, panels = [], blur = 0.0, size = 256 } = {}) {
  const scene = new THREE.Scene();
  const s = sky || { top: [0.9, 0.9, 0.92], horizon: [0.55, 0.52, 0.5], bottom: [0.12, 0.1, 0.09] };
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { top: { value: new THREE.Vector3(...s.top) }, hor: { value: new THREE.Vector3(...s.horizon) }, bot: { value: new THREE.Vector3(...s.bottom) } },
    vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 top,hor,bot; varying vec3 vP; void main(){ float y=vP.y; vec3 c = y>0.0 ? mix(hor, top, pow(y,0.6)) : mix(hor, bot, pow(-y,0.5)); gl_FragColor = vec4(c,1.0); }`
  });
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 64, 32), skyMat));
  for (const p of panels) {
    const g = p.shape === 'disc' ? new THREE.CircleGeometry(p.size[0] / 2, 48) : new THREE.PlaneGeometry(p.size[0], p.size[1]);
    const c = new THREE.Color(...p.color).multiplyScalar(p.intensity ?? 1);
    const m = new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide, toneMapped: false });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(...p.pos);
    mesh.lookAt(new THREE.Vector3(...(p.lookAt || [0, 0, 0])));
    scene.add(mesh);
  }
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(scene, blur, 0.1, 100, { size });
  pm.dispose();
  return rt.texture;
}

export const ENV_PRESETS = {
  // bright warm kitchen/product macro: big overhead softbox, two strip lights, warm bounce
  macroWarm: {
    sky: { top: [1.3, 1.25, 1.2], horizon: [0.95, 0.78, 0.6], bottom: [0.35, 0.25, 0.16] },
    panels: [
      { pos: [0, 12, 2], size: [14, 9], color: [1, 0.97, 0.92], intensity: 7, lookAt: [0, 0, 0] },
      { pos: [-11, 4, 3], size: [3, 12], color: [1, 0.95, 0.88], intensity: 5 },
      { pos: [11, 3, -2], size: [2.5, 11], color: [1, 0.85, 0.65], intensity: 4.5 },
      { pos: [0, 3, -12], size: [16, 4], color: [1, 0.7, 0.35], intensity: 3.0 },
      { pos: [4, 1.5, 11], size: [6, 3], color: [0.9, 0.95, 1.0], intensity: 2.5 }
    ]
  },
  interiorAmber: {
    sky: { top: [1.6, 1.1, 0.55], horizon: [1.2, 0.7, 0.3], bottom: [0.5, 0.25, 0.08] },
    panels: [
      { pos: [0, 10, 0], size: [10, 10], color: [1, 0.85, 0.6], intensity: 4 },
      { pos: [0, -2, -10], size: [12, 6], color: [1, 0.6, 0.25], intensity: 5 },
      { pos: [-9, 2, 4], size: [3, 10], color: [0.85, 0.92, 1], intensity: 3 }
    ]
  },
  backlitBurst: {
    sky: { top: [1.2, 1.15, 1.1], horizon: [1.6, 1.25, 0.85], bottom: [0.45, 0.32, 0.2] },
    panels: [
      { pos: [0, 2, -12], size: [16, 14], color: [1, 0.9, 0.72], intensity: 9 },
      { pos: [0, 12, 3], size: [10, 6], color: [1, 0.98, 0.95], intensity: 5 },
      { pos: [-10, 2, 6], size: [3, 10], color: [0.85, 0.92, 1], intensity: 3 },
      { pos: [10, 1, 6], size: [3, 10], color: [1, 0.85, 0.7], intensity: 2.5 }
    ]
  },
  cinemaLobby: {
    sky: { top: [0.9, 0.92, 1.0], horizon: [0.8, 0.72, 0.62], bottom: [0.22, 0.18, 0.16] },
    panels: [
      { pos: [0, 10, 0], size: [16, 3], color: [1, 0.95, 0.88], intensity: 6 },
      { pos: [0, 10, 6], size: [16, 2], color: [1, 0.95, 0.88], intensity: 5 },
      { pos: [-12, 3, 0], size: [2, 8], color: [0.25, 0.55, 1.0], intensity: 5 },
      { pos: [12, 3, -3], size: [2, 8], color: [1, 0.35, 0.3], intensity: 3.5 },
      { pos: [0, 3, 12], size: [10, 5], color: [1, 0.9, 0.8], intensity: 3 }
    ]
  }
};
