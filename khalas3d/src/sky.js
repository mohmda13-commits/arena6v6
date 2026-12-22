// Sun, sky dome, haze and the near-field shadow camera.
import * as THREE from 'three';
import { G, SKY, setSun, clamp, W } from './core.js';

// az: compass bearing of the sun, el: elevation. Colours are linear radiance.
export const TIMES = {
  dawn:  { n: 'الشروق', az: 96, el: 9,  sun: [3.5, 2.05, 1.05], zen: [.10, .19, .40], haze: [.62, .52, .46], glow: [1.15, .52, .18], amb: 1.0, fog: 3.6e-5, hf: 620, cloud: [.42, .12, .75], exp: 1.12 },
  noon:  { n: 'الظهر',  az: 152, el: 58, sun: [4.3, 3.95, 3.4], zen: [.085, .215, .52], haze: [.55, .66, .78], glow: [.35, .32, .25], amb: 1.35, fog: 1.7e-5, hf: 1000, cloud: [.34, .3, .8], exp: .92 },
  asr:   { n: 'العصر',  az: 248, el: 31, sun: [4.4, 3.55, 2.6], zen: [.09, .20, .46], haze: [.60, .62, .64], glow: [.7, .5, .28], amb: 1.3, fog: 2.1e-5, hf: 900, cloud: [.38, .25, .8], exp: .98 },
  dusk:  { n: 'الغروب', az: 263, el: 7,  sun: [3.6, 1.65, .62], zen: [.10, .15, .33], haze: [.74, .47, .33], glow: [1.7, .62, .14], amb: 1.0, fog: 3.1e-5, hf: 700, cloud: [.5, .1, .8], exp: 1.12 },
  cloudy:{ n: 'غيم',    az: 205, el: 48, sun: [1.7, 1.58, 1.4], zen: [.40, .44, .49], haze: [.60, .635, .67], glow: [.12, .11, .1], amb: 1.6, fog: 4.2e-5, hf: 900, cloud: [.62, .5, .9], exp: 1.04 },
};

export class Sky {
  constructor(scene, renderer, quality) {
    this.r = renderer; this.q = quality; scene.fog = new THREE.Fog(0xffffff, 1, 2);
    this.sun = new THREE.DirectionalLight(0xffffff, 1); this.sun.castShadow = quality.shadow > 0; const s = this.sun.shadow; s.mapSize.set(quality.shadow || 512, quality.shadow || 512); s.bias = -.0006; s.normalBias = .04; s.radius = 2.2;
    this.hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 1); scene.add(this.sun, this.sun.target, this.hemi);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { ...G, uDeck: { value: .8 } }, depthWrite: false, depthTest: true, fog: false, side: THREE.BackSide,
      vertexShader: 'varying vec3 vD; void main(){ vD=position; vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.0); gl_Position=p.xyww; }',
      fragmentShader: SKY + /* glsl */`
        varying vec3 vD; uniform float uDeck;
        void main(){
          vec3 d=normalize(vD), c=skyBase(vec3(d.x,max(d.y,0.004),d.z)); float s=max(dot(d,uSun),0.0);
          if(d.y>0.02){
            vec2 p=cameraPosition.xz+d.xz/d.y*max(2600.0-cameraPosition.y,150.0); float a=cloudAmt(p), b=cloudAmt(p+uSun.xz*420.0), fade=smoothstep(0.02,0.2,d.y);
            vec3 lit=mix(uHaze*0.85,uSunCol*0.23+uHaze*0.5,clamp(1.0-b*0.75,0.0,1.0)); lit*=1.0-smoothstep(0.35,1.0,a)*b*0.3; lit+=uSunCol*pow(s,12.0)*0.12*(1.0-a);
            c=mix(c,lit,a*fade*uDeck);
          }
          c+=uSunCol*(smoothstep(0.99994,0.99998,s)*30.0+pow(s,900.0)*0.8)*step(0.0,d.y)*(1.0-uCloud.x*0.9);
          gl_FragColor=vec4(c,1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), this.mat); this.dome.frustumCulled = false; this.dome.renderOrder = 5; scene.add(this.dome);
    this.v = new THREE.Vector3(); this.m = new THREE.Matrix4();
  }
  set(key) {
    const t = TIMES[key], a = t.az * Math.PI / 180, e = t.el * Math.PI / 180; this.key = key; this.t = t;
    const d = G.uSun.value.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)); setSun(d);
    G.uSunCol.value.setRGB(...t.sun); G.uZenith.value.setRGB(...t.zen); G.uHaze.value.setRGB(...t.haze); G.uGlow.value.setRGB(...t.glow); G.uFog.value.set(t.fog, t.hf, 60, 0); G.uCloud.value.set(t.cloud[0], t.cloud[1], 0, 0); this.mat.uniforms.uDeck.value = t.cloud[2];
    this.sun.color.setRGB(...t.sun); this.sun.intensity = 1; this.r.toneMappingExposure = t.exp;
    const z = G.uZenith.value, h = G.uHaze.value; this.hemi.color.setRGB(z.r * .55 + h.r * .45, z.g * .55 + h.g * .45, z.b * .55 + h.b * .45); this.hemi.groundColor.setRGB(.30 + t.sun[0] * .03, .22 + t.sun[1] * .022, .15 + t.sun[2] * .015); this.hemi.intensity = t.amb * Math.PI * .8;
  }
  follow(p, agl) {        // shadow box around the player, snapped to texels to stop shimmer
    const R = this.q.shadowR + clamp(agl * .7, 0, 260), c = this.sun.shadow.camera; c.left = -R; c.right = R; c.top = R; c.bottom = -R; c.near = 1; c.far = 1800; c.updateProjectionMatrix();
    const tx = 2 * R / this.sun.shadow.mapSize.x; this.m.lookAt(G.uSun.value, this.v.set(0, 0, 0), THREE.Object3D.DEFAULT_UP); const q = this.v.copy(p).applyMatrix4(this.m.clone().transpose()); q.x = Math.round(q.x / tx) * tx; q.y = Math.round(q.y / tx) * tx; q.applyMatrix4(this.m);
    this.sun.target.position.copy(q); this.sun.position.copy(q).addScaledVector(G.uSun.value, 900); this.sun.target.updateMatrixWorld();
  }
}
