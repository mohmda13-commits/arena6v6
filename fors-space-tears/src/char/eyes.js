// Procedural eyeballs: lathe geometry (sclera sphere + smooth corneal bulge) and a physically motivated shader:
// analytic refraction through the cornea onto a recessed iris disc, procedural dark-brown iris (fibres, collarette,
// crypts, limbal ring, dilating pupil), veined sclera, wet tear film as a mirror-sharp clearcoat over a rougher base.
import * as THREE from 'three';

export const EYE = { Rs: 0.0172, rl: 0.0060, apex: 0.01835, irisDepth: 0.00295, irisR: 0.00585 };
EYE.zl = Math.sqrt(EYE.Rs ** 2 - EYE.rl ** 2);
EYE.Rc = (EYE.rl ** 2 + (EYE.apex - EYE.zl) ** 2) / (2 * (EYE.apex - EYE.zl));
EYE.zc = EYE.apex - EYE.Rc; EYE.zi = EYE.apex - EYE.irisDepth;

function profileZ(rho) { // height of the eye surface above the equator plane at distance rho from the optical axis
  const zs = Math.sqrt(Math.max(EYE.Rs ** 2 - rho * rho, 0)), zc = EYE.zc + Math.sqrt(Math.max(EYE.Rc ** 2 - rho * rho, 0));
  const k = 0.00022, h = Math.max(k - Math.abs(zs - zc), 0) / k; return Math.max(zs, zc) + h * h * k * 0.25;
}
export function makeEyeGeometry(seg = 128) {
  const rings = []; const rJoin = 0.0088;
  for (let i = 0; i <= 56; i++) { const rho = rJoin * Math.pow(i / 56, 0.85); rings.push([rho, profileZ(rho)]); }
  const phi0 = Math.asin(rJoin / EYE.Rs);
  for (let i = 1; i <= 44; i++) { const phi = phi0 + (2.6 - phi0) * i / 44; rings.push([EYE.Rs * Math.sin(phi), EYE.Rs * Math.cos(phi)]); }
  const pos = [], nor = [], idx = [];
  for (let i = 0; i < rings.length; i++) {
    const a = rings[Math.max(i - 1, 0)], b = rings[Math.min(i + 1, rings.length - 1)];
    let nr = -(b[1] - a[1]), nz = b[0] - a[0]; const l = Math.hypot(nr, nz) || 1; nr /= l; nz /= l; if (i === 0) { nr = 0; nz = 1; }
    for (let j = 0; j <= seg; j++) { const t = j / seg * Math.PI * 2, c = Math.cos(t), s = Math.sin(t); pos.push(rings[i][0] * c, rings[i][0] * s, rings[i][1]); nor.push(nr * c, nr * s, nz); }
  }
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < seg; j++) { const a = i * (seg + 1) + j, b = a + seg + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx);
  return g;
}

const NOISE = /* glsl */`
float eh(vec3 p) { p = fract(p * vec3(443.897, 441.423, 437.195)); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }
float en(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(eh(i), eh(i + vec3(1,0,0)), f.x), mix(eh(i + vec3(0,1,0)), eh(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(eh(i + vec3(0,0,1)), eh(i + vec3(1,0,1)), f.x), mix(eh(i + vec3(0,1,1)), eh(i + vec3(1,1,1)), f.x), f.y), f.z); }
float efbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * en(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }
`;

export function makeEyeMaterial({ side = 1, seed = 1 } = {}) {
  const m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.015, ior: 1.376, specularIntensity: 0.6 });
  m.defines = { ...(m.defines || {}), FORS_SSR_WEIGHT: '0.0' };
  const U = m.userData.u = {
    uPupil: { value: 0.0019 }, uIrisR: { value: EYE.irisR }, uZi: { value: EYE.zi }, uRl: { value: EYE.rl }, uSide: { value: side }, uSeed: { value: seed },
    uIrisA: { value: new THREE.Color(0x2a140a) }, uIrisB: { value: new THREE.Color(0x6b3a17) }, uIrisC: { value: new THREE.Color(0x120a06) }, uRedness: { value: 0.0 }, uWet: { value: 0.0 },
  };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vEyeP; varying vec3 vEyeN; varying vec3 vEyeCam;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEyeP = position; vEyeN = normal; vEyeCam = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vEyeP; varying vec3 vEyeN; varying vec3 vEyeCam; uniform mat3 normalMatrix;
