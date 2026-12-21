// Procedural popcorn kernel (Zea mays everta, pearl type) — geometry, interior field, hero material.
// Units: kernel height ~1.0, +Y = crown, -Y = tip cap, +Z = germ face.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { Simplex3, smoothstep, clamp } from '../engine/noise.js';
import { NOISE } from '../engine/glsl.js';

const SN = new Simplex3(7);

// Deform a unit-sphere point into the kernel surface.
export function kernelDeform(x, y, z, out = [0, 0, 0]) {
  // base ellipsoid
  let X = x * 0.385, Y = y * 0.5, Z = z * 0.272;
  const u = (y + 1) * 0.5; // 0 tip .. 1 crown
  // taper towards tip (stronger near the bottom), broaden shoulders
  const taper = 1 - 0.62 * Math.pow(clamp(1 - u * 1.55, 0, 1), 1.35);
  const shoulder = 1 + 0.07 * Math.sin(Math.PI * clamp((u - 0.35) / 0.65, 0, 1));
  X *= taper * shoulder; Z *= taper * (1 + 0.03 * Math.sin(Math.PI * u));
  // crown: gently domed, slightly flattened top with a soft asymmetric dent
  if (Y > 0.3) { const k = smoothstep(0.3, 0.5, Y); Y -= k * (0.035 * (X * X) / 0.02 * 0.12 + 0.012); }
  // blunt tip nub
  if (Y < -0.38) { const k = smoothstep(-0.38, -0.5, Y); Y = Y + k * 0.045; X *= 1 - 0.25 * k; Z *= 1 - 0.2 * k; }
  // germ depression on the +Z face (lower-centre)
  if (Z > 0) {
    const gx = X / 0.125, gy = (Y + 0.06) / 0.2;
    const g = Math.exp(-Math.pow(gx * gx + gy * gy, 1.6));
    Z -= 0.022 * g * smoothstep(0.0, 0.12, Z);
    // slight rim around the germ
    const rr = Math.sqrt(gx * gx + gy * gy);
    Z += 0.004 * Math.exp(-Math.pow((rr - 1.15) / 0.25, 2)) * smoothstep(0.0, 0.12, Z);
  }
  // organic asymmetry: lean + twist + low-frequency lumps
  X += 0.022 * Y * Y * 4 - 0.01 * Y;
  const tw = 0.12 * Y; const cx = Math.cos(tw), sx = Math.sin(tw);
  const X2 = X * cx - Z * sx, Z2 = X * sx + Z * cx; X = X2; Z = Z2;
  const n = SN.fbm(x * 1.3 + 3.1, y * 1.3, z * 1.3, 3) * 0.006 + SN.fbm(x * 4, y * 4, z * 4, 2) * 0.0012;
  const len = Math.hypot(X, Y, Z) || 1;
  out[0] = X + X / len * n; out[1] = Y + Y / len * n; out[2] = Z + Z / len * n;
  return out;
}

