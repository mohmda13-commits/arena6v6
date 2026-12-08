// Dune Village visuals: adobe houses with arched openings, vigas, shutters, market stalls, palms,
// sand drifts, dunes and distant mesas under a low golden sun. Layout + decor metadata come from
// shared/maps/desert.ts so visuals sit exactly on the collision boxes.
import * as THREE from 'three';
import type { MapDef } from '../../../shared/maps/types';
import { DESERT_DECOR, type HouseSpec, type Opening } from '../../../shared/maps/desert';
import { Batcher, KitCtx, MapVisual, PBRSet, canvas, instanced, material, pbr, rng } from './kit';
import * as T from './desert-tex';
import { archShape, beam, block, box, lathe, paint, quadV, quadY, slab, vnoise, wallShape, worldUV } from './desert-geo';
import { Put, cart, crate, jar, palmCrown, palmTrunk, stall, well } from './desert-props';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const PAINTED = [0x3f8f8a, 0x35609a, 0x5f7d3a, 0x9a4a35, 0x8a6a48, 0x2f6f95];
const SAND_TILE = 5;

function rgbaTex(ctx: KitCtx, painter: (g: CanvasRenderingContext2D, s: number, r: () => number) => void, size: number, seed: number) {
  const s = ctx.quality === 'low' ? size / 2 : size, [c, g] = canvas(s); painter(g, s, rng(seed));
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = ctx.maxAniso; t.wrapS = THREE.RepeatWrapping; return t;
}

const NOISE_GLSL = `float dh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float dvn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(dh(i), dh(i + vec2(1.0, 0.0)), f.x), mix(dh(i + vec2(0.0, 1.0)), dh(i + vec2(1.0, 1.0)), f.x), f.y); }`;
/** world-space macro variation + height-based ambient occlusion (darker near the ground) */
function patch(m: THREE.Material, kind: string, ao: number, f1: number, f2: number, amp: number) {
  const n = (v: number) => v.toFixed(3);
  m.customProgramCacheKey = () => 'dune-' + kind;
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = 'varying vec3 vWP;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      vec4 dwp = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
      dwp = instanceMatrix * dwp;
      #endif
      vWP = (modelMatrix * dwp).xyz;`);
    sh.fragmentShader = 'varying vec3 vWP;\n' + NOISE_GLSL + '\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      { float dn = dvn(vWP.xz * ${n(f1)} + vec2(vWP.y * 0.31)) * 0.6 + dvn(vWP.zx * ${n(f2)} - vec2(vWP.y * 0.77)) * 0.4;
        diffuseColor.rgb *= ${n(1 - amp / 2)} + ${n(amp)} * dn;
        diffuseColor.rgb *= mix(${n(ao)}, 1.0, smoothstep(0.0, 1.5, vWP.y)); }`);
  };
}

interface Facade { nx: number; nz: number; p: number; a0: number; a1: number; y0: number; y1: number; holes: Opening[]; solid: boolean; t: number; roof?: number; access?: boolean; house?: HouseSpec }

