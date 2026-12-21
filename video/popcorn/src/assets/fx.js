// Particle & effect assets (deterministic: every state is a closed-form function of time).
import * as THREE from 'three';
import { NOISE } from '../engine/glsl.js';
import { mulberry32, clamp } from '../engine/noise.js';
import { getKernelAssets, KERNEL_GLSL } from './kernel.js';

// --------------------------------------------------------------------------------------------
// Steam trapped in the kernel: straight-line "billiard" motion inside a box folded by triangle waves,
// mapped into the kernel interior with the radius map. uTravel = integral of speed (monotonic).
export function makeTrappedSteam(count = 1400, seed = 5) {
  const r = mulberry32(seed);
  const g = new THREE.BufferGeometry();
  const a0 = new Float32Array(count * 3), v0 = new Float32Array(count * 3), rnd = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    a0[i * 3] = r() * 4; a0[i * 3 + 1] = r() * 4; a0[i * 3 + 2] = r() * 4;
    const v = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize().multiplyScalar(0.6 + r() * 0.8);
    v0[i * 3] = v.x; v0[i * 3 + 1] = v.y; v0[i * 3 + 2] = v.z;
    rnd[i * 2] = r(); rnd[i * 2 + 1] = r();
  }
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  g.setAttribute('aP0', new THREE.BufferAttribute(a0, 3));
  g.setAttribute('aV', new THREE.BufferAttribute(v0, 3));
  g.setAttribute('aRnd', new THREE.BufferAttribute(rnd, 2));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2);
  const { radiusMap } = getKernelAssets();
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTravel: { value: 0 }, uTime: { value: 0 }, uSize: { value: 0.045 }, uAlpha: { value: 1 }, uRadiusMap: { value: radiusMap }, uFill: { value: 0.86 }, uViewH: { value: 1920 }, uColor: { value: new THREE.Color(1.0, 0.97, 0.92) }, uHot: { value: 0 }, uVisible: { value: 1 } },
    vertexShader: /* glsl */`
      ${NOISE}
      uniform sampler2D uRadiusMap; uniform float uTravel, uTime, uSize, uFill, uViewH, uVisible;
      attribute vec3 aP0; attribute vec3 aV; attribute vec2 aRnd;
      varying float vA; varying vec2 vR;
      vec3 tri(vec3 x){ return abs(mod(x+1.0, 4.0)-2.0)-1.0; }
      vec2 kRad(vec3 q){ vec3 d = normalize(q+1e-5); float th = acos(clamp(d.y,-1.0,1.0)); float ph = atan(d.z,d.x); if(ph<0.0) ph+=6.2831853; return texture(uRadiusMap, vec2(ph/6.2831853, th/3.14159265)).rg; }
      void main(){
        vec3 u = aP0 + aV*uTravel*(0.8+0.4*aRnd.x) + vec3(snoise(aP0+uTravel*0.3), snoise(aP0.yzx+uTravel*0.3), snoise(aP0.zxy+uTravel*0.3))*0.12;
        vec3 q = tri(u);
        float l = length(q); vec3 d = q/max(l,1e-4);
        float R = kRad(d).x;
        vec3 p = d * min(l,1.0) * R * uFill;
        vec4 mv = modelViewMatrix*vec4(p,1.0);
        gl_Position = projectionMatrix*mv;
        float sz = uSize*(0.5+aRnd.y)*uVisible;
        gl_PointSize = sz*uViewH*projectionMatrix[1][1]/(-mv.z)*0.5;
        vA = 1.0; vR = aRnd;
      }`,
    fragmentShader: /* glsl */`
      uniform float uAlpha, uHot; uniform vec3 uColor; varying float vA; varying vec2 vR;
      void main(){ vec2 c = gl_PointCoord-0.5; float d = dot(c,c)*4.0; float a = exp(-d*3.0)*(1.0-smoothstep(0.8,1.0,d));
        vec3 col = mix(uColor, vec3(1.0,0.75,0.45), uHot*vR.x*0.6);
        gl_FragColor = vec4(col*a*uAlpha*1.1, a*uAlpha); }`
  });
  const pts = new THREE.Points(g, m); pts.frustumCulled = false;
  return pts;
}

