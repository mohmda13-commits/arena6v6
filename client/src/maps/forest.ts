// Pinewood Outpost visuals: abandoned military base in a misty pine forest.
// Layout + decor data come from shared/maps/forest.ts; this module only builds meshes.
// Draw-call budget: one merged mesh per material (Batcher) + instanced nature (trees, rocks, bags, grass).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Box, MapDef } from '../../../shared/maps/types';
import { forestDecor, Trim } from '../../../shared/maps/forest';
import { Batcher, boxGeo, canvas, KitCtx, MapVisual, material as kitMaterial, normalFrom, Painter, pbr, PBRSet, rng, trs } from './kit';
import * as T from './forest-tex';
import { bagGeo, cardGeo, cbox, crownGeo, cyl, fbm, finishWorld, hash2, jerseyGeo, pineFoliageGeo, ribbonGeo, rockGeo, terrainGeo, terrainH, tint, trunkGeo, vnoise, wbox, Weather } from './forest-geo';
import { booth, fences, fuelTank, jeep, Mats, PropCtx, roofs, shed, trims, truck } from './forest-props';

const C = (h: number) => new THREE.Color(h);
const sstep = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Cheap GPU wind sway for instanced foliage/grass (bends with height^2). */
function sway(m: THREE.Material, amp: number, time: { value: number }) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = time;
    sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec2 ip = instanceMatrix[3].xz;
      #else
        vec2 ip = vec2(0.0);
      #endif
      float sw = sin(uTime * 1.25 + ip.x * 0.37 + ip.y * 0.23) + 0.45 * sin(uTime * 2.3 + ip.x * 0.11 - ip.y * 0.3);
      float hh = position.y * position.y;
      transformed.x += sw * ${amp.toFixed(5)} * hh; transformed.z += sw * ${(amp * 0.6).toFixed(5)} * hh;`);
  };
  m.customProgramCacheKey = () => 'sway' + amp;
}

/** Scalar field on a 0.5 m grid over the playable area (+ margin), max-combined stamps. */
class Field {
  static N = 140; static O = -35; static S = 0.5;
  a = new Float32Array(Field.N * Field.N);
  stamp(x: number, z: number, r: number, f: (d: number) => number) {
    const { N, O, S } = Field, i0 = Math.max(0, Math.floor((x - r - O) / S)), i1 = Math.min(N - 1, Math.ceil((x + r - O) / S));
    const j0 = Math.max(0, Math.floor((z - r - O) / S)), j1 = Math.min(N - 1, Math.ceil((z + r - O) / S));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const d = Math.hypot(O + i * S - x, O + j * S - z); if (d <= r) { const k = j * N + i; this.a[k] = Math.max(this.a[k], f(d)); } }
  }
  stampRect(x0: number, z0: number, x1: number, z1: number, r: number, f: (d: number) => number) {
    const { N, O, S } = Field;
    for (let j = Math.max(0, Math.floor((z0 - r - O) / S)); j <= Math.min(N - 1, Math.ceil((z1 + r - O) / S)); j++)
      for (let i = Math.max(0, Math.floor((x0 - r - O) / S)); i <= Math.min(N - 1, Math.ceil((x1 + r - O) / S)); i++) {
        const px = O + i * S, pz = O + j * S, dx = Math.max(x0 - px, 0, px - x1), dz = Math.max(z0 - pz, 0, pz - z1), d = Math.hypot(dx, dz);
        if (d <= r) { const k = j * N + i; this.a[k] = Math.max(this.a[k], f(d)); }
      }
  }
  at(x: number, z: number) {
    const { N, O, S } = Field, fx = (x - O) / S, fz = (z - O) / S, i = Math.floor(fx), j = Math.floor(fz);
    if (i < 0 || j < 0 || i >= N - 1 || j >= N - 1) return 0;
    const u = fx - i, v = fz - j, k = j * N + i, a = this.a;
    return a[k] * (1 - u) * (1 - v) + a[k + 1] * u * (1 - v) + a[k + N] * (1 - u) * v + a[k + N + 1] * u * v;
  }
}

type MatOpts = Parameters<typeof kitMaterial>[2];
/** Large colour map with a half-resolution normal map (the Sobel pass dominates build time at 1024 px). */
function bigPbr(ctx: KitCtx, painter: Painter, size: number, seed: number, strength = 2): PBRSet {
  const [c, g] = canvas(size); painter(g, size, rng(seed));
  const [h, hg] = canvas(size / 2); hg.drawImage(c, 0, 0, size / 2, size / 2);
  const fin = (cv: HTMLCanvasElement, color: boolean) => {
    const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = ctx.maxAniso;
    if (color) t.colorSpace = THREE.SRGBColorSpace; t.minFilter = THREE.LinearMipmapLinearFilter; return t;
  };
  return { map: fin(c, true), normalMap: fin(normalFrom(h, strength), false) };
}
/** kit.material with explicit defaults (avoids three's 'undefined parameter' warnings). */
function material(ctx: KitCtx, set: Parameters<typeof kitMaterial>[1], p: MatOpts = {}) {
  return kitMaterial(ctx, set, { side: THREE.FrontSide, transparent: false, alphaTest: 0, vertexColors: false, ...p });
}

export function build(def: MapDef, ctx: KitCtx): MapVisual {
  const q = ctx.quality, hi = q === 'high', lo = q === 'low';
  const group = new THREE.Group();
  const D = forestDecor;
  const time = { value: 0 };

  // ------------------------------------------------------------ materials
  const conc = material(ctx, pbr(ctx, T.concrete('#a3a199'), { seed: 21, normal: 2.5 }), { vertexColors: true, roughness: 0.93 });
  const concTop = material(ctx, pbr(ctx, T.concreteFloor(), { seed: 35, normal: 2 }), { vertexColors: true, roughness: 0.95 });
  const wood = material(ctx, pbr(ctx, T.boards, { seed: 22, normal: 3 }), { vertexColors: true, roughness: 0.9 });
  const tin = material(ctx, pbr(ctx, T.tin, { seed: 23, normal: 3 }), { vertexColors: true, roughness: 0.62, metalness: 0.35, side: THREE.DoubleSide });
  const paint = material(ctx, pbr(ctx, T.paint, { seed: 24, normal: 1.5 }), { vertexColors: true, roughness: 0.72, metalness: 0.25 });
  const crateM = material(ctx, pbr(ctx, T.crate, { seed: 25, size: 256 }), { vertexColors: true, roughness: 0.85 });
  const cloth = material(ctx, pbr(ctx, T.canvasCloth(), { seed: 26, size: 256, normal: 2 }), { vertexColors: true, roughness: 0.97 });
  const glass = material(ctx, null, { vertexColors: true, color: 0x1d2529, roughness: 0.12, metalness: 0.6, side: THREE.DoubleSide });
  const fenceM = material(ctx, pbr(ctx, T.chainLink, { seed: 27, size: 256, normal: 1 }), { vertexColors: true, roughness: 0.6, metalness: 0.45, side: THREE.DoubleSide, alphaTest: 0.45 });
  const rockM = material(ctx, pbr(ctx, T.rock, { seed: 28, normal: 3.5 }), { vertexColors: true, roughness: 0.92 });
  const barkM = material(ctx, pbr(ctx, T.pineBark, { seed: 29, size: 256, normal: 3 }), { roughness: 0.95 });
  const birchM = material(ctx, pbr(ctx, T.birchBark, { seed: 30, size: 256, normal: 1.5 }), { roughness: 0.9, color: 0xc9c6bc });
  const needleM = material(ctx, pbr(ctx, T.needles, { seed: 31, size: 256, normal: 2 }), { vertexColors: true, roughness: 0.95, side: THREE.DoubleSide });
  const leafM = material(ctx, pbr(ctx, T.leaves, { seed: 32, size: 256, normal: 2 }), { vertexColors: true, roughness: 0.9, side: THREE.DoubleSide });
  const groundM = material(ctx, hi ? bigPbr(ctx, T.grass, 1024, 33, 1.6) : pbr(ctx, T.grass, { seed: 33, size: 512, normal: 2 }), { vertexColors: true, roughness: 0.97 });
  const roadM = material(ctx, pbr(ctx, T.road, { seed: 34, normal: 2 }), { transparent: true, roughness: 0.95 });
  roadM.depthWrite = false; roadM.polygonOffset = true; roadM.polygonOffsetFactor = -2; roadM.polygonOffsetUnits = -4;
  if (!lo) { sway(needleM, 0.0005, time); sway(leafM, 0.0012, time); }
  const proxyM = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }); // invisible shadow casters
  const proxies: THREE.BufferGeometry[] = [];

  const bat0 = new Batcher(), flat = new Batcher();
  /** concrete: upward faces get the streak-free floor texture */
  const bat = {
    add(m: THREE.Material, g: THREE.BufferGeometry) {
      if (m !== conc) { bat0.add(m, g); return; }
      const ng = g.index ? g.toNonIndexed() : g, nrm = ng.attributes.normal as THREE.BufferAttribute, n = nrm.count;
      const up: number[] = [], side: number[] = [];
      for (let t = 0; t < n; t += 3) (nrm.getY(t) + nrm.getY(t + 1) + nrm.getY(t + 2) > 2.1 ? up : side).push(t);
      if (!up.length) { bat0.add(conc, ng); return; }
      const pick = (tris: number[]) => {
        const out = new THREE.BufferGeometry();
        for (const k of ['position', 'normal', 'uv', 'color']) {
          const a = ng.attributes[k] as THREE.BufferAttribute; if (!a) continue;
          const arr = new Float32Array(tris.length * 3 * a.itemSize);
          tris.forEach((t, j) => { for (let v = 0; v < 3; v++) for (let c = 0; c < a.itemSize; c++) arr[(j * 3 + v) * a.itemSize + c] = a.array[(t + v) * a.itemSize + c]; });
          out.setAttribute(k, new THREE.BufferAttribute(arr, a.itemSize));
        }
        return out;
      };
      bat0.add(concTop, pick(up)); if (side.length) bat0.add(conc, pick(side));
    },
    flush(parent: THREE.Object3D, sh = true) { bat0.flush(parent, sh); },
  } as unknown as Batcher;
  const mats: Mats = { conc, wood, tin, paint, crate: crateM, cloth, glass, fence: fenceM, rock: rockM };
  const P: PropCtx = { bat, m: mats, hi, lo };
  const bags: THREE.Matrix4[] = [], rocks: THREE.Matrix4[][] = [[], []];
  const rr = rng(4242);
  const dirt = new Field(), litter = new Field(), roadF = new Field(), solid = new Field();

  // ------------------------------------------------------------ helpers
  const plinth = (x0: number, z0: number, x1: number, z1: number, h = 0.42) => bat.add(conc, wbox(x0 - 0.04, 0, z0 - 0.04, x1 + 0.04, h, z1 + 0.04, { tint: C(0x8a877e), moss: 0.9 }, 3));
  const wW: Weather = { tint: C(0xa99a86), moss: 0.25, grime: 0.25 };
  const bagRow = (b: Box) => {
    proxies.push(new THREE.BoxGeometry(b.max[0] - b.min[0] - 0.1, b.max[1] - b.min[1] - 0.04, b.max[2] - b.min[2] - 0.1).translate((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2));
    const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, alongX = x1 - x0 >= z1 - z0, L = alongX ? x1 - x0 : z1 - z0, Dp = alongX ? z1 - z0 : x1 - x0;
    const rows = Math.max(1, Math.round((y1 - y0) / 0.24)), rh = (y1 - y0) / rows, per = Math.max(1, Math.round(L / 0.62)), bl = L / per;
    const cols = Dp > 0.6 ? 2 : 1, cw = Dp / cols;
    for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
      const off = r % 2 ? bl / 2 : 0, n = per + (r % 2 && r < rows - 1 ? 0 : 0);
      for (let i = 0; i < n; i++) {
        let u = -L / 2 + bl / 2 + i * bl + off; if (u > L / 2 - bl * 0.3) u -= L; if (u < -L / 2 + bl * 0.2) u = -L / 2 + bl * 0.35;
        const v = -Dp / 2 + cw / 2 + k * cw, cx = (x0 + x1) / 2 + (alongX ? u : v), cz = (z0 + z1) / 2 + (alongX ? v : u);
        const sy = rh / 0.175 * (0.95 + rr() * 0.1);
        bags.push(trs(cx, y0 + r * rh - 0.01, cz, (alongX ? 0 : Math.PI / 2) + (rr() - 0.5) * 0.16, (bl / 0.5) * (1.02 + rr() * 0.08), sy, (cw / 0.31) * (0.95 + rr() * 0.1)));
      }
    }
  };

  // ------------------------------------------------------------ collision boxes -> meshes
  for (const b of def.boxes) {
    const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    if (y0 < 0.3 && !['trunk', 'rock', 'cliff', 'sandbag'].includes(b.mat)) solid.stampRect(x0, z0, x1, z1, 0.35, () => 1);
    if (['conc', 'bunker', 'basewall', 'stair', 'booth', 'tank', 'shed', 'tstair', 'post', 'truck', 'jeep'].includes(b.mat) && y0 < 0.3) dirt.stampRect(x0, z0, x1, z1, 2.2, (d) => 1 - d / 2.2);
    switch (b.mat) {
      case 'cliff': case 'trunk': break;
      case 'truck': truck(P, b); break;
      case 'jeep': jeep(P, b); break;
      case 'tank': fuelTank(P, b); break;
      case 'shed': shed(P, b); break;
      case 'booth': booth(P, b); break;
      case 'tinroof': roofs(P, b, x1 - x0 > 5 ? 'barracks' : 'tower', D.barracks); break;
      case 'rock': {
        const w = x1 - x0, d = z1 - z0, h = y1 - y0, v = hash2(cx, cz) < 0.5 ? 0 : 1;
        rocks[v].push(trs(cx, h * 0.12, cz, (hash2(cz, cx) - 0.5) * 0.4, (w / 2) * 1.04, h * 0.88, (d / 2) * 1.04));
        dirt.stampRect(x0, z0, x1, z1, 1.2, (dd) => 0.6 * (1 - dd / 1.2));
        break;
      }
      case 'sandbag': if (lo) bat.add(cloth, wbox(x0, y0, z0, x1, y1, z1, { tint: C(0xa09370), moss: 0.4 }, 1)); else bagRow(b); break;
      case 'crate': {
        const h = hash2(x0 * 3.1, z0 * 1.7 + y0), col = new THREE.Color().setHSL(0.17 + h * 0.06, 0.15 + h * 0.15, 0.62 + h * 0.18);
        bat.add(crateM, tint(boxGeo(b, 1, 0xffffff, 'face'), col)); break;
      }
      case 'barrier': {
        const alongX = x1 - x0 >= z1 - z0, g = jerseyGeo(alongX ? x1 - x0 : z1 - z0, y1 - y0, alongX ? z1 - z0 : x1 - x0);
        if (!alongX) g.rotateY(Math.PI / 2); g.translate(cx, y0, cz);
        bat.add(conc, finishWorld(g, { tint: C(0xb9b6ac), moss: 0.7, grime: 0.3 }, 2)); break;
      }
      case 'conc':
        bat.add(conc, wbox(x0, y0, z0, x1, y1, z1, { tint: C(0xb6b09f), moss: 0.7, grime: 0.28 }, 3));
        if (y0 < 0.01) plinth(x0, z0, x1, z1); break;
      case 'slab': case 'pillar':
        bat.add(conc, wbox(x0, y0, z0, x1, y1, z1, { tint: C(0x9e9a90), moss: 0.5 }, 3)); break;
      case 'stair':
        bat.add(conc, wbox(x0, y0, z0, x1, y1, z1, { tint: C(0x9c998f), moss: 0.8, topMoss: 0.15 }, 2, false));
        bat.add(conc, wbox(x0 - 0.02, y1 - 0.05, z0 - 0.02, x1 + 0.02, y1 + 0.015, z1 + 0.02, { tint: C(0x878479), moss: 0 }, 2, false)); break;
      case 'tstair':
        bat.add(wood, wbox(x0 + 0.02, y0, z0, x1 - 0.02, y1 - 0.05, z1, { tint: C(0x7b6b58), moss: 0.5 }, 2, false));
        bat.add(wood, wbox(x0 - 0.03, y1 - 0.06, z0 - 0.03, x1 + 0.03, y1, z1 + 0.03, { tint: C(0x9a8670), moss: 0 }, 2, false)); break;
      case 'plank':
        bat.add(wood, wbox(x0, y0, z0, x1, y1, z1, wW, 2)); break;
      case 'post': case 'deck': case 'rail':
        bat.add(wood, wbox(x0, y0, z0, x1, y1, z1, { tint: C(b.mat === 'deck' ? 0x8f7c66 : 0x76644f), moss: 0.6, topMoss: 0.2 }, b.mat === 'post' ? 1 : 2)); break;
      case 'basewall': {
        const w: Weather = { tint: C(0xa3a096), moss: 0.85, grime: 0.3 };
        bat.add(conc, wbox(x0, y0, z0, x1, y1 - 0.1, z1, w, 2.5));
        bat.add(conc, wbox(x0 - 0.05, y1 - 0.1, z0 - 0.06, x1 + 0.05, y1 + 0.03, z1 + 0.06, { ...w, topMoss: 0.6 }, 2.5));
        const alongX = x1 - x0 > z1 - z0, L = alongX ? x1 - x0 : z1 - z0, n = Math.floor(L / 2.4);
        for (let k = 1; k <= n; k++) {
          const u = (alongX ? x0 : z0) + (L / (n + 1)) * k;
          bat.add(conc, alongX ? cbox(u - 0.03, 0.05, z0 - 0.012, u + 0.03, y1 - 0.1, z1 + 0.012, 0x6d6b64) : cbox(x0 - 0.012, 0.05, u - 0.03, x1 + 0.012, y1 - 0.1, u + 0.03, 0x6d6b64));
        }
        if (!lo) { // concertina wire coil along the top
          const steps = Math.floor(L / 0.28);
          for (let k = 0; k < steps; k++) {
            const u = (alongX ? x0 : z0) + 0.14 + k * 0.28, ring = new THREE.TorusGeometry(0.21, 0.009, 3, 7);
            ring.rotateY(alongX ? Math.PI / 2 + (k % 2 ? 0.35 : -0.35) : (k % 2 ? 0.35 : -0.35));
            ring.translate(alongX ? u : cx, y1 + 0.2, alongX ? cz : u);
            flat.add(paint, finishWorld(ring, { tint: C(0x55504a), moss: 0 }, 1));
          }
        }
        break;
      }
      case 'basepost':
        bat.add(conc, wbox(x0, y0, z0, x1, y1, z1, { tint: C(0x8f8c84), moss: 0.9 }, 2));
        bat.add(conc, wbox(x0 - 0.06, y1, z0 - 0.06, x1 + 0.06, y1 + 0.12, z1 + 0.06, { tint: C(0x99968c), moss: 0, topMoss: 0.5 }, 2)); break;
      case 'ruin': {
        const g = wbox(x0, y0, z0, x1, y1, z1, { tint: C(0x9a978d), moss: 0.9, topMoss: 0.7 }, 2.5);
        const p = g.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < p.count; i++) if (p.getY(i) > y1 - 0.01) p.setY(i, y1 - 0.65 * vnoise(p.getX(i) * 1.7 + 3, p.getZ(i) * 1.7) * Math.min(1, (y1 - y0) / 2));
        g.computeVertexNormals(); bat.add(conc, g);
        for (let k = 0; k < 3; k++) { const t = 0.2 + k * 0.3, rx = x0 + (x1 - x0) * t, rz = z0 + (z1 - z0) * t, rb = cyl(0.012, 0.012, 0.6, 4); rb.rotateZ((hash2(rx, rz) - 0.5) * 0.8); rb.translate(rx, y1 - 0.2, rz); bat.add(paint, finishWorld(rb, { tint: C(0x6a3a22), moss: 0 }, 1)); }
        break;
      }
      case 'bunker': case 'bunkerroof':
        bat.add(conc, wbox(x0, y0, z0, x1, y1, z1, { tint: C(0x8c8d85), moss: 1.0, grime: 0.32, topMoss: 0.85 }, 3)); break;
      default:
        bat.add(conc, wbox(x0, y0, z0, x1, y1, z1, { tint: C(0xa09d94), moss: 0.6 }, 3));
    }
  }

  // ------------------------------------------------------------ building details (blue side, mirrored)
  const both = (f: (s: 1 | -1) => void) => { f(1); f(-1); };
  const mb = (s: number, x0: number, z0: number, x1: number, z1: number) => (s > 0 ? [x0, z0, x1, z1] : [-x1, -z1, -x0, -z0]);
  const bk = D.barracks;
  both((s) => {
    // fascia band between the floors and upper corner posts
    const add = (mat: THREE.Material, ax0: number, y0: number, az0: number, ax1: number, y1: number, az1: number, w: Weather, uv = 2) => {
      const [a, b, c, d] = mb(s, ax0, az0, ax1, az1); bat.add(mat, wbox(a, y0, b, c, y1, d, w, uv, false));
    };
    const fw: Weather = { tint: C(0x6a5846), moss: 0 };
    add(wood, bk.x0 - 0.05, 2.95, bk.z0 - 0.05, bk.x1 + 0.05, 3.32, bk.z0 + 0.02, fw);
    add(wood, bk.x0 - 0.05, 2.95, bk.z1 - 0.02, bk.x1 + 0.05, 3.32, bk.z1 + 0.05, fw);
    add(wood, bk.x0 - 0.05, 2.95, bk.z0, bk.x0 + 0.02, 3.32, bk.z1, fw);
    add(wood, bk.x1 - 0.02, 2.95, bk.z0, bk.x1 + 0.05, 3.32, bk.z1, fw);
    for (const [x, z] of [[bk.x0, bk.z0], [bk.x1, bk.z0], [bk.x1, bk.z1], [bk.x0, bk.z1]]) {
      const top = x === bk.x0 && z === bk.z1 ? bk.top - 0.4 : x === bk.x0 ? bk.slab + 1.6 : bk.top;
      add(wood, x - 0.1, bk.slab, z - 0.1, x + 0.1, top, z + 0.1, { tint: C(0x5e4d3c), moss: 0 }, 1);
    }
    // interior concrete floors (barracks ground floor, bunker) so no grass shows inside
    const bu0 = D.bunker;
    for (const [fx0, fz0, fx1, fz1] of [[bk.x0 + 0.1, bk.z0 + 0.1, bk.x1 - 0.1, bk.z1 - 0.1], [bu0.x0 + 0.1, bu0.z0 + 0.1, bu0.x1 - 0.1, bu0.z1 - 0.1]]) {
      const [a, b, c, d] = mb(s, fx0, fz0, fx1, fz1);
      bat.add(conc, wbox(a, 0, b, c, 0.025, d, { tint: C(0x8e8a80), moss: 0.15, grime: 0.4, ao: 0 }, 2.5, false));
      solid.stampRect(a, b, c, d, 0.3, () => 1); dirt.stampRect(a, b, c, d, 1, () => 1);
    }
    // exterior stair handrail (outer side of the stairs, along x)
    const zr = bk.z0 - 1.43;
    for (let k = 0; k <= 4; k++) { const x = 21.85 - k * 0.85, h = Math.min(bk.slab, (bk.slab / 3.5) * (21.9 - x)) ; add(paint, x - 0.025, 0, zr - 0.025, x + 0.025, h + 0.95, zr + 0.025, { tint: C(0x4d4a45), moss: 0.2 }, 1); }
    const rail = new THREE.BoxGeometry(3.6, 0.04, 0.04); rail.rotateZ(-Math.atan2(bk.slab, 3.5)); rail.translate(20.1, bk.slab / 2 + 0.95, zr);
    if (s < 0) { rail.rotateY(Math.PI); }
    bat.add(paint, finishWorld(rail, { tint: C(0x4d4a45), moss: 0 }, 1));
    // tower knee braces under the deck
    const tw = D.tower;
    for (const [ox, oz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) for (const ax of [0, 1]) {
      const lx = tw.x + ox * 1.475, lz = tw.z + oz * 1.475, br = new THREE.BoxGeometry(0.1, 1.05, 0.1);
      br.translate(0, 0.52, 0); if (ax) br.rotateX(oz * 0.75); else br.rotateZ(-ox * 0.75); br.translate(lx, 2.05, lz);
      if (s < 0) br.rotateY(Math.PI);
      bat.add(wood, finishWorld(br, { tint: C(0x6e5c48), moss: 0 }, 1));
    }
    // sandbags on the bunker roof (north edge, facing the enemy) + steel door frames
    const bu = D.bunker;
    if (!lo) bagRow({ min: (s > 0 ? [bu.x0 + 0.2, 3.25, bu.z1 - 0.35] : [-bu.x1 + 0.2, 3.25, -bu.z1 - 0.25]) as [number, number, number], max: (s > 0 ? [bu.x1 - 0.2, 3.6, bu.z1 + 0.25] : [-bu.x0 - 0.2, 3.6, -bu.z1 + 0.35]) as [number, number, number], mat: 'sandbag' });
    // rusty steel door leaves folded open against the outer walls
    {
      const dw: Weather = { tint: C(0x6b5a48), moss: 0.4, grime: 0.5 };
      for (const [x0, z0, x1, z1] of [[bu.x1 - 3.6, bu.z0 - 0.05, bu.x1 - 1.6, bu.z0 - 0.01], [bu.x1 + 0.01, bu.z0 + 0.05, bu.x1 + 0.05, bu.z0 + 1.0], [bu.x1 + 0.01, bu.z1 - 1.0, bu.x1 + 0.05, bu.z1 - 0.05]]) {
        const [a, b, c, d] = mb(s, x0, z0, x1, z1); bat.add(paint, wbox(a, 0.03, b, c, 2.2, d, dw, 1.2, false));
      }
    }
    // camo net draped on the bunker roof
    const net = new THREE.PlaneGeometry(bu.x1 - bu.x0 + 0.6, bu.z1 - bu.z0 + 0.6, 8, 6); net.rotateX(-Math.PI / 2);
    const np = net.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < np.count; i++) { const x = np.getX(i), z = np.getZ(i), e = Math.max(Math.abs(x) / ((bu.x1 - bu.x0) / 2 + 0.3), Math.abs(z) / ((bu.z1 - bu.z0) / 2 + 0.3)); np.setY(i, (e > 0.93 ? -0.35 : 0.03 + vnoise(x * 2, z * 2) * 0.12)); }
    net.translate((bu.x0 + bu.x1) / 2, bu.h + 0.45, (bu.z0 + bu.z1) / 2); if (s < 0) net.rotateY(Math.PI);
    bat.add(cloth, finishWorld(net, { tint: C(0x5b6440), moss: 0, grime: 0.5 }, 1.5));
  });
  trims(P, D.trims as Trim[], (t) => (t[7] === 'slit' || bunkerWall(t) ? 0.5 : 0.3));
  function bunkerWall(t: Trim) { const bu = D.bunker, x = Math.abs(t[0]), z = Math.abs(t[1]); return (t[2] === 'z' && (Math.abs(x - Math.abs(bu.x0 + bu.t / 2)) < 0.01 || Math.abs(x - Math.abs(bu.x1 - bu.t / 2)) < 0.01)) || (t[2] === 'x' && (Math.abs(z - Math.abs(bu.z0 + bu.t / 2)) < 0.01 || Math.abs(z - Math.abs(bu.z1 - bu.t / 2)) < 0.01)); }
  fences({ ...P, bat: flat }, [...D.fences, ...D.fences.map(([a, b, c, d, e]) => [-a, -b, -c, -d, e] as [number, number, number, number, number])].map(([a, b, c, d, e]) => [clampF(a), clampF(b), clampF(c), clampF(d), e]));
  function clampF(v: number) { return Math.abs(v) > 29 ? Math.sign(v) * 29.65 : v; }
  // closed back gates where the road leaves the map behind each spawn
  both((s) => {
    const z = -30.05 * s, gx = 1.5 * s;
    for (const o of [-2.6, 2.6]) { bat.add(conc, wbox(gx + o - 0.3, 0, z - 0.3, gx + o + 0.3, 2.8, z + 0.3, { tint: C(0x9a978e), moss: 0.9 }, 2)); }
    const gate = new THREE.PlaneGeometry(4.6, 2.0, 2, 1); gate.translate(gx, 1.08, z); finishWorld(gate, null, 1); flat.add(fenceM, gate);
    bat.add(paint, cbox(gx - 2.3, 2.02, z - 0.03, gx + 2.3, 2.08, z + 0.03, 0x5a5752));
    bat.add(paint, cbox(gx - 2.3, 0.08, z - 0.03, gx + 2.3, 0.14, z + 0.03, 0x5a5752));
  });

  // ------------------------------------------------------------ road + track ribbons
  const rp = D.road.pts.map(([x, z]) => [x, z] as [number, number]);
  const roadR = ribbonGeo(rp, D.road.width, 4.5, (x, z) => terrainH(x, z) + 0.02);
  const tracks = [D.track, D.track.map(([x, z]) => [-x, -z] as [number, number])].map((t) => ribbonGeo(t, 2.5, 4.5, (x, z) => terrainH(x, z) + 0.025));
  flat.add(roadM, roadR.geo); for (const t of tracks) flat.add(roadM, t.geo);
  for (const [cv, w] of [[roadR.curve, D.road.width], ...tracks.map((t) => [t.curve, 2.5] as const)] as const) {
    const L = cv.getLength();
    for (let d = 0; d <= L; d += 0.5) { const p = cv.getPointAt(d / L); roadF.stamp(p.x, p.z, w / 2 + 1.6, (dd) => (dd < w / 2 - 0.4 ? 1 : 1 - (dd - (w / 2 - 0.4)) / 2)); }
  }

  // ------------------------------------------------------------ trees
  type T4 = [number, number, number, number, number]; // x, z, kind, scale, y
  const trees: T4[] = D.trees.map(([x, z, k, s]) => [x, z, k, s, 0]);
  const far: [number, number, number, number][] = [];
  {
    const r = rng(555), nearN = lo ? 80 : 110, farN = lo ? 220 : hi ? 440 : 400;
    let tries = 0;
    while (trees.length < D.trees.length + nearN && tries++ < 5000) {
      const x = (r() * 2 - 1) * 46, z = (r() * 2 - 1) * 46, d = Math.max(Math.abs(x), Math.abs(z)) - 30;
      if (d < 1.8 || d > 10) continue;
      if (Math.abs(Math.abs(x) - 1.5) < 4 && Math.abs(z) < 38 && Math.sign(x) === -Math.sign(z)) continue; // keep the road exits open
      if (trees.some((t) => (t[0] - x) ** 2 + (t[1] - z) ** 2 < 6)) continue;
      const v = r(); trees.push([x, z, v < 0.8 ? 0 : v < 0.95 ? 1 : 2, 0.85 + r() * 0.45, terrainH(x, z) - 0.1]);
    }
    tries = 0;
    while (far.length < farN && tries++ < 20000) {
      const x = (r() * 2 - 1) * 115, z = (r() * 2 - 1) * 115, d = Math.max(Math.abs(x), Math.abs(z)) - 30;
      if (d < 10) continue;
      far.push([x, z, 0.9 + r() * 0.6, terrainH(x, z) - 0.2]);
    }
  }
  for (const [x, z, k] of trees) if (Math.max(Math.abs(x), Math.abs(z)) < 31) litter.stamp(x, z, k === 1 ? 3 : 4.2, (d) => 1 - d / 4.2);
  {
    const layers = lo ? 3 : hi ? 5 : 4, seg = lo ? 6 : 8;
    const fol = [pineFoliageGeo(layers, 3, seg, 1), pineFoliageGeo(layers + 1, 8, seg, 0.82)];
    const trunk = trunkGeo(0.32, 0.07, lo ? 5 : 7), btrunk = trunkGeo(0.19, 0.05, lo ? 5 : 7), crown = crownGeo(12, hi ? 1 : 0);
    const fm: THREE.Matrix4[][] = [[], []], fc: THREE.Color[][] = [[], []], tm: THREE.Matrix4[] = [], bm: THREE.Matrix4[] = [], cm: THREE.Matrix4[] = [], cc: THREE.Color[] = [];
    const r = rng(77);
    for (const [x, z, k, s, y] of trees) {
      const ry = r() * 6.28, hj = 0.9 + r() * 0.25;
      if (k === 1) {
        bm.push(trs(x, y, z, ry, s * 1.0, s * 6.6 * hj, s * 1.0)); cm.push(trs(x, y, z, ry, s * 0.95, s * hj, s * 0.95));
        cc.push(new THREE.Color().setHSL(0.2 + r() * 0.05, 0.35 + r() * 0.15, 0.55 + r() * 0.12));
      } else {
        const v = r() < 0.5 ? 0 : 1;
        tm.push(trs(x, y, z, ry, s, s * 9.6 * hj, s)); fm[v].push(trs(x, y, z, ry, s * (k === 2 ? 0.8 : 1), s * hj, s * (k === 2 ? 0.8 : 1)));
        fc[v].push(k === 2 ? new THREE.Color(0.75, 0.52, 0.32) : new THREE.Color().setHSL(0.27 + r() * 0.06, 0.2 + r() * 0.2, 0.5 + r() * 0.16));
      }
    }
    const im = (g: THREE.BufferGeometry, m: THREE.Material, ms: THREE.Matrix4[], cols?: THREE.Color[], shadow = true) => {
      if (!ms.length) return;
      const mesh = new THREE.InstancedMesh(g, m, ms.length);
      ms.forEach((mx, i) => { mesh.setMatrixAt(i, mx); if (cols) mesh.setColorAt(i, cols[i]); });
      mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.castShadow = shadow; mesh.receiveShadow = true; mesh.computeBoundingSphere(); group.add(mesh);
    };
    im(trunk, barkM, tm); im(btrunk, birchM, bm); im(crown, leafM, cm, cc);
    fol.forEach((g, i) => im(g, needleM, fm[i], fc[i]));
    // far silhouettes: cheap merged trunk + 3 cones, no shadows
    const fg = pineFoliageGeo(3, 21, 5, 0.95), ft = trunkGeo(0.3, 0.1, 3).toNonIndexed(); ft.scale(1, 8, 1);
    ft.deleteAttribute('uv'); ft.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(ft.attributes.position.count * 2), 2)); tint(ft, 0x2a2018);
    const farG = mergeGeometries([fg, ft])!;
    const r2 = rng(99);
    im(farG, needleM, far.map(([x, z, s, y]) => trs(x, y, z, r2() * 6.28, s, s * (0.9 + r2() * 0.3), s)), far.map(() => new THREE.Color().setHSL(0.3 + r2() * 0.05, 0.2, 0.42 + r2() * 0.12)), false);
  }

  // ------------------------------------------------------------ rocks (collision rocks, perimeter cliff, pebbles)
  {
    const r = rng(31);
    for (const side of [0, 1, 2, 3]) {
      for (let t = -34; t <= 34; t += 2.2 + r() * 1.4) {
        const off = 31.9 + r() * 1.2, x = side < 2 ? t : (side === 2 ? -off : off), z = side < 2 ? (side === 0 ? -off : off) : t;
        if (Math.abs(Math.abs(x) - 1.5) < 4.2 && Math.abs(z) > 29 && Math.sign(x) === -Math.sign(z)) continue; // road exit
        const along = 1.6 + r() * 1.3, perp = 1.25 + r() * 0.35, h = 1.6 + r() * 2.2;
        rocks[r() < 0.5 ? 0 : 1].push(trs(x, terrainH(x, z) + h * 0.15 - 0.3, z, (r() - 0.5) * 0.5, side < 2 ? along : perp, h, side < 2 ? perp : along));
        if (r() < 0.55) { const o2 = off + 2 + r() * 2.5, x2 = side < 2 ? t + (r() - 0.5) * 2 : Math.sign(x) * o2, z2 = side < 2 ? Math.sign(z) * o2 : t + (r() - 0.5) * 2, s = 2 + r() * 2; rocks[r() < 0.5 ? 0 : 1].push(trs(x2, terrainH(x2, z2) - 0.4, z2, r() * 6, s, s * (0.8 + r() * 0.5), s)); }
      }
    }
    for (let i = 0; i < 40; i++) { // pebbles and small stones (no collision needed: < 0.25 m)
      const x = (r() * 2 - 1) * 29, z = (r() * 2 - 1) * 29, s = 0.08 + r() * 0.16;
      if (solid.at(x, z) > 0.1) continue;
      rocks[i % 2].push(trs(x, 0, z, r() * 6, s * 1.3, s, s));
    }
    rocks.forEach((ms, i) => {
      const mesh = new THREE.InstancedMesh(rockGeo(i * 7 + 3, 1), rockM, ms.length); ms.forEach((m, k) => mesh.setMatrixAt(k, m));
      mesh.castShadow = true; mesh.receiveShadow = true; mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere(); group.add(mesh);
    });
  }

  // ------------------------------------------------------------ sandbags (instanced)
  if (bags.length) {
    const mesh = new THREE.InstancedMesh(tint(bagGeo(), 0xffffff), cloth, bags.length), r = rng(5);
    bags.forEach((m, i) => { mesh.setMatrixAt(i, m); const v = 0.8 + r() * 0.3; mesh.setColorAt(i, new THREE.Color(v * (0.98 + r() * 0.06), v, v * (0.85 + r() * 0.1))); });
    mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor!.needsUpdate = true; mesh.castShadow = false; mesh.receiveShadow = true; mesh.computeBoundingSphere(); group.add(mesh);
  }
  if (proxies.length) { const pm = new THREE.Mesh(mergeGeometries(proxies.map((g) => g.toNonIndexed()))!, proxyM); pm.castShadow = true; pm.renderOrder = -2; group.add(pm); }
  // ------------------------------------------------------------ ground (terrain with macro colour variation)
  {
    const dirtC = new THREE.Color(0.78, 0.62, 0.45), litC = new THREE.Color(0.7, 0.55, 0.38), outC = new THREE.Color(0.58, 0.64, 0.5);
    const g = terrainGeo((x, z, h, c) => {
      const v = 0.8 + 0.32 * fbm(x * 0.07 + 5, z * 0.07 - 9, 3);
      c.setRGB(v, v, v * 0.96);
      const dry = sstep(0.55, 0.78, fbm(x * 0.045 + 40, z * 0.045, 2)); c.r *= 1 + 0.14 * dry; c.g *= 1 + 0.05 * dry; c.b *= 1 - 0.2 * dry;
      c.lerp(litC.clone().multiplyScalar(v), Math.min(0.75, litter.at(x, z) * 0.8));
      c.lerp(dirtC.clone().multiplyScalar(v), Math.min(0.85, Math.max(dirt.at(x, z) * 0.85, roadF.at(x, z) * 0.6)));
      const d = Math.max(Math.abs(x), Math.abs(z)) - 30.2;
      if (d > 0) { c.lerp(outC.clone().multiplyScalar(v * 0.85), sstep(0, 6, d) * 0.6); c.multiplyScalar(1 - 0.2 * sstep(2, 30, d)); }
      void h;
    }, 5, lo ? 2 : 1.5);
    const m = new THREE.Mesh(g, groundM); m.receiveShadow = true; group.add(m);
  }

  // ------------------------------------------------------------ grass tufts + ferns (instanced cards)
  if (!lo) {
    const gm = material(ctx, pbr(ctx, T.grassCard, { seed: 41, size: 256, normal: 1 }), { side: THREE.DoubleSide, alphaTest: 0.5, roughness: 1 });
    const fm = material(ctx, pbr(ctx, T.fernCard, { seed: 42, size: 256, normal: 1 }), { side: THREE.DoubleSide, alphaTest: 0.5, roughness: 1 });
    sway(gm, 0.09, time); sway(fm, 0.06, time);
    const card = cardGeo(), r = rng(808), gM: THREE.Matrix4[] = [], gC: THREE.Color[] = [], fM: THREE.Matrix4[] = [], fC: THREE.Color[] = [];
    const nG = hi ? 3300 : 2400, nF = hi ? 600 : 300;
    for (let i = 0; i < nG * 1.6 && gM.length < nG; i++) {
      const x = (r() * 2 - 1) * 33, z = (r() * 2 - 1) * 33, out = Math.max(Math.abs(x), Math.abs(z)) > 30.2;
      if (solid.at(x, z) > 0.05 || roadF.at(x, z) > 0.75 + r() * 0.2 || dirt.at(x, z) > 0.55 + r() * 0.3) continue;
      if (fbm(x * 0.15, z * 0.15, 2) < 0.38 && r() < 0.6) continue; // clumpy distribution
      const s = 0.45 + r() * 0.5;
      gM.push(trs(x, out ? terrainH(x, z) - 0.05 : -0.02, z, r() * 6.28, s * 1.1, s * (0.55 + r() * 0.5), s * 1.1));
      gC.push(new THREE.Color().setHSL(0.19 + r() * 0.06, 0.35, 0.42 + r() * 0.2));
    }
    for (const [x0, z0, k] of trees) {
      if (k === 1 || Math.max(Math.abs(x0), Math.abs(z0)) > 33) continue;
      for (let j = 0; j < 4 && fM.length < nF; j++) {
        const a = r() * 6.28, d = 0.8 + r() * 2.6, x = x0 + Math.cos(a) * d, z = z0 + Math.sin(a) * d;
        if (solid.at(x, z) > 0.05 || roadF.at(x, z) > 0.5) continue;
        const s = 0.6 + r() * 0.55, out = Math.max(Math.abs(x), Math.abs(z)) > 30.2;
        fM.push(trs(x, out ? terrainH(x, z) - 0.05 : -0.02, z, r() * 6.28, s * 1.2, s * 0.8, s * 1.2)); fC.push(new THREE.Color().setHSL(0.24 + r() * 0.05, 0.4, 0.5 + r() * 0.15));
      }
    }
    for (const [geo, m, ms, cs] of [[card, gm, gM, gC], [card, fm, fM, fC]] as const) {
      if (!ms.length) continue;
      const mesh = new THREE.InstancedMesh(geo, m, ms.length); ms.forEach((mx, i) => { mesh.setMatrixAt(i, mx); mesh.setColorAt(i, cs[i]); });
      mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor!.needsUpdate = true; mesh.receiveShadow = true; mesh.castShadow = false; mesh.computeBoundingSphere(); group.add(mesh);
    }
  }

  bat.flush(group, true);
  flat.flush(group, false);
  if (import.meta.env?.DEV) (globalThis as any).__forestGroup = group;
  return { group, update: lo ? undefined : (dt) => { time.value += dt; } };
}
