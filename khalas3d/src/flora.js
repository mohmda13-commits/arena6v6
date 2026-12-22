// Vegetation and rocks. Tree positions come from the satellite image; stones, shrubs and grass are scattered deterministically.
import * as THREE from 'three';
import { W, G, H, HALF, LIMIT, world, rng, hash2, clamp, lerp, smooth, groundColor, maskAt, rockAmp, roadDist, normalAt, HGLSL, SKY } from './core.js';
import { Mesh, V3, frondTex, grassTex } from './geo.js';

const BARK = [.155, .128, .102];
const LEAF_FRAG = s => {
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime; attribute float aLeaf; varying float vLeaf;')
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vLeaf=aLeaf;
      #ifdef USE_INSTANCING
      { float ph=instanceMatrix[3].x*0.31+instanceMatrix[3].z*0.17; transformed.xz+=vec2(sin(uTime*1.7+ph+position.x*5.0),cos(uTime*1.3+ph*1.3+position.z*5.0))*0.012*max(position.y,0.0)*max(position.y,0.0); }
      #endif`);
  s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vLeaf;')
    .replace('#include <map_fragment>', `vec4 tx=texture2D(map,vMapUv); vec2 tdx=dFdx(vMapUv*vec2(textureSize(map,0))), tdy=dFdy(vMapUv*vec2(textureSize(map,0)));
      tx.a*=1.0+max(0.0,0.5*log2(max(dot(tdx,tdx),dot(tdy,tdy))))*0.28; if(vLeaf<0.5) tx=vec4(vec3(0.8+0.4*texture2D(uNoise,vMapUv*vec2(0.5,2.0)).r),1.0); { float lm=dot(tx.rgb,vec3(0.3,0.55,0.15)); if(vLeaf>0.5) tx.rgb=mix(vec3(lm),tx.rgb,0.52)*vec3(1.16,1.0,0.94); } diffuseColor*=tx;`)
    .replace('#include <normal_fragment_begin>', 'vec3 normal=normalize(vNormal); vec3 nonPerturbedNormal=normal;');
};
const card = (map, extra = {}) => world(new THREE.MeshLambertMaterial({ map, vertexColors: true, alphaTest: .4, alphaToCoverage: true, side: THREE.DoubleSide, ...extra }), LEAF_FRAG);
const withLeaf = (m, f) => { const g = m.geo(); g.setAttribute('aLeaf', new THREE.Float32BufferAttribute(f, 1)); return g; };

