// Procedural popcorn flakes: SDF (lobes + crease/puff noise) -> marching cubes -> detailed mesh.
import * as THREE from 'three';
import { edgeTable, triTable } from 'three/addons/objects/MarchingCubes.js';
import { Simplex3, mulberry32, smin, clamp } from '../engine/noise.js';
import { NOISE } from '../engine/glsl.js';

function randRot(r) {
  // uniform random rotation (quaternion)
  const u1 = r(), u2 = r(), u3 = r();
  const q = new THREE.Quaternion(Math.sqrt(1 - u1) * Math.sin(2 * Math.PI * u2), Math.sqrt(1 - u1) * Math.cos(2 * Math.PI * u2), Math.sqrt(u1) * Math.sin(2 * Math.PI * u3), Math.sqrt(u1) * Math.cos(2 * Math.PI * u3));
  return new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(q)).transpose(); // world->local
}

export class PopcornSDF {
  constructor(seed = 1, opts = {}) {
    const r = mulberry32(seed * 7919 + 13);
    this.n = new Simplex3(seed * 31 + 5);
    this.type = opts.type || (r() < 0.72 ? 'butterfly' : 'mushroom');
    this.scale = opts.scale || 1;
    const lobes = [];
    const nL = this.type === 'mushroom' ? 9 + Math.floor(r() * 4) : 6 + Math.floor(r() * 4);
    // core
    lobes.push({ c: [0, 0.05, 0], r: [0.44, 0.4, 0.4], m: randRot(r) });
    for (let i = 0; i < nL; i++) {
      let dx, dy, dz;
      do { dx = r() * 2 - 1; dy = r() * 2 - 1; dz = r() * 2 - 1; } while (dx * dx + dy * dy + dz * dz > 1 || dy < -0.45);
      const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
      if (this.type === 'mushroom') {
        const dist = 0.32 + r() * 0.12, rr = 0.26 + r() * 0.12;
        lobes.push({ c: [dx * dist, dy * dist + 0.12, dz * dist], r: [rr, rr * (0.85 + r() * 0.2), rr * (0.85 + r() * 0.2)], m: randRot(r) });
      } else {
        const wing = r() < 0.55;
        const dist = wing ? 0.48 + r() * 0.22 : 0.3 + r() * 0.2;
        const a = wing ? 0.36 + r() * 0.16 : 0.27 + r() * 0.14;
        const b = wing ? 0.26 + r() * 0.12 : a * (0.8 + r() * 0.25);
        const c = wing ? 0.12 + r() * 0.08 : a * (0.75 + r() * 0.25);
        lobes.push({ c: [dx * dist, dy * dist, dz * dist], r: [a, b, c], m: randRot(r) });
      }
    }
    // base stub where the hull / tip cap stays attached
    lobes.push({ c: [0, -0.42, 0.0], r: [0.17, 0.2, 0.15], m: new THREE.Matrix3() });
    this.lobes = lobes.map((L) => ({ ...L, me: L.m.elements }));
    this.k = this.type === 'mushroom' ? 0.07 : 0.1;
    this.warp = r() * 100;
    this.amp = 1;
  }
  base(x, y, z) {
    let d = 1e9;
    for (const L of this.lobes) {
      const px = x - L.c[0], py = y - L.c[1], pz = z - L.c[2], e = L.me;
      const lx = e[0] * px + e[3] * py + e[6] * pz, ly = e[1] * px + e[4] * py + e[7] * pz, lz = e[2] * px + e[5] * py + e[8] * pz;
      const k0 = Math.hypot(lx / L.r[0], ly / L.r[1], lz / L.r[2]);
      const k1 = Math.hypot(lx / (L.r[0] * L.r[0]), ly / (L.r[1] * L.r[1]), lz / (L.r[2] * L.r[2]));
      const de = k1 > 1e-6 ? k0 * (k0 - 1) / k1 : -Math.min(...L.r);
      d = d === 1e9 ? de : smin(d, de, this.k);
    }
    return d;
  }
  detail(x, y, z) {
    const n = this.n, w = this.warp;
    const wx = n.noise(x * 1.7 + w, y * 1.7, z * 1.7) * 0.25, wy = n.noise(x * 1.7, y * 1.7 + w, z * 1.7) * 0.25, wz = n.noise(x * 1.7, y * 1.7, z * 1.7 + w) * 0.25;
    const qx = x + wx, qy = y + wy, qz = z + wz;
    const lumps = n.fbm(qx * 2.4, qy * 2.4, qz * 2.4, 3) * 0.05;
    const puffs = n.fbm(qx * 5.0 + 3, qy * 5.0, qz * 5.0, 2) * 0.022;
    const cr = 1 - Math.abs(n.noise(qx * 3.4 + 7, qy * 3.4, qz * 3.4));
    const crease = Math.pow(cr, 7) * 0.065;
    const cr2 = 1 - Math.abs(n.noise(qx * 7.5 + 1, qy * 7.5, qz * 7.5));
    const crease2 = Math.pow(cr2, 10) * 0.018;
    return (-lumps - puffs + crease + crease2) * this.amp;
  }
  d(x, y, z) { return this.base(x, y, z) + this.detail(x, y, z); }
  creaseAt(x, y, z) {
    const n = this.n, w = this.warp;
    const qx = x + n.noise(x * 1.7 + w, y * 1.7, z * 1.7) * 0.25, qy = y + n.noise(x * 1.7, y * 1.7 + w, z * 1.7) * 0.25, qz = z + n.noise(x * 1.7, y * 1.7, z * 1.7 + w) * 0.25;
    return Math.max(Math.pow(1 - Math.abs(n.noise(qx * 3.4 + 7, qy * 3.4, qz * 3.4)), 9), 0.6 * Math.pow(1 - Math.abs(n.noise(qx * 7.5 + 1, qy * 7.5, qz * 7.5)), 10));
  }
}

