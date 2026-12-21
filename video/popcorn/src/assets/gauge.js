// Cinematic pressure gauge (no numeric values: coloured zones only).
import * as THREE from 'three';

function dialTexture() {
  const S = 2048; const c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d');
  const cx = S / 2, cy = S / 2;
  const grd = g.createRadialGradient(cx, cy * 0.9, S * 0.05, cx, cy, S * 0.5);
  grd.addColorStop(0, '#fbfaf7'); grd.addColorStop(1, '#e6e2da');
  g.fillStyle = grd; g.fillRect(0, 0, S, S);
  const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25; // 270° sweep
  // coloured zone arc
  const R = S * 0.39, W = S * 0.055;
  const zones = [[0, 0.55, '#2fae5b'], [0.55, 0.8, '#f2b51c'], [0.8, 1.0, '#d7192a']];
  for (const [s, e, col] of zones) { g.beginPath(); g.strokeStyle = col; g.lineWidth = W; g.arc(cx, cy, R, a0 + (a1 - a0) * s, a0 + (a1 - a0) * e); g.stroke(); }
  // ticks
  for (let i = 0; i <= 50; i++) {
    const a = a0 + (a1 - a0) * i / 50; const major = i % 5 === 0;
    const r1 = S * (major ? 0.305 : 0.325), r2 = S * 0.355;
    g.strokeStyle = '#1a2030'; g.lineWidth = major ? 14 : 6; g.lineCap = 'round';
    g.beginPath(); g.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); g.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2); g.stroke();
  }
  // label (word only, no numbers)
  g.fillStyle = '#13294B'; g.font = '800 150px Cairo, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.direction = 'rtl'; g.fillText('الضغط', cx, cy + S * 0.2);
  // subtle print texture
  const id = g.getImageData(0, 0, S, S); const d = id.data;
  for (let i = 0; i < d.length; i += 4) { const n = (Math.random() - 0.5) * 6; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  g.putImageData(id, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

export function buildGauge() {
  const grp = new THREE.Group();
  const chrome = new THREE.MeshPhysicalMaterial({ color: 0xf2f2f2, metalness: 1, roughness: 0.12, clearcoat: 0.5 });
  const brass = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(0.95, 0.72, 0.35), metalness: 1, roughness: 0.28 });
  const dark = new THREE.MeshPhysicalMaterial({ color: 0x1c1f26, metalness: 0.2, roughness: 0.5 });
  // bezel profile (lathe around Y; gauge faces +Y, rotated later to face camera)
  const prof = [[0.98, -0.12], [1.06, -0.1], [1.12, -0.02], [1.13, 0.06], [1.1, 0.13], [1.03, 0.16], [0.97, 0.14], [0.95, 0.08], [0.95, 0.0]].map(([x, y]) => new THREE.Vector2(x, y));
  const bezel = new THREE.Mesh(new THREE.LatheGeometry(prof, 160), chrome);
  const body = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 0.36, 128, 1, false), dark); body.position.y = -0.26;
  const back = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.96, 0.1, 96), chrome); back.position.y = -0.47;
  const face = new THREE.Mesh(new THREE.CircleGeometry(0.955, 160), new THREE.MeshPhysicalMaterial({ map: dialTexture(), roughness: 0.45, clearcoat: 0.3 }));
  face.rotation.x = -Math.PI / 2; face.position.y = -0.005;
  // stem + hex nut (bottom)
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.55, 48), brass); stem.rotation.x = Math.PI / 2; stem.position.set(0, -0.26, 1.2); stem.rotation.set(Math.PI / 2, 0, 0);
  stem.position.set(0, -0.26, 1.18);
  const nut = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.22, 6), brass); nut.rotation.x = Math.PI / 2; nut.position.set(0, -0.26, 1.0);
  // needle (extruded, tapered) pivoting about Y
  const ns = new THREE.Shape();
  ns.moveTo(-0.035, -0.16); ns.lineTo(0.035, -0.16); ns.lineTo(0.012, 0.78); ns.lineTo(0, 0.82); ns.lineTo(-0.012, 0.78); ns.closePath();
  const ng = new THREE.ExtrudeGeometry(ns, { depth: 0.018, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.005, bevelSegments: 2 });
  ng.rotateX(-Math.PI / 2);
  const needleMat = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(0.84, 0.08, 0.14), roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.1 });
  const needle = new THREE.Mesh(ng, needleMat); needle.position.y = 0.03;
  const needlePivot = new THREE.Group(); needlePivot.add(needle);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.075, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), chrome); cap.position.y = 0.04;
  // glass dome
  const glass = new THREE.Mesh(new THREE.SphereGeometry(1.0, 96, 32, 0, Math.PI * 2, 0, 0.32), new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.02, transmission: 1, thickness: 0.05, ior: 1.5, clearcoat: 1, clearcoatRoughness: 0, envMapIntensity: 1.5 }));
  glass.scale.set(0.97, 0.55, 0.97); glass.position.y = -0.44;
  grp.add(bezel, body, back, face, stem, nut, needlePivot, cap, glass);
  grp.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  grp.userData.setValue = (v) => {
    // v: 0..1 along the 270° sweep. Dial: a0 = 135°(canvas) => in 3D, rotate needle about Y
    const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25; const a = a0 + (a1 - a0) * v;
    // canvas angle a measured from +x towards +y (down). In 3D face: x -> +x, canvas y -> +z
    needlePivot.rotation.y = Math.atan2(-Math.cos(a), -Math.sin(a));
  };
  grp.userData.setValue(0);
  return grp;
}
