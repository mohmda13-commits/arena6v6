// Luxury cinema concession set (metres): marble counter with red lacquer front, glass popcorn machine,
// cups + soda fountain, digital menu boards, customer-facing POS display (price incl. VAT), bright lobby.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { makeStudioEnv } from '../engine/env.js';
import { NOISE } from '../engine/glsl.js';
import { mulberry32 } from '../engine/noise.js';

const RED = '#c4122a', NAVY = '#13294B', FORS_BLUE = '#0866C2';
let RIYAL = null;
async function loadRiyal() { if (RIYAL) return RIYAL; RIYAL = new Image(); RIYAL.src = '/assets/brand/riyal-symbol.png'; await RIYAL.decode(); return RIYAL; }

// price with the Saudi riyal symbol to the LEFT of the number (brand rule); digits in Inter
function drawPrice(g, value, x, y, size, color, align = 'center') {
  g.font = `800 ${size}px Inter`; g.textBaseline = 'alphabetic'; g.direction = 'ltr';
  const tw = g.measureText(value).width; const sw = size * 0.78, gap = size * 0.16; const total = sw + gap + tw;
  let x0 = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  // tint the white symbol
  const tmp = document.createElement('canvas'); tmp.width = Math.ceil(sw); tmp.height = Math.ceil(sw * RIYAL.height / RIYAL.width);
  const tg = tmp.getContext('2d'); tg.drawImage(RIYAL, 0, 0, tmp.width, tmp.height); tg.globalCompositeOperation = 'source-in'; tg.fillStyle = color; tg.fillRect(0, 0, tmp.width, tmp.height);
  g.drawImage(tmp, x0, y - tmp.height * 0.92);
  g.fillStyle = color; g.textAlign = 'left'; g.fillText(value, x0 + sw + gap, y);
}

function canvasTex(w, h, draw) { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); draw(g, w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; }

function posScreen(highlight) {
  return canvasTex(1024, 680, (g, W, H) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
    g.fillStyle = NAVY; g.fillRect(0, 0, W, 96);
    g.fillStyle = '#ffffff'; g.font = '800 46px Cairo'; g.textAlign = 'right'; g.direction = 'rtl'; g.textBaseline = 'middle'; g.fillText('طلبك', W - 40, 50);
    g.fillStyle = NAVY; g.font = '800 44px Cairo'; g.fillText('فشار — كبير', W - 40, 170);
    g.fillStyle = '#6b7280'; g.font = '700 34px Cairo'; g.fillText('الكمية: ١', W - 40, 228);
    g.fillStyle = '#e5e7eb'; g.fillRect(40, 270, W - 80, 4);
    g.fillStyle = NAVY; g.font = '800 48px Cairo'; g.fillText('الإجمالي', W - 40, 340);
    if (highlight > 0) { g.fillStyle = `rgba(8,102,194,${0.1 * highlight})`; g.fillRect(30, 380, W - 60, 220); }
    drawPrice(g, '30', W / 2, 560, 190, highlight > 0.5 ? FORS_BLUE : NAVY);
    g.fillStyle = '#6b7280'; g.font = '700 30px Cairo'; g.textAlign = 'center'; g.direction = 'rtl'; g.fillText('السعر شامل ضريبة القيمة المضافة', W / 2, 640);
  });
}

function menuBoard(items, title) {
  return canvasTex(1024, 600, (g, W, H) => {
    const grd = g.createLinearGradient(0, 0, 0, H); grd.addColorStop(0, '#fffdf8'); grd.addColorStop(1, '#f3ede2'); g.fillStyle = grd; g.fillRect(0, 0, W, H);
    g.fillStyle = RED; g.fillRect(0, 0, W, 110);
    g.fillStyle = '#ffffff'; g.font = '900 64px Cairo'; g.textAlign = 'center'; g.direction = 'rtl'; g.textBaseline = 'middle'; g.fillText(title, W / 2, 58);
    items.forEach(([name, price], i) => {
      const y = 200 + i * 125;
      g.fillStyle = NAVY; g.font = '800 54px Cairo'; g.textAlign = 'right'; g.direction = 'rtl'; g.fillText(name, W - 50, y);
      drawPrice(g, price, 50, y + 22, 64, RED, 'left');
      g.fillStyle = 'rgba(19,41,75,0.12)'; g.fillRect(50, y + 52, W - 100, 3);
    });
    g.fillStyle = '#6b7280'; g.font = '700 26px Cairo'; g.textAlign = 'center'; g.fillText('جميع الأسعار شاملة ضريبة القيمة المضافة', W / 2, H - 26);
  });
}

