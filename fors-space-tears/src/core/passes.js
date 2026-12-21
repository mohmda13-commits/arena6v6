// Full-screen shader passes of the film pipeline (all GLSL ES 3.0, linear HDR in/out unless noted).
import * as THREE from 'three';

const VERT = /* glsl */`
out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const _tri = new THREE.BufferGeometry();
_tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
_tri.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
const _cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

export class Pass {
  constructor(fragment, uniforms = {}, { outputs = 1, blending = THREE.NoBlending } = {}) {
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: fragment, uniforms,
      depthTest: false, depthWrite: false, blending, toneMapped: false,
    });
    this.mesh = new THREE.Mesh(_tri, this.material); this.mesh.frustumCulled = false;
    this.scene = new THREE.Scene(); this.scene.add(this.mesh);
  }
  get u() { return this.material.uniforms; }
  render(renderer, target) {
    const ac = renderer.autoClear; renderer.autoClear = false;
    renderer.setRenderTarget(target || null);
    renderer.render(this.scene, _cam);
    renderer.autoClear = ac;
  }
}

export const COMMON = /* glsl */`
precision highp float; precision highp sampler2D;
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
// interleaved gradient noise (Jimenez)
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

// depth helpers: uProjInfo = (near, far) ; perspective depth buffer -> positive view-space distance along -Z
export const DEPTH = /* glsl */`
uniform vec2 uNearFar;
uniform mat4 uProj; uniform mat4 uProjInv;
float viewZFromDepth(float d) { float n = uNearFar.x, f = uNearFar.y; float z = d * 2.0 - 1.0; return 2.0 * n * f / (f + n - z * (f - n)); }
vec3 viewPosFromUvZ(vec2 uv, float vz) { // vz positive distance
  vec2 ndc = uv * 2.0 - 1.0;
  return vec3((ndc.x + uProj[2][0]) / uProj[0][0], (ndc.y + uProj[2][1]) / uProj[1][1], -1.0) * vz;
}
vec2 uvFromViewPos(vec3 p) { vec4 c = uProj * vec4(p, 1.0); return c.xy / c.w * 0.5 + 0.5; }
`;

// ---------------------------------------------------------------------------------------------------------------
// Linearise the hardware depth of the opaque pass to positive view distance (R32F) – every later pass reads this.
export function makeLinearDepthPass() {
  return new Pass(COMMON + DEPTH + /* glsl */`
in vec2 vUv; uniform sampler2D tDepth; out vec4 o;
void main() { float d = texture(tDepth, vUv).r; o = vec4(d >= 1.0 ? 1.0e5 : viewZFromDepth(d), 0.0, 0.0, 1.0); }
`, { tDepth: { value: null }, uNearFar: { value: new THREE.Vector2() }, uProj: { value: new THREE.Matrix4() }, uProjInv: { value: new THREE.Matrix4() } });
}

