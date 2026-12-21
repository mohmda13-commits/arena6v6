// Microscopic shot — "…بسبب التوتر السطحي".
// A cut-away slice through a tear resting on the eye: thousands of real 3D water molecules, their hydrogen-bond
// network, the taut surface layer (net inward pull = surface tension) and the adhesion layer holding on to the eye.
//
//   const micro = await createMicroScene({ renderer });
//   micro.update(u);            // u = local time in seconds, 0 … 1.8 (pure function of u, random access)
//   renderer.render(micro.scene, micro.camera);   // layer 0 = opaque, layer 1 = additive membrane glow
//
// Scene units are arbitrary (1 unit ≈ 0.33 nm; O–O spacing 0.86). Everything is closed-form in u.
import * as THREE from 'three';
import { installGBuffer } from '../core/gbuffer.js';
import { mulberry32, clamp, lerp, smoothstep, easeInOutSine, easeOutBack, fbm1 } from '../core/util.js';

// ───────────────────────────────────────────────────────────── layout constants
const R_E = 60, C_E = [0, -R_E, 0];            // eye surface: big sphere, top at y = 0
const R_D = 12, C_D = [0, -3, 0];              // tear drop: sphere, apex at y = 9
const Z_CUT = 3.0;                             // cut-away plane (we look at the slice z <= Z_CUT)
const SP = 0.86;                               // molecule spacing
const RO = 0.215, RH = 0.148, D_OH = 0.205, K_SMIN = 0.075;   // molecule shape
const HALF = (104.5 / 2) * Math.PI / 180;
const H1 = [Math.sin(HALF) * D_OH, Math.cos(HALF) * D_OH, 0], H2 = [-Math.sin(HALF) * D_OH, Math.cos(HALF) * D_OH, 0];
const DURATION = 1.8;

const KEY_DIR = new THREE.Vector3(-0.52, 0.78, 0.42).normalize();
const RIM_DIR = new THREE.Vector3(0.46, 0.38, -0.80).normalize();

// linear-space palette
const COL = {
  forsLightBlue: [0.050, 0.361, 0.922], forsBlue: [0.0024, 0.133, 0.539], forsLightRed: [1.0, 0.102, 0.114], forsRed: [0.679, 0.0097, 0.0232],
};

const FRAG_HEAD = /* glsl */`
layout(location = 0) out highp vec4 pc_fragColor;
#define gl_FragColor pc_fragColor
#include <fors_gbuffer_pars>
uniform float uFogNear; uniform float uFogK; uniform float uSurfGlow; uniform float uTime;
uniform vec3 uKeyDir; uniform vec3 uRimDir;
vec3 liquidHaze(float y) { return mix(vec3(0.010, 0.066, 0.094), vec3(0.030, 0.235, 0.330), smoothstep(-1.0, 9.6, y)); }
float fogAmount(vec3 wp) { float d = distance(wp, cameraPosition); return 1.0 - exp(-uFogK * max(0.0, d - uFogNear)); }
vec3 applyFog(vec3 c, vec3 wp) { return mix(c, liquidHaze(wp.y), fogAmount(wp)); }
`;
const FRAG_TAIL = /* glsl */`
#include <tonemapping_fragment>
#include <colorspace_fragment>
`;

function sharedUniforms() {
  return {
    uFogNear: { value: 14 }, uFogK: { value: 0.3 }, uSurfGlow: { value: 0 }, uTime: { value: 0 },
    uKeyDir: { value: KEY_DIR }, uRimDir: { value: RIM_DIR },
  };
}

// ───────────────────────────────────────────────────────────── molecule mesh (smooth-union SDF, star-convex wrt O)
function smin(a, b, k) { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; }
function sdParts(x, y, z) {
  const dO = Math.hypot(x, y, z) - RO;
  const d1 = Math.hypot(x - H1[0], y - H1[1], z - H1[2]) - RH;
  const d2 = Math.hypot(x - H2[0], y - H2[1], z - H2[2]) - RH;
  return [dO, d1, d2];
}
function sdMol(x, y, z) { const [a, b, c] = sdParts(x, y, z); return smin(smin(a, b, K_SMIN), c, K_SMIN); }