// Marching cubes with coarse-to-fine evaluation and edge-shared vertices.
export function polygonize(sdfFn, baseFn, N, bmin, bmax, margin = 0.2) {
  const nx = N + 1, sx = (bmax[0] - bmin[0]) / N, sy = (bmax[1] - bmin[1]) / N, sz = (bmax[2] - bmin[2]) / N;
  const field = new Float32Array(nx * nx * nx);
  const idx = (i, j, k) => i + nx * (j + nx * k);
  for (let k = 0; k < nx; k++) for (let j = 0; j < nx; j++) for (let i = 0; i < nx; i++) {
    const x = bmin[0] + i * sx, y = bmin[1] + j * sy, z = bmin[2] + k * sz;
    const b = baseFn(x, y, z);
    field[idx(i, j, k)] = Math.abs(b) < margin ? sdfFn(x, y, z) : b;
  }
  const positions = []; const indices = []; const edgeMap = new Map();
  const corner = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
  const edges = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
  const vals = new Float32Array(8); const vid = new Int32Array(12);
  for (let k = 0; k < N; k++) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    let cube = 0;
    for (let c = 0; c < 8; c++) { const v = field[idx(i + corner[c][0], j + corner[c][1], k + corner[c][2])]; vals[c] = v; if (v < 0) cube |= 1 << c; }
    const em = edgeTable[cube]; if (em === 0) continue;
    for (let e = 0; e < 12; e++) {
      if (!(em & (1 << e))) continue;
      const [a, b] = edges[e];
      const ia = idx(i + corner[a][0], j + corner[a][1], k + corner[a][2]), ib = idx(i + corner[b][0], j + corner[b][1], k + corner[b][2]);
      const key = ia < ib ? ia * 4194304 + ib : ib * 4194304 + ia;
      let v = edgeMap.get(key);
      if (v === undefined) {
        const t = vals[a] / (vals[a] - vals[b]);
        const ax = bmin[0] + (i + corner[a][0]) * sx, ay = bmin[1] + (j + corner[a][1]) * sy, az = bmin[2] + (k + corner[a][2]) * sz;
        const bx = bmin[0] + (i + corner[b][0]) * sx, by = bmin[1] + (j + corner[b][1]) * sy, bz = bmin[2] + (k + corner[b][2]) * sz;
        v = positions.length / 3; positions.push(ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t);
        edgeMap.set(key, v);
      }
      vid[e] = v;
    }
    const base = cube * 16;
    for (let t = 0; triTable[base + t] !== -1; t += 3) indices.push(vid[triTable[base + t]], vid[triTable[base + t + 2]], vid[triTable[base + t + 1]]);
  }
  return { positions: new Float32Array(positions), indices: positions.length / 3 > 65535 ? new Uint32Array(indices) : new Uint16Array(indices) };
}

