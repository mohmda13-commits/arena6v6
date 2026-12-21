// FORS overlay — kinetic Arabic subtitles (Cairo ExtraBold) + brand logos.
//
// Everything visible is a Three.js quad in an orthographic "pixel" scene. The browser's text engine is used only
// to rasterise shaped Arabic glyphs into coverage textures (fill / outline silhouette / soft shadow); colour,
// gradients and all motion are done in WebGL. The overlay writes DISPLAY-REFERRED sRGB values (premultiplied
// alpha) — draw it after tone mapping / grading, straight into the final 8-bit sRGB framebuffer:
//
//     renderer.autoClear = false;
//     overlay.update(t);
//     renderer.render(overlay.scene, overlay.camera);
//
// Its ShaderMaterials contain no tone-mapping / colour-space chunks, so renderer.toneMapping and
// renderer.outputColorSpace do not affect it and brand hex colours come out exactly.
//
// Coordinates: layout numbers below are "design pixels" of a 1080x1920 frame, origin top-left, y down.
// They are scaled by height/1920 and flipped into the scene (orthographic camera, origin bottom-left, y up).
// update(t) is a pure function of t (seconds): random access, no accumulated state.
//
// See src/overlay/README.md for the layout numbers, colours and the timing rules.
import * as THREE from 'three';
import { clamp, lerp, smoothstep, easeOutCubic, easeOutBack, springStep } from '../core/util.js';

// ---------------------------------------------------------------------------------------------------------
// Brand tokens (brand/FORS_brand_guide.pdf, sections 05 / 06)
// ---------------------------------------------------------------------------------------------------------
export const BRAND = {
  blue: '#0866C2', lightBlue: '#3FA2F6', navy: '#13294B', red: '#D7192A', lightRed: '#FF5A5F', purple: '#7A3FC0', white: '#FFFFFF',
  titleGradient: ['#0866C2', '#3F4FBF', '#9B2C78', '#D7192A'],
};

export const OVERLAY_DEFAULTS = {
  fontFamily: 'CairoXB',
  fontUrl: 'brand/fonts/Cairo-ExtraBold.ttf',
  fontWeight: 800,
  // --- subtitle typography (design px of a 1080x1920 frame) ---
  activePx: 96,          // size of the word being spoken
  restScale: 0.92,       // already-spoken words settle to 92 % (=> 88.3 px)
  hlScale: 1.12,         // highlighted keywords are 12 % larger
  punchScale: 1.30,      // the final punchline keyword (never settles)
  centerX: 540,
  blockCenterY: 1400,    // vertical centre of the subtitle block
  opticalCenter: 0.27,   // visual centre of an Arabic line sits ~0.27 em above the baseline
  linePitch: 1.34,       // baseline-to-baseline distance in em (of the resting size)
  maxLineWidth: 880,
  sideMargin: 70,        // minimum clear margin left/right, including the growth of the word being spoken
  maxWordsPerLine: 4,    // phrases with more words are set on two lines
  fitMin: 0.94,          // a <=4-word card that is at most ~6 % too wide is scaled to fit instead of broken
  wordSpace: 1.0,        // multiplier on the font's own space advance
  outline: 0.062,        // navy outline thickness in em (=> 5.5 px at rest, 6 px while spoken)
  shadowBlur: 0.058,     // gaussian sigma in em (~5 px sigma = "10 px blur")
  shadowDy: 0.045,       // em (~4 px)
  shadowAlpha: 0.35,
  shadowColor: '#050B16',
  outlineColor: BRAND.navy,
  spokenFillOpacity: 0.86,
  // --- kinetic timing (seconds) ---
  lead: 0.06,            // words appear this long before their audio onset
  popDur: 0.20, hlPopDur: 0.24,
  settleDur: 0.18,
  exitDur: 0.12, exitRise: 12, exitGap: 0.02, pauseHold: 0.35,
  cutSnap: 0.085,        // a word that would appear < this before a picture cut is held until the cut
  pivotBias: 0.75,       // pop pivot inside the word box (0.5 = centre, 1 = right edge = where the line already is)
  punchPivotBias: 0.85,
  // --- keyword colours: bright key of the FORS title gradient, read right-to-left (blue first, red last) ---
  hlStops: [['#3FA2F6', 0.0], ['#7C8CFF', 0.40], ['#DC6CC0', 0.72], ['#FF5A5F', 1.0]],
  punchStops: [['#FF8A7A', 0.0], ['#FF5A5F', 0.45], ['#F23645', 1.0]],
  sheen: 0.40,           // strength of the one-off light sweep across a keyword as it lands (0 = off)
  // --- logos (design px) ---
  logoHeight: 83, logoTop: 70.5, logoPad: 36, pillRadius: 24,
  saudiHeight: 88, saudiPad: 12, saudiTop: 56, saudiRight: 56, cardRadius: 20,
  plateShadowAlpha: 0.10, plateShadowBlur: 9, plateShadowDy: 4,
  supersample: 2,
};