export function build(def: MapDef, ctx: KitCtx): MapVisual {
  const D = DESERT_DECOR, low = ctx.quality === 'low', hi = ctx.quality === 'high';
  const group = new THREE.Group();
  const R = rng(4242);

  // ------------------------------------------------------------ materials
  const adobeM = material(ctx, pbr(ctx, T.adobe, { seed: 31, normal: 2.4, rough: T.adobeRough }), { vertexColors: true, roughness: 0.95, normalScale: 0.85 });
  patch(adobeM, 'adobe', 0.6, 0.45, 1.7, 0.2);
  const woodM = material(ctx, pbr(ctx, T.wood, { seed: 32, normal: 1.8 }), { vertexColors: true, roughness: 0.85 });
  patch(woodM, 'wood', 0.72, 0.8, 2.3, 0.16);
  const clothM = material(ctx, pbr(ctx, T.cloth, { seed: 33, normal: 0.8 }), { vertexColors: true, roughness: 0.95, side: THREE.DoubleSide });
  const plainM = material(ctx, null, { vertexColors: true, roughness: 0.6, metalness: 0.05 });
  const sandM = material(ctx, pbr(ctx, T.sand, { seed: 34, size: hi ? 1024 : 512, normal: 1.5 }), { vertexColors: true, roughness: 1 });
  patch(sandM, 'sand', 1.0, 0.09, 0.37, 0.2);
  const barkM = material(ctx, pbr(ctx, T.bark, { seed: 35, size: 256, normal: 3 }), { roughness: 0.95 });
  const folM = material(ctx, { map: rgbaTex(ctx, T.foliage, 512, 36) } as unknown as PBRSet, { vertexColors: true, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.9 });
  const decM = material(ctx, { map: rgbaTex(ctx, T.decals, 512, 37) } as unknown as PBRSet, { transparent: true, roughness: 1 });
  decM.depthWrite = false; decM.polygonOffset = true; decM.polygonOffsetFactor = -2; decM.polygonOffsetUnits = -4;

  const bat = new Batcher(), flat = new Batcher();
  let far = false; // when set, put() sends geometry to the non-shadow-casting batch
  const MAT = { adobe: adobeM, wood: woodM, cloth: clothM, plain: plainM };
  const UVS = { adobe: 2.4, wood: 1.6, cloth: 1, plain: 1 };
  const put: Put = (mk, geo, color, o = {}) => {
    if (!geo.attributes.normal) geo.computeVertexNormals();
    if (!o.keepUV || !geo.attributes.uv) worldUV(geo, o.uv ?? UVS[mk]);
    paint(geo, color, { noise: o.noise ?? 0.06 });
    (far ? flat : bat).add(MAT[mk], geo);
  };
  const decal = (c: THREE.Vector3, w: number, h: number, nx: number, nz: number, col: number) => {
    if (low) return;
    const g = quadV(c.x + nx * 0.012, c.y, c.z + nz * 0.012, w, h, nx, nz), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setX(i, (col + 0.02 + uv.getX(i) * 0.96) / 4);
    paint(g, 0xffffff, { noise: 0 }); flat.add(decM, g);
  };

  const boxes = def.boxes;
  const inBox = (x: number, y: number, z: number, pad = 0) => boxes.some((b) => x > b.min[0] - pad && x < b.max[0] + pad && y > b.min[1] - pad && y < b.max[1] + pad && z > b.min[2] - pad && z < b.max[2] + pad);
  const topAt = (x: number, z: number) => { let t = 0; for (const b of boxes) if (x > b.min[0] && x < b.max[0] && z > b.min[2] && z < b.max[2]) t = Math.max(t, b.max[1]); return t; };

  // ------------------------------------------------------------ facades helpers
  const facades: Facade[] = [];
  const qv = (c: THREE.Vector3, w: number, h: number, nx: number, nz: number) => quadV(c.x, c.y, c.z, w, h, nx, nz);
  const fp = (f: Facade, u: number, y: number, off: number) => f.nx ? V(f.p + f.nx * off, y, u) : V(u, y, f.p + f.nz * off);
  const fbox = (f: Facade, u0: number, u1: number, y0: number, y1: number, o0: number, o1: number) => {
    const A = fp(f, u0, y0, o0), B = fp(f, u1, y1, o1);
    return box(Math.min(A.x, B.x), y0, Math.min(A.z, B.z), Math.max(A.x, B.x), y1, Math.max(A.z, B.z));
  };
  const clearOf = (f: Facade, u0: number, u1: number, y0: number, y1: number) =>
    u0 > f.a0 + 0.25 && u1 < f.a1 - 0.25 && !f.holes.some((o) => o.a < u1 + 0.1 && o.b > u0 - 0.1 && o.y0 < y1 && o.y1 > y0);
  const outsideFree = (f: Facade, u: number, y: number, d = 0.35) => { const p = fp(f, u, y, d); return !inBox(p.x, p.y, p.z); };
  const clothQuad = (c: THREE.Vector3, w: number, h: number, nx: number, nz: number, band: number, horiz = false) => {
    const g = new THREE.PlaneGeometry(w, h);
    if (horiz) { g.rotateX(-Math.PI / 2); g.rotateY(Math.atan2(nx, nz)); } else g.rotateY(Math.atan2(nx, nz));
    g.translate(c.x, c.y, c.z);
    const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / 0.9, 1 - (band + 0.06 + uv.getY(i) * 0.88) / 4);
    put('cloth', g, 0xffffff, { keepUV: true });
  };

  /** sloped cloth awning on a facade: from yTop at the wall out to `depth`, width w centered at u */
  const awning = (f: Facade, u: number, w: number, yTop: number, depth: number, band: number) => {
    const g = new THREE.PlaneGeometry(1, 1, 4, 2), p = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const a = p.getX(i) + 0.5, v = p.getY(i) + 0.5, q = fp(f, u + (a - 0.5) * w, yTop - v * 0.32 - Math.sin(Math.PI * a) * 0.04, 0.02 + v * depth);
      p.setXYZ(i, q.x, q.y, q.z); uv.setXY(i, (a * w) / 0.9, 1 - (band + 0.06 + v * 0.88) / 4);
    }
    g.computeVertexNormals(); put('cloth', g, 0xffffff, { keepUV: true });
    clothQuad(fp(f, u, yTop - 0.32 - 0.11, depth + 0.02), w, 0.22, f.nx, f.nz, band);
    for (const s of [-1, 1]) put('wood', beam(fp(f, u + s * (w / 2 - 0.05), yTop - 0.75, 0), fp(f, u + s * (w / 2 - 0.05), yTop - 0.33, depth), 0.025, 4), 0x6a4c32);
  };

  function windowDetails(f: Facade, a: number, b: number, y0: number, y1: number, r: () => number, recess: boolean) {
    const w = b - a, pc = PAINTED[Math.floor(r() * PAINTED.length)], frame = 0x7a5a3c;
    if (recess) put('plain', qv(fp(f, (a + b) / 2, (y0 + y1) / 2, 0.004), w, y1 - y0, f.nx, f.nz), 0x24170e, { noise: 0.02 });
    put('wood', fbox(f, a - 0.2, b + 0.2, y1, y1 + 0.13, -0.02, 0.07), 0x6f5236, { uv: 1.2 });
    put('wood', fbox(f, a - 0.08, b + 0.08, y0 - 0.08, y0, -0.02, 0.09), frame, { uv: 1.2 });
    if (recess) { put('wood', fbox(f, a - 0.06, a, y0, y1, 0, 0.05), frame, { uv: 1 }); put('wood', fbox(f, b, b + 0.06, y0, y1, 0, 0.05), frame, { uv: 1 }); }
    const style = r();
    if (style < 0.5 && clearOf(f, a - w / 2 - 0.12, b + w / 2 + 0.12, y0, y1)) {
      put('wood', fbox(f, a - 0.07 - w / 2, a - 0.07, y0 + 0.02, y1 - 0.02, 0.012, 0.045), pc, { uv: 0.9 });
      put('wood', fbox(f, b + 0.07, b + 0.07 + w / 2, y0 + 0.02, y1 - 0.02, 0.012, 0.045), pc, { uv: 0.9 });
    } else if (style < 0.72 && recess) {
      put('wood', fbox(f, a, b, y0, y1, 0.0, 0.035), pc, { uv: 0.9 });
    } else if (!low) {
      for (let k = 1; k < 4; k++) { const u = a + (w * k) / 4; put('plain', fbox(f, u - 0.012, u + 0.012, y0, y1, recess ? 0.02 : -0.2, recess ? 0.045 : -0.17), 0x2d2622); }
    }
    if (r() < 0.35) decal(fp(f, (a + b) / 2, y1 + 0.35, 0), w + 0.5, 0.7, f.nx, f.nz, 2);
  }

  // ------------------------------------------------------------ houses
  for (const h of D.houses) {
    const r = rng(h.seed * 977 + 13), tint = new THREE.Color(h.color);
    const sides: [nx: number, nz: number, side: Opening['side']][] = [[0, 1, 'n'], [0, -1, 's'], [1, 0, 'e'], [-1, 0, 'w']];
    for (const [nx, nz, side] of sides) {
      const p = nx > 0 ? h.x1 : nx < 0 ? h.x0 : nz > 0 ? h.z1 : h.z0;
      if (Math.abs(p) >= def.half - 0.01) continue;
      const a0 = nx ? h.z0 : h.x0, a1 = nx ? h.z1 : h.x1;
      facades.push({ nx, nz, p, a0, a1, y0: h.y0, y1: h.h, holes: h.openings.filter((o) => o.side === side), solid: !h.open, t: h.t, roof: h.roof, access: h.access, house: h });
    }
    if (!h.open) {
      const ringH = Math.min(0.5, (h.h - h.y0) * 0.2);
      put('adobe', block(h.x0, h.y0, h.z0, h.x1, h.h - 0.28, h.z1, 0.16, 0.08), h.color, { noise: 0.07 });
      put('adobe', block(h.x0, h.h - ringH, h.z0, h.x1, h.h, h.z1, 0.16, 0.07, 2, 0.3), tint.clone().multiplyScalar(1.03).getHex(), { noise: 0.07 });
      continue;
    }
    const inner = (x: number, y: number, z: number) => x > h.x0 + h.t - 1e-3 && x < h.x1 - h.t + 1e-3 && z > h.z0 + h.t - 1e-3 && z < h.z1 - h.t + 1e-3 && y < (h.ceil ?? h.h) + 0.01;
    for (const [nx, , side] of sides) {
      const ns = !nx, t = h.t, ops = h.openings.filter((o) => o.side === side);
      const c0 = side === 'n' ? h.z1 - t : side === 's' ? h.z0 : side === 'e' ? h.x1 - t : h.x0;
      const shape = ns ? wallShape(h.x0, h.x1, h.y0, h.h, ops) : wallShape(-h.z1, -h.z0, h.y0, h.h, ops.map((o) => ({ ...o, a: -o.b, b: -o.a })));
      const g = slab(shape, ns ? 'x' : 'z', c0, c0 + t, 0.065, 2);
      worldUV(g, 2.4);
      paint(g, tint, { noise: 0.07, mul: (x, y, z, ax, _ay, az) => inner(x + ax * 0.08, y, z + az * 0.08) ? 0.5 : 1 });
      bat.add(adobeM, g);
    }
    if (h.roof !== undefined && h.ceil !== undefined) {
      const ix0 = h.x0 + h.t, ix1 = h.x1 - h.t, iz0 = h.z0 + h.t, iz1 = h.z1 - h.t;
      put('adobe', quadY(ix0, iz0, ix1, iz1, h.roof), tint.clone().multiplyScalar(0.97).getHex(), { uv: 2.4, noise: 0.1 });
      put('wood', quadY(ix0, iz0, ix1, iz1, h.ceil, true), 0xb09070, { uv: 1.6 });
      // vigas across the short span, poking out of both walls (not on the stair side)
      const alongX = h.x1 - h.x0 <= h.z1 - h.z0, gapSides = new Set(h.openings.filter((o) => o.kind === 'gap').map((o) => o.side));
      const s0 = alongX ? iz0 : ix0, s1 = alongX ? iz1 : ix1, n = Math.floor((s1 - s0) / 0.8);
      for (let i = 0; i <= n; i++) {
        const s = s0 + 0.3 + (i * (s1 - s0 - 0.6)) / n, y = h.ceil - 0.09;
        const lo = (alongX ? h.x0 : h.z0) - (gapSides.has(alongX ? 'w' : 's') ? -0.05 : 0.38 + r() * 0.1);
        const hi2 = (alongX ? h.x1 : h.z1) + (gapSides.has(alongX ? 'e' : 'n') ? -0.05 : 0.38 + r() * 0.1);
        put('wood', alongX ? beam(V(lo, y, s), V(hi2, y, s), 0.085, 5) : beam(V(s, y, lo), V(s, y, hi2), 0.085, 5), 0xa07a52, { uv: 1.4 });
      }
    }
  }

  // ------------------------------------------------------------ facade dressing
  for (const f of facades) {
    const h = f.house!, r = rng(h.seed * 31 + f.nx * 7 + f.nz * 3 + 50);
    if (!f.solid) {
      for (const o of f.holes) if (o.kind === 'window') windowDetails(f, o.a, o.b, o.y0, o.y1, r, false);
      // wooden door leaves swung open against the inside wall
      for (const o of f.holes) if (o.kind === 'door') {
        const pc = PAINTED[Math.floor(r() * PAINTED.length)], wd = o.b - o.a - 0.1;
        for (const [u0, u1] of [[o.b + 0.06, o.b + 0.06 + wd], [o.a - 0.06 - wd, o.a - 0.06]]) {
          if (u0 < f.a0 + f.t + 0.05 || u1 > f.a1 - f.t - 0.05 || f.holes.some((q) => q !== o && q.a < u1 && q.b > u0 && q.y0 < 2.2)) continue;
          put('wood', fbox(f, u0, u1, 0.03, 2.2, -f.t - 0.07, -f.t - 0.015), pc, { uv: 1.1 });
          break;
        }
      }
      // drain spout + streak
      if (f.roof !== undefined && !f.holes.some((o) => o.kind === 'gap') && r() < 0.8) {
        for (let k = 0; k < 6; k++) {
          const u = f.a0 + 0.8 + r() * (f.a1 - f.a0 - 1.6);
          if (!clearOf(f, u - 0.5, u + 0.5, 0, f.y1)) continue;
          put('wood', beam(fp(f, u, f.roof + 0.1, -f.t), fp(f, u, f.roof + 0.02, 0.55), 0.075, 5), 0x6a4c32, { uv: 1 });
          decal(fp(f, u, f.roof - 1.3, 0), 0.7, 2.6, f.nx, f.nz, 0);
          break;
        }
      }
      // rugs draped over the parapet of reachable roofs
      if (f.access && !low && !f.holes.some((o) => o.kind === 'gap') && r() < 0.75) {
        const u = f.a0 + 1.2 + r() * (f.a1 - f.a0 - 2.4), band = Math.floor(r() * 3);
        clothQuad(fp(f, u, f.y1 - 0.45, 0.025), 1.0, 0.9, f.nx, f.nz, band);
        clothQuad(fp(f, u, f.y1 + 0.02, -f.t / 2), 1.0, f.t + 0.06, f.nx, f.nz, band, true);
        clothQuad(fp(f, u, f.y1 - 0.2, -f.t - 0.02), 1.0, 0.4, -f.nx, -f.nz, band);
      }
    } else {
      // fake windows / doors on solid houses
      const L = f.a1 - f.a0;
      if (L >= 2) {
        const tall = f.y1 - f.y0 > 5.3, n = Math.max(1, Math.floor((L - 0.4) / 2.7));
        const doorAt = f.y0 === 0 && L > 3 && r() < 0.7 ? Math.floor(r() * n) : -1;
        for (const yb of tall ? [f.y0 + 1.15, f.y0 + 3.9] : [f.y0 + 1.15]) for (let i = 0; i < n; i++) {
          const u = f.a0 + ((i + 0.5) * L) / n + (r() - 0.5) * 0.4;
          if (yb === f.y0 + 1.15 && i === doorAt && outsideFree(f, u, 1.0) && clearOf(f, u - 0.8, u + 0.8, 0, 2.4)) {
            const pc = PAINTED[Math.floor(r() * PAINTED.length)];
            put('plain', qv(fp(f, u, 1.1, 0.004), 1.2, 2.2, f.nx, f.nz), 0x20150d);
            put('wood', fbox(f, u - 0.55, u + 0.55, 0, 2.1, 0, 0.05), pc, { uv: 1.1 });
            put('wood', fbox(f, u - 0.72, u + 0.72, 2.1, 2.26, -0.02, 0.09), 0x6a4c32, { uv: 1.2 });
            put('wood', fbox(f, u - 0.62, u - 0.55, 0, 2.1, 0, 0.07), 0x6a4c32, { uv: 1 }); put('wood', fbox(f, u + 0.55, u + 0.62, 0, 2.1, 0, 0.07), 0x6a4c32, { uv: 1 });
            put('adobe', fbox(f, u - 0.8, u + 0.8, 0, 0.12, -0.05, 0.32), 0xc9ad85, { uv: 1.5 });
            f.holes.push({ side: 'n', a: u - 0.8, b: u + 0.8, y0: 0, y1: 2.3, kind: 'door' });
            if (r() < 0.6) awning(f, u, 1.9, 2.62, 0.85, Math.floor(r() * 4));
            continue;
          }
          const w = 0.75 + r() * 0.3, hh = 0.8 + r() * 0.2;
          if (yb + hh > f.y1 - 0.5 || r() > 0.85 || !outsideFree(f, u, yb + hh / 2) || !clearOf(f, u - w / 2, u + w / 2, yb, yb + hh)) continue;
          windowDetails(f, u - w / 2, u + w / 2, yb, yb + hh, r, true);
          f.holes.push({ side: 'n', a: u - w / 2, b: u + w / 2, y0: yb, y1: yb + hh, kind: 'window' });
        }
        // viga ends along the top
        const vy = f.y1 - 0.75;
        if (f.y1 - f.y0 > 2.9) for (let u = f.a0 + 0.55; u < f.a1 - 0.45; u += 0.85) {
          if (!outsideFree(f, u, vy, 0.3) || !clearOf(f, u - 0.1, u + 0.1, vy - 0.1, vy + 0.1)) continue;
          put('wood', beam(fp(f, u, vy, -0.1), fp(f, u, vy - 0.01, 0.22 + r() * 0.1), 0.068, 5), 0xa88058, { uv: 1.2 });
          if (r() < 0.12) decal(fp(f, u, vy - 0.9, 0), 0.35, 1.6, f.nx, f.nz, 0);
        }
      }
    }
    // weathering decals
    if (f.y0 === 0) for (let k = 0; k < Math.floor((f.a1 - f.a0) / 3.2); k++) {
      const kind = r(), u = f.a0 + 0.5 + r() * (f.a1 - f.a0 - 1);
      if (kind < 0.5) { const w = 1.2 + r() * 1.4, hh = 0.6 + r() * 0.6; if (clearOf(f, u - w / 2, u + w / 2, 0, hh)) decal(fp(f, u, hh / 2, 0), w, hh, f.nx, f.nz, 1); }
      else { const w = 0.6 + r() * 0.8, y = 0.8 + r() * (f.y1 - 2), hh = w * 0.8; if (clearOf(f, u - w / 2, u + w / 2, y - hh / 2, y + hh / 2)) decal(fp(f, u, y, 0), w, hh, f.nx, f.nz, kind < 0.68 ? 3 : 2); }
    }
  }

  // ------------------------------------------------------------ arches
  for (const a of D.arches) {
    const sh = a.axis === 'x' ? archShape(a.a0, a.a1, a.pw, a.spring, a.top, a.h) : archShape(-a.a1, -a.a0, a.pw, a.spring, a.top, a.h);
    const g = slab(sh, a.axis, a.c - a.d / 2, a.c + a.d / 2, 0.07, 2);
    put('adobe', g, a.color, { noise: 0.07 });
    // little beam ends + cap stones on the crown
    const mid = (a.a0 + a.a1) / 2;
    for (const s of [-1, 1]) for (const k of [-0.5, 0.5]) {
      const u = mid + k * 0.9, y = a.h - 0.45, P0 = a.axis === 'x' ? V(u, y, a.c) : V(a.c, y, u), P1 = a.axis === 'x' ? V(u, y, a.c + s * (a.d / 2 + 0.25)) : V(a.c + s * (a.d / 2 + 0.25), y, u);
      put('wood', beam(P0, P1, 0.065, 6), 0xa07a52, { uv: 1 });
    }
  }

  // ------------------------------------------------------------ generic boxes
  const nearestHouse = (x: number, z: number) => {
    let best = D.houses[0], bd = Infinity;
    for (const h of D.houses) { const dx = Math.max(h.x0 - x, 0, x - h.x1), dz = Math.max(h.z0 - z, 0, z - h.z1), d = dx * dx + dz * dz; if (d < bd) { bd = d; best = h; } }
    return best;
  };
  const lowFacades: Facade[] = [];
  for (const b of boxes) {
    const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    switch (b.mat) {
      case 'perim': {
        put('adobe', block(x0, 0, z0, x1, y1, z1, 0.1, 0.1), 0xd9b98e, { noise: 0.09 });
        const alongX = x1 - x0 > z1 - z0, nx = alongX ? 0 : (cx < 0 ? 1 : -1), nz = alongX ? (cz < 0 ? 1 : -1) : 0;
        const pl = nx ? (nx > 0 ? x1 : x0) : (nz > 0 ? z1 : z0);
        lowFacades.push({ nx, nz, p: pl, a0: -def.half, a1: def.half, y0: 0, y1, holes: [], solid: true, t: 1 });
        far = true;
        if (!low) for (let u = -def.half - 0.6; u < def.half + 0.6; u += 2.4) {
          const c = alongX ? V(u, 0, cz) : V(cx, 0, u);
          put('adobe', block(c.x - (alongX ? 0.45 : 0.5), y1 - 0.1, c.z - (alongX ? 0.5 : 0.45), c.x + (alongX ? 0.45 : 0.5), y1 + 0.42, c.z + (alongX ? 0.5 : 0.45), 0.12, 0.08, 1, 0, 1), 0xd9b98e, { noise: 0.09 });
        }
        far = false;
        break;
      }
      case 'stairs': put('adobe', block(x0, 0, z0, x1, y1, z1, 0.05, 0.04, 1), new THREE.Color(nearestHouse(cx, cz).color).multiplyScalar(0.97).getHex(), { noise: 0.08 }); break;
      case 'lowwall': {
        put('adobe', block(x0, 0, z0, x1, y1, z1, 0.14, y1 < 1.5 ? 0.1 : 0.08, 2), b.color ?? 0xdcb68a, { noise: 0.08 });
        const alongX = x1 - x0 >= z1 - z0;
        for (const s of [-1, 1]) lowFacades.push(alongX ? { nx: 0, nz: s, p: s > 0 ? z1 : z0, a0: x0, a1: x1, y0: 0, y1, holes: [], solid: true, t: z1 - z0 } : { nx: s, nz: 0, p: s > 0 ? x1 : x0, a0: z0, a1: z1, y0: 0, y1, holes: [], solid: true, t: x1 - x0 });
        break;
      }
      case 'planter': {
        put('adobe', block(x0, 0, z0, x1, y1, z1, 0.18, 0.07, 2, 0.16), 0xcfae84, { noise: 0.08 });
        put('plain', quadY(x0 + 0.1, z0 + 0.1, x1 - 0.1, z1 - 0.1, y1 - 0.12), 0x4a3424, { noise: 0.2 });
        break;
      }
      case 'crate': crate(put, b, R); break;
      case 'cart': cart(put, b, R); break;
      case 'well': well(put, b); break;
      case 'pots': {
        const s = (y1 - y0) / 0.72, w = x1 - x0;
        jar(put, cx - w * 0.2, 0, cz - w * 0.18, s * 0.95, R); jar(put, cx + w * 0.22, 0, cz - w * 0.12, s * 0.8, R); jar(put, cx, 0, cz + w * 0.22, s * 0.88, R);
        break;
      }
      default: break; // house / roof / arch / stall are drawn from decor specs
    }
  }
  for (const s of D.stalls) stall(put, s, R, low);

  // ------------------------------------------------------------ small decor
  if (!low) for (const p of D.pots) {
    const n = 1 + Math.floor(R() * 3);
    for (let k = 0; k < n; k++) jar(put, p.x + (R() - 0.5) * 0.7, 0, p.z + (R() - 0.5) * 0.7, p.s * (0.55 + R() * 0.35), R);
  }
  // rooftop clutter on low solid houses (seen from the reachable roofs)
  if (!low) for (const h of D.houses) {
    if (h.open || h.upper || h.h > 4.8 || (h.x1 - h.x0) * (h.z1 - h.z0) < 10) continue;
    const r = rng(h.seed * 17 + 5), y = h.h - 0.28, rx = () => h.x0 + 0.7 + r() * (h.x1 - h.x0 - 1.4), rz = () => h.z0 + 0.7 + r() * (h.z1 - h.z0 - 1.4);
    if (D.tanks.some((t) => t.x > h.x0 && t.x < h.x1 && t.z > h.z0 && t.z < h.z1)) continue;
    for (let k = 0; k < 2; k++) jar(put, rx(), y, rz(), 0.7, r);
    const cx = rx(), cz = rz(); put('wood', box(cx - 0.3, y, cz - 0.3, cx + 0.3, y + 0.55, cz + 0.3), 0xd8b890, { keepUV: true });
    const mx = rx(), mz = rz(), mat = new THREE.CylinderGeometry(0.16, 0.16, 1.3, 8); mat.rotateZ(Math.PI / 2); mat.rotateY(r() * 3); mat.translate(mx, y + 0.16, mz);
    put('cloth', mat, 0xffffff, { uv: 0.5 });
  }
  for (const t of D.tanks) {
    const top = topAt(t.x, t.z), y = top - 0.28, s = t.s, col = [0x2a2a2a, 0xdedad0, 0x2f5c9c][Math.floor(R() * 3)];
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) put('plain', box(t.x + dx * 0.42 * s - 0.03, y, t.z + dz * 0.42 * s - 0.03, t.x + dx * 0.42 * s + 0.03, y + 0.45, t.z + dz * 0.42 * s + 0.03), 0x6b6660);
    put('plain', box(t.x - 0.5 * s, y + 0.45, t.z - 0.5 * s, t.x + 0.5 * s, y + 0.5, t.z + 0.5 * s), 0x6b6660);
    const c = new THREE.CylinderGeometry(0.48 * s, 0.5 * s, 1.0 * s, 16); c.translate(t.x, y + 0.5 + 0.5 * s, t.z); put('plain', c, col, { noise: 0.04 });
    const lid = new THREE.CylinderGeometry(0.18 * s, 0.2 * s, 0.08, 10); lid.translate(t.x, y + 0.5 + s + 0.04, t.z); put('plain', lid, col);
    put('plain', beam(V(t.x + 0.45 * s, y + 0.7, t.z), V(t.x + 0.45 * s, y - 0.25, t.z + 0.6), 0.03, 5), 0x8a8a8a);
  }
  for (const s of D.sails) {
    const g = new THREE.PlaneGeometry(1, 1, 8, 4), p = g.attributes.position, uv = g.attributes.uv, band = s.cloth % 4;
    const dx = s.x1 - s.x0, dz = s.z1 - s.z0, spanX = Math.abs(dx) > Math.abs(dz);
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i) + 0.5, v = p.getY(i) + 0.5, x = s.x0 + dx * u, z = s.z0 + dz * v;
      const sag = Math.sin(Math.PI * (spanX ? u : v)) * 0.45 + Math.sin(Math.PI * (spanX ? v : u)) * 0.12;
      p.setXYZ(i, x, s.y - sag, z); uv.setXY(i, (spanX ? u * Math.abs(dx) : v * Math.abs(dz)) / 1.2, 1 - (band + 0.05 + (spanX ? v : u) * 0.9) / 4);
    }
    g.computeVertexNormals(); put('cloth', g, 0xffffff, { keepUV: true });
    for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const a = V(s.x0 + dx * u, s.y, s.z0 + dz * v), b2 = a.clone().add(V(spanX ? (u ? 0.6 : -0.6) : 0, 0.5, spanX ? 0 : (v ? 0.6 : -0.6)));
      put('plain', beam(a, b2, 0.015, 3), 0x6e5e48);
    }
  }

  // ------------------------------------------------------------ outer village beyond the walls (visual skyline)
  far = true;
  const outer = rng(777);
  const ovH = (len: number) => 5.6 + outer() * (len > 6 ? 4.5 : 2.5);
  for (let side = 0; side < 4; side++) {
    for (let u = -40; u < 40;) {
      const w = 4 + outer() * 5, d = 4 + outer() * 5, hgt = ovH(w), c = u + w / 2, dist = 31 + outer() * 1.5;
      if (outer() < 0.12) { u += w * 0.6; continue; }
      const loc = (a: number, b: number) => side === 0 ? [a, b] : side === 1 ? [-a, -b] : side === 2 ? [b, -a] : [-b, a];
      const [ax, az] = loc(c - w / 2, dist), [bx, bz] = loc(c + w / 2, dist + d);
      const x0 = Math.min(ax, bx), x1 = Math.max(ax, bx), z0 = Math.min(az, bz), z1 = Math.max(az, bz);
      const col = [0xdcb68a, 0xd2a06c, 0xe3c7a0, 0xcf9a72, 0xe6cfa8][Math.floor(outer() * 5)];
      put('adobe', block(x0, 0, z0, x1, hgt - 0.3, z1, 0.2, 0.1, 1, 0, 1), col, { noise: 0.08 });
      if (!low) put('adobe', block(x0, hgt - 0.6, z0, x1, hgt, z1, 0.2, 0.08, 1, 0.32, 1), col, { noise: 0.08 });
      // inward-facing windows above the wall
      const [ix, iz] = loc(0, -1), f: Facade = { nx: Math.round(ix), nz: Math.round(iz), p: side === 0 ? z0 : side === 1 ? z1 : side === 2 ? x1 : x0, a0: ix ? z0 : x0, a1: ix ? z1 : x1, y0: 0, y1: hgt, holes: [], solid: true, t: 1 };
      f.p = f.nz > 0 ? z1 : f.nz < 0 ? z0 : f.nx > 0 ? x1 : x0;
      if (!low && hgt > 6.4) for (let k = 0; k < Math.floor(w / 2.4); k++) {
        const uu = f.a0 + 1 + k * 2.4 + outer() * 0.3; if (uu > f.a1 - 0.8) break;
        put('plain', qv(fp(f, uu, hgt - 1.9, 0.01), 0.7, 0.9, f.nx, f.nz), 0x24170e);
        put('wood', fbox(f, uu - 0.5, uu + 0.5, hgt - 1.37, hgt - 1.27, 0, 0.07), 0x6f5236);
      }
      if (outer() < 0.18) { const dm = new THREE.SphereGeometry(Math.min(w, d) * 0.32, 12, 5, 0, Math.PI * 2, 0, Math.PI / 2); dm.translate((x0 + x1) / 2, hgt - 0.3, (z0 + z1) / 2); put('adobe', dm, 0xeee4d0, { noise: 0.05 }); }
      u += w + (outer() < 0.3 ? 1.5 : 0);
    }
  }
  // minarets as landmarks
  for (const [mx, mz] of [[16, 37], [-16, -37]] as const) {
    put('adobe', block(mx - 1.4, 0, mz - 1.4, mx + 1.4, 13, mz + 1.4, 0.3, 0.12), 0xe2c9a2, { noise: 0.06 });
    put('adobe', block(mx - 1.75, 12.6, mz - 1.75, mx + 1.75, 13.4, mz + 1.75, 0.3, 0.1), 0xd8b88a, { noise: 0.06 });
    put('adobe', block(mx - 1.0, 13.4, mz - 1.0, mx + 1.0, 15.6, mz + 1.0, 0.25, 0.1), 0xe2c9a2, { noise: 0.06 });
    for (const [dx, dz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) put('plain', quadV(mx + dx * 1.01, 14.4, mz + dz * 1.01, 0.5, 1.2, dx, dz), 0x24170e);
    const dm = new THREE.SphereGeometry(1.1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2); dm.translate(mx, 15.55, mz); put('adobe', dm, 0xf0e6d2, { noise: 0.04 });
    put('plain', beam(V(mx, 16.5, mz), V(mx, 17.6, mz), 0.04, 5), 0xb89a50);
  }
  far = false;

  // ------------------------------------------------------------ terrain: ground, drifts, dunes, mesas
  const SAND_C = new THREE.Color(0xf2d4ae), FAR_C = new THREE.Color(0xf6d0a0);
  const groundM = (x: number, z: number) => 0.9 + 0.17 * vnoise(x * 0.09, 0.5, z * 0.09) + 0.06 * vnoise(x * 0.4, 2.5, z * 0.4);
  const duneH = (x: number, z: number) => {
    const d = Math.max(Math.abs(x), Math.abs(z)); if (d < 44) return 0;
    return smooth(44, 75, d) * (1.5 + 7 * vnoise(x * 0.022, 3.1, z * 0.022) + 3 * vnoise(x * 0.07, 7.7, z * 0.07)) + smooth(110, 300, d) * 10 * vnoise(x * 0.008, 1, z * 0.008);
  };
  {
    const ax: number[] = [];
    for (let v = -31; v <= 31 + 1e-6; v += low ? 1.55 : 1) ax.push(+v.toFixed(3));
    for (let v = 31, st = 1.6; v < 380; st *= 1.33) { v = Math.min(380, v + st); ax.push(v); ax.unshift(-v); }
    const n = ax.length, pos = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2), col = new Float32Array(n * n * 3);
    const grounders = boxes.filter((b) => b.min[1] < 0.05 && b.max[1] > 0.3 && b.mat !== 'perim');
    const openH = D.houses.filter((h) => h.open);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = ax[i], z = ax[j], k = i * n + j, y = duneH(x, z);
      pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z; uv[k * 2] = x / SAND_TILE; uv[k * 2 + 1] = z / SAND_TILE;
      let m = groundM(x, z);
      const d = Math.max(Math.abs(x), Math.abs(z));
      if (d < 31.5) {
        let md = 9;
        for (const b of grounders) { const dx = Math.max(b.min[0] - x, 0, x - b.max[0]), dz = Math.max(b.min[2] - z, 0, z - b.max[2]); md = Math.min(md, Math.hypot(dx, dz)); }
        md = Math.min(md, 30.5 - Math.abs(x), 30.5 - Math.abs(z));
        m *= 0.74 + 0.26 * smooth(0, 1.4, md);
        if (openH.some((h) => x > h.x0 + h.t && x < h.x1 - h.t && z > h.z0 + h.t && z < h.z1 - h.t)) m *= 0.45;
      }
      const c = SAND_C.clone().lerp(FAR_C, smooth(40, 200, d)).multiplyScalar(m);
      col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
    }
    const idx: number[] = [];
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < n - 1; j++) { const a = i * n + j, b = a + n; idx.push(a, a + 1, b, b, a + 1, b + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(idx); g.computeVertexNormals(); flat.add(sandM, g);
  }
  // sand drifts along wall bases (visual only, low)
  const driftAlong = (f: Facade, a0: number, a1: number, seed: number) => {
    const L = a1 - a0; if (L < 0.8) return;
    const ns = Math.max(2, Math.ceil(L / 0.6)), W = [0, 0.25, 0.6, 1], pos: number[] = [], idx: number[] = [], col: number[] = [];
    for (let i = 0; i <= ns; i++) {
      const u = a0 + (i / ns) * L, taper = smooth(0, 0.7, u - a0) * smooth(0, 0.7, a1 - u);
      const hD = (0.06 + 0.34 * vnoise(u * 0.55 + seed, seed, 0.3) ** 1.5) * taper, Dd = 0.35 + hD * 3.2;
      for (const w of W) {
        const p = fp(f, u, Math.max(0.005, hD * (1 - w) ** 1.7), -0.06 + w * Dd); pos.push(p.x, p.y, p.z);
        const k = groundM(p.x, p.z) * (0.74 + 0.22 * smooth(0, 0.7, w)); col.push(SAND_C.r * k, SAND_C.g * k, SAND_C.b * k);
      }
    }
    for (let i = 0; i < ns; i++) for (let k = 0; k < W.length - 1; k++) { const a = i * W.length + k, b = a + W.length; idx.push(a, b, a + 1, b, b + 1, a + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx); g.computeVertexNormals();
    // ensure normals point up (winding varies with facade orientation)
    const nrm = g.attributes.normal; let up = 0; for (let i = 0; i < nrm.count; i++) up += nrm.getY(i);
    if (up < 0) { const ix = g.index!.array as unknown as number[]; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } g.index!.needsUpdate = true; g.computeVertexNormals(); }
    worldUV(g, SAND_TILE); flat.add(sandM, g);
  };
  let ds = 1;
  for (const f of [...facades.filter((x) => x.y0 === 0), ...lowFacades]) {
    const doors = f.holes.filter((o) => o.y0 <= 0.01).sort((p, q) => p.a - q.a);
    let a = f.a0;
    for (const o of doors) { driftAlong(f, a, o.a, ds++); a = o.b; }
    driftAlong(f, a, f.a1, ds++);
  }
  // distant mesas
  {
    const mr = rng(99), STR = [0xd09060, 0xb8724c, 0xdcaa7c, 0xa86446, 0xc88a5e];
    for (let i = 0; i < 11; i++) {
      const ang = (i / 11) * Math.PI * 2 + mr() * 0.4, dist = 215 + mr() * 80, rad = 30 + mr() * 40, H = 16 + mr() * 26;
      const g = new THREE.CylinderGeometry(rad, rad * 1.25, H, 32, 8), p = g.attributes.position;
      for (let k = 0; k < p.count; k++) {
        const x = p.getX(k), y = p.getY(k), z = p.getZ(k), a = Math.atan2(z, x), rr = Math.hypot(x, z);
        if (rr < 1e-3) continue;
        const t = (y + H / 2) / H, ca = Math.cos(a), sa = Math.sin(a);
        let m = 1 + (vnoise(ca * 2.5 + i * 3, 0.3, sa * 2.5) - 0.5) * 0.5 + (vnoise(ca * 9 + i, t * 2.5, sa * 9) - 0.5) * 0.16;
        if (t > 0.62 && t < 0.99) m -= 0.08; if (t < 0.3) m += (0.3 - t) * 1.3;
        const dy = t > 0.99 ? -H * 0.25 * Math.max(0, vnoise(ca * 3 + i, 5.5, sa * 3) - 0.45) : 0;
        p.setXYZ(k, x * m, y + dy, z * m);
      }
      g.translate(Math.cos(ang) * dist, H / 2 - 3, Math.sin(ang) * dist); g.computeVertexNormals(); worldUV(g, 14);
      const ca = new Float32Array(p.count * 3), c = new THREE.Color();
      for (let k = 0; k < p.count; k++) {
        const x = p.getX(k), y = p.getY(k), z = p.getZ(k), streak = vnoise(Math.atan2(z, x) * 30, y * 0.03, i);
        c.setHex(STR[Math.floor((y + 3) / 5.5) % STR.length]).multiplyScalar(0.78 + 0.3 * streak); c.toArray(ca, k * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(ca, 3)); flat.add(sandM, g);
    }
  }

  // ------------------------------------------------------------ vegetation
  const palmAt: [number, number, number, number, number][] = [];
  for (const p of D.palms) { const t = topAt(p.x, p.z); palmAt.push([p.x, t > 0 ? t - 0.12 : 0, p.z, p.r, p.s]); }
  const pr = rng(321);
  for (let i = 0; i < (low ? 6 : 14); i++) {
    const side = i % 4, u = (pr() - 0.5) * 76, d = 33 + pr() * 9, x = side === 0 ? u : side === 1 ? -u : side === 2 ? d : -d, z = side === 0 ? d : side === 1 ? -d : side === 2 ? u : -u;
    palmAt.push([x, duneH(x, z) - 0.1, z, pr() * 6, 0.85 + pr() * 0.4]);
  }
  const mats = palmAt.map(([x, y, z, r, s]) => new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, r, 0)), V(s, s * (0.9 + ((x * 7.3 + z) % 1 + 1) % 1 * 0.3), s)));
  group.add(instanced(palmTrunk(), barkM, mats));
  group.add(instanced(palmCrown(rng(55)), folM, mats));
  // dry bushes: crossed cards
  const bushAt = D.bushes.map((b) => [b.x, b.z, b.s, b.r] as [number, number, number, number]);
  const br = rng(91);
  for (let i = 0; i < (low ? 20 : 70); i++) {
    const a = br() * Math.PI * 2, d = 32 + br() * 50, x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (Math.max(Math.abs(x), Math.abs(z)) < 31.5) continue;
    bushAt.push([x, z, 0.8 + br() * 1.2, br() * 6]);
  }
  for (const [x, z, s, r] of bushAt) {
    const y = Math.max(Math.abs(x), Math.abs(z)) > 31 ? duneH(x, z) : 0;
    for (let k = 0; k < 3; k++) {
      const g = new THREE.PlaneGeometry(1.5 * s, 1.1 * s); g.translate(0, 0.55 * s - 0.05, 0); g.rotateY(r + (k * Math.PI) / 3); g.translate(x, y, z);
      const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, 0.5 + uv.getX(i) * 0.5);
      paint(g, [0xfff0d0, 0xf0dcb0, 0xe8d8b8][k], { noise: 0.15 }); bat.add(folM, g);
    }
  }

  bat.flush(group, true);
  flat.flush(group, false);
  return { group };
}