// ---------------------------------------------------------------------------------------------------------------
// Separable screen-space subsurface scattering (after Jimenez et al.). Blurs the skin diffuse radiance with a
// 3-Gaussian skin diffusion profile whose width is constant in WORLD space (uWidth metres), depth-aware.
export function makeSSSPass() {
  return new Pass(COMMON + /* glsl */`
in vec2 vUv; out vec4 o;
uniform sampler2D tSkin;      // rgb skin diffuse radiance, a mask
uniform sampler2D tViewZ;
uniform vec2 uDir;            // (1,0) or (0,1) in pixels
uniform vec2 uTexel;
uniform float uPxPerMetreAt1; // pixels per metre at view distance 1
uniform float uWidth;         // world-space scatter radius (metres)
const int N = 12;
vec3 profile(float r) {       // r in units of uWidth; sum of gaussians, per-channel falloff (red travels furthest)
  vec3 v1 = vec3(0.0064, 0.0484, 0.187) * 1.0;
  return 0.233 * exp(-r * r / (2.0 * 0.0064 * vec3(1.0, 1.0, 1.0)))            // sharp core, all channels
       + 0.100 * exp(-r * r / (2.0 * 0.0484 * vec3(1.0, 0.75, 0.55)))
       + 0.118 * exp(-r * r / (2.0 * 0.1870 * vec3(1.0, 0.45, 0.25)))
       + 0.113 * exp(-r * r / (2.0 * 0.5670 * vec3(1.0, 0.20, 0.08)))
       + 0.358 * exp(-r * r / (2.0 * 1.9900 * vec3(1.0, 0.07, 0.02)))
       + 0.078 * exp(-r * r / (2.0 * 7.4100 * vec3(1.0, 0.01, 0.00)));
}
void main() {
  vec4 c = texture(tSkin, vUv);
  if (c.a < 0.003) { o = c; return; }
  float z = texture(tViewZ, vUv).r;
  float pxRadius = uWidth * uPxPerMetreAt1 / z;           // pixels covered by the scatter radius
  vec3 sum = c.rgb * profile(0.0); vec3 wsum = profile(0.0);
  float jitter = ign(gl_FragCoord.xy) - 0.5;
  for (int i = 1; i <= N; i++) {
    for (int s = -1; s <= 1; s += 2) {
      float t = (float(i) + jitter * 0.6) / float(N);     // 0..1
      float r = t * t * 3.0;                               // importance: denser near the centre, reach 3 widths
      vec2 uv = vUv + uDir * uTexel * (float(s) * r * pxRadius);
      vec4 sc = texture(tSkin, uv); float sz = texture(tViewZ, uv).r;
      // follow the surface: fade samples that are far in depth (ears vs head behind) or off the skin
      float dz = abs(sz - z) / uWidth;
      float w = sc.a * exp(-dz * dz * 0.25);
      vec3 p = profile(r) * (2.0 * t + 0.02);              // jacobian of r = 3t^2
      sum += sc.rgb * p * w; wsum += p * w;
    }
  }
  o = vec4(sum / max(wsum, vec3(1e-5)), c.a);
}
`, { tSkin: { value: null }, tViewZ: { value: null }, uDir: { value: new THREE.Vector2(1, 0) }, uTexel: { value: new THREE.Vector2() }, uPxPerMetreAt1: { value: 1000 }, uWidth: { value: 0.004 } });
}

// ---------------------------------------------------------------------------------------------------------------
// Ground-truth-style ambient occlusion (horizon based, 2 slices x 6 steps per pixel, jittered per sub-frame so the
// accumulation converges). Output: R = visibility.
export function makeAOPass() {
  return new Pass(COMMON + DEPTH + /* glsl */`
in vec2 vUv; out vec4 o;
uniform sampler2D tViewZ; uniform sampler2D tNormal; uniform vec2 uTexel; uniform float uRadius; uniform float uSeed; uniform float uPxPerMetreAt1;
const int SLICES = 3; const int STEPS = 6;
void main() {
  float z = texture(tViewZ, vUv).r;
  if (z > 5.0e4) { o = vec4(1.0); return; }
  vec3 P = viewPosFromUvZ(vUv, z);
  vec3 Nn = normalize(texture(tNormal, vUv).xyz * 2.0 - 1.0);
  vec3 V = normalize(-P);
  float rPx = clamp(uRadius * uPxPerMetreAt1 / z, 3.0, 220.0);
  float n0 = ign(gl_FragCoord.xy + uSeed * 17.0), n1 = hash12(gl_FragCoord.xy + uSeed * 31.7);
  float vis = 0.0;
  for (int s = 0; s < SLICES; s++) {
    float phi = (float(s) + n0) * 3.14159265 / float(SLICES);
    vec2 dir = vec2(cos(phi), sin(phi));
    vec3 dirV = vec3(dir, 0.0);
    vec3 ortho = dirV - dot(dirV, V) * V; vec3 axis = cross(dirV, V); vec3 projN = Nn - axis * dot(Nn, axis) / max(dot(axis, axis), 1e-6);
    float projLen = length(projN);
    float sgn = sign(dot(ortho, projN)); float cosN = clamp(dot(projN, V) / max(projLen, 1e-5), 0.0, 1.0); float nAng = sgn * acos(cosN);
    float h0 = -1.0, h1 = -1.0;
    for (int i = 1; i <= STEPS; i++) {
      float t = (float(i) - 1.0 + n1) / float(STEPS); t = t * t;
      vec2 off = dir * uTexel * (t * rPx + 1.5);
      for (int side = 0; side < 2; side++) {
        vec2 uv = vUv + (side == 0 ? off : -off);
        float sz = texture(tViewZ, uv).r; vec3 S = viewPosFromUvZ(uv, sz) - P;
        float d = length(S); float c = dot(S / max(d, 1e-6), V);
        float fall = clamp(d / uRadius, 0.0, 1.0); c = mix(c, -1.0, fall * fall);
        if (side == 0) h0 = max(h0, c); else h1 = max(h1, c);
      }
    }
    float a0 = -acos(clamp(h1, -1.0, 1.0)), a1 = acos(clamp(h0, -1.0, 1.0));
    a0 = nAng + max(a0 - nAng, -1.5707963); a1 = nAng + min(a1 - nAng, 1.5707963);
    float sinN = sin(nAng);
    vis += projLen * ((cosN + 2.0 * a0 * sinN - cos(2.0 * a0 - nAng)) + (cosN + 2.0 * a1 * sinN - cos(2.0 * a1 - nAng))) * 0.25;
  }
  o = vec4(clamp(vis / float(SLICES), 0.0, 1.0), z, 0.0, 1.0);
}
`, { tViewZ: { value: null }, tNormal: { value: null }, uTexel: { value: new THREE.Vector2() }, uRadius: { value: 0.25 }, uSeed: { value: 0 }, uPxPerMetreAt1: { value: 1000 },
     uNearFar: { value: new THREE.Vector2() }, uProj: { value: new THREE.Matrix4() }, uProjInv: { value: new THREE.Matrix4() } });
}

