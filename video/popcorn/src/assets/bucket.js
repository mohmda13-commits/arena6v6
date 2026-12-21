// Cinema popcorn bucket: tapered coated paperboard, red/white print, rolled rim, white interior (metres).
import * as THREE from 'three';
import { NOISE } from '../engine/glsl.js';
import { mulberry32 } from '../engine/noise.js';

export const BUCKET = { H: 0.26, RB: 0.073, RT: 0.103 };

function printTexture() {
  const W = 2048, H = 1024; const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  const N = 16; const red = '#c4122a', white = '#f7f4ee';
  for (let i = 0; i < N; i++) { g.fillStyle = i % 2 ? white : red; g.fillRect(i * W / N - 1, 0, W / N + 2, H); }
  // thin gold pinstripes at stripe boundaries
  g.fillStyle = 'rgba(214,170,80,0.9)'; for (let i = 0; i < N; i++) g.fillRect(i * W / N - 3, 0, 6, H);
  // top and bottom bands
  g.fillStyle = red; g.fillRect(0, H - 70, W, 70); g.fillRect(0, 0, W, 40);
  g.fillStyle = white; g.fillRect(0, H - 84, W, 10); g.fillRect(0, 40, W, 8);
  // front badge (u = 0.25 faces +Z after lathe orientation) with Arabic word
  const bx = W * 0.25, by = H * 0.56;
  g.fillStyle = white; g.beginPath(); g.ellipse(bx, by, 190, 230, 0, 0, Math.PI * 2); g.fill();
  g.strokeStyle = red; g.lineWidth = 14; g.beginPath(); g.ellipse(bx, by, 170, 210, 0, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = 'rgba(214,170,80,1)'; g.lineWidth = 5; g.beginPath(); g.ellipse(bx, by, 150, 190, 0, 0, Math.PI * 2); g.stroke();
  g.fillStyle = red; g.font = '900 150px Cairo'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.direction = 'rtl';
  g.save(); g.translate(bx, by); g.scale(0.5, 1); g.fillText('فشار', 0, -10); g.restore();
  g.font = '800 44px Cairo'; g.save(); g.translate(bx, by + 120); g.scale(0.5, 1); g.fillText('طازج', 0, 0); g.restore();
  // print grain, slight ink density variation
  const id = g.getImageData(0, 0, W, H); const d = id.data; const r = mulberry32(3);
  for (let i = 0; i < d.length; i += 4) { const n = (r() - 0.5) * 9; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  g.putImageData(id, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.wrapS = THREE.RepeatWrapping;
  return t;
}

function paperboard(map, color = 0xffffff, rough = 0.42, cc = 0.35) {
  const m = new THREE.MeshPhysicalMaterial({ map, color, roughness: rough, clearcoat: cc, clearcoatRoughness: 0.35, sheen: 0.2, sheenColor: new THREE.Color(1, 1, 1) });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vOP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvOP = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vOP;\n${NOISE}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { vec3 p = vOP*vec3(160.0, 40.0, 160.0); float h = snoise(p)*0.3 + snoise(vOP*45.0)*0.7;
          vec3 dx = dFdx(vOP), dy = dFdy(vOP); float hx = dFdx(h), hy = dFdy(h);
          vec3 r1 = cross(dy, normal), r2 = cross(normal, dx); float det = dot(dx, r1);
          normal = normalize(abs(det)*normal - sign(det)*(hx*r1+hy*r2)*0.0012); }`);
  };
  return m;
}

export function buildBucket() {
  const { H, RB, RT } = BUCKET;
  const grp = new THREE.Group();
  const r = mulberry32(8);
  const prof = []; for (let i = 0; i <= 24; i++) { const v = i / 24; prof.push(new THREE.Vector2(RB + (RT - RB) * v, v * H)); }
  const outer = new THREE.LatheGeometry(prof, 160);
  // gentle dents / seam bulge
  const p = outer.attributes.position; const dents = Array.from({ length: 5 }, () => ({ a: r() * 6.28, y: 0.05 + r() * 0.18, s: 0.4 + r() * 0.4 }));
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); const a = Math.atan2(z, x); let k = 0; for (const d of dents) { const da = Math.atan2(Math.sin(a - d.a), Math.cos(a - d.a)); k += Math.exp(-(da * da) / 0.02 - ((y - d.y) ** 2) / 0.002) * d.s; } const f = 1 - k * 0.012; p.setXYZ(i, x * f, y, z * f); }
  outer.computeVertexNormals();
  const tex = printTexture();
  const outM = paperboard(tex);
  const outerMesh = new THREE.Mesh(outer, outM); outerMesh.castShadow = outerMesh.receiveShadow = true;
  // orient so the badge (u=0.25) faces +Z: lathe u=0 is +X going toward -Z... rotate
  outerMesh.rotation.y = -Math.PI / 2; grp.add(outerMesh);
  const innerProf = prof.map((v) => new THREE.Vector2(v.x - 0.0016, v.y)).reverse();
  const inner = new THREE.Mesh(new THREE.LatheGeometry(innerProf, 160), paperboard(null, 0xefe9de, 0.75, 0.0)); inner.receiveShadow = true; grp.add(inner);
  const bottom = new THREE.Mesh(new THREE.CircleGeometry(RB - 0.0016, 96), paperboard(null, 0xe9e2d6, 0.8, 0)); bottom.rotation.x = -Math.PI / 2; bottom.position.y = 0.004; bottom.receiveShadow = true; grp.add(bottom);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(RT + 0.0012, 0.0032, 16, 200), paperboard(null, 0xf3efe7, 0.45, 0.3)); rim.rotation.x = Math.PI / 2; rim.position.y = H; rim.castShadow = true; grp.add(rim);
  grp.userData = { H, RB, RT };
  return grp;
}
