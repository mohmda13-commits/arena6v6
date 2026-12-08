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

export type ArrKind = 'main' | 'flat' | 'terrain';

/** texture-array material; 'flat' = polygon offset (roads, floor finishes), 'terrain' = sand/gravel blend */
export function arrayMaterial(ctx: KitCtx, tex: TexSet, kind: ArrKind, lambert: boolean): THREE.Material {
  const useN = !lambert && !!tex.normal;
  const m: THREE.Material = lambert ? new THREE.MeshLambertMaterial({ vertexColors: true }) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  if (kind === 'flat') { m.polygonOffset = true; m.polygonOffsetFactor = -1; m.polygonOffsetUnits = -2; }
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
      samp = `
        vec4 tA = texture(tAlb, vec3(vTex.xy, ${L.sand}.0));
        vec4 tB = texture(tAlb, vec3(vTex.xy * 1.35, ${L.gravel}.0));
        float macro = texture(tAlb, vec3(vTex.xy * 0.083 + vec2(0.37, 0.11), ${L.sand}.0)).g;
        vec4 texA = mix(tA, tB, clamp(vTex.z, 0.0, 1.0));
        diffuseColor.rgb *= texA.rgb * (0.78 + 0.42 * macro);`;
    } else samp = 'vec4 texA = texture(tAlb, vTex); diffuseColor.rgb *= texA.rgb;';
    let nrm = '';
    if (useN) {
      nrm = terrain
        ? `{ vec3 nA = texture(tNrm, vec3(vTex.xy, ${L.sand}.0)).xyz; vec3 nB = texture(tNrm, vec3(vTex.xy * 1.35, ${L.gravel}.0)).xyz;
            vec3 mapN = mix(nA, nB, clamp(vTex.z, 0.0, 1.0)) * 2.0 - 1.0; mapN.xy *= 0.9;
            mat3 tbn = arrTangentFrame(-vViewPosition, normal, vTex.xy); normal = normalize(tbn * mapN); }`
        : `{ vec3 mapN = texture(tNrm, vTex).xyz * 2.0 - 1.0; mat3 tbn = arrTangentFrame(-vViewPosition, normal, vTex.xy);
            #ifdef DOUBLE_SIDED
              tbn[0] *= faceDirection; tbn[1] *= faceDirection;
            #endif
            normal = normalize(tbn * mapN); }`;
    }
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform highp sampler2DArray tAlb;\n${useN ? 'uniform highp sampler2DArray tNrm;' : ''}\nvarying vec3 vTex;\n${useN ? TBN : ''}`)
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
