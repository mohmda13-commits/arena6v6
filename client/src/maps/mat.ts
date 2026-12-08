// Materials for the map: built-in Standard (Lambert on low) materials patched to sample a texture
// array by a per-vertex layer (albedo + roughness in alpha, tangent-space normals via screen-space
// derivatives), a terrain variant blending sand and river gravel, decals and alpha-tested foliage.
import * as THREE from 'three';
import type { KitCtx } from './kit';
import { L, type TexSet } from './tex';

const TBN = `
mat3 arrTangentFrame(vec3 eye_pos, vec3 surf_norm, vec2 uv) {
  vec3 q0 = dFdx(eye_pos.xyz); vec3 q1 = dFdy(eye_pos.xyz);
  vec2 st0 = dFdx(uv.st); vec2 st1 = dFdy(uv.st);
  vec3 N = surf_norm; vec3 q1perp = cross(q1, N); vec3 q0perp = cross(N, q0);
  vec3 T = q1perp * st0.x + q0perp * st1.x; vec3 B = q1perp * st0.y + q0perp * st1.y;
  float det = max(dot(T, T), dot(B, B)); float scale = (det == 0.0) ? 0.0 : inversesqrt(det);
  return mat3(T * scale, B * scale, N);
}`;

// cheap value noise for the terrain's anti-tiling blend and macro variation
const NOISE = `
float arrHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float arrNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(arrHash(i), arrHash(i + vec2(1.0, 0.0)), f.x), mix(arrHash(i + vec2(0.0, 1.0)), arrHash(i + vec2(1.0, 1.0)), f.x), f.y); }
const mat2 ARR_ROT = mat2(0.8, 0.6, -0.6, 0.8);`;

export type ArrKind = 'main' | 'flat' | 'terrain';