function buildMoleculeGeometry(detail) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const pos = g.attributes.position, n = pos.count;
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), part = new Float32Array(n), ao = new Float32Array(n);
  const e = 0.004;
  for (let i = 0; i < n; i++) {
    let dx = pos.getX(i), dy = pos.getY(i), dz = pos.getZ(i); const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
    let lo = 0.02, hi = 0.62;
    for (let it = 0; it < 26; it++) { const mid = 0.5 * (lo + hi); if (sdMol(dx * mid, dy * mid, dz * mid) < 0) lo = mid; else hi = mid; }
    const t = 0.5 * (lo + hi), x = dx * t, y = dy * t, z = dz * t;
    let nx = sdMol(x + e, y, z) - sdMol(x - e, y, z), ny = sdMol(x, y + e, z) - sdMol(x, y - e, z), nz = sdMol(x, y, z + e) - sdMol(x, y, z - e);
    const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
    P[i * 3] = x; P[i * 3 + 1] = y; P[i * 3 + 2] = z; N[i * 3] = nx; N[i * 3 + 1] = ny; N[i * 3 + 2] = nz;
    const [dO, d1, d2] = sdParts(x, y, z); const dH = Math.min(d1, d2);
    part[i] = clamp(0.5 + (dO - dH) / (2 * 0.045));                 // 0 = oxygen surface, 1 = hydrogen surface
    ao[i] = 1 - 0.5 * Math.exp(-Math.abs(dO - dH) / 0.03) - 0.18 * Math.exp(-Math.abs(d1 - d2) / 0.05) * part[i];
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(P, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  out.setAttribute('aPart', new THREE.BufferAttribute(part, 1));
  out.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
  out.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  g.dispose();
  return out;
}

function moleculeMaterial(uniforms) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms,
    vertexShader: /* glsl */`
      attribute float aPart; attribute float aAO; attribute vec4 aInst;   // aInst: surf, dim, adh, seed
      varying vec3 vWPos; varying vec3 vWN; varying vec3 vVN; varying float vPart; varying float vAO; varying vec4 vInst;
      void main() {
        mat4 m = modelMatrix * instanceMatrix;
        vec4 wp = m * vec4(position, 1.0);
        vWPos = wp.xyz; vWN = normalize(mat3(m) * normal); vVN = normalize(mat3(viewMatrix) * vWN);
        vPart = aPart; vAO = aAO; vInst = aInst;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: FRAG_HEAD + /* glsl */`
      varying vec3 vWPos; varying vec3 vWN; varying vec3 vVN; varying float vPart; varying float vAO; varying vec4 vInst;
      void main() {
        vec3 N = normalize(vWN); vec3 V = normalize(cameraPosition - vWPos);
        float ndv = clamp(dot(N, V), 0.0, 1.0);
        float surf = vInst.x * uSurfGlow, dim = vInst.y, adh = vInst.z;
        float hW = smoothstep(0.30, 0.70, vPart);
        vec3 colO = vec3(0.60, 0.028, 0.040), colH = vec3(0.90, 0.93, 1.0);
        // surface layer: the whole molecule shifts towards FORS light blue
        colO = mix(colO, vec3(0.020, 0.200, 0.780), surf * 0.92);
        colH = mix(colH, vec3(0.42, 0.74, 1.0), surf * 0.85);
        // adhesion layer: a warm blush on the oxygens touching the eye
        colO = mix(colO, vec3(0.95, 0.16, 0.12), adh * 0.35 * (1.0 - surf));
        vec3 base = mix(colO, colH, hW);
        // key light with wrap (soft, waxy) + cheap subsurface bleed
        float w = 0.45;
        float kd = clamp((dot(N, uKeyDir) + w) / (1.0 + w), 0.0, 1.0); kd = kd * kd * (3.0 - 2.0 * kd);
        vec3 sssCol = mix(vec3(1.0, 0.22, 0.10), vec3(0.75, 0.90, 1.0), hW); sssCol = mix(sssCol, vec3(0.25, 0.62, 1.0), surf);
        float bleed = pow(clamp(dot(N, -uKeyDir) * 0.5 + 0.5, 0.0, 1.0), 2.0) * 0.22 + pow(1.0 - ndv, 2.0) * 0.20;
        vec3 Hk = normalize(uKeyDir + V); float ndh = max(dot(N, Hk), 0.0);
        float spec = pow(ndh, 110.0) * 1.9 + pow(ndh, 18.0) * 0.16;
        float fres = pow(1.0 - ndv, 3.0);
        float rimL = clamp(dot(N, uRimDir) * 0.6 + 0.4, 0.0, 1.0);
        vec3 R = reflect(-V, N);
        vec3 env = mix(vec3(0.010, 0.070, 0.10), vec3(0.10, 0.52, 0.70), smoothstep(-0.5, 0.9, R.y)) + vec3(0.9, 0.95, 1.0) * pow(max(dot(R, uKeyDir), 0.0), 9.0) * 0.7;
        vec3 amb = mix(vec3(0.020, 0.085, 0.115), vec3(0.060, 0.230, 0.300), N.y * 0.5 + 0.5);
        vec3 c = base * (vec3(1.0, 0.965, 0.90) * 2.15 * kd + amb * 1.5) * vAO;
        c += base * sssCol * bleed * 1.5 * vAO;
        c += vec3(1.0, 0.98, 0.94) * spec * (0.55 + 0.45 * vAO);
        c += env * (0.045 + 0.55 * fres) * vAO;
        c += vec3(0.42, 0.86, 1.0) * fres * rimL * 1.35;
        // surface-tension highlight: light-blue inner glow, strongest on the rim
        c += vec3(0.030, 0.30, 0.95) * surf * (0.22 + 1.25 * fres + 0.25 * kd);
        // foreground framing molecules stay dark and soft (the film pipeline defocuses them)
        c = mix(c, c * 0.34 + liquidHaze(vWPos.y) * 0.20, dim);
        c = applyFog(c, vWPos);
        gl_FragColor = vec4(c, 1.0);
        forsGBuffer(vVN, 0.38, 0.0, 0.0);
        ${FRAG_TAIL}
      }`,
  });
}

// ───────────────────────────────────────────────────────────── bonds (instanced unit cylinders along +Y)
function bondMaterial(uniforms) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms, side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      attribute vec4 aBond;   // rgb-less: x = kind (0 H-bond, 1 adhesion), y = phase, z = surf factor, w = dashes
      varying vec3 vWPos; varying vec3 vVN; varying vec2 vUv; varying vec4 vBond;
      void main() {
        mat4 m = modelMatrix * instanceMatrix;
        vec4 wp = m * vec4(position, 1.0);
        vWPos = wp.xyz; vVN = normalize(mat3(viewMatrix) * normalize(mat3(m) * vec3(normal.x, 0.0, normal.z)));
        vUv = uv; vBond = aBond;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: FRAG_HEAD + /* glsl */`
      varying vec3 vWPos; varying vec3 vVN; varying vec2 vUv; varying vec4 vBond;
      void main() {
        float kind = vBond.x;
        float dash = fract(vUv.y * vBond.w + 0.25);
        if (dash > 0.60) discard;
        float pulse = 0.78 + 0.22 * sin(uTime * 9.0 + vBond.y * 6.2831);
        float surf = vBond.z * uSurfGlow;
        vec3 hb = mix(vec3(0.50, 0.90, 1.0) * 1.25, vec3(0.16, 0.52, 1.0) * 2.6, surf);
        vec3 ad = vec3(1.0, 0.115, 0.125) * 2.7;
        vec3 c = mix(hb, ad, kind) * pulse;
        // soft round profile so the thin tube does not look flat
        float nz = clamp(normalize(vVN).z, 0.0, 1.0); c *= 0.55 + 0.45 * nz;
        float f = fogAmount(vWPos);
        c = mix(c, liquidHaze(vWPos.y), min(1.0, f * 1.15));
        gl_FragColor = vec4(c, 1.0);
        forsGBuffer(vVN, 0.6, 0.0, 0.0);
        ${FRAG_TAIL}
      }`,
  });
}

// ───────────────────────────────────────────────────────────── arrows (lathe)
function buildArrowGeometry() {
  // tail at y = 0, tip at y = 1 (unit length; scaled per instance)
  const pts = [];
  const add = (r, y) => pts.push(new THREE.Vector2(r, y));
  add(0.0, 0.0); add(0.022, 0.004); add(0.034, 0.02);
  for (let i = 0; i <= 6; i++) { const t = i / 6; add(lerp(0.034, 0.052, t), lerp(0.02, 0.60, t)); }
  add(0.060, 0.615); add(0.120, 0.628); add(0.146, 0.640); add(0.150, 0.660);
  for (let i = 1; i <= 10; i++) { const t = i / 10; add(0.150 * (1 - t) * (1 - 0.18 * Math.sin(Math.PI * t)), lerp(0.66, 0.985, t)); }
  add(0.008, 0.996); add(0.0, 1.0);
  const g = new THREE.LatheGeometry(pts, 36);
  g.computeVertexNormals();
  return g;
}
function arrowMaterial(uniforms) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms,
    vertexShader: /* glsl */`
      attribute vec4 aArrow;   // x = kind (0 surface/inward FORS blue, 1 balanced/neutral), y = glow, zw unused
      varying vec3 vWPos; varying vec3 vWN; varying vec3 vVN; varying vec4 vArrow; varying float vY;
      void main() {
        mat4 m = modelMatrix * instanceMatrix;
        vec4 wp = m * vec4(position, 1.0);
        vWPos = wp.xyz; vWN = normalize(mat3(m) * normal); vVN = normalize(mat3(viewMatrix) * vWN); vArrow = aArrow; vY = position.y;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: FRAG_HEAD + /* glsl */`
      varying vec3 vWPos; varying vec3 vWN; varying vec3 vVN; varying vec4 vArrow; varying float vY;
      void main() {
        vec3 N = normalize(vWN); vec3 V = normalize(cameraPosition - vWPos); float ndv = clamp(dot(N, V), 0.0, 1.0);
        vec3 base = mix(vec3(0.004, 0.155, 0.640), vec3(0.62, 0.74, 0.80), vArrow.x);
        vec3 glowC = mix(vec3(0.050, 0.361, 0.922), vec3(0.55, 0.85, 1.0), vArrow.x);
        float kd = clamp(dot(N, uKeyDir) * 0.6 + 0.4, 0.0, 1.0);
        vec3 Hk = normalize(uKeyDir + V); float spec = pow(max(dot(N, Hk), 0.0), 70.0) * 1.6;
        float fres = pow(1.0 - ndv, 2.6);
        vec3 c = base * (2.0 * kd + 0.35) + vec3(1.0) * spec;
        c += glowC * (0.55 + 1.9 * fres) * vArrow.y * (0.75 + 0.25 * smoothstep(0.55, 1.0, vY));
        c = applyFog(c, vWPos);
        gl_FragColor = vec4(c, 1.0);
        forsGBuffer(vVN, 0.3, 0.0, 0.0);
        ${FRAG_TAIL}
      }`,
  });
}