// Umbrella thorn (سمر / طلح): several leaning stems, flat layered crown. Unit crown diameter.
function acacia(seed) {
  const r = rng(seed), m = new Mesh(), lf = [], tips = []; const seal = v => { while (lf.length < m.p.length / 3) lf.push(v); };
  const limb = (a, d, L, rad, lv) => {
    let p = a.clone(); const n = 3, dir = d.clone(); const pts = [p.clone()];
    for (let k = 0; k < n; k++) { dir.x += (r() - .5) * .35; dir.z += (r() - .5) * .35; dir.y += lv ? -.05 : .06; dir.normalize(); const q = p.clone().addScaledVector(dir, L / n); m.tube(p, q, [[0, rad * (1 - k / n * .45)], [1, rad * (1 - (k + 1) / n * .45)]], lv ? 5 : 7, BARK, false); p = q; pts.push(q); }
    if (lv >= 2) { tips.push(p, pts[2]); return; }
    const c = lv ? 3 : 4; for (let i = 0; i < c; i++) { const an = Math.atan2(dir.z, dir.x) + (i - (c - 1) / 2) * (1.9 / c) + (r() - .5) * .4, e = lv ? .32 : .62; limb(p, V3(Math.cos(an), e + r() * .25, Math.sin(an)).normalize(), L * (.62 + r() * .2), rad * .55, lv + 1); }
  };
  const st = 3 + (r() * 2 | 0); for (let i = 0; i < st; i++) { const an = i / st * 6.283 + r(); limb(V3(Math.cos(an) * .012, -.03, Math.sin(an) * .012), V3(Math.cos(an) * .55, 1, Math.sin(an) * .55).normalize(), .27 + r() * .06, .026, 0); }
  seal(0);
  let R = 0, top = 0; for (const t of tips) { R = Math.max(R, Math.hypot(t.x, t.z)); top = Math.max(top, t.y); } const s = .43 / R;
  const cards = [...tips]; for (let i = 0; i < 30; i++) { const a = r() * 6.283, q = Math.sqrt(r()) * R; cards.push(V3(Math.cos(a) * q, top * (1.02 - .22 * (q / R) ** 2) + (r() - .5) * .03, Math.sin(a) * q)); }
  for (const t of cards) {
    const q = Math.hypot(t.x, t.z) / R, w = .15 + r() * .1, y = r() * 6.283, tl = .16 + q * .3, tilt = new THREE.Euler((r() - .5) * tl * 2, y, (r() - .5) * tl * 2), X = V3(w, 0, 0).applyEuler(tilt), Z = V3(0, 0, w).applyEuler(tilt), k = .62 + r() * .5 + (t.y / top - .8) * .7, col = [k * .92, k, k * .82];
    const nn = V3(t.x / R * .75, .75, t.z / R * .75).normalize(), P = (a, b) => t.clone().addScaledVector(X, a).addScaledVector(Z, b); m.quad(P(-1, -1), P(1, -1), P(1, 1), P(-1, 1), col, null, nn);
  }
  seal(1); const g = withLeaf(m, lf); g.scale(s, s * .98, s); return g;
}
function palm(seed) {
  const r = rng(seed), m = new Mesh(), lf = []; const seal = v => { while (lf.length < m.p.length / 3) lf.push(v); };
  const h = 1, prof = []; for (let i = 0; i <= 16; i++) prof.push([i / 16, .034 * (i & 1 ? 1.12 : .94) * (1 + (i < 2 ? .35 : 0))]); m.tube(V3(0, -.03, 0), V3(.02, h, .015), prof, 8, [.20, .15, .105]); seal(0);
  for (let i = 0; i < 34; i++) {
    const a = i * 2.39996, e = 1.25 - i / 34 * 1.75 + (r() - .5) * .16, L = .56 + r() * .1, w = .085; let p = V3(.02, h - .01, .015), an = e; const seg = 5, side = V3(-Math.sin(a), 0, Math.cos(a)), dead = i > 29, k = .7 + r() * .4, col = dead ? [k * 1.5, k * 1.05, k * .75] : [k, k, k]; let prev = p.clone();
    for (let j = 0; j < seg; j++) { const q = prev.clone().add(V3(Math.cos(a) * Math.cos(an), Math.sin(an), Math.sin(a) * Math.cos(an)).multiplyScalar(L / seg)); an -= .3 + .1 * j * .5; const up = V3(Math.cos(a) * .4, .8, Math.sin(a) * .4).normalize(), dr = V3(0, -.02, 0);
      const mid0 = prev.clone().add(V3(0, .012, 0)), mid1 = q.clone().add(V3(0, .012, 0)); for (const sg of [-1, 1]) { const o0 = prev.clone().addScaledVector(side, sg * w).add(dr), o1 = q.clone().addScaledVector(side, sg * w).add(dr), v = sg < 0 ? 0 : 1; m.quad(mid0, mid1, o1, o0, col, [j / seg, .5, (j + 1) / seg, .5, (j + 1) / seg, v, j / seg, v], up); } prev = q; }
  }
  seal(1); return withLeaf(m, lf);
}
function shrub(seed) {
  const r = rng(seed), m = new Mesh(); for (let i = 0; i < 9; i++) { const a = r() * 6.283, e = .25 + r() * 1.0, w = .34 + r() * .12, c = V3(Math.cos(a) * .18, .16 + r() * .2, Math.sin(a) * .18), X = V3(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(w), Y = V3(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)).multiplyScalar(w), k = .6 + r() * .55; const P = (p, q) => c.clone().addScaledVector(X, p).addScaledVector(Y, q); m.quad(P(-1, -1), P(1, -1), P(1, 1), P(-1, 1), [k, k, k], null, V3(Math.cos(a) * .5, .85, Math.sin(a) * .5).normalize()); }
  return withLeaf(m, new Array(m.p.length / 3).fill(1));
}
function tuft() { const m = new Mesh(); for (let i = 0; i < 3; i++) { const a = i * 1.047 + .3, x = Math.cos(a) * .5, z = Math.sin(a) * .5; m.quad(V3(-x, 0, -z), V3(x, 0, z), V3(x, 1, z), V3(-x, 1, -z), [1, 1, 1], [0, 1, 1, 1, 1, 0, 0, 0], V3(0, 1, 0)); } return withLeaf(m, new Array(m.p.length / 3).fill(1)); }