function marbleMat(base = [0.96, 0.95, 0.93], vein = [0.55, 0.53, 0.52], rough = 0.08) {
  const m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: rough, clearcoat: 1, clearcoatRoughness: 0.04 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPm;').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPm = (modelMatrix*vec4(transformed,1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vWPm;\n${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        { vec3 p = vWPm*2.2; float w = fbm5(p*0.8); float v = abs(sin((p.x + p.z*0.6 + w*3.5)*3.0)); float vein = pow(1.0 - v, 18.0) + pow(1.0 - abs(sin((p.z - p.x*0.4 + w*2.0)*7.0)), 40.0)*0.5;
          diffuseColor.rgb = mix(vec3(${base.join(',')}), vec3(${vein.join(',')}), clamp(vein, 0.0, 1.0)) * (0.97 + 0.03*snoise(p*9.0)); }`);
  };
  return m;
}

function lacquerMat(color) { return new THREE.MeshPhysicalMaterial({ color, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.05 }); }
const gold = () => new THREE.MeshPhysicalMaterial({ color: new THREE.Color(1.0, 0.78, 0.42), metalness: 1, roughness: 0.22 });

export class CinemaSet {
  async build(renderer) {
    await loadRiyal();
    const S = this.scene = new THREE.Scene();
    S.background = new THREE.Color(0.82, 0.76, 0.68);
    S.environment = makeStudioEnv(renderer, {
      sky: { top: [1.3, 1.25, 1.2], horizon: [1.0, 0.86, 0.7], bottom: [0.35, 0.28, 0.22] },
      panels: [
        { pos: [0, 6, 1], size: [10, 2], color: [1, 0.95, 0.86], intensity: 7 },
        { pos: [0, 6, -3], size: [10, 1.5], color: [1, 0.92, 0.8], intensity: 6 },
        { pos: [-8, 2.5, 2], size: [2, 5], color: [1, 0.85, 0.65], intensity: 4 },
        { pos: [8, 2.5, 0], size: [2, 5], color: [1, 0.8, 0.6], intensity: 3.5 },
        { pos: [0, 2, 9], size: [8, 4], color: [1, 0.95, 0.9], intensity: 3 }
      ]
    });
    S.environmentIntensity = 0.9;
    const r = mulberry32(31);
    // ---- room
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), marbleMat([0.93, 0.9, 0.85], [0.62, 0.55, 0.48], 0.12)); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; S.add(floor);
    const wallMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.93, 0.88, 0.8), roughness: 0.85 });
    const back = new THREE.Mesh(new THREE.PlaneGeometry(30, 8), wallMat); back.position.set(0, 4, -1.85); back.receiveShadow = true; S.add(back);
    for (let i = -14; i <= 14; i++) { const sl = new THREE.Mesh(new THREE.BoxGeometry(0.05, 3.6, 0.04), gold()); sl.position.set(i * 0.45 + 0.2, 1.85 + 0.0, -1.82); if (Math.abs(i * 0.45) > 1.75) S.add(sl); }
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.MeshStandardMaterial({ color: 0xf2ede4, roughness: 0.9 })); ceil.rotation.x = Math.PI / 2; ceil.position.y = 3.6; S.add(ceil);
    for (let i = 0; i < 4; i++) { const l = new THREE.Mesh(new THREE.BoxGeometry(6, 0.03, 0.12), new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.95, 0.85).multiplyScalar(6) })); l.position.set(0, 3.58, 1.5 - i * 1.0); S.add(l); }
    // side light boxes (abstract posters, no real film branding)
    const posterCols = [['#0866C2', '#3FA2F6'], ['#c4122a', '#f59e0b'], ['#13294B', '#0866C2']];
    posterCols.forEach(([a, b], i) => {
      const t = canvasTex(400, 600, (g, W, H) => { const gr = g.createLinearGradient(0, 0, W, H); gr.addColorStop(0, a); gr.addColorStop(1, b); g.fillStyle = gr; g.fillRect(0, 0, W, H); g.fillStyle = 'rgba(255,255,255,0.18)'; for (let k = 0; k < 7; k++) { g.beginPath(); g.arc(W * (0.2 + 0.6 * ((k * 37) % 10) / 10), H * (0.15 + 0.1 * k), 30 + k * 6, 0, Math.PI * 2); g.fill(); } });
      const pm = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 1.35), new THREE.MeshBasicMaterial({ map: t, color: new THREE.Color(1.6, 1.6, 1.6) }));
      pm.position.set(3.2 + i * 1.3, 1.9, -1.83); S.add(pm);
      const fr = new THREE.Mesh(new THREE.BoxGeometry(0.98, 1.43, 0.03), gold()); fr.position.set(3.2 + i * 1.3, 1.9, -1.85); S.add(fr);
    });
    // ---- front counter
    const cH = 1.0, cD = 0.7, cL = 4.4;
    const top = new THREE.Mesh(new RoundedBoxGeometry(cL, 0.05, cD + 0.06, 4, 0.012), marbleMat()); top.position.set(0, cH - 0.025, 0); top.castShadow = top.receiveShadow = true; S.add(top);
    const front = new THREE.Mesh(new RoundedBoxGeometry(cL - 0.1, cH - 0.12, 0.06, 3, 0.01), lacquerMat(new THREE.Color(0.55, 0.03, 0.05))); front.position.set(0, (cH - 0.12) / 2 + 0.06, cD / 2 - 0.04); front.castShadow = front.receiveShadow = true; S.add(front);
    for (const y of [0.18, 0.86]) { const tr = new THREE.Mesh(new THREE.BoxGeometry(cL - 0.1, 0.012, 0.012), gold()); tr.position.set(0, y, cD / 2 + 0.0); S.add(tr); }
    const led = new THREE.Mesh(new THREE.BoxGeometry(cL - 0.12, 0.01, 0.01), new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.8, 0.55).multiplyScalar(8) })); led.position.set(0, cH - 0.06, cD / 2 + 0.03); S.add(led);
    const kick = new THREE.Mesh(new THREE.BoxGeometry(cL - 0.1, 0.06, 0.05), gold()); kick.position.set(0, 0.03, cD / 2 - 0.05); S.add(kick);
    const body = new THREE.Mesh(new THREE.BoxGeometry(cL - 0.12, cH - 0.06, cD - 0.1), new THREE.MeshStandardMaterial({ color: 0x3a1a14, roughness: 0.6 })); body.position.set(0, (cH - 0.06) / 2, -0.02); S.add(body);
    this.counterTop = cH;
    // ---- POS customer display + card terminal
    const pos = new THREE.Group();
    const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.05, 0.16, 32), new THREE.MeshPhysicalMaterial({ color: 0x1b1d22, roughness: 0.35, metalness: 0.6 })); stand.position.y = 0.08; pos.add(stand);
    const bezel = new THREE.Mesh(new RoundedBoxGeometry(0.3, 0.205, 0.016, 3, 0.006), new THREE.MeshPhysicalMaterial({ color: 0x111215, roughness: 0.3, clearcoat: 0.6 })); bezel.position.set(0, 0.24, 0); bezel.rotation.x = -0.32; pos.add(bezel);
    this.posTex = [posScreen(0), posScreen(1)];
    this.posScreenMat = new THREE.MeshBasicMaterial({ map: this.posTex[0], color: new THREE.Color(1.15, 1.15, 1.15) });
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.186), this.posScreenMat); scr.position.set(0, 0.24, 0.0085); scr.rotation.x = -0.32; scr.position.z += 0.0; pos.add(scr);
    scr.position.add(new THREE.Vector3(0, Math.sin(0.32) * 0.0085, 0));
    const glassS = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.186), new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: 0.03, transparent: true, opacity: 0.12, clearcoat: 1, envMapIntensity: 1.5 })); glassS.position.copy(scr.position).add(new THREE.Vector3(0, 0.0005, 0.001)); glassS.rotation.copy(scr.rotation); pos.add(glassS);
    pos.position.set(-0.36, cH, 0.08); pos.rotation.y = 0.42; S.add(pos);
    this.pos = pos; this.posScreen = scr;
    const term = new THREE.Mesh(new RoundedBoxGeometry(0.075, 0.02, 0.15, 3, 0.008), new THREE.MeshPhysicalMaterial({ color: 0x15161a, roughness: 0.4, clearcoat: 0.5 })); term.position.set(-0.08, cH + 0.012, 0.2); term.rotation.y = 0.5; term.castShadow = true; S.add(term);
    const termScr = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 0.05), new THREE.MeshBasicMaterial({ map: canvasTex(128, 128, (g) => { g.fillStyle = '#0b3d6e'; g.fillRect(0, 0, 128, 128); g.fillStyle = '#fff'; g.font = '800 30px Inter'; g.textAlign = 'center'; g.fillText('30.00', 64, 72); }), color: new THREE.Color(1.3, 1.3, 1.3) }));
    termScr.rotation.x = -Math.PI / 2; termScr.position.set(0, 0.0105, -0.035); term.add(termScr);
    // napkin holder + menu stand for clutter realism
    const nap = new THREE.Mesh(new RoundedBoxGeometry(0.12, 0.1, 0.07, 3, 0.01), new THREE.MeshPhysicalMaterial({ color: 0xd8d8d8, metalness: 1, roughness: 0.2 })); nap.position.set(1.15, cH + 0.05, -0.05); nap.castShadow = true; S.add(nap);
    // ---- back counter, popcorn machine, cups, soda fountain
    const bH = 0.95, bZ = -1.5;
    const btop = new THREE.Mesh(new RoundedBoxGeometry(4.6, 0.05, 0.62, 3, 0.01), marbleMat([0.2, 0.19, 0.2], [0.75, 0.7, 0.65], 0.1)); btop.position.set(0, bH, bZ); btop.receiveShadow = true; btop.castShadow = true; S.add(btop);
    const bbody = new THREE.Mesh(new THREE.BoxGeometry(4.6, bH, 0.6), lacquerMat(new THREE.Color(0.9, 0.86, 0.8))); bbody.position.set(0, bH / 2, bZ); bbody.receiveShadow = true; S.add(bbody);
    // popcorn machine
    const mach = new THREE.Group(); mach.position.set(-0.85, bH + 0.025, bZ + 0.02); S.add(mach); this.machine = mach;
    const MW = 0.76, MH = 0.86, MD = 0.52;
    const frameMat = lacquerMat(new THREE.Color(0.75, 0.03, 0.05));
    const base = new THREE.Mesh(new RoundedBoxGeometry(MW + 0.04, 0.14, MD + 0.04, 3, 0.012), frameMat); base.position.y = 0.07; base.castShadow = true; mach.add(base);
    const roof = new THREE.Mesh(new RoundedBoxGeometry(MW + 0.04, 0.14, MD + 0.04, 3, 0.012), frameMat); roof.position.y = 0.14 + MH + 0.07; roof.castShadow = true; mach.add(roof);
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.03, MH, 0.03), gold()); post.position.set(x * MW / 2, 0.14 + MH / 2, z * MD / 2); mach.add(post); }
    const glassMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.02, metalness: 0, clearcoat: 1, envMapIntensity: 1.4, transparent: true, opacity: 0.08, depthWrite: false });
    for (const [w, x, z, ry] of [[MW, 0, MD / 2, 0], [MW, 0, -MD / 2, 0], [MD, MW / 2, 0, Math.PI / 2], [MD, -MW / 2, 0, Math.PI / 2]]) { const gp = new THREE.Mesh(new THREE.PlaneGeometry(w, MH), glassMat); gp.position.set(x, 0.14 + MH / 2, z); gp.rotation.y = ry; mach.add(gp); }
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(MW * 0.86, 0.11), new THREE.MeshBasicMaterial({ map: canvasTex(1024, 150, (g, W, H) => { g.fillStyle = '#7a0a14'; g.fillRect(0, 0, W, H); g.fillStyle = '#ffe9b0'; g.font = '900 104px Cairo'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.direction = 'rtl'; g.fillText('فشار طازج', W / 2, H / 2 + 6); }), color: new THREE.Color(2.2, 2.2, 2.2) }));
    sign.position.set(0, 0.14 + MH + 0.07, MD / 2 + 0.022); mach.add(sign);
    const cabLight = new THREE.PointLight(new THREE.Color(1, 0.82, 0.55), 1.2, 1.6, 1.5); cabLight.position.set(0, 0.14 + MH - 0.05, 0); mach.add(cabLight);
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(MW - 0.08, 0.01, 0.04), new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.85, 0.6).multiplyScalar(9) })); lamp.position.set(0, 0.14 + MH - 0.01, 0); mach.add(lamp);
    // kettle (hung from roof)
    const steel = new THREE.MeshPhysicalMaterial({ color: 0xe6e6e6, metalness: 1, roughness: 0.16 });
    const kprof = [[0.0, -0.03], [0.15, -0.03], [0.16, 0.13], [0.152, 0.135], [0.145, 0.13], [0.14, 0.05], [0.135, 0.01], [0.12, 0.0], [0.0, 0.0]].map(([x, y]) => new THREE.Vector2(x, y));
    const kettle = new THREE.Mesh(new THREE.LatheGeometry(kprof, 96), steel); kettle.castShadow = kettle.receiveShadow = true;
    this.kettleOrigin = new THREE.Vector3(0.0, 0.14 + 0.42, 0.0); // kettle local frame in machine (bake frame: inner floor at y=0)
    const kGroup = new THREE.Group(); kGroup.position.copy(this.kettleOrigin); mach.add(kGroup); kGroup.add(kettle);
    this.kettleGroup = kGroup; this.kettleScale = kGroup.scale.x;
    const oil = new THREE.Mesh(new THREE.CircleGeometry(0.12, 64), new THREE.MeshPhysicalMaterial({ color: new THREE.Color(0.85, 0.55, 0.15), roughness: 0.04, clearcoat: 1 })); oil.rotation.x = -Math.PI / 2; oil.position.y = 0.004; kGroup.add(oil);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.3, 16), steel); rod.position.y = 0.28; kGroup.add(rod);
    this.machineFloorY = 0.14; // cabinet floor (machine local)
    // cups + soda fountain
    const cupTex = canvasTex(512, 256, (g, W, H) => { for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#f7f4ee' : RED; g.fillRect(i * W / 8, 0, W / 8, H); } g.fillStyle = '#f7f4ee'; g.fillRect(0, H * 0.4, W, H * 0.2); });
    const cupM = new THREE.MeshPhysicalMaterial({ map: cupTex, roughness: 0.35, clearcoat: 0.4 });
    const lidM = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.15, transparent: true, opacity: 0.55, clearcoat: 1 });
    const strawM = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(0.85, 0.08, 0.1), roughness: 0.3, clearcoat: 1 });
    for (let i = 0; i < 4; i++) {
      const cup = new THREE.Group(); const h = 0.2, rb = 0.035, rt = 0.05;
      cup.add(new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, 48, 1, true), cupM)); cup.children[0].position.y = h / 2;
      const lid = new THREE.Mesh(new THREE.CylinderGeometry(rt + 0.004, rt + 0.004, 0.012, 48), lidM); lid.position.y = h + 0.006; cup.add(lid);
      const straw = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.16, 12), strawM); straw.position.set(0.01, h + 0.07, 0); straw.rotation.z = 0.12; cup.add(straw);
      cup.position.set(0.25 + i * 0.13, bH + 0.025, bZ + 0.12 + (i % 2) * 0.05); cup.traverse((o) => { if (o.isMesh) o.castShadow = true; }); S.add(cup);
    }
    const fountain = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.7, 0.45, 4, 0.03), new THREE.MeshPhysicalMaterial({ color: 0xd9d9d9, metalness: 1, roughness: 0.25 })); fountain.position.set(1.4, bH + 0.375, bZ - 0.02); fountain.castShadow = true; S.add(fountain);
    const fpanel = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.3), new THREE.MeshBasicMaterial({ map: canvasTex(512, 280, (g, W, H) => { const gr = g.createLinearGradient(0, 0, W, 0); gr.addColorStop(0, FORS_BLUE); gr.addColorStop(1, '#3FA2F6'); g.fillStyle = gr; g.fillRect(0, 0, W, H); g.fillStyle = '#fff'; g.font = '900 70px Cairo'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.direction = 'rtl'; g.fillText('مشروبات', W / 2, H / 2); }), color: new THREE.Color(1.6, 1.6, 1.6) }));
    fpanel.position.set(1.4, bH + 0.55, bZ + 0.21); S.add(fpanel);
    // menu boards
    const boards = [
      [[['فشار صغير', '18'], ['فشار وسط', '24'], ['فشار كبير', '30']], 'الفشار'],
      [[['كومبو فردي', '42'], ['كومبو عائلي', '75'], ['ناتشوز', '26']], 'الكومبو'],
      [[['مشروب غازي', '15'], ['مياه', '6'], ['حلويات', '12']], 'المشروبات']
    ];
    this.boards = [];
    boards.forEach(([items, title], i) => {
      const bm = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 0.615), new THREE.MeshBasicMaterial({ map: menuBoard(items, title), color: new THREE.Color(1.35, 1.35, 1.35) }));
      bm.position.set(-1.15 + i * 1.15, 2.45, -1.8); S.add(bm); this.boards.push(bm);
      const bz = new THREE.Mesh(new THREE.BoxGeometry(1.09, 0.655, 0.04), new THREE.MeshPhysicalMaterial({ color: 0x15161a, roughness: 0.3 })); bz.position.set(bm.position.x, bm.position.y, -1.83); S.add(bz);
    });
    // ---- lights
    const key = new THREE.DirectionalLight(new THREE.Color(1, 0.94, 0.86), 2.2); key.position.set(-1.5, 4.5, 3); key.target.position.set(0, 1, 0); key.castShadow = true;
    Object.assign(key.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 0.5, far: 12 }); key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0003; key.shadow.normalBias = 0.01; key.shadow.radius = 4;
    S.add(key, key.target); this.key = key;
    const spot = new THREE.SpotLight(new THREE.Color(1, 0.9, 0.75), 18, 6, 0.5, 0.6, 1.5); spot.position.set(0.3, 3.4, 0.9); spot.target.position.set(0.1, 1.0, 0.1); spot.castShadow = true; spot.shadow.mapSize.set(1024, 1024); spot.shadow.bias = -0.0004; S.add(spot, spot.target); this.spot = spot;
    const rim = new THREE.DirectionalLight(new THREE.Color(1, 0.75, 0.5), 1.4); rim.position.set(3, 2.5, -3); S.add(rim);
    S.add(new THREE.HemisphereLight(new THREE.Color(1, 0.96, 0.9), new THREE.Color(0.55, 0.45, 0.38), 0.45));
    return this;
  }
  setPosHighlight(on) { const t = this.posTex[on ? 1 : 0]; if (this.posScreenMat.map !== t) { this.posScreenMat.map = t; this.posScreenMat.needsUpdate = true; } }
}