// Radius map over directions (equirect) for interior depth queries: R (surface radius), C (cos factor)
function buildRadiusMap(W = 256, H = 128) {
  const data = new Float32Array(W * H * 4);
  const q = [0, 0, 0], qa = [0, 0, 0], qb = [0, 0, 0];
  for (let j = 0; j < H; j++) {
    const th = (j + 0.5) / H * Math.PI;
    for (let i = 0; i < W; i++) {
      const ph = (i + 0.5) / W * Math.PI * 2;
      const dx = Math.sin(th) * Math.cos(ph), dy = Math.cos(th), dz = Math.sin(th) * Math.sin(ph);
      let sx = dx, sy = dy, sz = dz;
      for (let it = 0; it < 14; it++) {
        kernelDeform(sx, sy, sz, q);
        const l = Math.hypot(q[0], q[1], q[2]);
        sx += (dx - q[0] / l); sy += (dy - q[1] / l); sz += (dz - q[2] / l);
        const sl = Math.hypot(sx, sy, sz); sx /= sl; sy /= sl; sz /= sl;
      }
      kernelDeform(sx, sy, sz, q);
      const R = Math.hypot(q[0], q[1], q[2]);
      // numerical normal from two tangents on the sphere
      let tx = -sz, ty = 0, tz = sx; if (Math.abs(sy) > 0.99) { tx = 1; ty = 0; tz = 0; }
      let tl = Math.hypot(tx, ty, tz); tx /= tl; ty /= tl; tz /= tl;
      const bx = sy * tz - sz * ty, by = sz * tx - sx * tz, bz = sx * ty - sy * tx;
      const e = 1e-3;
      kernelDeform(sx + tx * e, sy + ty * e, sz + tz * e, qa);
      kernelDeform(sx + bx * e, sy + by * e, sz + bz * e, qb);
      const ax = qa[0] - q[0], ay = qa[1] - q[1], az = qa[2] - q[2];
      const cx2 = qb[0] - q[0], cy2 = qb[1] - q[1], cz2 = qb[2] - q[2];
      let nx = ay * cz2 - az * cy2, ny = az * cx2 - ax * cz2, nz = ax * cy2 - ay * cx2;
      const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      const C = Math.abs(nx * dx + ny * dy + nz * dz);
      const k = (j * W + i) * 4;
      data[k] = R; data[k + 1] = C; data[k + 2] = 0; data[k + 3] = 1;
    }
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType);
  tex.wrapS = THREE.RepeatWrapping; tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true;
  tex.userData = { data, W, H };
  return tex;
}

export function radiusAt(map, x, y, z) {
  const { data, W, H } = map.userData;
  const l = Math.hypot(x, y, z) || 1e-6;
  const th = Math.acos(clamp(y / l, -1, 1)); let ph = Math.atan2(z, x); if (ph < 0) ph += Math.PI * 2;
  const fx = ph / (Math.PI * 2) * W - 0.5, fy = th / Math.PI * H - 0.5;
  const i0 = Math.floor(fx), j0 = clamp(Math.floor(fy), 0, H - 1), tx = fx - i0;
  const j1 = clamp(j0 + 1, 0, H - 1), ty = clamp(fy - j0, 0, 1);
  const g = (i, j) => data[(j * W + ((i % W) + W) % W) * 4];
  return (g(i0, j0) * (1 - tx) + g(i0 + 1, j0) * tx) * (1 - ty) + (g(i0, j1) * (1 - tx) + g(i0 + 1, j1) * tx) * ty;
}

let _cache = null;
export function getKernelAssets(detail = 110) {
  if (_cache) return _cache;
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal'); g.deleteAttribute('uv');
  g = mergeVertices(g, 1e-6);
  const pos = g.attributes.position; const q = [0, 0, 0];
  const sphere = new Float32Array(pos.array.length);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    sphere[i * 3] = x; sphere[i * 3 + 1] = y; sphere[i * 3 + 2] = z;
    kernelDeform(x, y, z, q); pos.setXYZ(i, q[0], q[1], q[2]);
  }
  g.setAttribute('aSphere', new THREE.BufferAttribute(sphere, 3));
  g.computeVertexNormals();
  const rmap = buildRadiusMap();
  // thickness along inward normal
  const nrm = g.attributes.normal; const thick = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i), nx = nrm.getX(i), ny = nrm.getY(i), nz = nrm.getZ(i);
    let t = 0.01;
    for (; t < 1.2; t += 0.008) {
      const x = px - nx * t, y = py - ny * t, z = pz - nz * t;
      if (Math.hypot(x, y, z) > radiusAt(rmap, x, y, z)) break;
    }
    thick[i] = t;
  }
  g.setAttribute('aThick', new THREE.BufferAttribute(thick, 1));
  g.computeBoundingSphere();
  _cache = { geometry: g, radiusMap: rmap };
  return _cache;
}