// ───────────────────────────────────────────────────────────── eye surface (wall)
function wallMaterial(uniforms) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms,
    vertexShader: /* glsl */`
      varying vec3 vWPos; varying vec3 vWN;
      void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vWPos = wp.xyz; vWN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: FRAG_HEAD + /* glsl */`
      varying vec3 vWPos; varying vec3 vWN;
      vec2 hash2(vec2 p) { p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3))); return fract(sin(p) * 43758.5453); }
      float hash1(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash1(i), hash1(i + vec2(1, 0)), f.x), mix(hash1(i + vec2(0, 1)), hash1(i + vec2(1, 1)), f.x), f.y); }
      // voronoi: returns (F1, F2 - F1, cell id)
      vec3 voro(vec2 p) {
        vec2 n = floor(p), f = fract(p); float d1 = 9.0, d2 = 9.0, id = 0.0;
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
          vec2 g = vec2(float(i), float(j)); vec2 o = hash2(n + g) * 0.78 + 0.11; float d = length(g + o - f);
          if (d < d1) { d2 = d1; d1 = d; id = hash1(n + g + 3.7); } else if (d < d2) d2 = d;
        }
        return vec3(d1, d2 - d1, id);
      }
      float cellHeight(vec2 p) { vec3 v = voro(p); return smoothstep(0.0, 0.34, v.y) * (0.72 + 0.28 * (1.0 - smoothstep(0.0, 0.75, v.x))); }
      void main() {
        vec2 q = vWPos.xz * 0.74;                                   // epithelial cells ~1.35 units
        vec3 v = voro(q);
        float h = cellHeight(q); float e = 0.035;
        float hx = cellHeight(q + vec2(e, 0.0)) - cellHeight(q - vec2(e, 0.0));
        float hz = cellHeight(q + vec2(0.0, e)) - cellHeight(q - vec2(0.0, e));
        vec3 N0 = normalize(vWN);
        vec3 N = normalize(N0 - vec3(hx, 0.0, hz) * (0.5 / e) * 0.085);
        vec3 V = normalize(cameraPosition - vWPos); float ndv = clamp(dot(N, V), 0.0, 1.0);
        // iris fibres seen through the wet epithelium: radial streaks around a far-away pupil
        vec2 pc = vWPos.xz - vec2(-26.0, -64.0); float ang = atan(pc.y, pc.x), rad = length(pc);
        float fib = vnoise(vec2(ang * 210.0, rad * 0.09)) * 0.6 + vnoise(vec2(ang * 520.0, rad * 0.22)) * 0.4;
        vec3 fibCol = mix(vec3(0.115, 0.036, 0.012), vec3(0.62, 0.285, 0.070), smoothstep(0.30, 0.78, fib));
        vec3 cellCol = mix(vec3(0.58, 0.255, 0.215), vec3(0.74, 0.40, 0.33), v.z);
        vec3 base = mix(fibCol, cellCol, 0.50 + 0.14 * v.z);
        base *= mix(0.40, 1.0, h);                                  // darker crevices between cells
        base += vec3(0.30, 0.055, 0.035) * (1.0 - h) * 0.25;        // warm subsurface in the crevices
        // nucleus hint
        base *= 1.0 - 0.16 * (1.0 - smoothstep(0.05, 0.17, v.x));
        float kd = clamp(dot(N, uKeyDir) * 0.62 + 0.38, 0.0, 1.0);
        vec3 Hk = normalize(uKeyDir + V); float ndh = max(dot(N, Hk), 0.0);
        float spec = pow(ndh, 180.0) * 2.6 + pow(ndh, 22.0) * 0.20;
        float fres = pow(1.0 - ndv, 4.0);
        // thin-film iridescence of the tear's lipid layer (subtle)
        vec3 irid = 0.5 + 0.5 * cos(6.2831 * (vec3(0.0, 0.33, 0.67) + (1.0 - ndv) * 1.55 + v.z * 0.35 + h * 0.2));
        vec3 R = reflect(-V, N);
        vec3 env = mix(vec3(0.020, 0.110, 0.150), vec3(0.060, 0.330, 0.450), smoothstep(-0.1, 0.8, R.y));
        vec3 c = base * (vec3(1.0, 0.95, 0.88) * 1.85 * kd + vec3(0.070, 0.165, 0.205) * 1.25);
        c += vec3(1.0, 0.97, 0.92) * spec * (0.35 + 0.65 * h);
        c += env * (0.05 + 0.62 * fres);
        c += irid * (0.016 + 0.15 * fres) * (0.6 + 0.4 * h);
        c += vec3(0.33, 0.055, 0.030) * 0.07;                       // faint living-tissue glow
        // soft contact shadow under the molecule slab + distance haze
        float d = distance(vWPos, cameraPosition);
        float f = 1.0 - exp(-0.050 * max(0.0, d - uFogNear * 0.60));
        c = mix(c, liquidHaze(1.0) * 0.85, clamp(f, 0.0, 0.93));
        gl_FragColor = vec4(c, 1.0);
        forsGBuffer(mat3(viewMatrix) * N, 0.22, 0.0, 0.35);
        ${FRAG_TAIL}
      }`,
  });
}

// ───────────────────────────────────────────────────────────── small helpers
function bump(dx, dy, dz, u) {   // smooth "membrane not yet taut" ripple on the unit direction from the drop centre
  const t = u * 1.25;
  return 0.42 * Math.sin(dx * 13.0 + dz * 4.5 + 1.3 + t) + 0.31 * Math.sin(dx * 7.3 - dz * 11.0 + 4.1 - 0.8 * t)
       + 0.27 * Math.sin(dx * 21.0 + dz * 16.0 + 0.4 + 1.6 * t) + 0.22 * Math.sin(dz * 26.0 - dx * 5.0 + 2.2 + 0.5 * t);
}
function bumpScale(u) { const s = Math.max(0, u - 0.30); return Math.exp(-3.3 * s) * Math.cos(6.4 * s); }
const BUMP_AMP = 0.36;

export async function createMicroScene({ renderer } = {}) {
  installGBuffer();
  const rng = mulberry32(77031);
  const scene = new THREE.Scene();
  const background = new THREE.Color(0x0a2633);
  scene.background = background;
  const camera = new THREE.PerspectiveCamera(48, 9 / 16, 0.4, 700);
  const U = sharedUniforms();

  // ── backdrop: the void above the tear and the hazy bulk of the liquid
  const voidMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: U, side: THREE.BackSide, depthWrite: false,
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0); }`,
    fragmentShader: FRAG_HEAD + /* glsl */`
      varying vec3 vDir;
      void main(){ vec3 d = normalize(vDir);
        vec3 c = mix(vec3(0.012, 0.066, 0.092), vec3(0.0045, 0.024, 0.040), smoothstep(-0.05, 0.55, d.y));
        c += vec3(0.020, 0.115, 0.150) * pow(max(dot(d, normalize(vec3(-0.55, 0.45, -0.70))), 0.0), 5.0);
        c += vec3(0.010, 0.050, 0.070) * pow(max(dot(d, normalize(vec3(0.6, 0.25, -0.75))), 0.0), 9.0);
        gl_FragColor = vec4(c, 1.0); forsGBuffer(vec3(0.0, 0.0, 1.0), 1.0, 0.0, 0.0);
        ${FRAG_TAIL} }`,
  });
  const voidMesh = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 20), voidMat); voidMesh.frustumCulled = false; voidMesh.renderOrder = -10; scene.add(voidMesh);

  const bulkMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: U, side: THREE.BackSide,
    vertexShader: `varying vec3 vWPos; void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vWPos = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: FRAG_HEAD + /* glsl */`
      varying vec3 vWPos;
      void main(){ vec3 c = liquidHaze(vWPos.y);
        vec3 d = normalize(vWPos - cameraPosition);
        c *= 0.92 + 0.30 * pow(max(dot(d, normalize(vec3(-0.45, 0.35, -0.82))), 0.0), 3.0);
        gl_FragColor = vec4(c, 1.0); forsGBuffer(vec3(0.0, 0.0, 1.0), 1.0, 0.0, 0.0);
        ${FRAG_TAIL} }`,
  });
  const bulk = new THREE.Mesh(new THREE.SphereGeometry(R_D - 0.03, 96, 64), bulkMat); bulk.position.set(...C_D); bulk.renderOrder = -5; scene.add(bulk);

  // ── eye surface
  {
    const nx = 170, nz = 170, x0 = -19, x1 = 19, z0 = -11, z1 = 27;
    const pos = new Float32Array((nx + 1) * (nz + 1) * 3), nor = new Float32Array((nx + 1) * (nz + 1) * 3), idx = [];
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const x = lerp(x0, x1, i / nx), z = lerp(z0, z1, j / nz), y = -R_E + Math.sqrt(R_E * R_E - x * x - z * z), k = (j * (nx + 1) + i) * 3;
      pos[k] = x; pos[k + 1] = y; pos[k + 2] = z; nor[k] = x / R_E; nor[k + 1] = (y + R_E) / R_E; nor[k + 2] = z / R_E;
    }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setIndex(idx);
    const wall = new THREE.Mesh(g, wallMaterial(U)); wall.frustumCulled = false; scene.add(wall);
  }

  // ───────────────────────────────────────────────────────── molecule placement
  const mols = [];   // { p:[x,y,z], kind: 0 bulk | 1 surface shell | 2 wall layer | 3 foreground }
  const inDropR = (x, y, z) => Math.hypot(x - C_D[0], y - C_D[1], z - C_D[2]);
  const wallH = (x, y, z) => Math.hypot(x - C_E[0], y - C_E[1], z - C_E[2]) - R_E;
  const X_LIM = 9.6, Z_BACK = -6.2;
  const RS = R_D - 0.37;
  // surface shell (Fibonacci lattice on the drop sphere, jittered)
  {
    const n = Math.round(4 * Math.PI * RS * RS / (0.93 * SP * SP)), ga = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < n; i++) {
      const cy = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - cy * cy), a = i * ga;
      let dx = Math.cos(a) * r + (rng() - 0.5) * 0.022, dy = cy + (rng() - 0.5) * 0.022, dz = Math.sin(a) * r + (rng() - 0.5) * 0.022;
      const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
      const x = C_D[0] + dx * RS, y = C_D[1] + dy * RS, z = C_D[2] + dz * RS;
      if (z > Z_CUT || z < Z_BACK || Math.abs(x) > X_LIM || wallH(x, y, z) < 0.95) continue;
      mols.push({ p: [x, y, z], kind: 1 });
    }
  }
  // adhesion layer on the eye surface (jittered hex grid)
  {
    const hw = 0.37, dzr = SP * 0.866;
    let row = 0;
    for (let z = Z_CUT - 0.02; z > Z_BACK; z -= dzr, row++) for (let x = -X_LIM + (row % 2) * SP * 0.5; x < X_LIM; x += SP) {
      const xx = x + (rng() - 0.5) * 0.16, zz = Math.min(Z_CUT, z + (rng() - 0.5) * 0.16);
      const y = -R_E + Math.sqrt((R_E + hw) * (R_E + hw) - xx * xx - zz * zz);
      if (inDropR(xx, y, zz) > RS - 0.55) continue;
      mols.push({ p: [xx, y, zz], kind: 2 });
    }
  }
  const nFixed = mols.length;
  // bulk (jittered close packing, then relaxed)
  {
    const a = SP, rowH = a * 0.866, layH = a * 0.8165;
    let lay = 0;
    for (let y = 0.2; y < 9.4; y += layH, lay++) {
      let row = 0;
      for (let z = Z_CUT - 0.05; z > Z_BACK; z -= rowH, row++) for (let x = -X_LIM + ((row + lay) % 2) * a * 0.5; x < X_LIM; x += a) {
        const px = x + (rng() - 0.5) * 0.34 * a, py = y + (rng() - 0.5) * 0.34 * a + (lay % 3) * 0.05, pz = Math.min(Z_CUT - 0.02, z + (rng() - 0.5) * 0.34 * a - (lay % 2) * rowH * 0.33);
        if (inDropR(px, py, pz) > RS - 0.66 * SP) continue;
        if (wallH(px, py, pz) < 0.37 + 0.66 * SP) continue;
        mols.push({ p: [px, py, pz], kind: 0 });
      }
    }
  }
  // relax bulk points apart (fixed shells stay)
  {
    const cell = SP, minD = 0.80 * SP;
    for (let it = 0; it < 7; it++) {
      const grid = new Map(); const key = (a, b, c) => a * 73856093 ^ b * 19349663 ^ c * 83492791;
      mols.forEach((m, i) => { const k = key(Math.floor(m.p[0] / cell), Math.floor(m.p[1] / cell), Math.floor(m.p[2] / cell)); (grid.get(k) || grid.set(k, []).get(k)).push(i); });
      for (let i = nFixed; i < mols.length; i++) {
        const p = mols[i].p, cx = Math.floor(p[0] / cell), cy = Math.floor(p[1] / cell), cz = Math.floor(p[2] / cell);
        let fx = 0, fy = 0, fz = 0;
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
          const arr = grid.get(key(cx + a, cy + b, cz + c)); if (!arr) continue;
          for (const j of arr) { if (j === i) continue; const q = mols[j].p; const dx = p[0] - q[0], dy = p[1] - q[1], dz = p[2] - q[2]; const d = Math.hypot(dx, dy, dz);
            if (d < minD && d > 1e-5) { const s = (minD - d) / d * (j < nFixed ? 0.9 : 0.5); fx += dx * s; fy += dy * s; fz += dz * s; } }
        }
        p[0] += fx; p[1] += fy; p[2] = Math.min(Z_CUT - 0.02, p[2] + fz);
        const r = inDropR(p[0], p[1], p[2]), lim = RS - 0.66 * SP; if (r > lim) { const s = lim / r; p[0] = C_D[0] + (p[0] - C_D[0]) * s; p[1] = C_D[1] + (p[1] - C_D[1]) * s; p[2] = C_D[2] + (p[2] - C_D[2]) * s; }
        const wh = wallH(p[0], p[1], p[2]), wl = 0.37 + 0.66 * SP; if (wh < wl) p[1] += (wl - wh);
      }
    }
  }
  const nSlice = mols.length;
  // sparse foreground molecules framing the shot (heavily defocused by the film camera)
  {
    const fg = [[-3.9, 7.6, 9.6], [3.3, 1.2, 10.4], [-2.6, 1.7, 12.0], [3.7, 6.9, 8.2], [-4.4, 4.3, 7.4], [4.6, 3.9, 7.0], [2.1, 8.6, 11.2], [-1.6, 8.9, 8.6],
      [1.2, 0.9, 13.2], [-3.3, 0.8, 9.0], [4.9, 8.4, 6.0], [-5.2, 6.2, 6.2], [0.4, 9.6, 12.6], [5.3, 1.6, 6.6]];
    for (const p of fg) mols.push({ p: [p[0] + (rng() - 0.5) * 0.5, p[1] + (rng() - 0.5) * 0.5, p[2] + (rng() - 0.5) * 0.6], kind: 3 });
  }
  const NM = mols.length;

  // per-molecule static data
  const rest = new Float32Array(NM * 3), dirD = new Float32Array(NM * 3), surfW = new Float32Array(NM), bumpW = new Float32Array(NM), adhW = new Float32Array(NM);
  const seedA = new Float32Array(NM * 8), qRest = new Float32Array(NM * 4), wobAxis = new Float32Array(NM * 3), scl = new Float32Array(NM);
  for (let i = 0; i < NM; i++) {
    const p = mols[i].p; rest.set(p, i * 3);
    const r = inDropR(p[0], p[1], p[2]); dirD[i * 3] = (p[0] - C_D[0]) / r; dirD[i * 3 + 1] = (p[1] - C_D[1]) / r; dirD[i * 3 + 2] = (p[2] - C_D[2]) / r;
    const sd = R_D - r, wd = wallH(p[0], p[1], p[2]);
    surfW[i] = mols[i].kind === 3 ? 0 : 1 - smoothstep(0.52, 1.12, sd);
    bumpW[i] = mols[i].kind === 3 ? 0 : 1 - smoothstep(0.0, 3.0, sd);
    adhW[i] = mols[i].kind === 3 ? 0 : 1 - smoothstep(0.5, 1.1, wd);
    for (let k = 0; k < 8; k++) seedA[i * 8 + k] = rng();
    let ax = rng() * 2 - 1, ay = rng() * 2 - 1, az = rng() * 2 - 1; const al = Math.hypot(ax, ay, az) || 1; wobAxis[i * 3] = ax / al; wobAxis[i * 3 + 1] = ay / al; wobAxis[i * 3 + 2] = az / al;
    scl[i] = 0.95 + rng() * 0.1;
  }

  // ───────────────────────────────────────────────────────── hydrogen-bond network (each molecule donates its 2 H)
  const cellN = SP * 1.32; const gridN = new Map(); const keyN = (a, b, c) => a * 73856093 ^ b * 19349663 ^ c * 83492791;
  for (let i = 0; i < nSlice; i++) { const k = keyN(Math.floor(rest[i * 3] / cellN), Math.floor(rest[i * 3 + 1] / cellN), Math.floor(rest[i * 3 + 2] / cellN)); (gridN.get(k) || gridN.set(k, []).get(k)).push(i); }
  const neigh = (i) => { const out = []; const px = rest[i * 3], py = rest[i * 3 + 1], pz = rest[i * 3 + 2]; const cx = Math.floor(px / cellN), cy = Math.floor(py / cellN), cz = Math.floor(pz / cellN);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) { const arr = gridN.get(keyN(cx + a, cy + b, cz + c)); if (!arr) continue;
      for (const j of arr) { if (j === i) continue; const dx = rest[j * 3] - px, dy = rest[j * 3 + 1] - py, dz = rest[j * 3 + 2] - pz; const d = Math.hypot(dx, dy, dz); if (d < cellN) out.push({ j, d, u: [dx / d, dy / d, dz / d] }); } }
    return out; };
  const accepted = new Uint8Array(NM), donorOf = Array.from({ length: NM }, () => []);   // donorOf[i] = [target a, target b]
  const order = Array.from({ length: nSlice }, (_, i) => i); for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const cosHOH = Math.cos(104.5 * Math.PI / 180);
  const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), vx = new THREE.Vector3(), vy = new THREE.Vector3(), vz = new THREE.Vector3();
  const setRest = (i, u1, u2) => {
    vy.set(u1[0] + u2[0], u1[1] + u2[1], u1[2] + u2[2]); if (vy.lengthSq() < 1e-6) vy.set(0, 1, 0); vy.normalize();
    vx.set(u1[0] - u2[0], u1[1] - u2[1], u1[2] - u2[2]); vx.addScaledVector(vy, -vx.dot(vy)); if (vx.lengthSq() < 1e-6) vx.set(1, 0, 0).addScaledVector(vy, -vy.x); vx.normalize();
    vz.crossVectors(vx, vy).normalize(); m4.makeBasis(vx, vy, vz); q4.setFromRotationMatrix(m4);
    qRest[i * 4] = q4.x; qRest[i * 4 + 1] = q4.y; qRest[i * 4 + 2] = q4.z; qRest[i * 4 + 3] = q4.w;
  };
  for (const i of order) {
    const nb = neigh(i).filter((n) => accepted[n.j] < 2 && !donorOf[n.j].includes(i));
    let best = null, bestS = 1e9;
    for (let a = 0; a < nb.length; a++) for (let b = a + 1; b < nb.length; b++) {
      const c = nb[a].u[0] * nb[b].u[0] + nb[a].u[1] * nb[b].u[1] + nb[a].u[2] * nb[b].u[2];
      const s = Math.abs(c - cosHOH) * 2.2 + (nb[a].d + nb[b].d) / SP * 0.55; if (s < bestS) { bestS = s; best = [nb[a], nb[b]]; }
    }
    if (best && bestS < 2.3) { donorOf[i] = [best[0].j, best[1].j]; accepted[best[0].j]++; accepted[best[1].j]++; setRest(i, best[0].u, best[1].u); }
    else if (nb.length) { nb.sort((a, b) => a.d - b.d); const n0 = nb[0]; donorOf[i] = [n0.j]; accepted[n0.j]++;
      // second H: any direction ~104.5° away, biased towards the drop interior
      const ix = -dirD[i * 3], iy = -dirD[i * 3 + 1], iz = -dirD[i * 3 + 2]; let ox = ix - n0.u[0] * (ix * n0.u[0] + iy * n0.u[1] + iz * n0.u[2]), oy = iy - n0.u[1] * (ix * n0.u[0] + iy * n0.u[1] + iz * n0.u[2]), oz = iz - n0.u[2] * (ix * n0.u[0] + iy * n0.u[1] + iz * n0.u[2]);
      const ol = Math.hypot(ox, oy, oz) || 1; ox /= ol; oy /= ol; oz /= ol; const ca = cosHOH, sa = Math.sqrt(1 - ca * ca);
      setRest(i, n0.u, [n0.u[0] * ca + ox * sa, n0.u[1] * ca + oy * sa, n0.u[2] * ca + oz * sa]); }
    else { q4.set(rng() - 0.5, rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize(); qRest.set([q4.x, q4.y, q4.z, q4.w], i * 4); }
  }
  for (let i = nSlice; i < NM; i++) { q4.set(rng() - 0.5, rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize(); qRest.set([q4.x, q4.y, q4.z, q4.w], i * 4); }
  const bonds = [];   // { i, h (0|1), j }
  for (let i = 0; i < nSlice; i++) { if (rest[i * 3 + 2] < Z_CUT - 4.6) continue; donorOf[i].forEach((j, h) => bonds.push({ i, h, j })); }
  const adhLinks = []; for (let i = 0; i < nSlice; i++) if (mols[i].kind === 2 && rest[i * 3 + 2] > Z_CUT - 5.2) adhLinks.push(i);

  // ───────────────────────────────────────────────────────── instanced meshes
  const molMat = moleculeMaterial(U);
  const lodOf = new Uint8Array(NM), lodCount = [0, 0, 0];
  const sorted = Array.from({ length: NM }, (_, i) => i).sort((a, b) => rest[b * 3 + 2] - rest[a * 3 + 2]);   // front to back
  for (let i = 0; i < NM; i++) { const z = rest[i * 3 + 2]; const l = (mols[i].kind === 3 || z > Z_CUT - 1.25) ? 0 : (z > Z_CUT - 3.3 ? 1 : 2); lodOf[i] = l; lodCount[l]++; }
  const lodGeo = [buildMoleculeGeometry(8), buildMoleculeGeometry(4), buildMoleculeGeometry(2)];
  const lodMesh = [], lodSlot = new Int32Array(NM), lodFill = [0, 0, 0];
  for (let l = 0; l < 3; l++) {
    const mesh = new THREE.InstancedMesh(lodGeo[l], molMat, Math.max(1, lodCount[l]));
    mesh.frustumCulled = false; mesh.renderOrder = l; mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    lodGeo[l].setAttribute('aInst', new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, lodCount[l]) * 4), 4));
    scene.add(mesh); lodMesh.push(mesh);
  }
  for (const i of sorted) { const l = lodOf[i], s = lodFill[l]++; lodSlot[i] = s; const a = lodGeo[l].attributes.aInst.array; a[s * 4] = surfW[i]; a[s * 4 + 1] = mols[i].kind === 3 ? 1 : 0; a[s * 4 + 2] = adhW[i]; a[s * 4 + 3] = seedA[i * 8]; }

  const cylGeo = new THREE.CylinderGeometry(1, 1, 1, 7, 1, true); cylGeo.translate(0, 0.5, 0);
  const nB = bonds.length + adhLinks.length;
  const bondMesh = new THREE.InstancedMesh(cylGeo, bondMaterial(U), Math.max(1, nB)); bondMesh.frustumCulled = false; bondMesh.renderOrder = 3; bondMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  {
    const a = new Float32Array(Math.max(1, nB) * 4);
    bonds.forEach((b, k) => { a[k * 4] = 0; a[k * 4 + 1] = seedA[b.i * 8 + 1 + b.h]; a[k * 4 + 2] = Math.max(surfW[b.i], surfW[b.j]); a[k * 4 + 3] = 3.0; });
    adhLinks.forEach((i, k) => { const o = (bonds.length + k) * 4; a[o] = 1; a[o + 1] = seedA[i * 8 + 3]; a[o + 2] = 0; a[o + 3] = 2.0; });
    cylGeo.setAttribute('aBond', new THREE.InstancedBufferAttribute(a, 4));
  }
  scene.add(bondMesh);
  // little glowing pads where the adhesion links meet the eye surface
  const padGeo = new THREE.SphereGeometry(1, 14, 8);
  const padMesh = new THREE.InstancedMesh(padGeo, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: U,
    vertexShader: `varying vec3 vWPos; varying vec3 vVN; void main(){ mat4 m = modelMatrix * instanceMatrix; vec4 wp = m * vec4(position, 1.0); vWPos = wp.xyz; vVN = normalize(mat3(viewMatrix) * mat3(m) * normal); gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: FRAG_HEAD + `varying vec3 vWPos; varying vec3 vVN; void main(){ vec3 c = vec3(1.0, 0.13, 0.13) * (1.4 + 0.3 * sin(uTime * 7.0 + vWPos.x * 3.0)); c = mix(c, liquidHaze(vWPos.y), fogAmount(vWPos)); gl_FragColor = vec4(c, 1.0); forsGBuffer(vVN, 0.5, 0.0, 0.0); ${FRAG_TAIL} }`,
  }), Math.max(1, adhLinks.length));
  padMesh.frustumCulled = false; padMesh.renderOrder = 3; scene.add(padMesh);

  // ── arrows: inward pull on the surface layer + one small "balanced" rosette in the bulk
  const surfArrows = [];
  {
    const cands = []; for (let i = 0; i < nSlice; i++) if (mols[i].kind === 1 && rest[i * 3 + 2] > Z_CUT - 0.95) cands.push(i);
    const xs = [-3.55, -2.45, -1.35, -0.3, 0.75, 1.8, 2.85, 3.9];
    const used = new Set();
    xs.forEach((x, k) => { let bi = -1, bd = 1e9; for (const i of cands) { if (used.has(i)) continue; const d = Math.abs(rest[i * 3] - x) + (Z_CUT - rest[i * 3 + 2]) * 0.6; if (d < bd) { bd = d; bi = i; } }
      if (bi >= 0 && bd < 0.9) { used.add(bi); surfArrows.push({ i: bi, t0: 0.50 + 0.055 * k + (k % 2) * 0.02, len: 1.05 + ((k * 7) % 3) * 0.07 }); } });
  }
  let hero = -1; { let bd = 1e9; for (let i = 0; i < nSlice; i++) { if (mols[i].kind !== 0) continue; const d = Math.hypot(rest[i * 3] + 2.15, rest[i * 3 + 1] - 3.55, (rest[i * 3 + 2] - (Z_CUT - 0.25)) * 2.5); if (d < bd) { bd = d; hero = i; } } }
  const balDirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0.5, 0.5, 0.707], [-0.5, -0.5, 0.707]].map((d) => { const l = Math.hypot(...d); return d.map((v) => v / l); });
  const nArrows = surfArrows.length + balDirs.length;
  const arrowGeo = buildArrowGeometry();
  arrowGeo.setAttribute('aArrow', new THREE.InstancedBufferAttribute(new Float32Array(nArrows * 4), 4));
  const arrowMesh = new THREE.InstancedMesh(arrowGeo, arrowMaterial(U), nArrows); arrowMesh.frustumCulled = false; arrowMesh.renderOrder = 4; arrowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  { const a = arrowGeo.attributes.aArrow.array; for (let k = 0; k < nArrows; k++) { a[k * 4] = k < surfArrows.length ? 0 : 1; a[k * 4 + 1] = 1; } }
  scene.add(arrowMesh);
  const tug = new Float32Array(NM); const arrowOf = new Int32Array(NM).fill(-1); surfArrows.forEach((a, k) => { arrowOf[a.i] = k; });

  // ── the air–water interface: additive membrane sheet (layer 1) whose cut edge is the visible boundary line
  const memNX = 120, memNZ = 72;
  const memGeo = new THREE.BufferGeometry();
  const memPos = new Float32Array((memNX + 1) * (memNZ + 1) * 3), memNor = new Float32Array((memNX + 1) * (memNZ + 1) * 3), memEdge = new Float32Array((memNX + 1) * (memNZ + 1)), memDir = new Float32Array((memNX + 1) * (memNZ + 1) * 3);
  {
    const idx = [];
    for (let j = 0; j <= memNZ; j++) {
      const tz = j / memNZ, z = Z_CUT - (Z_CUT + R_D * 0.94) * Math.pow(tz, 1.35);
      const xm = Math.min(11.2, Math.sqrt(Math.max(0, (R_D * 0.965) ** 2 - z * z)));
      for (let i = 0; i <= memNX; i++) {
        const x = lerp(-xm, xm, i / memNX), y = Math.sqrt(Math.max(0, R_D * R_D - x * x - z * z)), k = (j * (memNX + 1) + i);
        const l = Math.hypot(x, y, z); memDir[k * 3] = x / l; memDir[k * 3 + 1] = y / l; memDir[k * 3 + 2] = z / l;
        memEdge[k] = 1 - smoothstep(0.0, 0.42, Z_CUT - z);
      }
    }
    for (let j = 0; j < memNZ; j++) for (let i = 0; i < memNX; i++) { const a = j * (memNX + 1) + i, b = a + 1, c = a + memNX + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
    memGeo.setAttribute('position', new THREE.BufferAttribute(memPos, 3).setUsage(THREE.DynamicDrawUsage));
    memGeo.setAttribute('normal', new THREE.BufferAttribute(memNor, 3).setUsage(THREE.DynamicDrawUsage));
    memGeo.setAttribute('aEdge', new THREE.BufferAttribute(memEdge, 1)); memGeo.setIndex(idx);
    memGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  }
  const memUniforms = { ...U, uMemGlow: { value: 1 } };
  const memMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: memUniforms, side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute float aEdge; varying vec3 vWPos; varying vec3 vWN; varying float vEdge; void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vWPos = wp.xyz; vWN = normalize(mat3(modelMatrix) * normal); vEdge = aEdge; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: FRAG_HEAD + /* glsl */`
      uniform float uMemGlow; varying vec3 vWPos; varying vec3 vWN; varying float vEdge;
      void main(){ vec3 N = normalize(vWN); vec3 V = normalize(cameraPosition - vWPos); float ndv = abs(dot(N, V));
        float fres = pow(1.0 - ndv, 2.2);
        vec3 Hk = normalize(uKeyDir + V); float spec = pow(abs(dot(N, Hk)), 46.0);
        vec3 tint = mix(vec3(0.20, 0.72, 0.95), vec3(0.050, 0.361, 0.922) * 1.6, uSurfGlow);
        vec3 c = tint * (0.030 + 0.42 * fres) * uMemGlow + vec3(0.75, 0.93, 1.0) * spec * 0.33;
        c += mix(vec3(0.45, 0.88, 1.0), vec3(0.22, 0.62, 1.0) * 1.7, uSurfGlow) * pow(vEdge, 2.5) * (1.15 + 0.9 * uSurfGlow);
        c *= 1.0 - 0.9 * fogAmount(vWPos);
        gl_FragColor = vec4(c, 1.0); forsGBuffer(mat3(viewMatrix) * N, 0.2, 0.0, 0.0);
        ${FRAG_TAIL} }`,
  });
  const membrane = new THREE.Mesh(memGeo, memMat); membrane.position.set(...C_D); membrane.frustumCulled = false; membrane.layers.set(1); membrane.renderOrder = 20; scene.add(membrane);

  // ── motes drifting in the void above the tear
  const NMOTE = 54; const moteSeed = []; for (let i = 0; i < NMOTE; i++) moteSeed.push([rng(), rng(), rng(), rng(), rng(), rng()]);
  const moteMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8), new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: U,
    vertexShader: `varying vec3 vVN; varying float vS; void main(){ mat4 m = modelMatrix * instanceMatrix; vVN = normalize(mat3(viewMatrix) * mat3(m) * normal); vS = fract(instanceMatrix[3].x * 7.31); gl_Position = projectionMatrix * viewMatrix * m * vec4(position, 1.0); }`,
    fragmentShader: FRAG_HEAD + `varying vec3 vVN; varying float vS; void main(){ float k = pow(clamp(normalize(vVN).z, 0.0, 1.0), 1.6); vec3 c = mix(vec3(0.030, 0.150, 0.200), vec3(0.20, 0.62, 0.80), k) * (0.45 + 0.75 * vS); gl_FragColor = vec4(c, 1.0); forsGBuffer(vVN, 1.0, 0.0, 0.0); ${FRAG_TAIL} }`,
  }), NMOTE);
  moteMesh.frustumCulled = false; moteMesh.renderOrder = -2; scene.add(moteMesh);

  // ───────────────────────────────────────────────────────── per-frame update (pure function of u)
  const cen = new Float32Array(NM * 3), rot = new Float32Array(NM * 9), hpos = new Float32Array(NM * 6);
  const M = new THREE.Matrix4(), Mel = M.elements, P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0), D = new THREE.Vector3();
  const focus = { distance: 14, aperture: 0.16, cocMaxPx: 26, note: 'aperture = lens radius in scene units; focus on the cut face of the slice' };
  const target = new THREE.Vector3();

  function setCyl(mesh, k, ax, ay, az, bx, by, bz, radius) {
    D.set(bx - ax, by - ay, bz - az); const len = D.length(); if (len < 1e-5) { M.makeScale(0, 0, 0); mesh.setMatrixAt(k, M); return; }
    D.multiplyScalar(1 / len); Q.setFromUnitVectors(Y, D); P.set(ax, ay, az); S.set(radius, len, radius); M.compose(P, Q, S); mesh.setMatrixAt(k, M);
  }

  function update(uIn) {
    const u = clamp(uIn, 0, DURATION + 0.4);
    U.uTime.value = u;
    const glow = smoothstep(0.26, 0.82, u);
    U.uSurfGlow.value = glow * (0.94 + 0.06 * Math.sin(u * 11.0));
    memUniforms.uMemGlow.value = 0.8 + 0.9 * glow;

    // camera: slow push-in + ~14° orbit, looking very slightly up at the surface layer
    const s = easeInOutSine(u / DURATION);
    const az = lerp(-8.0, 6.5, s) * Math.PI / 180 + fbm1(u * 0.9, 3) * 0.004;
    const el = lerp(1.2, 3.6, s) * Math.PI / 180 + fbm1(u * 0.8, 5) * 0.003;
    const dist = lerp(16.6, 13.9, 1 - Math.pow(1 - u / DURATION, 1.6));
    target.set(lerp(-0.30, 0.25, s), lerp(4.45, 5.05, s), Z_CUT - 0.8);
    camera.position.set(target.x + dist * Math.sin(az) * Math.cos(el), target.y - dist * Math.sin(el), target.z + dist * Math.cos(az) * Math.cos(el));
    camera.lookAt(target); camera.updateMatrixWorld();
    focus.distance = dist - 0.75;
    U.uFogNear.value = dist - 1.15; U.uFogK.value = 0.34;

    // arrows' tug on their surface molecules
    tug.fill(0);
    const bs = bumpScale(u) * BUMP_AMP;
    surfArrows.forEach((a) => { const g = clamp((u - a.t0) / 0.16); tug[a.i] = g * (0.06 + 0.05 * Math.sin((u - a.t0) * 10.0)); });

    // molecules
    for (let i = 0; i < NM; i++) {
      const o = i * 8, i3 = i * 3;
      const jx = 0.042 * Math.sin(u * (6.0 + 8.0 * seedA[o]) + seedA[o + 1] * 6.283), jy = 0.042 * Math.sin(u * (6.0 + 8.0 * seedA[o + 2]) + seedA[o + 3] * 6.283), jz = 0.042 * Math.sin(u * (6.0 + 8.0 * seedA[o + 4]) + seedA[o + 5] * 6.283);
      const dx = dirD[i3], dy = dirD[i3 + 1], dz = dirD[i3 + 2];
      const br = bumpW[i] > 0 ? bump(dx, dy, dz, u) * bs * bumpW[i] : 0;
      const rad = br - tug[i];
      const cx = rest[i3] + jx + dx * rad, cy = rest[i3 + 1] + jy + dy * rad, cz = Math.min(mols[i].kind === 3 ? 99 : Z_CUT + 0.03, rest[i3 + 2] + jz + dz * rad);
      cen[i3] = cx; cen[i3 + 1] = cy; cen[i3 + 2] = cz;
      // orientation = rest * small wobble
      const wa = (mols[i].kind === 3 ? 0.5 : 0.17) * Math.sin(u * (5.0 + 6.0 * seedA[o + 6]) + seedA[o + 7] * 6.283) + (mols[i].kind === 3 ? u * (0.4 + seedA[o]) : 0), hs = Math.sin(wa / 2), hc = Math.cos(wa / 2);
      const wx = wobAxis[i3] * hs, wy = wobAxis[i3 + 1] * hs, wz = wobAxis[i3 + 2] * hs;
      const ax = qRest[i * 4], ay = qRest[i * 4 + 1], az2 = qRest[i * 4 + 2], aw = qRest[i * 4 + 3];
      const qx = aw * wx + ax * hc + ay * wz - az2 * wy, qy = aw * wy - ax * wz + ay * hc + az2 * wx, qz = aw * wz + ax * wy - ay * wx + az2 * hc, qw = aw * hc - ax * wx - ay * wy - az2 * wz;
      const sc = scl[i] * (mols[i].kind === 3 ? 1.0 : 1.0);
      const xx = qx * qx, yy = qy * qy, zz = qz * qz, xy = qx * qy, xz = qx * qz, yz = qy * qz, wxq = qw * qx, wyq = qw * qy, wzq = qw * qz;
      const r0 = 1 - 2 * (yy + zz), r1 = 2 * (xy + wzq), r2 = 2 * (xz - wyq), r3 = 2 * (xy - wzq), r4 = 1 - 2 * (xx + zz), r5 = 2 * (yz + wxq), r6 = 2 * (xz + wyq), r7 = 2 * (yz - wxq), r8 = 1 - 2 * (xx + yy);
      Mel[0] = r0 * sc; Mel[1] = r1 * sc; Mel[2] = r2 * sc; Mel[3] = 0; Mel[4] = r3 * sc; Mel[5] = r4 * sc; Mel[6] = r5 * sc; Mel[7] = 0; Mel[8] = r6 * sc; Mel[9] = r7 * sc; Mel[10] = r8 * sc; Mel[11] = 0; Mel[12] = cx; Mel[13] = cy; Mel[14] = cz; Mel[15] = 1;
      lodMesh[lodOf[i]].setMatrixAt(lodSlot[i], M);
      // hydrogens in world space (local H1/H2 live in the XY plane)
      hpos[i * 6] = cx + (r0 * H1[0] + r3 * H1[1]) * sc; hpos[i * 6 + 1] = cy + (r1 * H1[0] + r4 * H1[1]) * sc; hpos[i * 6 + 2] = cz + (r2 * H1[0] + r5 * H1[1]) * sc;
      hpos[i * 6 + 3] = cx + (r0 * H2[0] + r3 * H2[1]) * sc; hpos[i * 6 + 4] = cy + (r1 * H2[0] + r4 * H2[1]) * sc; hpos[i * 6 + 5] = cz + (r2 * H2[0] + r5 * H2[1]) * sc;
    }
    for (const m of lodMesh) m.instanceMatrix.needsUpdate = true;

    // hydrogen bonds: from the donor's H to the acceptor's O
    for (let k = 0; k < bonds.length; k++) {
      const b = bonds[k], hx = hpos[b.i * 6 + b.h * 3], hy = hpos[b.i * 6 + b.h * 3 + 1], hz = hpos[b.i * 6 + b.h * 3 + 2];
      const ox = cen[b.j * 3], oy = cen[b.j * 3 + 1], oz = cen[b.j * 3 + 2]; const dx = ox - hx, dy = oy - hy, dz = oz - hz, d = Math.hypot(dx, dy, dz) || 1;
      const a0 = RH * 0.82 / d, a1 = 1 - RO * 0.90 / d;
      if (a1 <= a0 + 0.02) { M.makeScale(0, 0, 0); bondMesh.setMatrixAt(k, M); continue; }
      setCyl(bondMesh, k, hx + dx * a0, hy + dy * a0, hz + dz * a0, hx + dx * a1, hy + dy * a1, hz + dz * a1, 0.021);
    }
    // adhesion links: molecule → eye surface
    for (let k = 0; k < adhLinks.length; k++) {
      const i = adhLinks[k], cx = cen[i * 3], cy = cen[i * 3 + 1], cz = cen[i * 3 + 2];
      const nx = cx - C_E[0], ny = cy - C_E[1], nz = cz - C_E[2], nl = Math.hypot(nx, ny, nz), ux = nx / nl, uy = ny / nl, uz = nz / nl;
      const wxp = C_E[0] + ux * (R_E + 0.015), wyp = C_E[1] + uy * (R_E + 0.015), wzp = C_E[2] + uz * (R_E + 0.015);
      setCyl(bondMesh, bonds.length + k, cx - ux * RO * 0.88, cy - uy * RO * 0.88, cz - uz * RO * 0.88, wxp, wyp, wzp, 0.030);
      P.set(wxp, wyp, wzp); D.set(ux, uy, uz); Q.setFromUnitVectors(Y, D); S.set(0.085, 0.022, 0.085); M.compose(P, Q, S); padMesh.setMatrixAt(k, M);
    }
    bondMesh.instanceMatrix.needsUpdate = true; padMesh.instanceMatrix.needsUpdate = true;

    // arrows
    const aAttr = arrowGeo.attributes.aArrow.array;
    surfArrows.forEach((a, k) => {
      const i = a.i, g = clamp((u - a.t0) / 0.20), sc = g <= 0 ? 0 : easeOutBack(g, 2.2);
      const pull = 0.10 * (0.5 - 0.5 * Math.cos((u - a.t0) * 10.0)) * g;
      const dx = -dirD[i * 3], dy = -dirD[i * 3 + 1], dz = -dirD[i * 3 + 2];   // inward
      const off = 0.40 + pull;
      P.set(cen[i * 3] + dx * off, cen[i * 3 + 1] + dy * off, cen[i * 3 + 2] + dz * off + 0.06);
      D.set(dx, dy, dz); Q.setFromUnitVectors(Y, D); S.set(1.0 * Math.min(1, sc + 0.001), a.len * sc, 1.0 * Math.min(1, sc + 0.001)); M.compose(P, Q, S); arrowMesh.setMatrixAt(k, M);
      aAttr[k * 4 + 1] = 0.85 + 0.35 * Math.sin((u - a.t0) * 10.0 + 1.0);
    });
    balDirs.forEach((d, k) => {
      const idx = surfArrows.length + k, g = clamp((u - (0.10 + 0.03 * k)) / 0.18), sc = hero < 0 || g <= 0 ? 0 : easeOutBack(g, 1.8);
      const fade = 1 - 0.45 * smoothstep(0.75, 1.3, u);
      const pulse = 0.04 * Math.sin(u * 9.0);
      if (hero >= 0) P.set(cen[hero * 3] + d[0] * (0.36 + pulse), cen[hero * 3 + 1] + d[1] * (0.36 + pulse), cen[hero * 3 + 2] + d[2] * (0.36 + pulse)); else P.set(0, -99, 0);
      D.set(d[0], d[1], d[2]); Q.setFromUnitVectors(Y, D); S.set(0.62 * Math.min(1, sc + 0.001), 0.50 * sc, 0.62 * Math.min(1, sc + 0.001)); M.compose(P, Q, S); arrowMesh.setMatrixAt(idx, M);
      aAttr[idx * 4 + 1] = 0.55 * fade;
    });
    arrowMesh.instanceMatrix.needsUpdate = true; arrowGeo.attributes.aArrow.needsUpdate = true;

    // membrane sheet follows the same ripple
    const nV = (memNX + 1) * (memNZ + 1);
    for (let k = 0; k < nV; k++) {
      const dx = memDir[k * 3], dy = memDir[k * 3 + 1], dz = memDir[k * 3 + 2], r = R_D + bump(dx, dy, dz, u) * bs;
      memPos[k * 3] = dx * r; memPos[k * 3 + 1] = dy * r; memPos[k * 3 + 2] = dz * r;
    }
    memGeo.attributes.position.needsUpdate = true; memGeo.computeVertexNormals();

    // motes
    for (let k = 0; k < NMOTE; k++) {
      const sd = moteSeed[k];
      P.set(lerp(-9.5, 9.5, sd[0]) + 0.5 * Math.sin(u * (0.4 + sd[3]) + sd[4] * 6.283), lerp(9.9, 14.2, sd[1]) + 0.22 * u * (0.5 + sd[5]) + 0.2 * Math.sin(u * 0.8 + sd[3] * 6.283), lerp(-7.5, 10.5, sd[2]) + 0.3 * Math.cos(u * (0.3 + sd[5]) + sd[0] * 6.283));
      const r = 0.035 + 0.085 * sd[4] * sd[4]; S.set(r, r, r); Q.identity(); M.compose(P, Q, S); moteMesh.setMatrixAt(k, M);
    }
    moteMesh.instanceMatrix.needsUpdate = true;
  }

  update(0);
  console.log(`[fors] micro: ${NM} molecules (LOD ${lodCount.join('/')}), ${bonds.length} H-bonds, ${adhLinks.length} adhesion links, ${surfArrows.length} surface arrows`);
  return {
    scene, camera, update, background, focus, duration: DURATION,
    counts: { molecules: NM, lod: lodCount, bonds: bonds.length, adhesion: adhLinks.length, arrows: nArrows },
    dispose() { scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); },
  };
}