// depth-aware 4x4-ish blur for AO / volumetrics (R = value, G = viewZ)
export function makeBilateralPass() {
  return new Pass(COMMON + /* glsl */`
in vec2 vUv; out vec4 o; uniform sampler2D tIn; uniform sampler2D tViewZ; uniform vec2 uDir; uniform float uSharp;
void main() {
  float zc = texture(tViewZ, vUv).r; vec4 sum = vec4(0.0); float ws = 0.0;
  for (int i = -4; i <= 4; i++) {
    vec2 uv = vUv + uDir * float(i);
    float z = texture(tViewZ, uv).r; float w = exp(-float(i * i) / 10.0) * exp(-abs(z - zc) / (zc * uSharp + 1e-5));
    sum += texture(tIn, uv) * w; ws += w;
  }
  o = sum / ws;
}
`, { tIn: { value: null }, tViewZ: { value: null }, uDir: { value: new THREE.Vector2() }, uSharp: { value: 0.02 } });
}

// ---------------------------------------------------------------------------------------------------------------
// Screen-space reflections: hierarchical-free linear march + binary refinement in view space; glossy cone blur by
// jittering the reflection vector with roughness (converges through accumulation).
export function makeSSRPass() {
  return new Pass(COMMON + DEPTH + /* glsl */`
in vec2 vUv; out vec4 o;
uniform sampler2D tColor; uniform sampler2D tViewZ; uniform sampler2D tNormal; uniform sampler2D tMisc; uniform vec2 uTexel; uniform float uSeed; uniform float uMaxDist; uniform float uThickness;
const int STEPS = 40;
void main() {
  vec4 nr = texture(tNormal, vUv); vec4 misc = texture(tMisc, vUv);
  float z = texture(tViewZ, vUv).r; float rough = nr.a; float w = misc.g;
  if (w < 0.01 || rough > 0.62 || z > 5.0e4) { o = vec4(0.0); return; }
  vec3 P = viewPosFromUvZ(vUv, z); vec3 N = normalize(nr.xyz * 2.0 - 1.0); vec3 V = normalize(P);
  vec2 xi = hash22(gl_FragCoord.xy + uSeed * 91.7) - 0.5;
  vec3 T = normalize(cross(N, abs(N.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0))); vec3 B = cross(N, T);
  vec3 Nj = normalize(N + (T * xi.x + B * xi.y) * rough * rough * 1.6);
  vec3 R = reflect(V, Nj);
  if (dot(R, N) < 0.02) { o = vec4(0.0); return; }
  float stepLen = uMaxDist / float(STEPS);
  float jit = ign(gl_FragCoord.xy + uSeed * 13.0);
  vec3 p = P + N * (0.002 + z * 0.0015); float t = stepLen * (0.3 + jit); bool hit = false; vec3 hp = p; float prevT = 0.0;
  for (int i = 0; i < STEPS; i++) {
    hp = p + R * t;
    if (hp.z > -uNearFar.x) break;
    vec2 uv = uvFromViewPos(hp);
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) break;
    float sz = texture(tViewZ, uv).r; float dz = -hp.z - sz;
    if (dz > 0.0 && dz < uThickness + stepLen * 1.5) { hit = true; break; }
    prevT = t; t += stepLen * (1.0 + float(i) * 0.06);
  }
  if (!hit) { o = vec4(0.0); return; }
  float a = prevT, b = t;
  for (int i = 0; i < 6; i++) { float m = 0.5 * (a + b); vec3 q = p + R * m; float sz = texture(tViewZ, uvFromViewPos(q)).r; if (-q.z - sz > 0.0) b = m; else a = m; }
  hp = p + R * b; vec2 huv = uvFromViewPos(hp);
  vec3 col = min(texture(tColor, huv).rgb, vec3(24.0));
  vec2 e = smoothstep(vec2(0.0), vec2(0.08), huv) * smoothstep(vec2(0.0), vec2(0.08), 1.0 - huv);
  float fade = e.x * e.y * (1.0 - smoothstep(uMaxDist * 0.7, uMaxDist, b)) * smoothstep(0.62, 0.4, rough);
  float metal = misc.r; float F0 = mix(0.04, 0.85, metal);
  float F = F0 + (1.0 - F0) * pow(1.0 - clamp(dot(-V, N), 0.0, 1.0), 5.0);
  o = vec4(col * F * w * fade, fade);
}
`, { tColor: { value: null }, tViewZ: { value: null }, tNormal: { value: null }, tMisc: { value: null }, uTexel: { value: new THREE.Vector2() }, uSeed: { value: 0 }, uMaxDist: { value: 3.0 }, uThickness: { value: 0.12 },
     uNearFar: { value: new THREE.Vector2() }, uProj: { value: new THREE.Matrix4() }, uProjInv: { value: new THREE.Matrix4() } });
}