// Art-directed breaks for the known script (keys are the phrase text). Anything else falls back to the
// automatic rules in buildCards()/planLines().  split = sub-cards, break = line break (word index).
const LAYOUT_HINTS = {
  'دموعك ما راح تنزل على الأرض': { break: 3 },
  'الدموع تتجمع حول عينك بسبب التوتر السطحي': { split: 4 },   // second card lands on the micro shot
  'تكبر كرة الموية اللي على عينك': { break: 3 },
};

// colour ramps are given as 1-4 [hex, position] stops; the shader always takes exactly 4
function normStops(stops) {
  const a = stops.map((st) => [st[0], st[1]]);
  if (a.length === 1) a.push([a[0][0], 1]);
  while (a.length < 4) a.push([a[a.length - 1][0], 1]);
  a[0][1] = 0; a[3][1] = 1;
  return a.slice(0, 4);
}

// '#RRGGBB' -> display-referred sRGB 0..1 (deliberately NOT THREE.Color, which would linearise)
const hex3 = (h) => { const n = parseInt(h.slice(1), 16); return new THREE.Vector3(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); };

// ---------------------------------------------------------------------------------------------------------
// shaders (raw display-referred output, premultiplied alpha)
// ---------------------------------------------------------------------------------------------------------
const VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

// r = fill coverage, g = outline silhouette coverage (stroke ∪ fill), b = blurred shadow coverage
const WORD_FRAG = /* glsl */`
precision highp float;
uniform sampler2D uMap;
uniform vec3 uC0, uC1, uC2, uC3;
uniform vec3 uStops;            // positions of stops 1, 2 (0 and 1 are implicit) ; z unused
uniform vec2 uGrad;             // gradient parameter at the right / left edge of this quad (u = 1 / u = 0)
uniform vec3 uOutline, uShadow;
uniform float uShadowAlpha, uOpacity, uFillOpacity, uSheen, uSheenAmt;
varying vec2 vUv;
vec3 ramp(float g) {
  g = clamp(g, 0.0, 1.0);
  if (g < uStops.x) return mix(uC0, uC1, g / max(uStops.x, 1e-4));
  if (g < uStops.y) return mix(uC1, uC2, (g - uStops.x) / max(uStops.y - uStops.x, 1e-4));
  return mix(uC2, uC3, (g - uStops.y) / max(1.0 - uStops.y, 1e-4));
}
void main() {
  vec3 m = texture2D(uMap, vec2(vUv.x, 1.0 - vUv.y)).rgb;
  vec3 fill = ramp(mix(uGrad.y, uGrad.x, vUv.x));
  float band = 1.0 - smoothstep(0.0, 0.13, abs((1.0 - vUv.x) + (vUv.y - 0.5) * 0.22 - uSheen));
  fill = mix(fill, vec3(1.0), band * uSheenAmt);
  float aS = m.b * uShadowAlpha;
  float aO = m.g;
  float aF = m.r * uFillOpacity;
  vec3 c = uShadow * aS; float a = aS;                 // premultiplied "over" stack: shadow, outline, fill
  c = uOutline * aO + c * (1.0 - aO); a = aO + a * (1.0 - aO);
  c = fill * aF + c * (1.0 - aF);     a = aF + a * (1.0 - aF);
  gl_FragColor = vec4(c, a) * uOpacity;
}
`;

const PLATE_FRAG = /* glsl */`
precision highp float;
uniform sampler2D uMap; uniform float uOpacity;
varying vec2 vUv;
void main() { gl_FragColor = texture2D(uMap, vUv) * uOpacity; }   // texture is premultiplied sRGB
`;

function premultMaterial(params) {
  return new THREE.ShaderMaterial({
    vertexShader: VERT, depthTest: false, depthWrite: false, transparent: true, toneMapped: false, fog: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    ...params,
  });
}

// ---------------------------------------------------------------------------------------------------------
// 2D rasterisation helpers
// ---------------------------------------------------------------------------------------------------------
function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; }

function roundRectPath(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r); ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h); ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r); ctx.arcTo(x, y, x + r, y, r); ctx.closePath();
}