// --------------------------------------------------------------------------------------------
// Rising vapour wisps (soft billboards) emitted from a set of source points (droplets turning to steam)
export function makeVapor(sources, perSource = 18, seed = 9) {
  const r = mulberry32(seed);
  const count = sources.length * perSource;
  const g = new THREE.BufferGeometry();
  const src = new Float32Array(count * 3), rnd = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const s = sources[i % sources.length];
    src[i * 3] = s.x; src[i * 3 + 1] = s.y; src[i * 3 + 2] = s.z;
    rnd[i * 4] = r(); rnd[i * 4 + 1] = r(); rnd[i * 4 + 2] = r(); rnd[i * 4 + 3] = r();
  }
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  g.setAttribute('aSrc', new THREE.BufferAttribute(src, 3));
  g.setAttribute('aRnd', new THREE.BufferAttribute(rnd, 4));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 5);
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.NormalBlending,
    uniforms: { uTime: { value: 0 }, uEmit: { value: 0 }, uSize: { value: 0.12 }, uViewH: { value: 1920 }, uUp: { value: new THREE.Vector3(0, 1, 0) }, uRise: { value: 0.35 }, uAlpha: { value: 0.5 } },
    vertexShader: /* glsl */`
      ${NOISE}
      uniform float uTime, uEmit, uSize, uViewH, uRise; uniform vec3 uUp;
      attribute vec3 aSrc; attribute vec4 aRnd; varying float vA; varying vec4 vR;
      void main(){
        float life = 0.9 + aRnd.x*0.8;
        float age = mod(uTime + aRnd.y*life, life);
        float born = step(aRnd.z, uEmit); // fraction of active emitters
        float k = age/life;
        vec3 p = aSrc + uUp*(age*uRise*(0.6+aRnd.w)) + vec3(snoise(vec3(aRnd.xy*9.0, uTime*0.6)), 0.0, snoise(vec3(aRnd.zw*9.0, uTime*0.6)))*0.06*k;
        vec4 mv = modelViewMatrix*vec4(p,1.0); gl_Position = projectionMatrix*mv;
        gl_PointSize = uSize*(0.35+k*1.4)*uViewH*projectionMatrix[1][1]/(-mv.z)*0.5;
        vA = born*smoothstep(0.0,0.15,k)*(1.0-smoothstep(0.55,1.0,k)); vR = aRnd;
      }`,
    fragmentShader: /* glsl */`
      ${NOISE}
      uniform float uAlpha, uTime; varying float vA; varying vec4 vR;
      void main(){ vec2 c = gl_PointCoord-0.5; float d = length(c)*2.0;
        float n = snoise(vec3(c*3.0+vR.xy*10.0, uTime*0.5+vR.z*5.0))*0.5+0.5;
        float a = (1.0-smoothstep(0.2,1.0,d))*(0.55+0.45*n)*vA*uAlpha;
        gl_FragColor = vec4(vec3(1.0,0.99,0.97)*1.4, a); }`
  });
  const pts = new THREE.Points(g, m); pts.frustumCulled = false;
  return pts;
}

// --------------------------------------------------------------------------------------------
// Burst debris: starch crumbs + steam puffs + oil droplets thrown out radially (bt: burst time)
export function makeBurstSpray(count = 900, seed = 21) {
  const r = mulberry32(seed);
  const g = new THREE.BufferGeometry();
  const dir = new Float32Array(count * 3), rnd = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    let v; do { v = new THREE.Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1); } while (v.lengthSq() > 1 || v.lengthSq() < 0.05);
    v.normalize(); v.y = Math.abs(v.y) * 0.8 + 0.1; v.normalize();
    dir[i * 3] = v.x; dir[i * 3 + 1] = v.y; dir[i * 3 + 2] = v.z;
    rnd[i * 4] = r(); rnd[i * 4 + 1] = r(); rnd[i * 4 + 2] = r(); rnd[i * 4 + 3] = r();
  }
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  g.setAttribute('aDir', new THREE.BufferAttribute(dir, 3));
  g.setAttribute('aRnd', new THREE.BufferAttribute(rnd, 4));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 10);
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.NormalBlending,
    uniforms: { uBT: { value: 0 }, uViewH: { value: 1920 }, uOrigin: { value: new THREE.Vector3() }, uBias: { value: new THREE.Vector3(0.25, 0.75, 0.6).normalize() }, uAlpha: { value: 1 } },
    vertexShader: /* glsl */`
      uniform float uBT, uViewH; uniform vec3 uOrigin, uBias;
      attribute vec3 aDir; attribute vec4 aRnd; varying vec4 vR; varying float vA;
      void main(){
        vec3 d = normalize(aDir + uBias*1.1);
        float kind = aRnd.w; // <0.55 crumbs, <0.8 droplets, else puffs
        float sp = kind < 0.8 ? (1.6 + aRnd.x*3.2) : (0.6 + aRnd.x*0.9);
        float t = max(uBT - 0.02 - aRnd.y*0.12, 0.0);
        float dist = sp*(1.0-exp(-t*3.0))/3.0*2.2;
        vec3 p = uOrigin + d*(0.18 + dist) + vec3(0.0, -0.9*t*t*(kind<0.8?1.0:0.1), 0.0);
        vec4 mv = modelViewMatrix*vec4(p,1.0); gl_Position = projectionMatrix*mv;
        float size = kind < 0.55 ? 0.012 + aRnd.z*0.025 : (kind < 0.8 ? 0.008 + aRnd.z*0.015 : 0.18 + aRnd.z*0.3*(0.4+t));
        gl_PointSize = size*uViewH*projectionMatrix[1][1]/(-mv.z)*0.5;
        vA = step(0.001, t)*(kind<0.8 ? 1.0-smoothstep(0.6,1.0,t) : (1.0-smoothstep(0.1,0.9,t))*0.35);
        vR = aRnd;
      }`,
    fragmentShader: /* glsl */`
      uniform float uAlpha; varying vec4 vR; varying float vA;
      void main(){ vec2 c = gl_PointCoord-0.5; float d = length(c)*2.0; if (d>1.0) discard;
        vec3 col; float a;
        if (vR.w < 0.55) { col = mix(vec3(1.0,0.97,0.9), vec3(1.0,0.85,0.55), vR.z)*1.2; a = 1.0-smoothstep(0.7,1.0,d); }
        else if (vR.w < 0.8) { col = vec3(1.4,1.2,0.8)*(1.0+ (1.0-d)*1.5); a = (1.0-smoothstep(0.5,1.0,d)); }
        else { col = vec3(1.25,1.22,1.18); a = (1.0-smoothstep(0.0,1.0,d))*0.6; }
        gl_FragColor = vec4(col, a*vA*uAlpha); }`
  });
  const pts = new THREE.Points(g, m); pts.frustumCulled = false;
  return pts;
}