// ---------------------------------------------------------------------------------------------------------------
// Volumetric single scattering of one shadow-mapped light (sun shaft through the station window).
export function makeVolumetricPass() {
  return new Pass(COMMON + DEPTH + /* glsl */`
in vec2 vUv; out vec4 o;
uniform sampler2D tViewZ; uniform sampler2D tShadow; uniform mat4 uViewToLight; uniform vec3 uLightDirView; uniform vec3 uLightColor;
uniform float uDensity; uniform float uAniso; uniform float uMaxDist; uniform float uSeed; uniform float uBias; uniform float uAmbientFog; uniform vec3 uFogColor;
const int STEPS = 28;
float phase(float c, float g) { float g2 = g * g; return (1.0 - g2) / (12.566 * pow(1.0 + g2 - 2.0 * g * c, 1.5)); }
void main() {
  float z = min(texture(tViewZ, vUv).r, uMaxDist); vec3 P = viewPosFromUvZ(vUv, z); float len = length(P); vec3 dir = P / len;
  float dt = len / float(STEPS); float j = ign(gl_FragCoord.xy + uSeed * 7.0);
  float cosT = dot(dir, uLightDirView); float ph = mix(phase(cosT, uAniso), 1.0 / 12.566, 0.25);
  vec3 acc = vec3(0.0); float trans = 1.0;
  for (int i = 0; i < STEPS; i++) {
    vec3 p = dir * (dt * (float(i) + j));
    vec4 lp = uViewToLight * vec4(p, 1.0); vec3 l = lp.xyz / lp.w * 0.5 + 0.5;
    float lit = 0.0;
    if (l.x > 0.0 && l.x < 1.0 && l.y > 0.0 && l.y < 1.0 && l.z < 1.0) lit = step(l.z - uBias, texture(tShadow, l.xy).r);
    float ext = uDensity * dt;
    acc += trans * (uLightColor * lit * ph * 12.566 + uFogColor * uAmbientFog) * ext; trans *= exp(-ext);
  }
  o = vec4(acc, trans);
}
`, { tViewZ: { value: null }, tShadow: { value: null }, uViewToLight: { value: new THREE.Matrix4() }, uLightDirView: { value: new THREE.Vector3() }, uLightColor: { value: new THREE.Color(1, 1, 1) },
     uDensity: { value: 0.02 }, uAniso: { value: 0.6 }, uMaxDist: { value: 12 }, uSeed: { value: 0 }, uBias: { value: 0.002 }, uAmbientFog: { value: 0.0 }, uFogColor: { value: new THREE.Color(0.5, 0.6, 0.8) },
     uNearFar: { value: new THREE.Vector2() }, uProj: { value: new THREE.Matrix4() }, uProjInv: { value: new THREE.Matrix4() } });
}

