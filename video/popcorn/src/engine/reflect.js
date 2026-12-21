// Planar reflections for horizontal glossy floors (pan, counter). Based on three's Reflector math,
// rendered to an HDR target with mipmaps so materials can blur by roughness.
import * as THREE from 'three';

export class PlanarReflection {
  constructor(renderer, w, h, { y = 0, clipBias = 0.0003 } = {}) {
    this.r = renderer; this.y = y; this.clipBias = clipBias;
    this.rt = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType, samples: 2, generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, colorSpace: THREE.LinearSRGBColorSpace
    });
    this.cam = new THREE.PerspectiveCamera();
    this.textureMatrix = new THREE.Matrix4();
    this.uniforms = { tRefl: { value: this.rt.texture }, uReflMatrix: { value: this.textureMatrix }, uReflOn: { value: 1 } };
    this.hidden = []; // objects hidden during the reflection pass (e.g. the floor itself)
    this.enabled = true;
  }
  update(scene, camera) {
    if (!this.enabled) return;
    const normal = new THREE.Vector3(0, 1, 0);
    const reflectorWorldPosition = new THREE.Vector3(0, this.y, 0);
    const cameraWorldPosition = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    const view = reflectorWorldPosition.clone().sub(cameraWorldPosition);
    view.x = 0; view.z = 0;
    if (view.dot(normal) > 0) return; // camera below the plane
    const rotationMatrix = new THREE.Matrix4().extractRotation(camera.matrixWorld);
    const lookAtPosition = new THREE.Vector3(0, 0, -1).applyMatrix4(rotationMatrix).add(cameraWorldPosition);
    const mirror = (v) => new THREE.Vector3(v.x, 2 * this.y - v.y, v.z);
    const vc = this.cam;
    vc.position.copy(mirror(cameraWorldPosition));
    vc.up.set(0, 1, 0).applyMatrix4(rotationMatrix); vc.up.y *= -1; // reflect up
    vc.lookAt(mirror(lookAtPosition));
    vc.far = camera.far; vc.near = camera.near; vc.fov = camera.fov; vc.aspect = camera.aspect;
    vc.updateMatrixWorld(); vc.updateProjectionMatrix();
    this.textureMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.textureMatrix.multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse);
    // oblique near plane (clip everything below the mirror)
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, reflectorWorldPosition);
    plane.applyMatrix4(vc.matrixWorldInverse);
    const clipPlane = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const pm = vc.projectionMatrix; const q = new THREE.Vector4();
    q.x = (Math.sign(clipPlane.x) + pm.elements[8]) / pm.elements[0];
    q.y = (Math.sign(clipPlane.y) + pm.elements[9]) / pm.elements[5];
    q.z = -1.0; q.w = (1.0 + pm.elements[10]) / pm.elements[14];
    clipPlane.multiplyScalar(2.0 / clipPlane.dot(q));
    pm.elements[2] = clipPlane.x; pm.elements[6] = clipPlane.y; pm.elements[10] = clipPlane.z + 1.0 - this.clipBias; pm.elements[14] = clipPlane.w;
    const vis = this.hidden.map((o) => o.visible); this.hidden.forEach((o) => (o.visible = false));
    const prevRT = this.r.getRenderTarget(); const prevShadow = this.r.shadowMap.autoUpdate;
    this.r.shadowMap.autoUpdate = false;
    this.r.setRenderTarget(this.rt); this.r.setClearColor(0x000000, 1); this.r.clear();
    this.r.render(scene, vc);
    this.r.shadowMap.autoUpdate = prevShadow;
    this.r.setRenderTarget(prevRT);
    this.hidden.forEach((o, i) => (o.visible = vis[i]));
  }
}

// GLSL to sample the reflection in a material (needs varying vWP world position)
export const REFL_GLSL = /* glsl */`
uniform sampler2D tRefl; uniform mat4 uReflMatrix; uniform float uReflOn;
vec3 sampleRefl(vec3 wp, vec3 nW, float rough, vec2 stretchDir){
  vec4 c = uReflMatrix*vec4(wp,1.0); vec2 uv = c.xy/c.w;
  uv += nW.xz*0.035;
  float lod = clamp(rough*9.0, 0.0, 7.0);
  vec3 acc = vec3(0.0); float tw = 0.0;
  for (int i=-3;i<=3;i++){ float w = 1.0-abs(float(i))/4.0; acc += textureLod(tRefl, uv + stretchDir*float(i)*rough*0.012, lod).rgb*w; tw += w; }
  return acc/tw;
}
`;