// --------------------------------------------------------------------------------------------
// Sizzling oil micro-bubbles around a contact point on the pan (instanced, transmissive-looking)
export function makeOilBubbles(count = 90, seed = 3) {
  const r = mulberry32(seed);
  const geo = new THREE.SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2);
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xfff4dc, roughness: 0.02, metalness: 0, transmission: 1, thickness: 0.02, ior: 1.47, clearcoat: 1, clearcoatRoughness: 0, envMapIntensity: 1.6, attenuationColor: new THREE.Color(1, 0.85, 0.5), attenuationDistance: 0.5 });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.userData.params = [];
  for (let i = 0; i < count; i++) {
    const ang = r() * Math.PI * 2, rad = 0.28 + Math.pow(r(), 1.5) * 0.7;
    mesh.userData.params.push({ x: Math.cos(ang) * rad, z: Math.sin(ang) * rad * 0.8, size: 0.006 + Math.pow(r(), 2) * 0.03, period: 0.35 + r() * 0.9, phase: r() });
  }
  mesh.frustumCulled = false;
  const m4 = new THREE.Matrix4();
  mesh.userData.update = (t, cx = 0, cz = 0, intensity = 1) => {
    mesh.userData.params.forEach((p, i) => {
      const k = ((t / p.period + p.phase) % 1);
      const s = p.size * Math.sin(Math.min(k / 0.85, 1) * Math.PI * 0.5) * (k > 0.9 ? 0 : 1) * intensity;
      m4.makeScale(s, s * 0.8, s).setPosition(cx + p.x, 0.004, cz + p.z);
      mesh.setMatrixAt(i, m4);
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
  return mesh;
}

// --------------------------------------------------------------------------------------------
// Ghost (x-ray) kernel: amber glassy shell with fresnel rim, used to see steam trapped inside
export function makeGhostKernel() {
  const { geometry, radiusMap } = getKernelAssets();
  const mk = (side) => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side,
    uniforms: { uRadiusMap: { value: radiusMap }, uOpacity: { value: 1 }, uTime: { value: 0 }, uBulge: { value: 0 }, uTremble: { value: 0 }, uGlow: { value: 0 } },
    vertexShader: /* glsl */`
      ${NOISE}
      uniform float uBulge, uTremble, uTime; varying vec3 vN; varying vec3 vV; varying vec3 vObj;
      void main(){ vec3 p = position + normal*(uBulge*0.03*(0.6+0.4*snoise(position*3.0+uTime*0.3)) + uTremble*0.004*snoise(position*7.0+vec3(uTime*37.0)));
        vObj = position; vec4 mv = modelViewMatrix*vec4(p,1.0); vV = -mv.xyz; vN = normalMatrix*normal; gl_Position = projectionMatrix*mv; }`,
    fragmentShader: /* glsl */`
      ${KERNEL_GLSL}
      uniform float uOpacity, uGlow; varying vec3 vN; varying vec3 vV; varying vec3 vObj;
      void main(){ vec3 N = normalize(vN); vec3 V = normalize(vV); float f = pow(1.0-abs(dot(N,V)), 2.2);
        float r; float cc; vec3 alb = kAlbedo(vObj, r, cc);
        vec3 col = alb*(0.35+1.6*f) + vec3(1.0,0.55,0.15)*f*0.8 + vec3(1.0,0.4,0.08)*uGlow*0.6;
        float spec = pow(max(dot(reflect(-V,N), normalize(vec3(-0.4,0.8,0.5))),0.0), 60.0);
        col += vec3(1.0)*spec*2.0;
        float a = clamp(0.16 + f*0.85 + spec, 0.0, 1.0)*uOpacity;
        gl_FragColor = vec4(col, a); }`
  });
  const back = new THREE.Mesh(geometry, mk(THREE.BackSide)); back.renderOrder = 1;
  const front = new THREE.Mesh(geometry, mk(THREE.FrontSide)); front.renderOrder = 3;
  const grp = new THREE.Group(); grp.add(back, front);
  grp.userData.set = (o) => { for (const m of [back.material, front.material]) for (const k in o) m.uniforms[k].value = o[k]; };
  return grp;
}