// ---------------------------------------------------------------------------------------------------------------
// Opaque composite: colour + SSS + AO + SSR + volumetrics  -> HDR colour, and viewZ in a second attachment.
export function makeOpaqueCompositePass() {
  return new Pass(COMMON + /* glsl */`
in vec2 vUv; layout(location = 0) out vec4 o; layout(location = 1) out vec4 oZ;
uniform sampler2D tColor; uniform sampler2D tSkin; uniform sampler2D tSkinBlur; uniform sampler2D tAO; uniform sampler2D tSSR; uniform sampler2D tVol; uniform sampler2D tMisc; uniform sampler2D tViewZ;
uniform float uSSS; uniform float uAO; uniform float uSSR; uniform float uVol;
void main() {
  vec3 c = texture(tColor, vUv).rgb;
  vec4 skin = texture(tSkin, vUv);
  if (uSSS > 0.0 && skin.a > 0.003) { vec3 b = texture(tSkinBlur, vUv).rgb; c += (b - skin.rgb) * uSSS * min(skin.a * 1.5, 1.0); }
  vec4 misc = texture(tMisc, vUv);
  if (uAO > 0.0) { float ao = texture(tAO, vUv).r; c *= mix(1.0, ao, uAO * misc.b); }
  if (uSSR > 0.0) c += texture(tSSR, vUv).rgb * uSSR;
  if (uVol > 0.0) { vec4 v = texture(tVol, vUv); c = c * mix(1.0, v.a, uVol) + v.rgb * uVol; }
  o = vec4(max(c, vec3(0.0)), 1.0);
  oZ = vec4(min(texture(tViewZ, vUv).r, 3.0e4), 0.0, 0.0, 1.0);
}
`, { tColor: { value: null }, tSkin: { value: null }, tSkinBlur: { value: null }, tAO: { value: null }, tSSR: { value: null }, tVol: { value: null }, tMisc: { value: null }, tViewZ: { value: null },
     uSSS: { value: 1 }, uAO: { value: 1 }, uSSR: { value: 1 }, uVol: { value: 1 } });
}

export function makeCopyPass() {
  return new Pass(/* glsl */`precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D tIn; uniform float uScale; void main() { o = texture(tIn, vUv) * uScale; }`,
    { tIn: { value: null }, uScale: { value: 1 } });
}
// accumulation of sub-frames: colour is summed (weight 1/K), view depth keeps the nearest value (for the DoF fill)
export function makeAccumPass() {
  const p = new Pass(/* glsl */`precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D tIn; uniform float uW;
void main() { o = vec4(texture(tIn, vUv).rgb * uW, uW); }`, { tIn: { value: null }, uW: { value: 1 } }, { blending: THREE.CustomBlending });
  p.material.blendEquation = THREE.AddEquation; p.material.blendSrc = THREE.OneFactor; p.material.blendDst = THREE.OneFactor;
  return p;
}
export function makeMinPass() {
  const p = new Pass(/* glsl */`precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D tIn;
void main() { o = vec4(texture(tIn, vUv).r, 0.0, 0.0, 1.0); }`, { tIn: { value: null } }, { blending: THREE.CustomBlending });
  p.material.blendEquation = THREE.MinEquation; p.material.blendSrc = THREE.OneFactor; p.material.blendDst = THREE.OneFactor;
  return p;
}