const _cache = new Map();
export function buildPopcornGeometry(seed, N = 112, opts = {}) {
  const key = seed + ':' + N + ':' + JSON.stringify(opts);
  if (_cache.has(key)) return _cache.get(key);
  const sdf = new PopcornSDF(seed, opts);
  const B = 1.35;
  const { positions, indices } = polygonize((x, y, z) => sdf.d(x, y, z), (x, y, z) => sdf.base(x, y, z), N, [-B, -B, -B], [B, B, B], 0.2);
  const vc = positions.length / 3;
  const normals = new Float32Array(vc * 3), ao = new Float32Array(vc), crease = new Float32Array(vc);
  const e = 0.004;
  for (let i = 0; i < vc; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    let gx = sdf.d(x + e, y, z) - sdf.d(x - e, y, z), gy = sdf.d(x, y + e, z) - sdf.d(x, y - e, z), gz = sdf.d(x, y, z + e) - sdf.d(x, y, z - e);
    const gl = Math.hypot(gx, gy, gz) || 1; gx /= gl; gy /= gl; gz /= gl;
    normals[i * 3] = gx; normals[i * 3 + 1] = gy; normals[i * 3 + 2] = gz;
    // SDF ambient occlusion
    let occ = 0, w = 1;
    for (let s = 1; s <= 5; s++) { const h = 0.035 * s; occ += w * (h - sdf.d(x + gx * h, y + gy * h, z + gz * h)); w *= 0.6; }
    ao[i] = clamp(1 - occ * 2.2, 0, 1);
    crease[i] = sdf.creaseAt(x, y, z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  g.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
  g.setAttribute('aCrease', new THREE.BufferAttribute(crease, 1));
  g.setIndex(new THREE.BufferAttribute(indices, 1));
  g.computeBoundingSphere(); g.computeBoundingBox();
  g.userData.sdf = sdf;
  _cache.set(key, g);
  return g;
}

// Popcorn material: white foam with creamy creases, translucent glow, hull-tinted base, butter sheen.
export const POPCORN_GLSL = /* glsl */`
${NOISE}
float pcFoam(vec3 p){ vec3 v = voronoi3(p*26.0); return smoothstep(0.0, 0.25, v.x); }
`;

export function makePopcornMaterial(opts = {}) {
  const m = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, roughness: 0.62, metalness: 0, sheen: 0.6, sheenRoughness: 0.5, sheenColor: new THREE.Color(1, 0.95, 0.85),
    clearcoat: opts.butter ? 0.35 : 0.0, clearcoatRoughness: 0.35, envMapIntensity: 1.0
  });
  const U = {
    uL0Dir: { value: new THREE.Vector3(0, 1, 1).normalize() }, uL0Col: { value: new THREE.Color(1, 1, 1) },
    uL1Dir: { value: new THREE.Vector3(0, 0.3, -1).normalize() }, uL1Col: { value: new THREE.Color(1, 0.8, 0.5) },
    uSss: { value: 1.0 }, uButter: { value: opts.butter ? 1 : 0 }, uMolten: { value: 0 }, uHullTint: { value: 1 }, uDetail: { value: 1 }
  };
  m.userData.uniforms = U;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float aAO; attribute float aCrease; varying float vAO; varying float vCrease; varying vec3 vObj;\n#ifdef USE_INSTANCING_COLOR\n#endif`)
      .replace('#include <common>', '#include <common>\nvarying mat3 vO2V;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n vAO = aAO; vCrease = aCrease; vObj = position;
        #ifdef USE_INSTANCING
          vO2V = normalMatrix*mat3(instanceMatrix);
        #else
          vO2V = normalMatrix;
        #endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vAO; varying float vCrease; varying vec3 vObj; varying mat3 vO2V;\nuniform vec3 uL0Dir, uL1Dir, uL0Col, uL1Col; uniform float uSss, uButter, uMolten, uHullTint, uDetail;\n${POPCORN_GLSL}\nfloat gHull = 0.0;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec3 p = vObj;
          float foam = pcFoam(p + 3.0);
          vec3 white = vec3(0.98, 0.955, 0.90);
          vec3 cream = vec3(0.98, 0.83, 0.52);
          float yel = clamp(vCrease*1.2 + (1.0-vAO)*0.9 + snoise(p*3.0)*0.12, 0.0, 1.0);
          vec3 c = mix(white, cream, yel*0.75);
          c *= 0.93 + 0.07*foam;
          // hull fragments clinging near the base (patchy amber skin)
          vec3 hv = voronoi3(p*5.0 + 11.0);
          float baseZone = smoothstep(-0.18, -0.48, p.y);
          float patchy = step(0.45, hv.z) * smoothstep(0.02, 0.06, hv.y - hv.x);
          gHull = baseZone*patchy*uHullTint;
          vec3 hullC = mix(vec3(0.82, 0.38, 0.03), vec3(0.95, 0.62, 0.1), snoise(p*20.0)*0.5+0.5);
          float tip = smoothstep(-0.5, -0.56, p.y);
          hullC = mix(hullC, vec3(0.3, 0.17, 0.08), tip);
          c = mix(c, hullC, max(gHull, tip*uHullTint));
          // molten phase (fresh, glossy, translucent starch)
          c = mix(c, vec3(1.0, 0.92, 0.72), uMolten*0.6);
          diffuseColor.rgb = c * (0.55 + 0.45*vAO);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n roughnessFactor = mix(mix(0.62, 0.42, uButter), 0.22, max(gHull, uMolten*0.8));`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec3 p = vObj; float e = 0.006;
          #define PCH(q) (snoise((q)*11.0)*0.55 + snoise((q)*27.0)*0.22 + pcFoam((q)+3.0)*0.25)
          float h0 = PCH(p);
          vec3 g = vec3(PCH(p+vec3(e,0,0))-h0, PCH(p+vec3(0,e,0))-h0, PCH(p+vec3(0,0,e))-h0)/e;
          vec3 gv = vO2V*g;
          normal = normalize(normal - (gv - dot(gv,normal)*normal)*0.007*uDetail*(1.0-gHull*0.6));
        }`)
      .replace('#include <opaque_fragment>', `
        {
          vec3 V = normalize(-vViewPosition); vec3 N = normal;
          vec3 L0 = normalize((viewMatrix*vec4(uL0Dir,0.0)).xyz), L1 = normalize((viewMatrix*vec4(uL1Dir,0.0)).xyz);
          vec3 sss = uL0Col*pow(saturate(dot(V,-normalize(L0+N*0.6))),2.0) + uL1Col*pow(saturate(dot(V,-normalize(L1+N*0.6))),1.8)*1.8;
          vec3 tint = mix(vec3(1.0,0.86,0.62), vec3(1.0,0.55,0.12), gHull);
          outgoingLight += sss*tint*diffuseColor.rgb*0.35*uSss*(0.6+0.4*vAO);
          outgoingLight += diffuseColor.rgb*(uL0Col+uL1Col)*0.03*uSss;
        }
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'popcorn' + (opts.key || '');
  return m;
}
