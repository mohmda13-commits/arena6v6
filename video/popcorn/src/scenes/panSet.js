// Hot pan macro set: brushed stainless pan with oil film, kernel hero, warm kitchen bokeh backdrop.
import * as THREE from 'three';
import { makeStudioEnv, ENV_PRESETS } from '../engine/env.js';
import { NOISE } from '../engine/glsl.js';
import { mulberry32 } from '../engine/noise.js';
import { PlanarReflection, REFL_GLSL } from '../engine/reflect.js';

export function makePanMaterial(refl) {
  const m = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0.93, 0.92, 0.9), metalness: 1.0, roughness: 0.2, envMapIntensity: 0.6,
    anisotropy: 0.75, anisotropyRotation: 0.0, clearcoat: 1.0, clearcoatRoughness: 0.03
  });
  const U = { uHeatGlow: { value: 0 }, uHeatCenter: { value: new THREE.Vector3(0, 0, 0) }, uTime: { value: 0 }, uOil: { value: 1 }, uAo: { value: new THREE.Vector4(0, 0, 0, 0.45) }, ...(refl ? refl.uniforms : {}) };
  m.userData.uniforms = U;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWP;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWP = (modelMatrix*vec4(transformed,1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWP; uniform float uHeatGlow, uTime, uOil; uniform vec3 uHeatCenter; uniform vec4 uAo; vec3 gHeat = vec3(0.0);\n${NOISE}\n${refl ? REFL_GLSL : ''}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float rr = length(vWP.xz - vec2(-6.0, 2.0));
        float scratch = snoise(vec3(rr*55.0, atan(vWP.z-2.0, vWP.x+6.0)*3.0, 0.0))*0.5+0.5;
        float wear = fbm3(vWP*0.35)*0.5+0.5;
        roughnessFactor = clamp(0.11 + scratch*0.025 + wear*0.03, 0.05, 0.6);`)
      .replace('#include <opaque_fragment>', `
        ${refl ? `{
          vec3 nW = normalize((vec4(normal,0.0)*viewMatrix).xyz);
          vec3 Vw = normalize(cameraPosition - vWP); float ndv = clamp(dot(nW, Vw), 0.0, 1.0);
          float floorMask = 1.0 - smoothstep(0.01, 0.4, vWP.y);
          vec3 F = mix(vec3(0.56,0.55,0.53), vec3(1.0), pow(1.0-ndv, 5.0));
          vec3 rc = sampleRefl(vWP, nW, roughnessFactor*0.8, vec2(0.0,1.0));
          outgoingLight = mix(outgoingLight, outgoingLight*0.45 + rc*F, floorMask*uReflOn);
        }` : ''}
        { float d = length(vWP.xz - uAo.xz); outgoingLight *= 1.0 - 0.55*exp(-pow(d/uAo.w, 2.0))*step(vWP.y, 0.05); }
        outgoingLight += gHeat;
        #include <opaque_fragment>`)
      .replace('#include <clearcoat_normal_fragment_maps>', `#include <clearcoat_normal_fragment_maps>
        {
          // oil film: soft ripples + slow convection cells
          vec3 q = vec3(vWP.x*1.6, uTime*0.25, vWP.z*1.6);
          float e = 0.02; float h0 = snoise(q) + 0.5*snoise(q*2.7);
          float hx = snoise(q+vec3(e,0,0)) + 0.5*snoise((q+vec3(e,0,0))*2.7);
          float hz = snoise(q+vec3(0,0,e)) + 0.5*snoise((q+vec3(0,0,e))*2.7);
          vec3 gw = vec3(hx-h0, 0.0, hz-h0)/e;
          vec3 gv = (viewMatrix*vec4(gw,0.0)).xyz;
          clearcoatNormal = normalize(clearcoatNormal - gv*0.012*uOil);
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          float d = length(vWP.xz - uHeatCenter.xz);
          float g = (exp(-d*d*1.1)*0.9 + exp(-d*d*0.12)*0.35)*uHeatGlow;
          float flick = 0.8 + 0.2*snoise(vec3(vWP.xz*2.5, uTime*1.6)) + 0.1*snoise(vec3(vWP.xz*9.0, uTime*3.0));
          vec3 hot = mix(vec3(0.9, 0.12, 0.02), vec3(1.0, 0.45, 0.08), smoothstep(0.3, 0.9, g));
          gHeat = hot*g*flick*4.5;
        }`);
  };
  return m;
}