// ---------------------------------------------------------------------------------------------
// GLSL: kernel exterior color/height + interior anatomy (shared by hero material & fragments)
export const KERNEL_GLSL = /* glsl */`
${NOISE}
uniform sampler2D uRadiusMap;
vec2 kRadius(vec3 q){ vec3 d = normalize(q); float th = acos(clamp(d.y,-1.0,1.0)); float ph = atan(d.z, d.x); if(ph<0.0) ph += 6.2831853;
  return texture(uRadiusMap, vec2(ph/6.2831853, th/3.14159265)).rg; }
float kDepth(vec3 q){ vec2 rc = kRadius(q); return (rc.x - length(q))*max(rc.y,0.25); }
float germMask(vec3 p){ // 1 on germ area of the exterior
  vec2 g = vec2(p.x/0.13, (p.y+0.065)/0.205); float r = length(g) + snoise(p*14.0)*0.08;
  return (1.0 - smoothstep(0.6, 1.05, r)) * smoothstep(0.03, 0.12, p.z);
}
float tipMask(vec3 p){ return smoothstep(-0.405, -0.455, p.y); }
float kHeight(vec3 p){ // micro relief of pericarp (object space)
  float stri = snoise(vec3(p.x*140.0, p.y*7.0, p.z*140.0));         // longitudinal striations
  float fine = snoise(p*320.0)*0.3 + snoise(p*760.0)*0.12;           // pores / micro grain
  float lumps = fbm3(p*9.0);
  float h = stri*0.10 + fine*0.10 + lumps*0.12;
  float tip = tipMask(p); h = mix(h, snoise(vec3(p.x*60.0,p.y*240.0,p.z*60.0))*0.9 + snoise(p*400.0)*0.4, tip);
  return h;
}
vec3 kAlbedo(vec3 p, out float rough, out float cc){
  float germ = germMask(p); float tip = tipMask(p);
  float u = clamp(p.y+0.5, 0.0, 1.0);
  vec3 crown = vec3(0.95, 0.56, 0.035);
  vec3 side  = vec3(0.80, 0.29, 0.010);
  vec3 deep  = vec3(0.50, 0.11, 0.004);
  float n1 = fbm3(p*4.0+3.0), n2 = snoise(vec3(p.x*30.0, p.y*3.0, p.z*30.0));
  vec3 c = mix(side, crown, smoothstep(0.35, 0.95, u + n1*0.15));
  c = mix(c, deep, smoothstep(0.25, 0.0, u)*0.6 + smoothstep(0.1, 0.8, abs(p.x)/0.42)*0.25);
  c *= 0.9 + 0.1*n2 + 0.08*n1;
  vec3 germC = mix(vec3(0.95, 0.62, 0.16), vec3(0.98, 0.72, 0.26), fbm3(p*25.0)*0.5+0.5);
  c = mix(c, germC, germ*0.6);
  vec3 tipC = mix(vec3(0.26, 0.15, 0.07), vec3(0.55, 0.40, 0.24), snoise(vec3(p.x*40.0,p.y*160.0,p.z*40.0))*0.5+0.5);
  c = mix(c, tipC, tip);
  rough = mix(0.24, 0.34, germ); rough = mix(rough, 0.85, tip);
  cc = mix(1.0, 0.6, germ)*(1.0-tip);
  return c;
}
// interior anatomy colour at object-space point q (for the cross-section cap)
vec3 kInterior(vec3 q, out float rough, out float sss, out float layerId){
  float d = kDepth(q);
  float vor1 = 0.0; vec3 vr = voronoi3(q*42.0); float cell = smoothstep(0.0, 0.06, vr.y - vr.x);
  vec3 vr2 = voronoi3(q*110.0); float cell2 = smoothstep(0.0, 0.05, vr2.y - vr2.x);
  // regions
  vec3 gq = (q - vec3(0.0,-0.13,0.075))/vec3(0.135, 0.215, 0.11); float germ = 1.0 - smoothstep(0.9, 1.0, length(gq));
  vec3 fq = (q - vec3(0.0, 0.13, -0.015))/vec3(0.17, 0.2, 0.115); float floury = 1.0 - smoothstep(0.75, 1.05, length(fq) + fbm3(q*9.0)*0.15);
  float tip = smoothstep(-0.36, -0.44, q.y);
  vec3 horny = mix(vec3(0.95, 0.62, 0.16), vec3(1.0, 0.74, 0.28), cell*0.6 + fbm3(q*14.0)*0.2);
  horny *= 0.78 + 0.22*cell;
  vec3 flour = mix(vec3(0.96, 0.92, 0.82), vec3(1.0, 0.98, 0.93), cell2);
  flour *= 0.85 + 0.15*cell2;
  vec3 germc = mix(vec3(0.95, 0.83, 0.52), vec3(0.99, 0.92, 0.70), fbm3(q*30.0)*0.5+0.5);
  float scut = smoothstep(0.78, 0.9, length(gq))*germ; germc = mix(germc, vec3(0.80, 0.58, 0.25), scut*0.7);
  vec3 axq = (q - vec3(0.0,-0.15,0.11))/vec3(0.035,0.13,0.035); float axis = 1.0 - smoothstep(0.8,1.0,length(axq));
  germc = mix(germc, vec3(1.0, 0.95, 0.78), axis*0.8);
  vec3 c = horny; rough = 0.35; sss = 1.0; layerId = 2.0;
  c = mix(c, flour, floury); rough = mix(rough, 0.75, floury); sss = mix(sss, 0.25, floury); layerId = mix(layerId, 3.0, step(0.5, floury));
  c = mix(c, germc, germ); rough = mix(rough, 0.6, germ); sss = mix(sss, 0.5, germ); layerId = mix(layerId, 4.0, step(0.5, germ));
  vec3 tipc = mix(vec3(0.35, 0.22, 0.12), vec3(0.62, 0.48, 0.32), snoise(vec3(q.x*50.0,q.y*200.0,q.z*50.0))*0.5+0.5);
  c = mix(c, tipc, tip); rough = mix(rough, 0.9, tip);
  // aleurone + pericarp bands
  float aleu = smoothstep(0.012, 0.016, d)*(1.0-smoothstep(0.022, 0.027, d));
  c = mix(c, vec3(0.75, 0.45, 0.1), aleu*0.85);
  float peri = 1.0 - smoothstep(0.009, 0.013, d);
  c = mix(c, vec3(0.9, 0.38, 0.04), peri); rough = mix(rough, 0.2, peri);
  if (peri > 0.5) layerId = 1.0;
  return c;
}
`;