function boulder(seed, detail) {      // rounded, jointed granite block
  const g = new THREE.IcosahedronGeometry(1, detail), A = g.attributes.position, map = new Map(), P = [], I = [], v = new THREE.Vector3(), r = rng(seed), pl = [], ph = [r() * 9, r() * 9, r() * 9];
  const yw = r() * 3; for (let i = 0; i < 6; i++) { const a = yw + i * Math.PI / 2 + (r() - .5) * .5; pl.push([i < 4 ? V3(Math.cos(a), (r() - .4) * .5, Math.sin(a)).normalize() : V3((r() - .5) * .5, i < 5 ? 1 : -1, (r() - .5) * .5).normalize(), .52 + r() * .2]); }
  for (let i = 0; i < 9; i++) pl.push([V3(r() - .5, (r() - .3) * .9, r() - .5).normalize(), .66 + r() * .2]);
  for (let i = 0; i < A.count; i++) { v.fromBufferAttribute(A, i); const k = v.toArray().map(q => Math.round(q * 1e4)).join(); let id = map.get(k); if (id === undefined) { id = P.length / 3; map.set(k, id); for (const [n, d] of pl) { const e = v.dot(n) - d; if (e > 0) v.addScaledVector(n, -e * .94); } const q = 1 + .03 * Math.sin(v.x * 5.1 + ph[0] + 2 * Math.sin(v.z * 3 + ph[2])) + .035 * Math.sin(v.y * 7.3 + ph[1] + v.x * 4) + .02 * Math.sin(v.z * 13 + v.y * 9 + ph[2]); v.multiplyScalar(q); P.push(v.x, v.y, v.z); } I.push(id); }
  const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); o.setIndex(I); o.computeVertexNormals(); return o;
}

