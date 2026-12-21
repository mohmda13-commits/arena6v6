// Saudi customer: head scan (Lee Perry-Smith, CC-BY 3.0, Infinite Realities) dressed procedurally in
// a red/white shemagh with black agal, white thobe with collar & placket, and a shell-textured beard.
// Units: head-mesh units (≈5.7 cm); the returned group is scaled to metres.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { NOISE } from '../engine/glsl.js';
import { mulberry32 } from '../engine/noise.js';

export const HEAD_SCALE = 0.057;
const NECK_PIVOT = new THREE.Vector3(0, -1.2, -0.5);

// ---------------------------------------------------------------- textures
function shemaghTexture() {
  const S = 2048; const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
  g.fillStyle = '#f3f0ea'; g.fillRect(0, 0, S, S);
  const red = '#b3121f';
  const cell = 32; // pattern cell (px)
  for (let y = 0; y < S; y += cell) for (let x = 0; x < S; x += cell) {
    g.fillStyle = red;
    // houndstooth-like motif: small square + diagonal teeth
    g.fillRect(x + 3, y + 3, 14, 14);
    g.fillRect(x + 17, y + 9, 12, 3); g.fillRect(x + 9, y + 17, 3, 12);
    g.beginPath(); g.moveTo(x + 17, y + 3); g.lineTo(x + 27, y + 3); g.lineTo(x + 17, y + 13); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(x + 3, y + 17); g.lineTo(x + 13, y + 17); g.lineTo(x + 3, y + 27); g.closePath(); g.fill();
    g.fillRect(x + 21, y + 21, 7, 7);
  }
  // border bands near v=1 (hem) with thicker stripes
  for (const [y0, h] of [[S - 150, 26], [S - 104, 10], [S - 82, 34], [S - 34, 10]]) { g.fillStyle = red; g.fillRect(0, y0, S, h); }
  // woven texture noise
  const id = g.getImageData(0, 0, S, S); const d = id.data; const r = mulberry32(5);
  for (let i = 0; i < d.length; i += 4) { const px = (i / 4) % S, py = Math.floor(i / 4 / S); const w = ((px >> 1) + (py >> 1)) & 1 ? 6 : -6; const n = (r() - 0.5) * 10 + w; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  g.putImageData(id, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}

// ---------------------------------------------------------------- head radius sampler (for fitting cloth over the skull)
function headRadiusField(pos, center) {
  const TW = 96, TH = 48; const R = new Float32Array(TW * TH);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).sub(center);
    const l = v.length(); const th = Math.acos(THREE.MathUtils.clamp(v.y / l, -1, 1)); let ph = Math.atan2(v.x, v.z); if (ph < 0) ph += Math.PI * 2;
    const a = Math.min(TW - 1, Math.floor(ph / (Math.PI * 2) * TW)), b = Math.min(TH - 1, Math.floor(th / Math.PI * TH));
    R[b * TW + a] = Math.max(R[b * TW + a], l);
  }
  // dilate holes + smooth
  const T = new Float32Array(R.length);
  for (let it = 0; it < 4; it++) { for (let b = 0; b < TH; b++) for (let a = 0; a < TW; a++) { let m = 0, s = 0, n = 0; for (let db = -1; db <= 1; db++) for (let da = -1; da <= 1; da++) { const bb = Math.min(TH - 1, Math.max(0, b + db)), aa = (a + da + TW) % TW; const x = R[bb * TW + aa]; m = Math.max(m, x); if (x > 0) { s += x; n++; } } T[b * TW + a] = it < 2 ? m : (n ? s / n : 0); } R.set(T); }
  return (th, ph) => { ph = ((ph % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2); const a = Math.min(TW - 1, Math.floor(ph / (Math.PI * 2) * TW)), b = Math.min(TH - 1, Math.max(0, Math.floor(th / Math.PI * TH))); return R[b * TW + a]; };
}

// ---------------------------------------------------------------- shemagh (crown cap + drape + front flaps) as one parametric sheet
function capRadius(radiusAt, th, ph) {
  return radiusAt(th, ph) + 0.2 + 0.05 * Math.sin(th * 3.0) + 0.2 * Math.pow(Math.max(0, Math.cos(ph)), 4) * Math.sin(th) * 0.8;
}
function buildShemagh(radiusAt, C) {
  const NU = 160, NV = 90;
  const pos = [], uv = [], idx = [];
  const P = new THREE.Vector3();
  const r = mulberry32(9);
  const foldPh = Array.from({ length: 9 }, () => r() * 6.28);
  // u: around the head, 0..1 maps φ from +openF (left of face) through the back to -openF (right of face)
  // v: 0 = crown centre ... 1 = hem
  for (let j = 0; j <= NV; j++) {
    const v = j / NV;
    for (let i = 0; i <= NU; i++) {
      const u = i / NU;
      const front = Math.abs(u - 0.5) * 2; // 0 at back, 1 at the front edges
      const ph0 = Math.PI + (u - 0.5) * 2 * (Math.PI - 0.04); // full circle, seam at the face
      const df = Math.min(ph0, Math.PI * 2 - ph0); // angular distance from the face direction
      const thE = THREE.MathUtils.lerp(0.78, 1.9, THREE.MathUtils.smoothstep(df, 0.45, 1.35)); // cap edge: forehead line in front
      const vCap = 0.42;
      if (v <= vCap) {
        const th = (v / vCap) * thE; const ph = ph0;
        const dir = new THREE.Vector3(Math.sin(th) * Math.sin(ph), Math.cos(th), Math.sin(th) * Math.cos(ph));
        P.copy(C).addScaledVector(dir, capRadius(radiusAt, th, ph));
        // a soft rolled edge along the forehead/face opening
        const edge = THREE.MathUtils.smoothstep(v / vCap, 0.85, 1.0) * (1 - THREE.MathUtils.smoothstep(df, 1.1, 1.5));
        P.addScaledVector(dir, edge * 0.12);
      } else {
        // drape only beside/behind the face (front φ clamped to the cheek line), flaring over the shoulders
        const ph = df < 1.3 ? (ph0 < Math.PI ? 1.3 : Math.PI * 2 - 1.3) : ph0;
        const th = 1.9;
        const dir = new THREE.Vector3(Math.sin(th) * Math.sin(ph), Math.cos(th), Math.sin(th) * Math.cos(ph));
        const top = C.clone().addScaledVector(dir, capRadius(radiusAt, th, ph) + 0.04);
        const k = (v - vCap) / (1 - vCap);
        const drop = k * (7.2 + 1.6 * (1 - front));
        const flare = Math.sin(Math.min(1, k * 1.6) * Math.PI * 0.5) * (0.9 + 0.9 * (1 - front));
        const hd = new THREE.Vector3(Math.sin(ph), 0, Math.cos(ph));
        P.copy(top).addScaledVector(hd, flare);
        P.y -= drop;
        { // keep the cloth outside the shoulders/chest
          const rx = P.x, rz = P.z - BUST.ZC; const rr = Math.hypot(rx, rz); const pp = Math.atan2(rx, rz);
          const need = thobeRadius(P.y, pp) + 0.1;
          if (rr < need) { P.x = Math.sin(pp) * need; P.z = Math.cos(pp) * need + BUST.ZC; }
        }
        // front flaps: pull toward the chest and slightly inward
        const fz = Math.pow(front, 6);
        P.z += fz * k * 2.2; P.x *= 1 - fz * k * 0.35;
        // vertical folds growing with the drop
        let f = 0; for (let q = 0; q < 3; q++) f += Math.sin(u * (18 + q * 11) + foldPh[q]) * (0.18 / (q + 1));
        P.addScaledVector(hd, f * k * (0.6 + front));
      }
      pos.push(P.x, P.y, P.z); uv.push(u * 3.2, v * 0.65);
    }
  }
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const a = j * (NU + 1) + i, b = a + NU + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function clothMaterial(map, color = 0xffffff, rough = 0.85) {
  const m = new THREE.MeshPhysicalMaterial({ map, color, roughness: rough, sheen: 0.7, sheenRoughness: 0.6, sheenColor: new THREE.Color(1, 1, 1), side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vOP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvOP = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vOP;\n${NOISE}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { // woven micro-relief + soft creases
          vec3 p = vOP*1.6; float h = snoise(p)*0.6 + snoise(p*2.3)*0.25;
          vec3 dx = dFdx(vOP), dy = dFdy(vOP); float hx = dFdx(h), hy = dFdy(h);
          vec3 r1 = cross(dy, normal), r2 = cross(normal, dx); float det = dot(dx, r1);
          normal = normalize(abs(det)*normal - sign(det)*(hx*r1+hy*r2)*0.02);
        }`)
      .replace('#include <opaque_fragment>', `if (!gl_FrontFacing) outgoingLight *= 0.55;\n#include <opaque_fragment>`);
  };
  return m;
}

// ---------------------------------------------------------------- thobe (torso, collar, placket, sleeves)
const ss = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
// radial field of the scanned bust (neck/shoulders/chest) so the thobe and drape enclose it
let BUST = null;
function buildBustField(pos) {
  const NY = 48, NP = 72, Y0 = -4.2, Y1 = -0.9, ZC = -0.35;
  const R = new Float32Array(NY * NP);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i) - ZC;
    if (y < Y0 || y > Y1) continue;
    const r = Math.hypot(x, z); let ph = Math.atan2(x, z); if (ph < 0) ph += Math.PI * 2;
    const a = Math.min(NY - 1, Math.floor((y - Y0) / (Y1 - Y0) * NY)), b = Math.min(NP - 1, Math.floor(ph / (Math.PI * 2) * NP));
    R[a * NP + b] = Math.max(R[a * NP + b], r);
  }
  const T = new Float32Array(R.length);
  for (let it = 0; it < 6; it++) { for (let a = 0; a < NY; a++) for (let b = 0; b < NP; b++) { let m = 0, s2 = 0, n = 0; for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) { const aa = Math.min(NY - 1, Math.max(0, a + da)), bb = (b + db + NP) % NP; const x = R[aa * NP + bb]; m = Math.max(m, x); if (x > 0) { s2 += x; n++; } } T[a * NP + b] = it < 3 ? m : (n ? s2 / n : 0); } R.set(T); }
  BUST = { R, NY, NP, Y0, Y1, ZC };
}
function bustR(y, ph) {
  const B = BUST; ph = ((ph % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const yy = Math.min(B.Y1, Math.max(B.Y0, y));
  const a = Math.min(B.NY - 1, Math.floor((yy - B.Y0) / (B.Y1 - B.Y0) * B.NY)), b = Math.min(B.NP - 1, Math.floor(ph / (Math.PI * 2) * B.NP));
  return B.R[a * B.NP + b];
}
export function thobeRadius(y, ph) {
  // follow the bust (+cloth gap); below the scan continue as a torso tapering to the waist
  const base = bustR(y, ph) + 0.16;
  if (y >= BUST.Y0 + 0.2) return base;
  const k = ss(BUST.Y0 + 0.2, -14, y), k2 = ss(-14, -26.5, y);
  return bustR(BUST.Y0 + 0.2, ph) + 0.16 - k * 0.45 + k2 * 0.55;
}
function buildThobe() {
  const NU = 120, NV = 130;
  const pos = [], idx = [], uv = [];
  for (let j = 0; j <= NV; j++) {
    const v = j / NV; const y = -1.45 - v * 25.3;
    for (let i = 0; i <= NU; i++) {
      const ph = i / NU * Math.PI * 2;
      let r = thobeRadius(y, ph);
      r += Math.sin(ph * 13 + y * 0.4) * 0.05 * ss(-4.5, -12, y) + Math.sin(ph * 5 + 1.0) * 0.03;
      pos.push(Math.sin(ph) * r, y, Math.cos(ph) * r + BUST.ZC); uv.push(i / NU, v);
    }
  }
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const a = j * (NU + 1) + i, b = a + NU + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------- character
export async function buildCharacter() {
  const gltf = await new GLTFLoader().loadAsync('/assets/models/LeePerrySmith/LeePerrySmith.glb');
  const tl = new THREE.TextureLoader();
  const [map, nrm, spec] = await Promise.all(['Map-COL.jpg', 'Infinite-Level_02_Tangent_SmoothUV.jpg', 'Map-SPEC.jpg'].map((f) => tl.loadAsync('/assets/models/LeePerrySmith/' + f)));
  for (const t of [map, nrm, spec]) { t.flipY = false; t.anisotropy = 8; }
  map.colorSpace = THREE.SRGBColorSpace;
  let src; gltf.scene.traverse((o) => { if (o.isMesh) src = o; });
  const headGeo = src.geometry;
  headGeo.computeBoundingBox();
  buildBustField(headGeo.attributes.position);

  const root = new THREE.Group(); // metres
  const body = new THREE.Group(); body.scale.setScalar(HEAD_SCALE); root.add(body);

  // neck rotation applied in the vertex shader (linear blend toward the rotated head above the neck)
  const U = { uNeck: { value: new THREE.Matrix3() }, uPivot: { value: NECK_PIVOT.clone() }, uBrow: { value: 0 }, uSkinTint: { value: new THREE.Color(0.8, 0.58, 0.42) } };
  const skin = new THREE.MeshPhysicalMaterial({ map, normalMap: nrm, normalScale: new THREE.Vector2(0.8, 0.8), specularIntensityMap: spec, roughness: 0.56, sheen: 0.25, sheenColor: new THREE.Color(1, 0.75, 0.6), sheenRoughness: 0.5 });
  skin.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    const deform = `
      float wN = smoothstep(-2.2, -0.6, position.y);
      // brow raise (surprised deadpan)
      float browM = smoothstep(1.85, 2.25, position.y) * (1.0 - smoothstep(2.6, 3.1, position.y)) * smoothstep(1.2, 2.2, position.z) * (1.0 - smoothstep(1.4, 2.3, abs(position.x)));
      vec3 pB = position + vec3(0.0, 0.11, 0.02) * browM * uBrow;
      // open the (scanned closed) eyelids: recess an almond opening so the eyeballs show through
      { vec2 e = vec2(abs(position.x) - 0.66, position.y - 1.69); float ex = e.x/0.33; float ey = (e.y + 0.015)/(0.105*(1.0 - 0.3*ex*ex) + 1e-3);
        float ed = sqrt(ex*ex + ey*ey); float em = (1.0 - smoothstep(0.55, 1.0, ed)) * step(1.2, position.z);
        pB.z -= em * 0.5; pB.y += em * sign(e.y) * 0.03; }
      vec3 pr = uPivot + uNeck * (pB - uPivot);
      transformed = mix(pB, pr, wN);`;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat3 uNeck; uniform vec3 uPivot; uniform float uBrow;')
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n{ float wN0 = smoothstep(-2.2, -0.6, position.y); objectNormal = normalize(mix(objectNormal, uNeck*objectNormal, wN0)); }')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + deform);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vHP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvHP = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uSkinTint; varying vec3 vHP;')
      .replace('#include <map_fragment>', `#include <map_fragment>
 diffuseColor.rgb *= uSkinTint*1.12;
      { vec2 e = vec2(abs(vHP.x) - 0.66, vHP.y - 1.69); float ex = e.x/0.33; float ey = (e.y + 0.015)/(0.105*(1.0 - 0.3*ex*ex) + 1e-3); float ed = sqrt(ex*ex+ey*ey);
        float lash = smoothstep(0.55, 0.8, ed) * (1.0 - smoothstep(0.95, 1.25, ed)) * step(1.2, vHP.z);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06,0.04,0.03), lash*0.85 * (e.y > 0.0 ? 1.0 : 0.6)); } diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3,0.59,0.11)))*vec3(1.0,0.78,0.62), 0.15);`)
      .replace('#include <opaque_fragment>', `{ vec3 V = normalize(-vViewPosition); float f = pow(1.0-saturate(dot(normal,V)), 3.0); outgoingLight += diffuseColor.rgb*vec3(0.9,0.35,0.25)*f*0.25; }\n${window.__headDebug ? 'if (abs(fract(vHP.y*5.0+0.5)-0.5) < 0.04) outgoingLight = (abs(fract(vHP.y*0.5+0.25)-0.25)<0.05) ? vec3(1,0,0) : vec3(0,0.6,0); if (abs(fract(vHP.x*5.0+0.5)-0.5) < 0.03) outgoingLight = abs(vHP.x)<0.1 ? vec3(1,1,0) : vec3(0,0,1);' : ''}\n#include <opaque_fragment>`);
  };
  skin.customProgramCacheKey = () => 'skinNeck';
  const head = new THREE.Mesh(headGeo, skin); head.castShadow = head.receiveShadow = true;
  body.add(head);

  // beard: shells over the lower face (same deformation)
  const beardShells = [];
  const NSH = 14;
  for (let s = 1; s <= NSH; s++) {
    const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.035, 0.024, 0.016), roughness: 0.55, alphaTest: 0.5, transparent: false });
    const layer = s / NSH;
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\nuniform mat3 uNeck; uniform vec3 uPivot; uniform float uBrow; varying vec3 vOP;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vOP = position;
          vec3 pS = position + normal * ${(0.085 * layer).toFixed(4)};
          float wN = smoothstep(-2.2, -0.6, position.y);
          transformed = mix(pS, uPivot + uNeck*(pS - uPivot), wN);`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vOP;\n${NOISE}`)
        .replace('#include <alphatest_fragment>', `
          {
            vec3 p = vOP;
            // beard region: jaw line + chin + moustache, excluding lips and upper cheeks
            float ax = abs(p.x);
            float line = 0.3 + 0.62*smoothstep(0.75, 1.65, ax);                 // beard upper line rising to the sideburns
            float jaw = (1.0 - smoothstep(line - 0.06, line + 0.06, p.y)) * smoothstep(-0.75, -0.35, p.y + 0.35*smoothstep(0.0, 1.5, p.z));
            float must = smoothstep(0.62, 0.68, p.y) * (1.0 - smoothstep(0.8, 0.86, p.y + 0.12*ax)) * (1.0 - smoothstep(0.7, 0.9, ax));
            float lips = (1.0 - smoothstep(0.1, 0.16, abs(p.y - 0.47))) * (1.0 - smoothstep(0.62, 0.8, ax));
            float front = smoothstep(-1.2, -0.2, p.z);
            float mask = max(jaw, must) * front * (1.0 - lips);
            mask *= 0.75 + 0.25*snoise(p*6.0);
            float hairs = hash13(floor(p*80.0) + 0.37);
            float density = smoothstep(0.3, 0.9, mask) * (0.82 - pow(${layer.toFixed(3)}, 1.2)*0.75);
            diffuseColor.a = step(1.0 - density, hairs) * step(0.3, mask);
          }
          #include <alphatest_fragment>`);
    };
    m.customProgramCacheKey = () => 'beard' + s;
    const sm = new THREE.Mesh(headGeo, m); sm.castShadow = false;
    body.add(sm); beardShells.push(sm);
  }

  // shemagh + agal ride with the head (rigid in the rotated frame)
  const headRig = new THREE.Group(); body.add(headRig);
  // eyeballs placed behind the recessed lids; surface depth measured from the scan
  const eyeTex = (() => { const S = 512; const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
    g.fillStyle = '#cfc4b8'; g.fillRect(0, 0, S, S);
    const cx = S / 2, cy = S / 2;
    // sclera veins/shading toward the edges
    const sg = g.createRadialGradient(cx, cy, 60, cx, cy, 300); sg.addColorStop(0, 'rgba(0,0,0,0)'); sg.addColorStop(1, 'rgba(150,90,80,0.35)'); g.fillStyle = sg; g.fillRect(0, 0, S, S);
    g.save(); g.translate(cx, cy); g.scale(0.5, 1);
    const ir = g.createRadialGradient(0, 0, 10, 0, 0, 100); ir.addColorStop(0, '#2a160b'); ir.addColorStop(0.5, '#5a3418'); ir.addColorStop(0.88, '#2b1709'); ir.addColorStop(1, '#0e0804');
    g.fillStyle = ir; g.beginPath(); g.arc(0, 0, 100, 0, Math.PI * 2); g.fill();
    for (let i = 0; i < 70; i++) { const a = i / 70 * Math.PI * 2; g.strokeStyle = 'rgba(120,70,30,0.45)'; g.lineWidth = 3; g.beginPath(); g.moveTo(Math.cos(a) * 38, Math.sin(a) * 38); g.lineTo(Math.cos(a) * 92, Math.sin(a) * 92); g.stroke(); }
    g.fillStyle = '#040302'; g.beginPath(); g.arc(0, 0, 36, 0, Math.PI * 2); g.fill();
    g.restore();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
  const eyeMat = new THREE.MeshPhysicalMaterial({ map: eyeTex, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.03 });
  const eyes = [];
  const hp = headGeo.attributes.position;
  for (const sx of [-1, 1]) {
    let zs = -9; for (let i = 0; i < hp.count; i++) { const x = hp.getX(i), y = hp.getY(i); if (Math.abs(x - sx * 0.66) < 0.12 && Math.abs(y - 1.69) < 0.1) zs = Math.max(zs, hp.getZ(i)); }
    const R = 0.2;
    const eye = new THREE.Mesh(new THREE.SphereGeometry(R, 48, 32), eyeMat);
    eye.geometry.rotateY(-Math.PI / 2); // iris (texture centre, +X) turned to face +Z
    eye.userData.center = new THREE.Vector3(sx * 0.66, 1.68, zs - R - 0.035);
    eye.position.copy(eye.userData.center); headRig.add(eye); eyes.push(eye);
  }
  const C = new THREE.Vector3(0, 1.75, -0.35);
  const radiusAt = headRadiusField(headGeo.attributes.position, C);
  const shemTex = shemaghTexture();
  const shem = new THREE.Mesh(buildShemagh(radiusAt, C), clothMaterial(shemTex, 0xffffff, 0.88));
  shem.castShadow = shem.receiveShadow = true; headRig.add(shem);
  // agal: two black braided cords
  const agalMat = new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.55 });
  agalMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vUv2;').replace('#include <uv_vertex>', '#include <uv_vertex>\nvUv2 = uv;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vUv2;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { float b = sin(vUv2.x*900.0 + vUv2.y*6.2832*2.0); vec3 dx = dFdx(vec3(vUv2,0.0)), dy = dFdy(vec3(vUv2,0.0)); float hx = dFdx(b), hy = dFdy(b);
          normal = normalize(normal + (vec3(hx, hy, 0.0))*0.15); }`);
  };
  for (const [th0, tube] of [[0.66, 0.15], [0.5, 0.14]]) {
    const pts = [];
    for (let i = 0; i < 96; i++) {
      const ph = i / 96 * Math.PI * 2; const th = th0 + 0.13 * (-Math.cos(ph));
      const dir = new THREE.Vector3(Math.sin(th) * Math.sin(ph), Math.cos(th), Math.sin(th) * Math.cos(ph));
      pts.push(C.clone().addScaledVector(dir, capRadius(radiusAt, th, ph) + tube * 0.8));
    }
    const ring = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 200, tube, 16, true), agalMat);
    ring.castShadow = true; headRig.add(ring);
  }

  // thobe torso + collar
  const thobeMat = clothMaterial(null, 0xf2f0ec, 0.82);
  const thobe = new THREE.Mesh(buildThobe(), thobeMat); thobe.castShadow = thobe.receiveShadow = true; body.add(thobe);
  const cr = (bustR(-1.5, 0) + bustR(-1.5, Math.PI) + bustR(-1.5, Math.PI / 2) + bustR(-1.5, -Math.PI / 2)) / 4 + 0.16;
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(cr, cr + 0.05, 0.6, 64, 1, true), thobeMat); collar.position.set(0, -1.4, BUST.ZC); body.add(collar);
  const pz = thobeRadius(-3.0, 0) + BUST.ZC + 0.03; const placket = new THREE.Mesh(new THREE.BoxGeometry(0.4, 3.6, 0.06), thobeMat); placket.position.set(0, -3.4, pz); body.add(placket);
  for (const sx of [-1, 1]) {
    const sp = new THREE.Vector3(sx * (thobeRadius(-3.4, sx * Math.PI / 2) - 0.75), -3.3, BUST.ZC - 0.1);
    const pts = [sp, sp.clone().add(new THREE.Vector3(sx * 0.35, -2.5, 0.05)), sp.clone().add(new THREE.Vector3(sx * 0.55, -5.2, 0.2)), sp.clone().add(new THREE.Vector3(sx * 0.5, -8.5, 0.6)), sp.clone().add(new THREE.Vector3(sx * 0.35, -11.5, 1.0))];
    const curve = new THREE.CatmullRomCurve3(pts);
    const sg = new THREE.TubeGeometry(curve, 40, 1.05, 32, false);
    const sl = new THREE.Mesh(sg, thobeMat); sl.castShadow = sl.receiveShadow = true; body.add(sl);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(1.05, 32, 16), thobeMat); cap.position.copy(sp); cap.scale.set(1.05, 0.9, 1.0); body.add(cap);
  }
  const btnMat = new THREE.MeshPhysicalMaterial({ color: 0xdedad2, roughness: 0.25, clearcoat: 1 });
  for (let i = 0; i < 3; i++) { const y = -2.2 - i * 0.9; const bt = new THREE.Mesh(new THREE.SphereGeometry(0.08, 16, 10), btnMat); bt.scale.z = 0.4; bt.position.set(0, y, thobeRadius(y, 0) + BUST.ZC + 0.07); body.add(bt); }

  // pose API
  const q = new THREE.Quaternion(), m4 = new THREE.Matrix4();
  root.userData.pose = ({ yaw = 0, pitch = 0, roll = 0, brow = 0, gazeYaw = 0, gazePitch = 0 } = {}) => {
    eyes.forEach((e) => e.rotation.set(gazePitch, gazeYaw, 0, 'YXZ'));
    q.setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'));
    m4.makeRotationFromQuaternion(q);
    U.uNeck.value.setFromMatrix4(m4); U.uBrow.value = brow;
    headRig.position.copy(NECK_PIVOT); headRig.quaternion.copy(q);
    headRig.children.forEach((c) => { if (!c.userData.base) c.userData.base = c.position.clone(); c.position.copy(c.userData.base).sub(NECK_PIVOT); });
    headRig.updateMatrixWorld(true);
  };
  root.userData.pose({});
  root.userData.eyeLocal = new THREE.Vector3(0, 1.69, 2.0).multiplyScalar(HEAD_SCALE);
  return root;
}