// High-quality downscale: halve repeatedly (area average) then one final high-quality resample.
function drawImageHQ(ctx, img, dx, dy, dw, dh) {
  let src = img, sw = img.naturalWidth || img.width, sh = img.naturalHeight || img.height;
  while (sw / 2 >= dw && sh / 2 >= dh) {
    const c = makeCanvas(Math.ceil(sw / 2), Math.ceil(sh / 2)); const x = c.getContext('2d');
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, sw, sh, 0, 0, sw / 2, sh / 2);
    src = c; sw = sw / 2; sh = sh / 2;
  }
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, sw, sh, dx, dy, dw, dh);
}

function loadImage(url) {
  return new Promise((resolve, reject) => { const im = new Image(); im.onload = () => resolve(im); im.onerror = () => reject(new Error('overlay: cannot load ' + url)); im.src = url; });
}

// ---------------------------------------------------------------------------------------------------------
// subtitle model: phrases -> cards (one on screen at a time) -> lines -> words
// ---------------------------------------------------------------------------------------------------------
function buildCards(timing, cfg, cuts) {
  const snap = (ta) => { for (const c of cuts) if (ta < c && c - ta <= cfg.cutSnap) return c; return ta; };
  const cards = [];
  let lastHl = null;
  timing.phrases.forEach((p, pi) => {
    const words = p.words.map((w) => ({ text: w.w, t0: w.t0, t1: w.t1, hl: !!w.hl, appear: snap(w.t0 - cfg.lead), kind: w.hl ? 'hl' : 'normal' }));
    words.forEach((w) => { if (w.hl) lastHl = w; });
    const hint = LAYOUT_HINTS[words.map((w) => w.text).join(' ')] || {};
    let groups = [words];
    if (hint.split) groups = [words.slice(0, hint.split), words.slice(hint.split)];
    else if (words.length >= 7) { const k = Math.ceil(words.length / 2); groups = [words.slice(0, k), words.slice(k)]; }
    groups.forEach((g) => cards.push({ words: g, phrase: pi, lineBreak: groups.length === 1 ? hint.break : undefined }));
  });
  // the punchline: last highlighted word of the film when it is also the very last word
  const lastWord = cards[cards.length - 1].words.slice(-1)[0];
  if (lastHl && lastHl === lastWord) lastWord.kind = 'punch';
  // in / out times
  cards.forEach((c, i) => {
    const first = c.words[0], last = c.words[c.words.length - 1];
    c.tIn = first.appear;
    c.words.forEach((w, k) => { w.nextAppear = k + 1 < c.words.length ? c.words[k + 1].appear : null; });
    const next = cards[i + 1];
    let exitDur = cfg.exitDur, exitStart = last.t1 + cfg.pauseHold;       // long pause: leave 350 ms after the last word
    if (next) {
      const nextIn = next.words[0].appear;
      const gapEnd = nextIn - cfg.exitGap;                                 // fully gone before the next card's first word
      exitStart = Math.min(exitStart, gapEnd - exitDur);
      const earliest = last.appear + Math.min(0.22, Math.max(0.1, (last.t1 - last.t0) * 0.6));
      if (exitStart < earliest) { exitStart = Math.min(earliest, gapEnd - 0.05); exitDur = Math.max(0.04, gapEnd - exitStart); }
      // The next card starts on a picture cut while this card's last word is still being spoken:
      // hold the card to the cut and let it go with the picture (no fade over a word that is being said).
      const cut = cuts.find((x) => Math.abs(x - nextIn) < 1e-6);
      if (cut !== undefined && last.t1 > cut - 0.15) { exitStart = cut; exitDur = 0; }
    }
    // never let a fading card straddle a picture cut
    if (exitDur > 0) {
      for (const cut of cuts) {
        if (cut > exitStart && cut <= exitStart + exitDur + 0.03) {
          const end = cut - 1 / 60; exitStart = Math.min(exitStart, end - exitDur);
          if (exitStart < last.appear + 0.08) { exitStart = last.appear + 0.08; exitDur = Math.max(0.03, end - exitStart); }
        }
      }
    }
    c.exitStart = exitStart; c.exitDur = exitDur; c.tOut = exitStart + exitDur;
    if (next && c.tOut > next.words[0].appear) c.tOut = next.words[0].appear;   // hard guarantee: never two cards at once
  });
  return cards;
}