// ---------------------------------------------------------------------------------------------------------------
// Depth of field "fill" gather. The lens is already sampled by the accumulation (true parallax and occlusion); this pass
// spreads each of those discrete aperture samples over its share of the aperture so the bokeh is continuous.
export function makeDofPass() {
  return new Pass(COMMON + /* glsl */`
in vec2 vUv; out vec4 o;
uniform sampler2D tColor; uniform sampler2D tViewZ; uniform vec2 uTexel;
uniform float uFocus; uniform float uCocScale;   // coc(px) = uCocScale * |z - focus| / z
uniform float uMaxCoc; uniform float uFill; uniform float uAnamorphic;
const int TAPS = 72;
float cocAt(float z) { return clamp(uCocScale * abs(z - uFocus) / max(z, 1e-4), 0.0, uMaxCoc) * uFill; }
void main() {
  float zc = texture(tViewZ, vUv).r; float cc = cocAt(zc);
  vec3 cen = texture(tColor, vUv).rgb;
  float rad = max(cc, 0.0);
  // let nearer, blurrier neighbours bleed over us: probe a sparse ring for the largest foreground CoC
  float nearMax = 0.0;
  for (int i = 0; i < 8; i++) { float a = float(i) * 0.785398 + 0.3; vec2 uv = vUv + vec2(cos(a), sin(a)) * uTexel * uMaxCoc * uFill * 0.6; float z = texture(tViewZ, uv).r; if (z < zc) nearMax = max(nearMax, cocAt(z)); }
  rad = max(rad, nearMax);
  if (rad < 0.6) { o = vec4(cen, 1.0); return; }
  vec3 sum = cen; float ws = 1.0;
  float rot = ign(gl_FragCoord.xy) * 6.2831853;
  for (int i = 0; i < TAPS; i++) {
    float fi = float(i) + 0.5; float r = sqrt(fi / float(TAPS)) * rad; float a = fi * 2.39996323 + rot;
    vec2 off = vec2(cos(a) * uAnamorphic, sin(a)) * r;
    vec2 uv = vUv + off * uTexel;
    float z = texture(tViewZ, uv).r; float cs = cocAt(z);
    // a sample contributes if its own blur disc reaches us; background samples are limited by OUR coc (no bleeding onto sharp foreground)
    float reach = z < zc ? cs : min(cs, cc);
    float w = smoothstep(r - 1.0, r + 1.0, reach + 0.5);
    vec3 c = texture(tColor, uv).rgb;
    w *= 1.0 + 0.6 * min(luma(c), 8.0);              // slight highlight emphasis => bokeh discs read as light
    sum += c * w; ws += w;
  }
  o = vec4(sum / ws, 1.0);
}
`, { tColor: { value: null }, tViewZ: { value: null }, uTexel: { value: new THREE.Vector2() }, uFocus: { value: 1 }, uCocScale: { value: 0 }, uMaxCoc: { value: 40 }, uFill: { value: 1 }, uAnamorphic: { value: 1 } });
}

