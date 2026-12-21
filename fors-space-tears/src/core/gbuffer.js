// G-buffer conventions shared by every material in the film.
//
// The beauty pass renders into a 4-attachment HDR target:
//   location 0  colour   linear HDR radiance
//   location 1  gAux     rgb = diffuse radiance of SKIN only (input of the screen-space SSS blur), a = skin mask
//   location 2  gNormal  rgb = view-space normal * 0.5 + 0.5, a = roughness
//   location 3  gMisc    r = metalness, g = SSR weight (0 disables reflections on this pixel), b = AO weight, a = 1
//
// Built-in three.js materials get these outputs through a patch of the dithering chunks (present in every lit
// fragment shader). Custom ShaderMaterials must `#include <fors_gbuffer_pars>` at global scope and call
// `forsGBuffer(viewNormal, roughness, metalness, ssrWeight)` (or write the outputs themselves) in main().
import * as THREE from 'three';

export function installGBuffer() {
  const C = THREE.ShaderChunk;
  if (C.fors_gbuffer_pars) return;
  C.fors_gbuffer_pars = /* glsl */`
layout(location = 1) out highp vec4 gAux;
layout(location = 2) out highp vec4 gNormal;
layout(location = 3) out highp vec4 gMisc;
void forsGBuffer(vec3 viewNormal, float roughness, float metalness, float ssrWeight) {
  gAux = vec4(0.0);
  gNormal = vec4(normalize(viewNormal) * 0.5 + 0.5, roughness);
  gMisc = vec4(metalness, ssrWeight, 1.0, 1.0);
}
`;
  C.dithering_pars_fragment = C.fors_gbuffer_pars + C.dithering_pars_fragment;
  C.dithering_fragment = C.dithering_fragment + /* glsl */`
#ifndef FORS_CUSTOM_GBUFFER
  #ifdef STANDARD
    forsGBuffer(normal, roughnessFactor, metalnessFactor, 1.0);
    #ifdef FORS_SSR_WEIGHT
      gMisc.g = FORS_SSR_WEIGHT;
    #endif
    #ifdef FORS_SKIN
      gAux = vec4(totalDiffuse, 1.0);      // skin: diffuse radiance goes through the screen-space SSS blur
      gMisc.g = 0.0;
    #endif
  #else
    forsGBuffer(vec3(0.0, 0.0, 1.0), 1.0, 0.0, 0.0);
  #endif
#endif
`;
}