const CELL = 32;
export class Flora {
  constructor(scene, renderer, q) {
    this.q = q; this.scene = scene; const T = W.trees, n = T.length / 3, tr = this.trees = []; const c = new THREE.Color();
    const add = (x, z, d, k) => { const h = hash2(x * 4, z * 4, 7); tr.push({ x, z, y: H(x, z), d, k, r: h % 6283 / 1000, h: d * (.86 + (h >> 13) % 100 / 400), t: .78 + (h >> 8) % 100 / 260 }); };
    for (let i = 0; i < n; i++) { const x = T[i * 3] - HALF, z = T[i * 3 + 1] - HALF; if (Math.max(Math.abs(x), Math.abs(z)) > HALF - 60 || roadDist(x, z) < 2.5) continue; add(x, z, T[i * 3 + 2] / 16, hash2(x, z, 3) & 1); }
    // date palms in the real green plots, in planted rows
    for (let z = -HALF + 40; z < HALF - 40; z += 9) for (let x = -HALF + 40; x < HALF - 40; x += 9) { if (maskAt(x, z, 1) < .55) continue; const h = hash2(x, z, 11), blk = hash2(Math.floor(x / 70), Math.floor(z / 70), 5) % 100; if (blk < 42 && h % 100 < 86 && roadDist(x, z) > 4) add(x + (h >> 7) % 10 / 6, z + (h >> 12) % 10 / 6, 4.6 + (h >> 16) % 100 / 34, 2); }
    this.leafMat = card(W.tLeaf); this.palmMat = card(frondTex()); this.grassMat = card(grassTex(), { alphaTest: .35 });
    const dyn = (g, m, cap, cast) => { const o = new THREE.InstancedMesh(g, m, cap); o.count = 0; o.frustumCulled = false; o.castShadow = cast; o.receiveShadow = true; o.instanceMatrix.setUsage(THREE.DynamicDrawUsage); o.setColorAt(0, c.setRGB(1, 1, 1)); o.instanceColor.setUsage(THREE.DynamicDrawUsage); scene.add(o); return o; };
    const kinds = [acacia(3), acacia(17), palm(4)]; this.near = [dyn(kinds[0], this.leafMat, 420, true), dyn(kinds[1], this.leafMat, 420, true), dyn(kinds[2], this.palmMat, 420, true)];
    this.grid = new Map(); tr.forEach(t => { const k = (t.x >> 7) * 4096 + (t.z >> 7); let a = this.grid.get(k); if (!a) this.grid.set(k, a = []); a.push(t); });
    this.farTrees(kinds, renderer);
    const roc = world(new THREE.MeshLambertMaterial({ color: 0xffffff }), s => {
      s.uniforms.uRoc = { value: W.tRock }; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vP,vN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nmat3 qm=mat3(instanceMatrix); vec4 wp=instanceMatrix*vec4(position,1.0); vP=wp.xyz; vN=normalize(qm*(normal/vec3(dot(qm[0],qm[0]),dot(qm[1],qm[1]),dot(qm[2],qm[2]))));');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vP,vN; uniform sampler2D uRoc; vec3 gN;')
        .replace('#include <map_fragment>', `vec3 N=normalize(vN), w=pow(abs(N),vec3(5.0)); w/=w.x+w.y+w.z; vec3 rp=vP/2.7; vec3 ry=texture2D(uRoc,rp.xz).rgb, rx=texture2D(uRoc,rp.zy).rgb, rz=texture2D(uRoc,rp.xy).rgb;
          gN=normalize(N+(vec3(ry.g*2.0-1.0,0.0,ry.b*2.0-1.0)*w.y+vec3(0.0,rx.b*2.0-1.0,rx.g*2.0-1.0)*w.x+vec3(rz.g*2.0-1.0,rz.b*2.0-1.0,0.0)*w.z)*0.9);
          diffuseColor.rgb*=mix(1.0,dot(vec3(rx.r,ry.r,rz.r),w)*2.0,0.9)*(0.78+0.44*texture2D(uNoise,vP.xz/9.0+vP.y/7.0).r);`)
        .replace('#include <normal_fragment_begin>', 'vec3 normal=normalize((viewMatrix*vec4(gN,0.0)).xyz); vec3 nonPerturbedNormal=normal;');
    });
    this.rocks = [0, 1, 2].map(k => [3, 2, 1].map((d, l) => dyn(boulder(k * 7 + 2, d), roc, [160, 500, 1500][l], l < 2)));
    this.shrubs = dyn(shrub(4), this.leafMat, 1500, true); this.tufts = dyn(tuft(), this.grassMat, 2600, false);
    this.cells = new Map(); this.last = V3(1e9, 0, 0); this.lastS = V3(1e9, 0, 0); this.M = new THREE.Matrix4(); this.Q = new THREE.Quaternion(); this.N = V3(); this.S = V3(); this.P = V3(); this.up = V3(0, 1, 0); this.Q2 = new THREE.Quaternion(); this.col = c; this.E = new THREE.Euler();
  }
  farTrees(kinds, r) {        // impostors: two crossed side cards + one top card, photographed from the real models
    const R = 256, rt = new THREE.WebGLRenderTarget(R * 4, R * 2, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, colorSpace: THREE.NoColorSpace }), sc = new THREE.Scene(), cam = new THREE.OrthographicCamera(-.52, .52, .52, -.52, .01, 10), cl = new THREE.Color(), oa = r.getClearAlpha(); r.getClearColor(cl); const tm = r.toneMapping; r.toneMapping = THREE.NoToneMapping; rt.scissorTest = true;
    for (let k = 0; k < 3; k++) {
      const base = k < 2 ? this.leafMat : this.palmMat, mt = new THREE.MeshBasicMaterial({ map: base.map, vertexColors: true, alphaTest: .4, side: THREE.DoubleSide }); mt.onBeforeCompile = s => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aLeaf; varying float vLeaf;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLeaf=aLeaf;'); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vLeaf;').replace('#include <map_fragment>', 'vec4 tx=texture2D(map,vMapUv); if(vLeaf<0.5) tx=vec4(1.0); diffuseColor*=tx;').replace('#include <opaque_fragment>', '#include <opaque_fragment>\n gl_FragColor=vec4(sqrt(gl_FragColor.rgb),1.0);'); }; mt.toneMapped = false;
      const o = new THREE.Mesh(kinds[k], mt); sc.add(o); if (k === 2) o.scale.setScalar(.72); r.setClearColor(k < 2 ? 0x787c5c : 0x747c58, 0);
      for (let v = 0; v < 2; v++) { rt.viewport.set(k * R, v * R, R, R); rt.scissor.copy(rt.viewport); if (v) { cam.position.set(0, 5, 0); cam.up.set(0, 0, -1); cam.lookAt(0, 0, 0); } else { cam.position.set(0, .48, 5); cam.up.set(0, 1, 0); cam.lookAt(0, .48, 0); } r.setRenderTarget(rt); r.clear(); r.render(sc, cam); }
      sc.remove(o); mt.dispose();
    }
    r.setRenderTarget(null); r.setClearColor(cl, oa); r.toneMapping = tm;
    const m = new Mesh(), q = (a, b, c, d, u, v, n) => m.quad(a, b, c, d, [1, 1, 1], [u, v, u + .25, v, u + .25, v + .5, u, v + .5], n), y0 = -.04, y1 = 1.0;
    q(V3(-.52, y0, 0), V3(.52, y0, 0), V3(.52, y1, 0), V3(-.52, y1, 0), 0, 0, V3(0, .8, .6)); q(V3(0, y0, .52), V3(0, y0, -.52), V3(0, y1, -.52), V3(0, y1, .52), 0, 0, V3(.6, .8, 0)); q(V3(-.52, .72, .52), V3(.52, .72, .52), V3(.52, .72, -.52), V3(-.52, .72, -.52), 0, .5, V3(0, 1, 0));
    const T = this.trees, g = new THREE.InstancedBufferGeometry(); const s = m.geo(); g.index = s.index; for (const a of ['position', 'normal', 'uv']) g.setAttribute(a, s.attributes[a]);
    const A = new Float32Array(T.length * 4), B = new Float32Array(T.length * 4); T.forEach((t, i) => { A.set([t.x, t.y, t.z, t.d], i * 4); B.set([t.r, t.h, t.k, t.t], i * 4); }); g.setAttribute('aA', new THREE.InstancedBufferAttribute(A, 4)); g.setAttribute('aB', new THREE.InstancedBufferAttribute(B, 4)); g.instanceCount = T.length;
    this.uR = { value: this.q.treeNear }; const cy = kinds.map(g => { g.computeBoundingBox(); return g.boundingBox.max.y; });
    const mat = world(new THREE.MeshLambertMaterial({ map: rt.texture, alphaTest: .35, alphaToCoverage: true, side: THREE.DoubleSide }), sh => {
      sh.uniforms.uR = this.uR; sh.uniforms.uCy = { value: V3(cy[0] * .86, cy[1] * .86, .74) };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aA,aB; uniform float uR; uniform vec3 uCy; varying float vT;').replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv=uv+vec2(aB.z*0.25,0.0); vT=aB.w;')
        .replace('#include <begin_vertex>', `float dd=length(aA.xyz-cameraPosition), sc=aA.w*(aB.z>1.5?1.39:1.0); float py=position.y>0.7&&position.y<0.8?(aB.z<0.5?uCy.x:aB.z<1.5?uCy.y:uCy.z):position.y; vec3 lp=vec3(position.x*sc,py*(aB.z>1.5?sc:aB.y),position.z*sc); float cs=cos(aB.x),sn=sin(aB.x); vec3 transformed=aA.xyz+vec3(lp.x*cs+lp.z*sn,lp.y,-lp.x*sn+lp.z*cs);
          if(dd<uR||dd>7500.0) transformed=vec3(0.0,-9e3,0.0);`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vT;').replace('#include <map_fragment>', `vec4 tx=texture2D(map,vMapUv); vec2 tdx=dFdx(vMapUv*vec2(1024.0,512.0)), tdy=dFdy(vMapUv*vec2(1024.0,512.0)); tx.rgb/=max(tx.a,0.02); tx.rgb*=tx.rgb; tx.a*=1.0+max(0.0,0.5*log2(max(dot(tdx,tdx),dot(tdy,tdy))))*0.3; tx.rgb=mix(vec3(dot(tx.rgb,vec3(0.3,0.55,0.15))),tx.rgb,0.52)*vec3(1.16,1.0,0.94)*vT; diffuseColor*=tx;`).replace('#include <normal_fragment_begin>', 'vec3 normal=normalize(vNormal); vec3 nonPerturbedNormal=normal;');
    });
    const o = new THREE.Mesh(g, mat); o.frustumCulled = false; this.scene.add(o); this.far = o;
    // soft sun shadows on the ground for trees outside the shadow map
    const bg = new THREE.InstancedBufferGeometry(); bg.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1], 3)); bg.setIndex([0, 2, 1, 0, 3, 2]); bg.setAttribute('aA', g.attributes.aA); bg.setAttribute('aB', g.attributes.aB); bg.instanceCount = T.length; this.uSR = { value: 100 };
    const bm = new THREE.ShaderMaterial({ uniforms: { ...G, uHc: { value: W.tHc }, uHo: { value: W.tHo }, uCrag: { value: W.tCrag }, uSR: this.uSR }, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
      vertexShader: `attribute vec4 aA,aB; uniform vec3 uSun; uniform float uSR; varying vec2 vQ; varying vec3 vW; varying float vF; ${HGLSL}
        void main(){ float dd=length(aA.xyz-cameraPosition); vec2 s=normalize(uSun.xz); float st=min(1.0/max(uSun.y,0.15),4.5), h=aA.w*(aB.z>1.5?1.2:0.62), rad=aA.w*(aB.z>1.5?0.52:0.5); vec2 q=position.xz; vQ=q;
          vec2 p=aA.xz-s*h*min(length(uSun.xz)/max(uSun.y,0.12),6.0)+s*q.y*rad*mix(1.0,st,0.35)+vec2(-s.y,s.x)*q.x*rad; vF=smoothstep(uSR*0.75,uSR,dd)*(1.0-smoothstep(5200.0,7000.0,dd)); vec3 P=vec3(p.x,0.0,p.y); if(vF>0.0) P.y=H(p)+0.12+dd*0.0025; else P.y=-9e3; vW=P; gl_Position=projectionMatrix*viewMatrix*vec4(P,1.0); }`,
      fragmentShader: SKY + `varying vec2 vQ; varying vec3 vW; varying float vF; void main(){ float r=length(vQ), a=(1.0-smoothstep(0.35,1.0,r))*0.62*vF*tSun(vW+vec3(0.0,3.0,0.0))*(0.75+0.5*texture2D(uNoise,vW.xz/11.0).r); gl_FragColor=vec4(aerial(vec3(0.012,0.011,0.012),vW-cameraPosition,cameraPosition),a*exp(-length(vW-cameraPosition)/9000.0));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }` });
    this.blob = new THREE.Mesh(bg, bm); this.blob.frustumCulled = false; this.blob.renderOrder = 1; this.scene.add(this.blob);
  }
  cell(i, j) {       // deterministic contents of one 32 m cell
    const key = i * 8192 + j; let c = this.cells.get(key); if (c) return c; c = { b: [], s: [], g: [], st: [] }; this.cells.set(key, c); if (this.cells.size > 2600) { const it = this.cells.keys(); for (let k = 0; k < 600; k++) this.cells.delete(it.next().value); }
    const X = i * CELL, Z = j * CELL; if (Math.max(Math.abs(X), Math.abs(Z)) > HALF - 80) return c; const r = rng(hash2(i, j, 21)), ctr = rockAmp(X + 16, Z + 16), foot = Math.max(ctr, rockAmp(X - 14, Z + 16), rockAmp(X + 46, Z + 16), rockAmp(X + 16, Z - 14), rockAmp(X + 16, Z + 46)), veg = maskAt(X + 16, Z + 16, 2);
    const col = new THREE.Color(), nb = foot > .05 ? (r() * (3 + 11 * Math.min(1, foot))) | 0 : r() < .12 ? 1 : 0;
    const put = (arr, size, extra) => { const x = X + r() * CELL, z = Z + r() * CELL, d = roadDist(x, z), a = r(), b = r(), e = r(); if (d < .8 + size) return; arr.push({ x, z, y: H(x, z), s: size, r: a * 6.283, a: b, e, ...extra }); };
    for (let k = 0; k < nb; k++) { const q = r(), s = .28 + (foot > .05 ? 2.6 : .5) * q ** 3.2 * (.5 + foot * .5); groundColor(X + 16, Z + 16, col); put(c.b, s, { c: [col.r * 1.04, col.g, col.b * .97] }); }
    groundColor(X + 16, Z + 16, col); for (let k = 0, n = (4 + 16 * Math.min(1, foot + .12)) * r() | 0; k < n; k++) put(c.st, .06 + .2 * r() ** 2.5, { c: [col.r, col.g, col.b] });
    const pt = smooth(.32, .7, r()), ns = ctr > 1.1 ? r() < .3 ? 1 : 0 : (r() * (3.4 + 9 * veg + 4 * pt)) | 0; for (let k = 0; k < ns; k++) put(c.s, .35 + .75 * r(), { c: r() < .45 ? [1.25, 1.0, .8] : [.9, .95, .82] });
    const ng = ctr > 1.3 ? 0 : (r() * (3 + 26 * pt * (foot > .04 ? 1.4 : .55) + 20 * veg)) | 0; for (let k = 0; k < ng; k++) { const g = r(); put(c.g, .22 + .42 * r(), { c: [.62 + .2 * g, .6 + .18 * g, .6 + .16 * g] }); }
    return c;
  }
  put(o, p, sy, q, c) { const i = o.count; if (i >= o.instanceMatrix.count) return; this.M.compose(this.P.set(p.x, p.y, p.z), q, this.S.set(p.sx, sy, p.sz)); this.M.toArray(o.instanceMatrix.array, i * 16); o.instanceColor.array.set(c, i * 3); o.count++; }
  update(cam, force) {
    const c = cam.position, agl = c.y - H(c.x, c.z); 
    if (force || this.last.distanceToSquared(c) > 64) {
      this.last.copy(c); const R = this.q.treeNear + 8; for (const o of this.near) o.count = 0;
      for (let i = (c.x - R) >> 7; i <= (c.x + R) >> 7; i++) for (let j = (c.z - R) >> 7; j <= (c.z + R) >> 7; j++) for (const t of this.grid.get(i * 4096 + j) || []) { const d = Math.hypot(t.x - c.x, t.y - c.y, t.z - c.z); if (d > R) continue; this.Q.setFromAxisAngle(this.up, t.r); const s = t.k === 2 ? t.d : t.d; this.put(this.near[t.k], { x: t.x, y: t.y, z: t.z, sx: s, sz: s }, t.k === 2 ? s : t.h, this.Q, [t.t, t.t, t.t * .95]); }
      for (const o of this.near) { o.instanceMatrix.needsUpdate = o.instanceColor.needsUpdate = true; }
    }
    if (force || this.lastS.distanceToSquared(c) > 16) {
      this.lastS.copy(c); const RB = agl > 260 ? 0 : this.q.rockR, RS = agl > 60 ? 0 : this.q.grassR; for (const a of this.rocks) for (const o of a) o.count = 0; this.shrubs.count = this.tufts.count = 0; const E = this.E;
      for (let i = Math.floor((c.x - RB) / CELL); i <= Math.floor((c.x + RB) / CELL); i++) for (let j = Math.floor((c.z - RB) / CELL); j <= Math.floor((c.z + RB) / CELL); j++) {
        const cd = Math.hypot(i * CELL + 16 - c.x, j * CELL + 16 - c.z); if (cd > RB) continue; const q = this.cell(i, j);
        const rock = (p, st) => { const d = Math.hypot(p.x - c.x, p.y - c.y, p.z - c.z); if (d > p.s * 420) return; const l = d < 26 + p.s * 16 && !st ? 0 : d < 70 + p.s * 40 && !(st && d > 20) ? 1 : 2; E.set(p.a * .8 - .4, p.r, p.e * .8 - .4); this.put(this.rocks[(p.r * 100 | 0) % 3][l], { x: p.x, y: p.y + p.s * .12, z: p.z, sx: p.s, sz: p.s * (.65 + p.e * .4) }, p.s * (.55 + p.a * .35), this.Q.setFromEuler(E), p.c); };
        for (const p of q.b) rock(p); if (cd < 75 && RS) for (const p of q.st) rock(p, 1);
        if (cd < RS) { for (const p of q.s) { this.Q.setFromAxisAngle(this.up, p.r); this.put(this.shrubs, { x: p.x, y: p.y - .04, z: p.z, sx: p.s, sz: p.s }, p.s * (.7 + p.a * .5), this.Q, p.c); } if (cd < RS * .72) for (const p of q.g) { this.Q.setFromAxisAngle(this.up, p.r); this.put(this.tufts, { x: p.x, y: p.y - .03, z: p.z, sx: p.s * 1.1, sz: p.s * 1.1 }, p.s * (.8 + p.a * .5), this.Q, p.c); } }
      }
      for (const o of [...this.rocks.flat(), this.shrubs, this.tufts]) o.instanceMatrix.needsUpdate = o.instanceColor.needsUpdate = true;
    }
  }
  // solid things near a point, as circles: tree stems and boulders worth stopping for
  solids(x, z, R, out) {
    for (let i = (x - R) >> 7; i <= (x + R) >> 7; i++) for (let j = (z - R) >> 7; j <= (z + R) >> 7; j++) for (const t of this.grid.get(i * 4096 + j) || []) if (t.d > 2.6 && Math.hypot(t.x - x, t.z - z) < R) out.push({ x: t.x, z: t.z, r: t.k === 2 ? .3 : .16 + t.d * .022, top: t.y + t.h, y: t.y });
    for (let i = Math.floor((x - R) / CELL); i <= Math.floor((x + R) / CELL); i++) for (let j = Math.floor((z - R) / CELL); j <= Math.floor((z + R) / CELL); j++) for (const p of this.cell(i, j).b) if (p.s > .6 && Math.hypot(p.x - x, p.z - z) < R + p.s) out.push({ x: p.x, z: p.z, r: p.s * .78, top: p.y + p.s * .8, y: p.y });
    return out;
  }
}