// ---------------------------------------------------------------------------------------------------------------
// Bloom: 13-tap downsample chain + 9-tap tent upsample (energy conserving, no threshold; a soft knee keeps skin clean).
export function makeBloomDown() {
  return new Pass(COMMON + /* glsl */`
in vec2 vUv; out vec4 o; uniform sampler2D tIn; uniform vec2 uTexel; uniform float uKnee; uniform float uFirst;
vec3 pre(vec3 c) { if (uFirst < 0.5) return c; float l = luma(c); float k = max(l - uKnee, 0.0); return c * (k / max(l, 1e-4)) ; }
void main() {
  vec2 t = uTexel;
  vec3 a = pre(texture(tIn, vUv + t * vec2(-2, 2)).rgb), b = pre(texture(tIn, vUv + t * vec2(0, 2)).rgb), c = pre(texture(tIn, vUv + t * vec2(2, 2)).rgb);
  vec3 d = pre(texture(tIn, vUv + t * vec2(-2, 0)).rgb), e = pre(texture(tIn, vUv).rgb), f = pre(texture(tIn, vUv + t * vec2(2, 0)).rgb);
  vec3 g = pre(texture(tIn, vUv + t * vec2(-2, -2)).rgb), h = pre(texture(tIn, vUv + t * vec2(0, -2)).rgb), i = pre(texture(tIn, vUv + t * vec2(2, -2)).rgb);
  vec3 j = pre(texture(tIn, vUv + t * vec2(-1, 1)).rgb), k = pre(texture(tIn, vUv + t * vec2(1, 1)).rgb), l = pre(texture(tIn, vUv + t * vec2(-1, -1)).rgb), m = pre(texture(tIn, vUv + t * vec2(1, -1)).rgb);
  vec3 r = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  o = vec4(min(r, vec3(64.0)), 1.0);
}
`, { tIn: { value: null }, uTexel: { value: new THREE.Vector2() }, uKnee: { value: 0.8 }, uFirst: { value: 0 } });
}
export function makeBloomUp() {
  return new Pass(/* glsl */`precision highp float;
in vec2 vUv; out vec4 o; uniform sampler2D tIn; uniform sampler2D tPrev; uniform vec2 uTexel; uniform float uRadius; uniform float uMix;
void main() {
  vec2 t = uTexel * uRadius;
  vec3 s = texture(tIn, vUv).rgb * 4.0;
  s += (texture(tIn, vUv + vec2(t.x, 0)).rgb + texture(tIn, vUv - vec2(t.x, 0)).rgb + texture(tIn, vUv + vec2(0, t.y)).rgb + texture(tIn, vUv - vec2(0, t.y)).rgb) * 2.0;
  s += texture(tIn, vUv + t).rgb + texture(tIn, vUv - t).rgb + texture(tIn, vUv + vec2(t.x, -t.y)).rgb + texture(tIn, vUv + vec2(-t.x, t.y)).rgb;
  o = vec4(mix(texture(tPrev, vUv).rgb, s / 16.0, uMix), 1.0);
}
`, { tIn: { value: null }, tPrev: { value: null }, uTexel: { value: new THREE.Vector2() }, uRadius: { value: 1.0 }, uMix: { value: 0.5 } });
}