/** texture-array material; 'flat' = polygon offset (roads, floor finishes), 'terrain' = sand/gravel blend */
export function arrayMaterial(ctx: KitCtx, tex: TexSet, kind: ArrKind, lambert: boolean): THREE.Material {
  const useN = !lambert && !!tex.normal;
  const m: THREE.Material = lambert ? new THREE.MeshLambertMaterial({ vertexColors: true }) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  if (kind === 'flat') { m.polygonOffset = true; m.polygonOffsetFactor = -1; m.polygonOffsetUnits = -2; }
  // shadow casters render their lit faces: no light leaking where slabs meet walls (normalBias handles acne)
  if (kind === 'main') m.shadowSide = THREE.FrontSide;
  m.userData.textures = [tex.albedo, tex.normal].filter(Boolean);
  const terrain = kind === 'terrain';
  m.onBeforeCompile = (sh) => {
    sh.uniforms.tAlb = { value: tex.albedo };
    if (useN) sh.uniforms.tNrm = { value: tex.normal };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float layer;\nvarying vec3 vTex;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvTex = vec3(uv, layer);');
    let samp: string;
    if (terrain) {
      // two differently rotated/scaled sand samples blended by noise hide the 6 m repeat
      samp = `
        vec2 uvB = ARR_ROT * vTex.xy * 0.73 + vec2(0.31, 0.17);
        float bn = smoothstep(0.3, 0.7, arrNoise(vTex.xy * 0.29));
        vec4 tA = mix(texture(tAlb, vec3(vTex.xy, ${L.sand}.0)), texture(tAlb, vec3(uvB, ${L.sand}.0)), bn);
        vec4 tB = texture(tAlb, vec3(vTex.xy * 1.35, ${L.gravel}.0));
        float macro = arrNoise(vTex.xy * 0.07 + 3.1) * 0.65 + arrNoise(vTex.xy * 0.23 + 7.7) * 0.35;
        vec4 texA = mix(tA, tB, clamp(vTex.z, 0.0, 1.0));
        diffuseColor.rgb *= texA.rgb * (0.86 + 0.26 * macro);`;
    } else samp = 'vec4 texA = texture(tAlb, vTex); diffuseColor.rgb *= texA.rgb;';
    let nrm = '';
    if (useN) {
      nrm = terrain
        ? `{ vec3 nA = texture(tNrm, vec3(vTex.xy, ${L.sand}.0)).xyz * 2.0 - 1.0; vec3 nA2 = texture(tNrm, vec3(uvB, ${L.sand}.0)).xyz * 2.0 - 1.0;
            nA2.xy = nA2.xy * ARR_ROT; vec3 nB = texture(tNrm, vec3(vTex.xy * 1.35, ${L.gravel}.0)).xyz * 2.0 - 1.0;
            vec3 mapN = mix(mix(nA, nA2, bn), nB, clamp(vTex.z, 0.0, 1.0)); mapN.xy *= 0.6;
            mat3 tbn = arrTangentFrame(-vViewPosition, normal, vTex.xy); normal = normalize(tbn * mapN); }`
        : `{ vec3 mapN = texture(tNrm, vTex).xyz * 2.0 - 1.0; mat3 tbn = arrTangentFrame(-vViewPosition, normal, vTex.xy);
            #ifdef DOUBLE_SIDED
              tbn[0] *= faceDirection; tbn[1] *= faceDirection;
            #endif
            normal = normalize(tbn * mapN); }`;
    }
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform highp sampler2DArray tAlb;\n${useN ? 'uniform highp sampler2DArray tNrm;' : ''}\nvarying vec3 vTex;\n${useN ? TBN : ''}\n${terrain ? NOISE : ''}`)
      .replace('#include <map_fragment>', samp)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * texA.a;')
      .replace('#include <normal_fragment_maps>', nrm);
  };
  m.customProgramCacheKey = () => `arr-${kind}-${lambert ? 'L' : 'S'}-${useN ? 'N' : ''}`;
  return m;
}

/** alpha blended decals (stains, cracks, markings, blob shadows, graffiti) */
export function decalMaterial(tex: TexSet, lambert: boolean): THREE.Material {
  const o = { map: tex.decal, vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 };
  const m = lambert ? new THREE.MeshLambertMaterial(o) : new THREE.MeshStandardMaterial({ ...o, roughness: 0.95, metalness: 0 });
  return m;
}

/** alpha-tested double sided foliage (palm fronds, acacia clumps, dry grass) */
export function foliageMaterial(tex: TexSet, lambert: boolean): THREE.Material {
  const o = { map: tex.foliage, vertexColors: true, alphaTest: 0.42, side: THREE.DoubleSide };
  const m = lambert ? new THREE.MeshLambertMaterial(o) : new THREE.MeshStandardMaterial({ ...o, roughness: 0.85, metalness: 0 });
  return m;
}

/** cloth with a vertex wave (flag), driven by a shared time uniform */
export function flagMaterial(tex: TexSet, lambert: boolean, time: { value: number }): THREE.Material {
  const m: THREE.Material = lambert ? new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.95 });
  m.userData.textures = [tex.albedo];
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = time; sh.uniforms.tAlb = { value: tex.albedo };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nattribute float layer;\nvarying vec3 vTex;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvTex = vec3(uv, layer);')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float fw = clamp(uv.x, 0.0, 1.0);
        transformed.z += sin(uv.x * 7.0 - uTime * 5.0 + uv.y * 1.3) * 0.16 * fw + sin(uv.x * 13.0 - uTime * 9.0) * 0.04 * fw;
        transformed.y -= fw * fw * 0.12;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform highp sampler2DArray tAlb;\nvarying vec3 vTex;')
      .replace('#include <map_fragment>', `vec4 texA = texture(tAlb, vec3(vTex.xy * vec2(1.6, 1.0), ${L.fabric}.0)); diffuseColor.rgb *= texA.rgb;`);
  };
  m.customProgramCacheKey = () => `flag-${lambert ? 'L' : 'S'}`;
  return m;
}
