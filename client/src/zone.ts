// Safe-zone wall: one open cylinder with an animated translucent shader (energy bands + grid), visible from
// inside and outside, brighter near the ground. Driven by the server zone state (shared/br zoneCircle).
import * as THREE from 'three';
import type { Circle } from '../../shared/br';

export class ZoneWall {
  mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  constructor(scene: THREE.Scene, segments = 96) {
    const g = new THREE.CylinderGeometry(1, 1, 1, segments, 1, true).translate(0, 0.5, 0);
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
      uniforms: { t: { value: 0 }, col: { value: new THREE.Color(0x3aa0ff) }, r: { value: 100 }, cam: { value: new THREE.Vector3() }, k: { value: 1 } },
      vertexShader: `varying vec3 vW; varying vec2 vUv; uniform float r;
        void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `uniform float t; uniform vec3 col; uniform float r; uniform vec3 cam; uniform float k; varying vec3 vW; varying vec2 vUv;
        void main(){
          float h = vW.y;
          float around = vUv.x * 6.2831 * r;               // metres along the wall
          float bands = 0.5 + 0.5 * sin(h * 0.9 - t * 2.2);
          float grid = max(step(0.94, fract(around / 4.0)), step(0.94, fract((h + t * 0.6) / 4.0)));
          float base = exp(-max(h, 0.0) * 0.06);            // denser near the ground
          float d = distance(cam.xz, vW.xz);
          float nearK = clamp(d / 6.0, 0.25, 1.0);          // don't blind the player standing at the edge
          float a = (0.10 + 0.22 * base + 0.08 * bands + 0.22 * grid * base) * nearK * k;
          a *= smoothstep(-2.0, 2.0, h + 1.5) * (1.0 - smoothstep(45.0, 70.0, h));
          gl_FragColor = vec4(col * (0.8 + 0.5 * bands + grid * 0.6), a);
        }`,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 5; this.mesh.visible = false;
    scene.add(this.mesh);
  }
  update(c: Circle | null, dt: number, cam: THREE.Vector3) {
    if (!c || c.r <= 0.05) { this.mesh.visible = !!c && c.r > 0; return; }
    this.mesh.visible = true;
    this.mesh.position.set(c.x, -6, c.z);
    this.mesh.scale.set(c.r, 76, c.r);
    const u = this.mat.uniforms;
    u.t.value += dt; u.r.value = c.r; u.cam.value.copy(cam);
  }
  dispose() { this.mesh.geometry.dispose(); this.mat.dispose(); this.mesh.removeFromParent(); }
}