// ---------------------------------------------------------------------------------------------------------------
// Final: lens (chromatic aberration, vignette, halation), exposure, filmic tone map, grade, grain, sRGB, dither.
export function makeFinalPass() {
  return new Pass(COMMON + /* glsl */`
in vec2 vUv; out vec4 o;
uniform sampler2D tColor; uniform sampler2D tBloom; uniform sampler2D tB; uniform float uMixB; // optional second shot for dissolves
uniform vec2 uRes; uniform float uExposure; uniform float uBloom; uniform float uCA; uniform float uVignette; uniform float uGrain; uniform float uFrame;
uniform vec3 uLift; uniform vec3 uGamma; uniform vec3 uGain; uniform float uSaturation; uniform float uContrast; uniform vec3 uTint; uniform float uToe;
uniform vec3 uShadowTint; uniform vec3 uHighlightTint; uniform float uFlash; uniform sampler2D tOverlay; uniform float uOverlay;
// AgX-like filmic curve (Troy Sobotka's AgX, minimal fit by B. Wrensch)
vec3 agxDefaultContrastApprox(vec3 x) { vec3 x2 = x * x; vec3 x4 = x2 * x2; return + 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232; }
vec3 agx(vec3 val) {
  const mat3 agx_mat = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  const float min_ev = -12.47393; const float max_ev = 4.026069;
  val = agx_mat * val; val = clamp(log2(max(val, vec3(1e-10))), min_ev, max_ev); val = (val - min_ev) / (max_ev - min_ev);
  return agxDefaultContrastApprox(val);
}
vec3 agxEotf(vec3 val) {
  const mat3 agx_mat_inv = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  val = agx_mat_inv * val; return val;   // result is display-linear-ish sRGB encoded (already "sRGB 2.2-like")
}
vec3 sampleHDR(vec2 uv) { vec3 c = texture(tColor, uv).rgb; if (uMixB > 0.0) c = mix(c, texture(tB, uv).rgb, uMixB); return c; }
void main() {
  vec2 c = vUv - 0.5; float r2 = dot(c * vec2(uRes.x / uRes.y, 1.0), c * vec2(uRes.x / uRes.y, 1.0));
  // lateral chromatic aberration grows with r^2
  vec2 caOff = c * r2 * uCA;
  vec3 hdr; hdr.r = sampleHDR(vUv + caOff).r; hdr.g = sampleHDR(vUv).g; hdr.b = sampleHDR(vUv - caOff).b;
  vec3 bloom = texture(tBloom, vUv).rgb;
  hdr += bloom * uBloom * vec3(1.06, 0.98, 0.96);               // additive bloom with a faint warm halation
  hdr *= uExposure * uTint;
  hdr *= 1.0 - uVignette * smoothstep(0.08, 0.95, r2 * 1.9);
  hdr += uFlash;
  // tone map
  vec3 ldr = agx(hdr);
  // grade in the log-ish AgX space: lift / gamma / gain, contrast about mid grey, saturation, split toning
  float l = luma(ldr);
  ldr = mix(vec3(l), ldr, uSaturation);
  ldr = (ldr - 0.5) * uContrast + 0.5;
  ldr = ldr * uGain + uLift * (1.0 - ldr);
  ldr = pow(max(ldr, 0.0), 1.0 / uGamma);
  l = luma(ldr);
  ldr += uShadowTint * (1.0 - smoothstep(0.0, 0.5, l)) + uHighlightTint * smoothstep(0.5, 1.0, l);
  ldr = agxEotf(ldr);
  ldr = clamp(ldr, 0.0, 1.0);
  ldr = pow(ldr, vec3(2.2));                                     // AgX output is gamma-2.2 encoded -> linear
  // film grain (luminance dependent, per-frame)
  float g = (hash12(gl_FragCoord.xy + uFrame * vec2(37.0, 17.0)) + hash12(gl_FragCoord.yx * 1.31 + uFrame * vec2(11.0, 53.0)) - 1.0);
  float lum = luma(ldr); ldr += g * uGrain * (0.25 + 0.75 * sqrt(clamp(lum, 0.0, 1.0))) * (1.0 - 0.6 * lum);
  // sRGB OETF
  vec3 srgb = mix(ldr * 12.92, 1.055 * pow(max(ldr, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, ldr));
  // triangular dither to kill banding in the 8-bit output
  float d = (hash12(gl_FragCoord.xy + 0.5 + uFrame * 3.1) + hash12(gl_FragCoord.xy * 1.7 + 7.3 + uFrame * 5.7) - 1.0) / 255.0;
  srgb = clamp(srgb + d, 0.0, 1.0);
  if (uOverlay > 0.0) { vec4 ov = texture(tOverlay, vUv); srgb = srgb * (1.0 - ov.a * uOverlay) + ov.rgb * uOverlay; }   // premultiplied, display referred
  o = vec4(srgb, 1.0);
}
`, { tOverlay: { value: null }, uOverlay: { value: 0 }, tColor: { value: null }, tBloom: { value: null }, tB: { value: null }, uMixB: { value: 0 }, uRes: { value: new THREE.Vector2() }, uExposure: { value: 1 }, uBloom: { value: 0.06 }, uCA: { value: 0.006 }, uVignette: { value: 0.25 },
     uGrain: { value: 0.018 }, uFrame: { value: 0 }, uLift: { value: new THREE.Vector3(0, 0, 0) }, uGamma: { value: new THREE.Vector3(1, 1, 1) }, uGain: { value: new THREE.Vector3(1, 1, 1) },
     uSaturation: { value: 1 }, uContrast: { value: 1 }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uToe: { value: 0 }, uShadowTint: { value: new THREE.Vector3(0, 0, 0) }, uHighlightTint: { value: new THREE.Vector3(0, 0, 0) }, uFlash: { value: 0 } });
}
