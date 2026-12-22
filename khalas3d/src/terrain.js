// Continuous level-of-detail terrain (CDLOD quadtree): 2 m triangles underfoot, 2 km triangles on the horizon.
import * as THREE from 'three';
import { W, G, H, HGLSL, FAR_HALF, HALF, world } from './core.js';

const P = 32, LEVELS = 12;
export class Terrain {
  constructor(scene, quality) {
    this.base = quality.range; const g = new THREE.InstancedBufferGeometry(), v = [], ix = [];
    for (let z = 0; z <= P; z++) for (let x = 0; x <= P; x++) v.push(x, 0, z);
    for (let z = 0; z < P; z++) for (let x = 0; x < P; x++) { const a = z * (P + 1) + x, b = a + 1, c = a + P + 1, d = c + 1; (x + z) & 1 ? ix.push(a, c, b, b, c, d) : ix.push(a, d, b, a, c, d); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(ix);
    this.max = 900; this.buf = new Float32Array(this.max * 4); this.attr = new THREE.InstancedBufferAttribute(this.buf, 4); this.attr.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aNode', this.attr);
    this.uCam = { value: new THREE.Vector3() };
    const m = world(new THREE.MeshLambertMaterial({ color: 0xffffff }), s => {
      Object.assign(s.uniforms, { uHc: { value: W.tHc }, uHo: { value: W.tHo }, uCrag: { value: W.tCrag }, uCragN: { value: W.tCragN }, uAlb: { value: W.tAlb }, uFar: { value: W.tFar }, uNrm: { value: W.tNrm }, uGra: { value: W.tGravel }, uRoc: { value: W.tRock }, uTCam: this.uCam, uBase: { value: this.base } });
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
        attribute vec4 aNode; uniform vec3 uTCam; uniform float uBase; varying vec3 vW; varying float vA; ${HGLSL}`)
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal=vec3(0.0,1.0,0.0);')
        .replace('#include <begin_vertex>', `float cell=aNode.z/${P}.0, lv=abs(aNode.w)-1.0; vec2 q=position.xz;
        if(aNode.w<0.0){ q=floor(q*0.5); cell*=2.0; lv+=1.0; }   // a child drawn on its parent's grid, so it must morph like the parent
        vec2 p=aNode.xy+q*cell; float mo=clamp((length(vec3(p.x-uTCam.x,uTCam.y,p.y-uTCam.z))/(uBase*exp2(lv))-0.72)/0.25,0.0,1.0);
        p-=fract(q*0.5)*2.0*cell*mo; vec2 ha=HA(p); vec3 transformed=vec3(p.x,ha.x,p.y); vW=transformed; vA=ha.y;`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        varying vec3 vW; varying float vA; uniform sampler2D uCragN,uAlb,uFar,uNrm,uGra,uRoc; vec3 gN; float gSky;
        vec3 dec(vec3 t){ return t*2.0-1.0; }`)
        .replace('#include <map_fragment>', `
        vec2 cu=vW.xz/16384.0+0.5; float edge=max(abs(vW.x),abs(vW.z)), inC=1.0-smoothstep(7700.0,8120.0,edge), dist=length(vFogRel);
        vec4 nt=texture2D(uNrm,cu); vec2 e=nt.xy*2.0-1.0; e=e*abs(e); vec3 nC=vec3(e.x,sqrt(max(1.0-dot(e,e),0.02)),e.y);
        vec3 nF=normalize(cross(dFdy(vW),dFdx(vW))); if(nF.y<0.0) nF=-nF; vec3 N=normalize(mix(nF,nC,inC)); gSky=mix(0.95,nt.z,inC); float farm=nt.w*inC; vec3 nB=N;
        vec3 alb=mix(texture2D(uFar,vW.xz/65536.0+0.5).rgb,texture2D(uAlb,cu).rgb,inC)/1.8;
        vec3 n1=texture2D(uNoise,vW.xz/410.0).rgb, n2=texture2D(uNoise,vW.xz/37.0).rgb; float lum=dot(alb,vec3(0.3,0.5,0.2));
        if(vA>0.02){ vec3 c1=texture2D(uCragN,vW.xz/256.0+0.0009765).rgb, c2=texture2D(uCragN,vec2(0.8*vW.x+0.6*vW.z,-0.6*vW.x+0.8*vW.z)/1100.8+0.0009765).rgb;
          vec2 a=(c1.rg-0.5)*4.0, b=(c2.rg-0.5)*4.0*0.79; b=vec2(0.8*b.x-0.6*b.y,0.6*b.x+0.8*b.y); vec2 gd=(a+b)*vA*inC; N=normalize(vec3(N.x-gd.x*N.y,N.y,N.z-gd.y*N.y));
          alb*=1.0+((c1.b-0.5)*0.55+(c2.b-0.5)*0.5)*min(vA,1.0); }
        float steep=1.0-N.y, rk=smoothstep(0.035,0.16,steep+(n2.r-0.5)*0.07+(0.13-lum)*0.35);
        float nearF=exp(-dist/900.0);
        // satellite pixels are 4 m: break them up below that size
        alb*=1.0+((n2.r-0.5)*0.2+(n2.g-0.5)*0.14)*nearF;
        vec2 g1=vW.xz/5.0; mat2 R=mat2(0.8,0.6,-0.6,0.8); vec3 ga=texture2D(uGra,g1).rgb, gb=texture2D(uGra,R*vW.xz/8.3+0.37).rgb; float bl=smoothstep(0.35,0.65,n2.g);
        vec3 gr=mix(ga,gb,bl); vec2 dn=(gr.gb*2.0-1.0); vec3 Dn=vec3(dn.x,0.0,dn.y); float da=gr.r*2.0;
        if(rk>0.01){
          vec3 w=pow(abs(nB),vec3(4.0)); w/=w.x+w.y+w.z; vec3 rp=vW/8.5;
          vec3 ry=texture2D(uRoc,rp.xz).rgb, rx=texture2D(uRoc,rp.zy).rgb, rz=texture2D(uRoc,rp.xy).rgb; vec3 bp=vW/57.0, by=texture2D(uRoc,R*bp.xz).rgb, bx=texture2D(uRoc,bp.zy+0.31).rgb, bz=texture2D(uRoc,bp.xy+0.67).rgb;
          vec3 rn=vec3(ry.g*2.0-1.0,0.0,ry.b*2.0-1.0)*w.y+vec3(0.0,rx.b*2.0-1.0,rx.g*2.0-1.0)*w.x+vec3(rz.g*2.0-1.0,rz.b*2.0-1.0,0.0)*w.z;
          rn+=(vec3(by.g*2.0-1.0,0.0,by.b*2.0-1.0)*w.y+vec3(0.0,bx.b*2.0-1.0,bx.g*2.0-1.0)*w.x+vec3(bz.g*2.0-1.0,bz.b*2.0-1.0,0.0)*w.z)*0.75; float bigr=dot(vec3(bx.r,by.r,bz.r),w); float ra=dot(vec3(rx.r,ry.r,rz.r),w)*2.0; ra=mix(ra,ra*bigr*2.0,0.6);
          Dn=mix(Dn,rn*1.25,rk); da=mix(da,ra,rk);
        }
        alb*=mix(1.0,da,0.85); alb=mix(alb,alb*vec3(1.05,1.0,0.94),rk*0.4);
        // farm plots: crop rows
        float row=0.5+0.5*sin((vW.x*0.55+vW.z*0.83)*5.2); alb=mix(alb,mix(vec3(0.045,0.085,0.018),alb*vec3(0.8,1.0,0.55),row*0.55),smoothstep(0.35,0.9,farm)*nearF*0.8);
        gN=normalize(N+Dn*mix(0.9,1.15,rk)); diffuseColor.rgb=alb;`)
        .replace('#include <normal_fragment_begin>', 'vec3 normal=normalize((viewMatrix*vec4(gN,0.0)).xyz); vec3 nonPerturbedNormal=normal;')
        .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n reflectedLight.indirectDiffuse*=mix(0.45,1.0,gSky);');
    });
    m.defines = { TERRAIN: 1 }; this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; scene.add(this.mesh);
    // min/max height pyramid for culling; the two finest levels reuse their 128 m parent
    this.pyr = []; let n = 512, lo = new Float32Array(n * n).fill(1e9), hi = new Float32Array(n * n).fill(-1e9); const A = W.ho, B = W.ao;
    for (let y = 0; y < 1024; y++) for (let x = 0; x < 1024; x++) { const h = A[y * 1024 + x], m = 12 * B[y * 1024 + x] + 30; for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) { const X = x + i >> 1, Y = y + j >> 1; if (X < 0 || Y < 0 || X >= n || Y >= n) continue; const k = Y * n + X; if (h - m < lo[k]) lo[k] = h - m; if (h + m > hi[k]) hi[k] = h + m; } }
    this.pyr.push([lo, hi, n], [lo, hi, n], [lo, hi, n]);
    while (n > 1) { const m2 = n / 2, l = new Float32Array(m2 * m2), k = new Float32Array(m2 * m2); for (let y = 0; y < m2; y++) for (let x = 0; x < m2; x++) { const i = y * 2 * n + x * 2; l[y * m2 + x] = Math.min(lo[i], lo[i + 1], lo[i + n], lo[i + n + 1]); k[y * m2 + x] = Math.max(hi[i], hi[i + 1], hi[i + n], hi[i + n + 1]); } this.pyr.push([l, k, m2]); lo = l; hi = k; n = m2; }
    this.fr = new THREE.Frustum(); this.m4 = new THREE.Matrix4(); this.box = new THREE.Box3();
  }
  update(cam) {
    const c = cam.position, agl = Math.max(0, c.y - H(c.x, c.z)); this.uCam.value.set(c.x, agl, c.z); this.agl = agl;
    this.fr.setFromProjectionMatrix(this.m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)); this.n = 0;
    this.sel(-FAR_HALF, -FAR_HALF, FAR_HALF * 2, LEVELS - 1, c, agl);
    this.mesh.geometry.instanceCount = this.n; this.attr.clearUpdateRanges(); this.attr.addUpdateRange(0, this.n * 4); this.attr.needsUpdate = true;
  }
  near(x, z, s, r, c, agl) { const dx = Math.max(x - c.x, 0, c.x - x - s), dz = Math.max(z - c.z, 0, c.z - z - s); return dx * dx + dz * dz + agl * agl < r * r; }
  add(x, z, s, l, forced) {
    if (this.n >= this.max) return; const [lo, hi, n] = this.pyr[l], q = FAR_HALF * 2 / n, i = Math.min(n - 1, (x + FAR_HALF) / q | 0), j = Math.min(n - 1, (z + FAR_HALF) / q | 0);
    this.box.min.set(x, lo[j * n + i], z); this.box.max.set(x + s, hi[j * n + i], z + s); if (!this.fr.intersectsBox(this.box)) return;
    const o = this.n++ * 4; this.buf[o] = x; this.buf[o + 1] = z; this.buf[o + 2] = s; this.buf[o + 3] = forced ? -(l + 1) : l + 1;
  }
  sel(x, z, s, l, c, agl) {
    if (l === 0) { this.add(x, z, s, 0); return; }
    if (!this.near(x, z, s, this.base * 2 ** (l - 1), c, agl)) { this.add(x, z, s, l); return; }
    const h = s / 2; for (let k = 0; k < 4; k++) { const X = x + (k & 1) * h, Z = z + (k >> 1) * h; if (this.near(X, Z, h, this.base * 2 ** (l - 1), c, agl)) this.sel(X, Z, h, l - 1, c, agl); else this.add(X, Z, h, l - 1, true); }
  }
}