/**
 * Hero kernel material. uniforms:
 *  uCap (0/1): render back faces as cross-section cap on uCapPlane (world space, normal.xyz, constant w)
 *  uThermal: 0..1 heat front (inside-out visualization) ; uCrack: crack lines 0..1 ; uWet: oil film
 */
export function makeKernelMaterial(radiusMap, opts = {}) {
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, roughness: 0.3, metalness: 0.0, clearcoat: 1.0, clearcoatRoughness: 0.06,
    ior: 1.5, specularIntensity: 1.0, side: opts.side ?? THREE.FrontSide, envMapIntensity: 0.75
  });
  const U = {
    uRadiusMap: { value: radiusMap }, uNM: { value: new THREE.Matrix3() }, uObjInv: { value: new THREE.Matrix4() },
    uCap: { value: 0 }, uCapPlane: { value: new THREE.Vector4(0, 0, 1, 0) }, uProj: { value: new THREE.Matrix4() }, uView: { value: new THREE.Matrix4() },
    uSssColor: { value: new THREE.Color(1.0, 0.42, 0.05) }, uSssStrength: { value: 1.0 },
    uL0Dir: { value: new THREE.Vector3(0, 0, 1) }, uL0Col: { value: new THREE.Color(1, 1, 1) },
    uL1Dir: { value: new THREE.Vector3(0, 0, -1) }, uL1Col: { value: new THREE.Color(1, 0.6, 0.3) },
    uThermal: { value: 0 }, uThermalColor: { value: new THREE.Color(1.0, 0.25, 0.04) },
    uCrack: { value: 0 }, uCrackOrigin: { value: new THREE.Vector3(0.0, 0.32, 0.18) },
    uBumpScale: { value: 1.0 }, uTime: { value: 0 }, uInnerGlow: { value: 0 }, uMoist: { value: 0 }, uBulge: { value: 0 }, uTremble: { value: 0 }
  };
  mat.userData.uniforms = U;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float aThick; attribute vec3 aSphere; varying vec3 vObj; varying float vThick; varying vec3 vWorld;\nuniform float uBulge, uTime, uTremble;\n${NOISE}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vObj = position; vThick = aThick;
        // pressure bulge + micro tremor (object space, along normal)
        float bul = uBulge*(0.6+0.4*snoise(position*3.0+uTime*0.3));
        float trem = uTremble*snoise(position*7.0 + vec3(uTime*37.0));
        transformed += normal*(bul*0.03 + trem*0.004);`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>\n vWorld = (modelMatrix*vec4(transformed,1.0)).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vObj; varying float vThick; varying vec3 vWorld;
        uniform mat3 uNM; uniform mat4 uObjInv, uProj, uView; uniform float uCap, uSssStrength, uThermal, uCrack, uBumpScale, uTime, uInnerGlow, uMoist;
        uniform vec4 uCapPlane; uniform vec3 uSssColor, uL0Dir, uL0Col, uL1Dir, uL1Col, uThermalColor, uCrackOrigin;
        ${KERNEL_GLSL}
        float gCrackK = 0.0; float gIsCap = 0.0; vec3 gCapObj = vec3(0.0); vec3 gCapWorld = vec3(0.0); float gRough = 0.3; float gCC = 1.0; float gSss = 1.0; float gLayer = 0.0;
        float crackLines(vec3 p){
          if (uCrack <= 0.001) return 0.0;
          vec3 pw = p + vec3(snoise(p*14.0), snoise(p*14.0+7.3), snoise(p*14.0+3.1))*0.012;
          vec3 v = voronoi3(pw*9.0 + 2.0); float edge = 1.0 - smoothstep(0.0, 0.012, v.y - v.x);
          vec3 v2 = voronoi3(pw*26.0); float e2 = 1.0 - smoothstep(0.0, 0.01, v2.y - v2.x);
          float keep = smoothstep(0.05, 0.35, snoise(pw*5.0 + 1.7)*0.5 + 0.5);      // only some cell walls crack
          float keep2 = smoothstep(0.35, 0.6, snoise(pw*11.0 + 4.2)*0.5 + 0.5);
          float dd = distance(p, uCrackOrigin);
          float reach = smoothstep(uCrack*0.55, uCrack*0.55 - 0.12, dd);
          float reach2 = smoothstep(uCrack*0.35, uCrack*0.35 - 0.08, dd);
          return max(edge*keep*reach, e2*keep2*reach2*0.45)*smoothstep(0.0,0.1,uCrack);
        }`)
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', `vec4 diffuseColor = vec4( diffuse, opacity );
        if (uCap > 0.5 && !gl_FrontFacing) {
          vec3 ro = cameraPosition; vec3 rd = normalize(vWorld - cameraPosition);
          float t = -(dot(uCapPlane.xyz, ro) + uCapPlane.w)/dot(uCapPlane.xyz, rd);
          gCapWorld = ro + rd*t; gCapObj = (uObjInv*vec4(gCapWorld,1.0)).xyz; gIsCap = 1.0;
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (gIsCap > 0.5) {
          diffuseColor.rgb = kInterior(gCapObj, gRough, gSss, gLayer);
          // thermal front creeping from outside (depth 0) inwards
          float dd = kDepth(gCapObj);
          float heatFront = smoothstep(uThermal*0.32, uThermal*0.32 - 0.06, dd)*step(0.001,uThermal);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb*vec3(1.25,0.75,0.5) + uThermalColor*0.25, heatFront*0.85);
        } else {
          diffuseColor.rgb = kAlbedo(vObj, gRough, gCC);
          float ck = crackLines(vObj); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0,0.9,0.7), ck*0.75); gCrackK = ck;
          gRough = mix(gRough, 0.6, ck);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n roughnessFactor = gRough;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (gIsCap > 0.5) {
          normal = normalize((uView*vec4(-uCapPlane.xyz,0.0)).xyz);
          // starch-cell relief on the cut face
          vec3 vr = voronoi3(gCapObj*42.0); float hh = smoothstep(0.0,0.08, vr.y-vr.x);
          vec3 tx = normalize(cross(normal, vec3(0.0,1.0,0.0)+vec3(1e-3))); vec3 ty = cross(normal, tx);
          normal = normalize(normal + (tx*dFdx(hh)+ty*dFdy(hh))*0.0);
        } else {
          float e = 0.0012; vec3 p = vObj;
          float h0 = kHeight(p);
          vec3 gr = vec3(kHeight(p+vec3(e,0,0))-h0, kHeight(p+vec3(0,e,0))-h0, kHeight(p+vec3(0,0,e))-h0)/e;
          vec3 gv = normalize(uNM*gr)*length(gr);
          vec3 nb = normal - (gv - dot(gv, normal)*normal)*0.0011*uBumpScale;
          float ck = crackLines(vObj);
          normal = normalize(nb);
        }`)
      .replace('#include <clearcoat_normal_fragment_begin>', `#include <clearcoat_normal_fragment_begin>`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        material.clearcoat *= (gIsCap > 0.5 ? 0.0 : gCC);
        if (gIsCap > 0.5) { material.clearcoat = 0.0; }`)
      .replace('#include <opaque_fragment>', `
        {
          // subsurface translucency (pericarp + horny endosperm glow), thickness driven
          vec3 V = normalize(-vViewPosition); vec3 N = normal;
          float thin = gIsCap > 0.5 ? 0.5 : exp(-vThick*7.0);
          vec3 sss = vec3(0.0);
          vec3 L0 = normalize((uView*vec4(uL0Dir,0.0)).xyz), L1 = normalize((uView*vec4(uL1Dir,0.0)).xyz);
          sss += uL0Col*pow(saturate(dot(V, -normalize(L0 + N*0.35))), 2.5);
          sss += uL1Col*pow(saturate(dot(V, -normalize(L1 + N*0.5))), 1.6)*2.4;
          sss += (uL0Col+uL1Col)*0.35*pow(1.0-saturate(dot(V,N)), 3.0);
          vec3 base = gIsCap > 0.5 ? diffuseColor.rgb : uSssColor;
          outgoingLight += sss*base*thin*uSssStrength*(gIsCap > 0.5 ? gSss*0.35 : 1.0);
          // soft wrap glow so shadowed sides keep a warm translucent fill
          outgoingLight += base*uSssStrength*0.025*(0.3+0.7*thin)*(uL0Col+uL1Col)*0.5*(1.0-gIsCap*0.5);
          outgoingLight += uThermalColor*uInnerGlow*(0.3+thin)*(1.0-gIsCap);
          outgoingLight += vec3(1.0,0.55,0.18)*gCrackK*(0.4+uInnerGlow*1.6)*(1.0-gIsCap);
        }
        #include <opaque_fragment>
        if (gIsCap > 0.5) { vec4 cp = uProj*uView*vec4(gCapWorld,1.0); gl_FragDepth = clamp(cp.z/cp.w*0.5+0.5, 0.0, 1.0); }
        else { gl_FragDepth = gl_FragCoord.z; }`);
  };
  mat.customProgramCacheKey = () => 'kernelHero' + (opts.key || '');
  return mat;
}

// keep per-object matrices in sync (call from mesh.onBeforeRender)
export function bindKernelMatrices(mesh, camera) {
  const U = mesh.material.userData.uniforms;
  const mv = new THREE.Matrix4().multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
  U.uNM.value.getNormalMatrix(mv);
  U.uObjInv.value.copy(mesh.matrixWorld).invert();
  U.uProj.value.copy(camera.projectionMatrix);
  U.uView.value.copy(camera.matrixWorldInverse);
}

export function makeKernelMesh(opts = {}) {
  const { geometry, radiusMap } = getKernelAssets();
  const mat = makeKernelMaterial(radiusMap, opts);
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.onBeforeRender = (r, s, cam) => bindKernelMatrices(mesh, cam);
  return mesh;
}