uniform float uPupil, uIrisR, uZi, uRl, uSide, uSeed, uRedness, uWet; uniform vec3 uIrisA, uIrisB, uIrisC;
${NOISE}
float gIrisMask; vec3 gIrisN; float gPupil;
vec3 irisColor(vec2 q, out float pupil) {
  float r = length(q) / uIrisR; float th = atan(q.y, q.x);
  float pr = uPupil / uIrisR;
  // irregular pupil edge + pupillary ruff
  float pe = pr * (1.0 + 0.035 * sin(th * 7.0 + uSeed) + 0.02 * sin(th * 17.0 + 2.0 * uSeed));
  pupil = 1.0 - smoothstep(pe - 0.012, pe + 0.018, r);
  float t = clamp((r - pe) / (1.0 - pe), 0.0, 1.0);                 // 0 at pupil edge, 1 at limbus
  vec3 pc = vec3(cos(th), sin(th), 0.0);
  // radial fibres: anisotropic noise, fine along theta, long along r
  float f1 = efbm(vec3(pc.xy * 22.0, t * 2.2 + uSeed));
  float f2 = efbm(vec3(pc.xy * 61.0, t * 4.0 + 3.0 + uSeed));
  float f3 = en(vec3(pc.xy * 140.0, t * 7.0 + uSeed * 2.0));
  float fib = f1 * 0.5 + f2 * 0.33 + f3 * 0.17;
  float collar = 0.36 + 0.05 * sin(th * 5.0 + uSeed) + 0.04 * en(vec3(pc.xy * 6.0, uSeed));
  float nearC = exp(-pow((t - collar) / 0.16, 2.0));                // lighter, warmer ring around the collarette
  vec3 col = mix(uIrisA, uIrisB, clamp(nearC * 0.85 + (fib - 0.45) * 1.3, 0.0, 1.0));
  // crypts: dark lozenges outside the collarette
  float cr = efbm(vec3(pc.xy * 9.0 + 4.0, t * 5.0 + uSeed)); float crypt = smoothstep(0.62, 0.74, cr) * smoothstep(collar, collar + 0.12, t) * (1.0 - smoothstep(0.75, 0.95, t));
  col = mix(col, uIrisC, crypt * 0.75);
  col *= 0.55 + 0.9 * fib;                                           // fibre contrast
  col = mix(col, uIrisC * 0.6, smoothstep(0.0, 0.07, pe + 0.07 - r) * 0.6);   // ruff
  col = mix(col, vec3(0.012, 0.014, 0.02), smoothstep(0.80, 1.0, t) * 0.88);  // limbal ring
  return col;
}
vec3 scleraColor(vec3 p, float limb) {
  vec3 d = normalize(p); float ang = acos(clamp(d.z, -1.0, 1.0));    // 0 on the axis
  vec3 base = vec3(0.80, 0.775, 0.745);
  base = mix(base, vec3(0.74, 0.70, 0.66), smoothstep(0.45, 1.1, ang));          // yellower / darker away from the iris
  // veins: thin branching ridges, denser to the sides
  vec3 w = d * 9.0 + 0.9 * vec3(efbm(d * 6.0 + uSeed), efbm(d * 6.0 + 11.0 + uSeed), efbm(d * 6.0 + 23.0));
  float v1 = abs(efbm(w + uSeed * 3.0) - 0.5); float v2 = abs(efbm(w * 2.3 + 5.0) - 0.5);
  float veins = (1.0 - smoothstep(0.0, 0.016, v1)) * 0.6 + (1.0 - smoothstep(0.0, 0.010, v2)) * 0.35;
  float dens = smoothstep(0.42, 0.95, ang) * (0.55 + 0.6 * efbm(d * 3.0 + 2.0)) * (1.0 + 2.2 * uRedness);
  base = mix(base, vec3(0.52, 0.12, 0.10), clamp(veins * dens, 0.0, 0.8));
  // pink conjunctiva towards the nose side and the lids
  float nasal = smoothstep(0.35, 1.0, d.x * -uSide) ; base = mix(base, vec3(0.74, 0.50, 0.46), nasal * 0.35 + uRedness * 0.22 * smoothstep(0.4, 1.0, ang));
  return mix(base, vec3(0.30, 0.31, 0.34), limb * 0.55);
}
`).replace('#include <map_fragment>', `#include <map_fragment>
{
  vec3 eP = vEyeP; vec3 eN = normalize(vEyeN); vec3 eV = normalize(eP - vEyeCam);
  float rho = length(eP.xy); float front = step(0.0, eP.z);
  float corneaZone = front * (1.0 - smoothstep(uRl - 0.0002, uRl + 0.0007, rho));
  vec3 col = scleraColor(eP, 0.0); gIrisMask = 0.0; gPupil = 0.0; gIrisN = eN;
  if (corneaZone > 0.0) {
    vec3 rd = refract(eV, eN, 1.0 / 1.376); if (dot(rd, rd) < 0.5) rd = eV;
    float tt = (uZi - eP.z) / min(rd.z, -1e-4); vec2 q = eP.xy + rd.xy * tt;
    float r = length(q) / uIrisR; float pup;
    vec3 ic = irisColor(q, pup);
    float inIris = 1.0 - smoothstep(0.985, 1.05, r);
    vec3 behind = mix(scleraColor(vec3(q, uZi), 1.0), ic, inIris);
    behind = mix(behind, vec3(0.0), pup * inIris);
    col = mix(col, behind, corneaZone); gIrisMask = corneaZone * inIris; gPupil = pup * gIrisMask;
    gIrisN = normalize(vec3(-q / uIrisR * 0.55, 1.0));
  }
  float limbShade = front * exp(-pow((rho - uRl) / 0.0011, 2.0));     // soft dark limbus seen from outside
  col *= 1.0 - 0.28 * limbShade * (1.0 - gIrisMask);
  diffuseColor.rgb = col;
}
`).replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = mix(0.24, 0.42, gIrisMask);
`).replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
normal = normalize(mix(normal, normalize(normalMatrix * gIrisN), gIrisMask * 0.9));
`).replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
reflectedLight.directSpecular *= 1.0 - 0.85 * gIrisMask; reflectedLight.indirectSpecular *= 1.0 - 0.85 * gIrisMask;   // the iris itself is matte, the film on top is the mirror
`);
  };
  m.customProgramCacheKey = () => 'fors-eye';
  return m;
}

// Two eyeballs driven by a Head (matrices come from head.eyeMatL / eyeMatR).
export function makeEyes(head) {
  const geo = makeEyeGeometry();
  const L = new THREE.Mesh(geo, makeEyeMaterial({ side: 1, seed: 1.7 })), R = new THREE.Mesh(geo, makeEyeMaterial({ side: -1, seed: 4.3 }));
  for (const m of [L, R]) { m.matrixAutoUpdate = false; m.castShadow = false; m.receiveShadow = true; m.frustumCulled = false; }
  const scale = new THREE.Matrix4();
  const update = () => {
    const sL = head.meta.eyeL.radius / EYE.Rs, sR = head.meta.eyeR.radius / EYE.Rs;
    L.matrix.copy(head.eyeMatL).multiply(scale.makeScale(sL, sL, sL)); R.matrix.copy(head.eyeMatR).multiply(scale.makeScale(sR, sR, sR));
  };
  const setPupil = (r) => { L.material.userData.u.uPupil.value = r; R.material.userData.u.uPupil.value = r; };
  const setRedness = (v) => { L.material.userData.u.uRedness.value = v; R.material.userData.u.uRedness.value = v; };
  return { L, R, update, setPupil, setRedness };
}
