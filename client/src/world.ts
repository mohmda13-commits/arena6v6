// Builds the static arena: merged geometry per material => very few draw calls.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MAP_BOXES, Mat } from '../../shared/map';
import { makeTextures } from './textures';

const UV_SCALE: Record<Mat, number> = { concrete: 3, wall: 3, container: 2.4, crate: 1.2, barrier: 3.2, roof: 4, metal: 2 };
const TINT: Record<Mat, number> = { concrete: 0xd8d4cc, wall: 0xb8b6b0, container: 0xffffff, crate: 0xffffff, barrier: 0xffffff, roof: 0x7a7f88, metal: 0x8f99a6 };

export function buildWorld(scene: THREE.Scene, quality: 'low' | 'medium') {
  const T = makeTextures();
  const groups = new Map<THREE.Texture, THREE.BufferGeometry[]>();
  const texFor = (m: Mat) => m === 'container' || m === 'metal' || m === 'roof' ? T.metal : m === 'crate' ? T.crate : m === 'barrier' ? T.barrier : T.concrete;
  const col = new THREE.Color();
  for (const b of MAP_BOXES) {
    const w = b.max[0] - b.min[0], h = b.max[1] - b.min[1], d = b.max[2] - b.min[2];
    const geo = new THREE.BoxGeometry(w, h, d);
    const uv = geo.attributes.uv as THREE.BufferAttribute, s = UV_SCALE[b.mat];
    const dims: [number, number][] = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      if (b.mat === 'crate' || (b.mat === 'barrier' && f < 6)) {
        if (b.mat === 'barrier') uv.setXY(i, uv.getX(i) * dims[f][0] / s, uv.getY(i) * Math.min(1, dims[f][1] / 1.1));
        continue;
      }
      uv.setXY(i, uv.getX(i) * dims[f][0] / s, uv.getY(i) * dims[f][1] / s);
    }
    geo.translate((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
    col.setHex(b.color ?? TINT[b.mat]);
    if (b.mat === 'crate') col.offsetHSL(0, 0, (Math.random() - 0.5) * 0.1);
    const n = geo.attributes.position.count, ca = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.toArray(ca, i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(ca, 3));
    const t = texFor(b.mat);
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t)!.push(geo);
  }
  const Mtl = quality === 'low' ? THREE.MeshLambertMaterial : THREE.MeshStandardMaterial;
  for (const [t, geos] of groups) {
    const merged = mergeGeometries(geos)!;
    geos.forEach((g) => g.dispose());
    const m = new Mtl({ map: t, vertexColors: true, ...(quality === 'low' ? {} : { roughness: t === T.metal ? 0.55 : 0.9, metalness: t === T.metal ? 0.25 : 0 }) });
    const mesh = new THREE.Mesh(merged, m);
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
  }

  // ground
  const gm = new Mtl({ map: T.ground, ...(quality === 'low' ? {} : { roughness: 0.95 }) });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), gm);
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
  T.ground.repeat.set(66, 66);
  scene.add(ground);

  // painted lane lines + spawn zones (merged)
  const lines: THREE.BufferGeometry[] = [];
  const quad = (x: number, z: number, w: number, d: number) => { const g = new THREE.PlaneGeometry(w, d); g.rotateX(-Math.PI / 2); g.translate(x, 0.01, z); lines.push(g); };
  for (const x of [-9, 9]) for (let z = -24; z <= 24; z += 4) quad(x, z, 0.15, 2);
  for (const z of [-24.5, 24.5]) quad(0, z, 24, 0.2);
  const lineMesh = new THREE.Mesh(mergeGeometries(lines)!, new THREE.MeshBasicMaterial({ color: 0xe8c547, transparent: true, opacity: 0.55, depthWrite: false }));
  scene.add(lineMesh);
  for (const [z, c] of [[-27.3, 0x2f7de1], [27.3, 0xe1473a]] as const) {
    const sp = new THREE.Mesh(new THREE.PlaneGeometry(26, 4.4), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.18, depthWrite: false }));
    sp.rotation.x = -Math.PI / 2; sp.position.set(0, 0.015, z); scene.add(sp);
  }

  // distant skyline silhouettes (one merged mesh, fogged)
  const sky: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + Math.random() * 0.1, r = 55 + Math.random() * 25;
    const w = 6 + Math.random() * 12, h = 8 + Math.random() * 22;
    const g = new THREE.BoxGeometry(w, h, w); g.translate(Math.cos(a) * r, h / 2, Math.sin(a) * r); sky.push(g);
  }
  scene.add(new THREE.Mesh(mergeGeometries(sky)!, new THREE.MeshLambertMaterial({ color: 0x5c6878 })));
  // light poles along walls (cheap emissive tops)
  const poles: THREE.BufferGeometry[] = [];
  for (const [x, z] of [[-29, -12], [29, 12], [-29, 12], [29, -12]]) { const g = new THREE.CylinderGeometry(0.08, 0.1, 7, 6); g.translate(x, 3.5, z); poles.push(g); const h = new THREE.BoxGeometry(1.2, 0.2, 0.5); h.translate(x + (x < 0 ? 0.5 : -0.5), 7, z); poles.push(h); }
  const pm = new THREE.Mesh(mergeGeometries(poles)!, new THREE.MeshLambertMaterial({ color: 0x3a3f47 })); pm.castShadow = true; scene.add(pm);
}

export function buildSky(scene: THREE.Scene, sunDir: THREE.Vector3) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { sun: { value: sunDir.clone().normalize() } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position.z = gl_Position.w; }',
    fragmentShader: `uniform vec3 sun; varying vec3 vDir;
      void main(){ float h = clamp(vDir.y, -0.2, 1.0);
        vec3 top = vec3(0.23,0.47,0.82), hor = vec3(0.78,0.86,0.93), low = vec3(0.55,0.58,0.62);
        vec3 c = h > 0.0 ? mix(hor, top, pow(h, 0.55)) : mix(hor, low, -h*5.0);
        float s = max(dot(normalize(vDir), sun), 0.0);
        c += vec3(1.0,0.85,0.6) * (pow(s, 900.0) * 4.0 + pow(s, 12.0) * 0.25);
        gl_FragColor = vec4(c, 1.0); }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(400, 24, 12), mat);
  m.frustumCulled = false; m.renderOrder = -1;
  scene.add(m);
}