// ---------------------------------------------------------------------------------------------------------
// main factory
// ---------------------------------------------------------------------------------------------------------
export async function createOverlay({ renderer, width = 1080, height = 1920, timing, base = '', cues, options = {} } = {}) {
  const cfg = { ...OVERLAY_DEFAULTS, ...options };
  const s = height / 1920;                       // design px -> output px
  const SS = cfg.supersample;                    // glyph supersampling
  const R = s * SS;                              // design px -> raster px
  const root = (base || '').replace(/\/$/, '');
  const url = (p) => `${root}/${p}`;

  if (!timing) timing = await (await fetch(url('audio/timing.json'))).json();
  if (cues === undefined) { try { const r = await fetch(url('audio/cues.json')); cues = r.ok ? await r.json() : null; } catch { cues = null; } }
  const cuts = [];
  if (cues && cues.shots) for (const k of Object.keys(cues.shots)) { const t0 = cues.shots[k][0]; if (t0 > 0.01) cuts.push(t0); }
  if (cues && cues.events && Array.isArray(cues.events.micro_shot)) cuts.push(cues.events.micro_shot[0], cues.events.micro_shot[1]);
  cuts.sort((a, b) => a - b);

  // ---- font ----
  const face = new FontFace(cfg.fontFamily, `url(${url(cfg.fontUrl)})`, { weight: String(cfg.fontWeight), style: 'normal' });
  await face.load(); document.fonts.add(face);
  await document.fonts.load(`${cfg.fontWeight} 64px ${cfg.fontFamily}`, 'مسّاحات');
  const fontStr = (px) => `${cfg.fontWeight} ${px}px ${cfg.fontFamily}`;
  const mctx = makeCanvas(8, 8).getContext('2d');
  const prepText = (ctx, font) => { ctx.font = font; ctx.direction = 'rtl'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; };
  const measure = (text, px) => { prepText(mctx, fontStr(px)); return mctx.measureText(text); };

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(0, width, height, 0, -10, 10);
  const quad = new THREE.PlaneGeometry(1, 1);
  const disposables = [quad];
  const place = (mesh, cxDesign, cyDesign, wDesign, hDesign, rot = 0) => {
    mesh.position.set(cxDesign * s, height - cyDesign * s, 0); mesh.scale.set(wDesign * s, hDesign * s, 1); mesh.rotation.z = rot;
  };
  const q = (v) => Math.ceil(v / SS - 1e-9) * SS;             // round a raster length up to a whole number of output px
  const snapPx = (design) => Math.round(design * s) / s;      // design coordinate on the output pixel grid

  // =====================================================================================================
  // LOGOS — static plates (white rounded card + original artwork), composed once at 2x and mip-mapped
  // =====================================================================================================
  const plateTexture = (canvas) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.NoColorSpace; tex.premultiplyAlpha = true; tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true;
    if (renderer) renderer.initTexture(tex);
    disposables.push(tex); return tex;
  };
  function makePlate(img, artW, artH, padX, padY, radius) {
    // margin = transparent border (design px) that carries the very soft neutral shadow of the white plate
    const margin = Math.ceil(cfg.plateShadowBlur * 3 + cfg.plateShadowDy + 2);
    const pw = artW + padX * 2, ph = artH + padY * 2;
    const c = makeCanvas(q((pw + margin * 2) * R), q((ph + margin * 2) * R)); const ctx = c.getContext('2d');
    ctx.scale(R, R);
    if (cfg.plateShadowAlpha > 0) {
      ctx.save();
      ctx.shadowColor = `rgba(0,0,0,${cfg.plateShadowAlpha})`; ctx.shadowBlur = cfg.plateShadowBlur * 2 * R; ctx.shadowOffsetY = cfg.plateShadowDy * R;
      ctx.fillStyle = '#FFFFFF'; roundRectPath(ctx, margin, margin, pw, ph, radius); ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = '#FFFFFF'; roundRectPath(ctx, margin, margin, pw, ph, radius); ctx.fill();
    ctx.save(); roundRectPath(ctx, margin, margin, pw, ph, radius); ctx.clip();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    drawImageHQ(ctx, img, (margin + padX) * R, (margin + padY) * R, artW * R, artH * R);   // original artwork, uniform scale only
    ctx.restore();
    return { canvas: c, margin, pw, ph };
  }
  const [logoImg, saudiImg] = await Promise.all([loadImage(url('brand/fors-logo.png')), loadImage(url('brand/saudi-brand.png'))]);
  const logos = new THREE.Group(); logos.name = 'logos'; scene.add(logos);
  const info = { design: { width: 1080, height: 1920 }, cuts, logos: {}, cards: [] };
  const addPlate = (name, plate, plateX, plateY, pad, artW, artH, radius, order) => {
    const mesh = new THREE.Mesh(quad, premultMaterial({ fragmentShader: PLATE_FRAG, uniforms: { uMap: { value: plateTexture(plate.canvas) }, uOpacity: { value: 1 } } }));
    disposables.push(mesh.material);
    const fullW = plate.canvas.width / R, fullH = plate.canvas.height / R;
    // whole output pixels, so that the 2x raster lands exactly on mip level 1 (no resampling blur)
    const x0 = snapPx(plateX - plate.margin), y0 = snapPx(plateY - plate.margin);
    place(mesh, x0 + fullW / 2, y0 + fullH / 2, fullW, fullH);
    mesh.renderOrder = order; mesh.frustumCulled = false; mesh.name = name; logos.add(mesh);
    const r2 = (v) => +v.toFixed(2);
    info.logos[name] = {
      art: [r2(x0 + plate.margin + pad), r2(y0 + plate.margin + pad), r2(artW), r2(artH)],        // x, y, w, h (design px)
      plate: [r2(x0 + plate.margin), r2(y0 + plate.margin), r2(plate.pw), r2(plate.ph)], radius,
    };
  };
  {
    // FORS logo — top centre on a white pill; clear space = height of the letter "o" (logoPad)
    const artH = cfg.logoHeight, artW = artH * logoImg.naturalWidth / logoImg.naturalHeight;
    const plate = makePlate(logoImg, artW, artH, cfg.logoPad, cfg.logoPad, cfg.pillRadius);
    addPlate('fors', plate, cfg.centerX - plate.pw / 2, cfg.logoTop - cfg.logoPad, cfg.logoPad, artW, artH, cfg.pillRadius, 1);
  }
  {
    // «براند سعودي» — top right inside a white rounded card
    const artH = cfg.saudiHeight, artW = artH * saudiImg.naturalWidth / saudiImg.naturalHeight;
    const plate = makePlate(saudiImg, artW, artH, cfg.saudiPad, cfg.saudiPad, cfg.cardRadius);
    addPlate('saudi', plate, 1080 - cfg.saudiRight - plate.pw, cfg.saudiTop, cfg.saudiPad, artW, artH, cfg.cardRadius, 2);
  }

  // =====================================================================================================
  // SUBTITLES
  // =====================================================================================================
  const cards = buildCards(timing, cfg, cuts);
  const restPx = cfg.activePx * cfg.restScale;
  const outlineCol = hex3(cfg.outlineColor), shadowCol = hex3(cfg.shadowColor);
  const white = hex3('#FFFFFF');
  const subs = new THREE.Group(); subs.name = 'subtitles'; scene.add(subs);

  // Rasterise one shaped word at `px` design px (its RESTING size) into a coverage texture.
  // The raster is SS x the output resolution, sized and positioned in whole output pixels, so a resting word
  // maps 1:1 onto mip level 1 (a 2x2 box-filtered 2x raster = clean supersampled glyph edges).
  function rasterWord(text, px) {
    const fpx = px * R; const font = fontStr(fpx);
    prepText(mctx, font); const m = mctx.measureText(text);
    const o = cfg.outline * fpx, sig = cfg.shadowBlur * fpx, dy = cfg.shadowDy * fpx;
    const pad = Math.ceil(o + sig * 3 + dy + fpx * 0.10);       // generous: marks, outline, shadow never clip
    const left = Math.max(0, m.actualBoundingBoxLeft), right = Math.max(m.width, m.actualBoundingBoxRight);
    const asc = m.actualBoundingBoxAscent, desc = Math.max(0, m.actualBoundingBoxDescent);
    const x0 = q(pad + left), yb = q(pad + asc);                // left edge of the advance box / baseline, raster px
    const cw = q(x0 + right + pad), ch = q(yb + desc + pad);
    const draw = (stroke) => {
      const c = makeCanvas(cw, ch); const ctx = c.getContext('2d');
      prepText(ctx, font);
      ctx.fillStyle = '#fff'; ctx.strokeStyle = '#fff';
      if (stroke && o > 0) { ctx.lineWidth = o * 2; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.strokeText(text, x0, yb); }
      ctx.fillText(text, x0, yb);
      return c;
    };
    const fillC = draw(false), silC = draw(true);
    const shC = makeCanvas(cw, ch); const sctx = shC.getContext('2d'); sctx.filter = `blur(${sig}px)`; sctx.drawImage(silC, 0, dy);
    const fa = fillC.getContext('2d').getImageData(0, 0, cw, ch).data, sa = silC.getContext('2d').getImageData(0, 0, cw, ch).data, ha = sctx.getImageData(0, 0, cw, ch).data;
    const data = new Uint8Array(cw * ch * 4);
    for (let i = 0, n = cw * ch; i < n; i++) { data[i * 4] = fa[i * 4 + 3]; data[i * 4 + 1] = sa[i * 4 + 3]; data[i * 4 + 2] = ha[i * 4 + 3]; data[i * 4 + 3] = 255; }
    const tex = new THREE.DataTexture(data, cw, ch, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.colorSpace = THREE.NoColorSpace; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
    if (renderer) renderer.initTexture(tex);
    disposables.push(tex);
    return { tex, cw, ch, x0, yb, adv: m.width, inkL: x0 - m.actualBoundingBoxLeft, inkR: x0 + m.actualBoundingBoxRight, fpx };
  }

  // Decide the lines of a card from the resting advance widths (design px at fit = 1). Sets card.fit.
  function planLines(card, W, space) {
    const n = card.words.length;
    const lineW = (a, b) => { let sum = 0; for (let i = a; i < b; i++) sum += W[i]; return sum + space * Math.max(0, b - a - 1); };
    // > 1 means "too wide": either the line itself, or the line plus the growth of its last word while it is spoken
    const over = (a, b) => {
      const lw = lineW(a, b), g = W[b - 1] * (1 / card.words[b - 1].restK - 1), o = cfg.outline * cfg.activePx;
      return Math.max(lw / cfg.maxLineWidth, (lw + 2 * (g + o)) / (1080 - 2 * cfg.sideMargin));
    };
    let lines;
    if (card.lineBreak > 0 && card.lineBreak < n) lines = [[0, card.lineBreak], [card.lineBreak, n]];
    else if (n < 2 || (n <= cfg.maxWordsPerLine && over(0, n) <= 1 / cfg.fitMin)) lines = [[0, n]];
    else {
      let best = 1, bestCost = Infinity;
      for (let k = 1; k < n; k++) {
        if (n >= 4 && (k < 2 || n - k < 2)) continue;             // never orphan a single word
        const a = lineW(0, k), b = lineW(k, n); const cost = Math.max(a, b) + 0.15 * Math.abs(a - b);
        if (cost < bestCost) { bestCost = cost; best = k; }
      }
      lines = [[0, best], [best, n]];
    }
    const worst = Math.max(...lines.map(([a, b]) => over(a, b)));
    card.fit = worst > 1 ? 1 / worst : 1;
    return lines;
  }

  let order = 10;
  cards.forEach((card, ci) => {
    // 1) measure at the resting size, choose the lines (and, rarely, a small fit scale)
    card.words.forEach((w) => {
      w.sizeMul = w.kind === 'punch' ? cfg.punchScale : w.kind === 'hl' ? cfg.hlScale : 1;
      w.restK = w.kind === 'punch' ? 1 : cfg.restScale;         // the punchline stays at full size
      w.bias = w.kind === 'punch' ? cfg.punchPivotBias : cfg.pivotBias;
    });
    const W1 = card.words.map((w) => measure(w.text, cfg.activePx * w.sizeMul * w.restK * R).width / R);
    const lines = planLines(card, W1, measure(' ', restPx * R).width / R * cfg.wordSpace);
    const cardPx = restPx * card.fit;                           // resting size of a normal word in this card
    const spaceW = measure(' ', cardPx * R).width / R * cfg.wordSpace;
    // 2) rasterise every word at its resting size
    card.words.forEach((w) => {
      w.px = cfg.activePx * w.sizeMul * w.restK * card.fit;
      w.r = rasterWord(w.text, w.px);
      w.restW = w.r.adv / R;                                    // advance width at rest, design px
    });
    // 3) lines, right-to-left, centred; baselines on the output pixel grid
    const pitch = cfg.linePitch * cardPx;
    const firstBase = cfg.blockCenterY + cfg.opticalCenter * cardPx - pitch * (lines.length - 1) / 2;
    card.lines = lines.map(([a, b], li) => {
      const ws = card.words.slice(a, b);
      const lw = ws.reduce((acc, w) => acc + w.restW, 0) + spaceW * (ws.length - 1);
      let xr = cfg.centerX + lw / 2; const baseline = snapPx(firstBase + li * pitch);
      ws.forEach((w) => {
        w.line = li; w.baseline = baseline; w.idealR = xr;
        // right edge of the advance box, nudged (< 0.5 px) so the quad sits on whole output pixels at rest
        const boxR = (w.r.x0 + w.r.adv) / R;
        w.slotR = snapPx(xr - boxR) + boxR; w.slotL = w.slotR - w.restW;
        xr -= w.restW + spaceW;
      });
      const last = ws[ws.length - 1];
      return { a, b, width: lw, baseline, left: cfg.centerX - lw / 2, right: cfg.centerX + lw / 2, grow: last.restW * (1 / last.restK - 1) };
    });
    // 4) gradient spans: consecutive keywords on a line share one ramp (start = right end, finish = left end)
    card.words.forEach((w) => { w.span = null; });
    card.lines.forEach((ln) => {
      let run = [];
      const inkAt = (w, rasterX) => w.slotR - ((w.r.x0 + w.r.adv) - rasterX) / R;
      const flush = () => {
        if (!run.length) return;
        const R0 = inkAt(run[0], run[0].r.inkR), L0 = inkAt(run[run.length - 1], run[run.length - 1].r.inkL);
        run.forEach((w) => { w.span = [R0, L0]; });
        run = [];
      };
      for (let i = ln.a; i < ln.b; i++) { const w = card.words[i]; if (w.kind !== 'normal') run.push(w); else flush(); }
      flush();
    });
    // 5) meshes
    card.words.forEach((w) => {
      const stops = normStops(w.kind === 'punch' ? cfg.punchStops : cfg.hlStops);
      const cols = w.kind === 'normal' ? [white, white, white, white] : stops.map((st) => hex3(st[0]));
      const st = w.kind === 'normal' ? [0.33, 0.66] : [stops[1][1], stops[2][1]];
      // gradient parameter at the quad's right / left edge (0 at the right end of the span, 1 at the left end)
      let gR = 0, gL = 0;
      if (w.span) {
        const quadL = w.slotR - (w.r.x0 + w.r.adv) / R, quadR = quadL + w.r.cw / R;
        const den = Math.max(1e-3, w.span[0] - w.span[1]);
        gR = (w.span[0] - quadR) / den; gL = (w.span[0] - quadL) / den;
      }
      const mat = premultMaterial({
        fragmentShader: WORD_FRAG,
        uniforms: {
          uMap: { value: w.r.tex }, uC0: { value: cols[0] }, uC1: { value: cols[1] }, uC2: { value: cols[2] }, uC3: { value: cols[3] },
          uStops: { value: new THREE.Vector3(st[0], st[1], 0) }, uGrad: { value: new THREE.Vector2(gR, gL) },
          uOutline: { value: outlineCol }, uShadow: { value: shadowCol }, uShadowAlpha: { value: cfg.shadowAlpha },
          uOpacity: { value: 0 }, uFillOpacity: { value: 1 }, uSheen: { value: -1 }, uSheenAmt: { value: 0 },
        },
      });
      disposables.push(mat);
      const mesh = new THREE.Mesh(quad, mat); mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = order++; mesh.name = `w:${w.text}`;
      subs.add(mesh); w.mesh = mesh;
      // geometry constants, design px at the RESTING scale (k = 1)
      w.qw = w.r.cw / R; w.qh = w.r.ch / R;
      w.ax = (w.r.x0 + w.bias * w.r.adv) / R;                          // pivot inside the quad: biased towards the right
      w.ay = (w.r.yb - cfg.opticalCenter * w.r.fpx) / R;               //   edge of the advance box, on the optical centre line
      w.anchorY = w.baseline - cfg.opticalCenter * w.px;
    });
    const r1 = (v) => +v.toFixed(1), r3 = (v) => +v.toFixed(3);
    info.cards.push({
      index: ci, phrase: card.phrase, fit: r3(card.fit), tIn: r3(card.tIn), exitStart: r3(card.exitStart), exitDur: r3(card.exitDur), tOut: r3(card.tOut),
      lines: card.lines.map((ln) => ({ text: card.words.slice(ln.a, ln.b).map((w) => w.text).join(' '), width: r1(ln.width), baseline: r1(ln.baseline), left: r1(ln.left), right: r1(ln.right), grow: r1(ln.grow) })),
      words: card.words.map((w) => ({ w: w.text, appear: r3(w.appear), t0: w.t0, t1: w.t1, kind: w.kind, px: r1(w.px), x: [r1(w.slotL), r1(w.slotR)] })),
    });
  });

  // ---- per-word animation (closed form, relative to the resting pose) ----
  function animateWord(w, card, t) {
    const mesh = w.mesh, U = mesh.material.uniforms;
    const dt = t - w.appear;
    if (dt < 0 || t >= card.tOut) { mesh.visible = false; return; }
    let pop, rise, alpha, rot = 0, sheen = -1, sheenAmt = 0;
    if (w.kind === 'punch') {
      const k = springStep(dt, 4.2, 0.42);                               // the strongest pop: big overshoot + a short ring
      pop = lerp(0.35, 1, k); rise = 26 * (1 - easeOutCubic(dt / 0.22)); alpha = smoothstep(0, 0.07, dt);
      rot = -0.028 * Math.exp(-dt * 7.0) * Math.sin(dt * 2 * Math.PI * 4.2);
      sheen = lerp(-0.25, 1.3, clamp((dt - 0.12) / 0.45)); sheenAmt = cfg.sheen * 1.25 * (1 - smoothstep(0.45, 0.55, dt - 0.12));
    } else if (w.kind === 'hl') {
      const u = clamp(dt / cfg.hlPopDur);
      pop = lerp(0.60, 1, easeOutBack(u, 2.2)); rise = 14 * (1 - easeOutCubic(u)); alpha = smoothstep(0, 0.32, u);
      sheen = lerp(-0.25, 1.3, clamp((dt - 0.08) / 0.40)); sheenAmt = cfg.sheen * (1 - smoothstep(0.40, 0.48, dt - 0.08));
    } else {
      const u = clamp(dt / cfg.popDur);
      pop = lerp(0.72, 1, easeOutBack(u, 1.9)); rise = 10 * (1 - easeOutCubic(u)); alpha = smoothstep(0, 0.35, u);
    }
    // settle once the next word is being spoken (or, for the last word of a card, once it has been said)
    let settle = 0;
    if (w.nextAppear !== null) settle = easeOutCubic((t - w.nextAppear) / cfg.settleDur);
    else if (w.kind !== 'punch') settle = smoothstep(0, 1, (t - w.t1) / (cfg.settleDur * 1.4));
    const gs = lerp(1 / w.restK, 1, settle);                             // "being spoken" size relative to rest
    const k = pop * gs;
    const fillOpacity = lerp(1, w.kind === 'normal' ? cfg.spokenFillOpacity : 1, settle);
    // card exit: quick fade + small rise
    const e = card.exitDur > 0 ? clamp((t - card.exitStart) / card.exitDur) : 0;
    alpha *= 1 - smoothstep(0, 1, e);
    const lift = cfg.exitRise * smoothstep(0, 1, e);
    // The word's box keeps its RIGHT edge (the side of the words already on screen) and grows to the left,
    // into the space of the word that has not been spoken yet; the pop scales about a pivot inside that box.
    const ancX = w.slotR - (1 - w.bias) * w.restW * gs, ancY = w.anchorY + rise - lift;
    const ox = k * (w.qw / 2 - w.ax), oy = k * (w.qh / 2 - w.ay);
    const cs = Math.cos(rot), sn = Math.sin(rot);
    place(mesh, ancX + ox * cs + oy * sn, ancY - ox * sn + oy * cs, k * w.qw, k * w.qh, rot);   // design space is y-down
    U.uOpacity.value = alpha; U.uFillOpacity.value = fillOpacity; U.uSheen.value = sheen; U.uSheenAmt.value = sheenAmt;
    mesh.visible = alpha > 0.002;
  }

  function update(t) {
    for (const card of cards) {
      const on = t >= card.tIn && t < card.tOut;
      for (const w of card.words) { if (on) animateWord(w, card, t); else w.mesh.visible = false; }
    }
  }
  update(0);

  // QA helper: show card `ci` with every word in its resting pose (static layout check); pass -1 to hide all.
  function debugShowCard(ci) {
    cards.forEach((card, i) => card.words.forEach((w) => {
      const mesh = w.mesh, U = mesh.material.uniforms; mesh.visible = i === ci; if (i !== ci) return;
      place(mesh, w.slotR - (1 - w.bias) * w.restW + (w.qw / 2 - w.ax), w.anchorY + (w.qh / 2 - w.ay), w.qw, w.qh, 0);
      U.uOpacity.value = 1; U.uFillOpacity.value = 1; U.uSheenAmt.value = 0;
    }));
  }

  function dispose() { for (const d of disposables) d.dispose(); scene.clear(); }

  return {
    scene, camera, update, dispose,
    info,                                   // resolved layout + timing (plain data, handy for QC)
    groups: { logos, subtitles: subs },     // toggle .visible to render logos / subtitles separately
    config: cfg,
    debug: { cards, showCard: debugShowCard, measure, fontStr, restPx, raster: R },
  };
}
