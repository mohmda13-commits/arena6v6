// Microscopic endosperm world: packed polyhedral starch granules (rounded Voronoi cells) + water droplets.
import * as THREE from 'three';
import { mulberry32 } from '../engine/noise.js';
import { NOISE } from '../engine/glsl.js';

export function buildStarchWorld({ box = [9, 7, 16], seed = 17, detail = 3, carve = null } = {}) {
  const r = mulberry32(seed);
  const centers = [];
  const [bx, by, bz] = box;
  for (let z = 0; z < bz; z++) for (let y = 0; y < by; y++) for (let x = 0; x < bx; x++) {
    const c = new THREE.Vector3(x - bx / 2 + (r() - 0.5) * 0.8, y - by / 2 + (r() - 0.5) * 0.8, -z + (r() - 0.5) * 0.8);
    if (carve && carve(c)) continue; // tunnel for the camera
    centers.push(c);
  }
  // spatial hash for neighbours
  const key = (v) => `${Math.round(v.x)}_${Math.round(v.y)}_${Math.round(v.z)}`;
  const hash = new Map();
  centers.forEach((c, i) => { const k = key(c); if (!hash.has(k)) hash.set(k, []); hash.get(k).push(i); });
  const neigh = (c) => { const out = []; for (let dz = -2; dz <= 2; dz++) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const l = hash.get(`${Math.round(c.x) + dx}_${Math.round(c.y) + dy}_${Math.round(c.z) + dz}`); if (l) out.push(...l); } return out; };
  const ico = new THREE.IcosahedronGeometry(1, detail);
  // weld ico to indexed
  const ip = ico.attributes.position; const map = new Map(); const uniq = []; const index = [];
  for (let i = 0; i < ip.count; i++) { const k = `${ip.getX(i).toFixed(5)},${ip.getY(i).toFixed(5)},${ip.getZ(i).toFixed(5)}`; let id = map.get(k); if (id === undefined) { id = uniq.length; map.set(k, id); uniq.push(new THREE.Vector3(ip.getX(i), ip.getY(i), ip.getZ(i))); } index.push(id); }
  const nv = uniq.length;
  const P = new Float32Array(centers.length * nv * 3), C = new Float32Array(centers.length * nv * 3), I = [];
  const K = 0.07;
  centers.forEach((c, gi) => {
    const nb = neigh(c).filter((j) => j !== gi).map((j) => centers[j].clone().sub(c));
    const tint = new THREE.Color().setHSL(0.11 + (r() - 0.5) * 0.03, 0.55 + r() * 0.25, 0.8 + r() * 0.12);
    for (let v = 0; v < nv; v++) {
      const d = uniq[v];
      let s = 0; let mn = 0.8;
      for (const q of nb) { const dd = d.dot(q); if (dd <= 1e-4) continue; const t = q.lengthSq() * 0.5 / dd; s += Math.exp(-t / K); mn = Math.min(mn, t); }
      let rad = s > 0 ? -K * Math.log(s + Math.exp(-0.8 / K)) : 0.8;
      rad = Math.max(0.1, rad * 0.95 - 0.035);
      const o = (gi * nv + v) * 3;
      P[o] = c.x + d.x * rad; P[o + 1] = c.y + d.y * rad; P[o + 2] = c.z + d.z * rad;
      C[o] = tint.r; C[o + 1] = tint.g; C[o + 2] = tint.b;
    }
    for (const id of index) I.push(gi * nv + id);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(C, 3));
  geo.setIndex(I);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.38, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.25, sheen: 0.2, sheenColor: new THREE.Color(1, 0.9, 0.7), envMapIntensity: 0.9 });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP2;').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWP2 = (modelMatrix*vec4(transformed,1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWP2;\n${NOISE}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { vec3 p = vWP2*2.2; float h = snoise(p)*0.6 + snoise(p*2.7)*0.2; vec3 dx = dFdx(vWP2), dy = dFdy(vWP2); float hx = dFdx(h), hy = dFdy(h);
          vec3 r1 = cross(dy, normal), r2 = cross(normal, dx); float det = dot(dx, r1); normal = normalize(abs(det)*normal - sign(det)*(hx*r1+hy*r2)*0.05); }`)
      .replace('#include <opaque_fragment>', `{ vec3 V = normalize(-vViewPosition); float f = pow(1.0-saturate(dot(normal,V)), 2.0);
          outgoingLight += diffuseColor.rgb*vec3(1.0,0.62,0.25)*f*0.9 + diffuseColor.rgb*vec3(1.0,0.7,0.35)*0.12; }
        #include <opaque_fragment>`);
  };
  const granules = new THREE.Mesh(geo, mat);
  granules.receiveShadow = true; granules.castShadow = true;
  // water droplets in the gaps (near Voronoi edges/vertices)
  const drops = [];
  let guard = 0;
  while (drops.length < 260 && guard++ < 60000) {
    const p = new THREE.Vector3((r() - 0.5) * (bx - 1.5), (r() - 0.5) * (by - 1.5), -r() * (bz - 1.5) - 0.5);
    const ds = neigh(p).map((j) => centers[j].distanceTo(p)).sort((a, b) => a - b);
    if (ds.length < 4) continue;
    if (carve && carve(p)) { // droplets clinging to the tunnel walls
      if (ds[0] < 0.95 && ds[1] - ds[0] < 0.12 && r() < 0.5) drops.push({ p, r: 0.06 + Math.pow(r(), 2) * 0.1, ph: r(), wall: true });
      continue;
    }
    if (ds[2] - ds[0] < 0.07 && ds[3] - ds[0] < 0.16) drops.push({ p, r: 0.07 + Math.pow(r(), 2) * 0.12, ph: r() });
  }
  const dGeo = new THREE.SphereGeometry(1, 32, 20);
  const dMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.0, metalness: 0, transmission: 1, thickness: 0.15, ior: 1.33, clearcoat: 1, clearcoatRoughness: 0, attenuationColor: new THREE.Color(0.55, 0.8, 1.0), attenuationDistance: 0.35, envMapIntensity: 2.0 });
  dMat.onBeforeCompile = (sh) => {
    sh.uniforms.uGlow = dMat.userData.uGlow = { value: 0.6 };
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uGlow;')
      .replace('#include <opaque_fragment>', `{ vec3 V = normalize(-vViewPosition); float f = pow(1.0-saturate(dot(normal,V)), 3.0); outgoingLight = outgoingLight*(1.0 - 0.55*smoothstep(0.35, 0.85, f)) + vec3(0.3,0.62,1.0)*pow(f,4.0)*uGlow*2.5; }\n#include <opaque_fragment>`);
  };
  const droplets = new THREE.InstancedMesh(dGeo, dMat, drops.length);
  const m4 = new THREE.Matrix4();
  drops.forEach((d, i) => { m4.makeScale(d.r, d.r * 0.92, d.r).setPosition(d.p); droplets.setMatrixAt(i, m4); });
  droplets.userData.drops = drops;
  droplets.userData.update = (t, pulse = 0) => {
    drops.forEach((d, i) => { const s = d.r * (1 + 0.06 * Math.sin(t * 6 + d.ph * 6.28) * pulse); m4.makeScale(s, s * 0.92, s).setPosition(d.p); droplets.setMatrixAt(i, m4); });
    droplets.instanceMatrix.needsUpdate = true;
  };
  return { granules, droplets, centers };
}