function panGeometry() {
  const pts = [];
  pts.push(new THREE.Vector2(0.0, 0));
  for (let i = 1; i <= 40; i++) pts.push(new THREE.Vector2(i * 0.42, 0));        // floor to r=16.8
  for (let i = 1; i <= 24; i++) { const a = i / 24 * Math.PI / 2; pts.push(new THREE.Vector2(16.8 + Math.sin(a) * 2.2, (1 - Math.cos(a)) * 2.2)); }
  for (let i = 1; i <= 12; i++) pts.push(new THREE.Vector2(19.0 + i * 0.06, 2.2 + i * 0.45));   // wall
  pts.push(new THREE.Vector2(19.9, 7.85)); pts.push(new THREE.Vector2(20.2, 8.0)); pts.push(new THREE.Vector2(20.5, 7.9));
  pts.reverse();
  const g = new THREE.LatheGeometry(pts, 320);
  return g;
}

export class PanSet {
  constructor(renderer, opts = {}) {
    this.scene = new THREE.Scene();
    const env = makeStudioEnv(renderer, ENV_PRESETS.macroWarm);
    this.scene.environment = env;
    this.scene.environmentIntensity = 0.55;
    this.scene.background = new THREE.Color(0.0, 0.0, 0.0);
    // backdrop (kitchen, far, will be heavily defocused)
    const bdMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: true,
      uniforms: { uTime: { value: 0 } },
      vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `${NOISE} varying vec3 vP; void main(){ vec3 d = normalize(vP); float y = d.y;
        vec3 top = vec3(1.25,1.15,1.02); vec3 mid = vec3(1.05,0.82,0.58); vec3 low = vec3(0.55,0.36,0.22);
        vec3 c = y>0.0 ? mix(mid, top, smoothstep(0.0,0.6,y)) : mix(mid, low, smoothstep(0.0,0.4,-y));
        c *= 0.85 + 0.25*fbm3(d*3.0);
        // big soft window glow
        c += vec3(1.6,1.45,1.25)*smoothstep(0.55,0.0,length(vec2(atan(d.x,-d.z)-0.6, y-0.25)*vec2(1.0,1.4)));
        gl_FragColor = vec4(c*0.9,1.0); }`
    });
    this.backdrop = new THREE.Mesh(new THREE.SphereGeometry(400, 64, 32), bdMat);
    this.scene.add(this.backdrop);
    // bokeh practicals
    const rnd = mulberry32(11);
    const bokehGeo = new THREE.SphereGeometry(1, 16, 8);
    for (let i = 0; i < 70; i++) {
      const a = (rnd() - 0.5) * Math.PI * 1.3, dist = 90 + rnd() * 160, y = 6 + rnd() * 70;
      const warm = rnd() < 0.8;
      const c = warm ? new THREE.Color(1.0, 0.72 + rnd() * 0.15, 0.4 + rnd() * 0.2) : new THREE.Color(0.75, 0.85, 1.0);
      const m = new THREE.MeshBasicMaterial({ color: c.multiplyScalar(3 + rnd() * 9) });
      const s = new THREE.Mesh(bokehGeo, m); s.scale.setScalar(0.5 + rnd() * 1.4);
      s.position.set(Math.sin(a) * dist, y, -Math.cos(a) * dist);
      this.scene.add(s);
    }
    // pan
    this.refl = new PlanarReflection(renderer, Math.round((opts.W || 1080) / 2), Math.round((opts.H || 1920) / 2), { y: 0.0 });
    this.panMat = makePanMaterial(this.refl);
    this.pan = new THREE.Mesh(panGeometry(), this.panMat);
    this.pan.receiveShadow = true;
    this.pan.position.set(-6, 0, 2); // kernel sits off-centre on the floor
    this.scene.add(this.pan);
    this.refl.hidden.push(this.pan);
    this.scene.userData.preRender = (cam) => this.refl.update(this.scene, cam);
    // lights
    this.key = new THREE.DirectionalLight(new THREE.Color(1.0, 0.95, 0.88), 2.6);
    this.key.position.set(-3, 6, 4); this.key.castShadow = true;
    const sc = this.key.shadow.camera; sc.left = -2.5; sc.right = 2.5; sc.top = 2.5; sc.bottom = -2.5; sc.near = 0.5; sc.far = 20;
    this.key.shadow.mapSize.set(2048, 2048); this.key.shadow.bias = -0.0004; this.key.shadow.normalBias = 0.01; this.key.shadow.radius = 6;
    this.scene.add(this.key, this.key.target);
    this.rim = new THREE.DirectionalLight(new THREE.Color(1.0, 0.62, 0.3), 4.0);
    this.rim.position.set(2, 2.2, -5);
    this.scene.add(this.rim, this.rim.target);
    this.fill = new THREE.HemisphereLight(new THREE.Color(1, 0.97, 0.92), new THREE.Color(0.5, 0.35, 0.22), 0.25);
    this.scene.add(this.fill);
    // heat light from below (used in the heat scene)
    this.heatLight = new THREE.PointLight(new THREE.Color(1.0, 0.35, 0.08), 0, 6, 2);
    this.heatLight.position.set(0, 0.05, 0);
    this.scene.add(this.heatLight);
  }
  setTime(t) {
    this.panMat.userData.uniforms.uTime.value = t;
  }
}
