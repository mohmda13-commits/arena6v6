// "Foundry Yard" visuals: corrugated warehouses with mezzanines, control tower, catwalk bridges, shipping
// containers, gantry crane, light masts, painted yard ground and a distant factory skyline.
// Every collision box is drawn at its exact bounds (details stay inside them or above head height).
import * as THREE from 'three';
import type { Box, MapDef } from '../../../shared/maps/types';
import { KitCtx, MapVisual, pbr, material, rng, groundPlane } from './kit';
import { Acc, at, rgb, RGB, V3 } from './industrial-geo';
import * as TX from './industrial-tex';
import { paintOverlay, skyline, outskirts } from './industrial-env';

export const COL = {
  yellow: 0xd9a21c, dark: 0x3b4045, mid: 0x7a8188, light: 0xb7bbbd, orange: 0xcf5a1d, blue: 0x2a5aa6, black: 0x1c1d1f,
  cladW: 0x8098a8, cladE: 0xa9705a, trimW: 0x4f6573, trimE: 0x6e4234, concrete: 0xb6b2a8, tower: 0xd2c9b2, base: 0x77736c,
};
export type Accs = Record<'clad' | 'cont' | 'conc' | 'steel' | 'plate' | 'wood' | 'atlas' | 'fence' | 'lamp' | 'beacon' | 'sky', Acc>;

export function build(def: MapDef, ctx: KitCtx): MapVisual {
  const q = ctx.quality, lo = q === 'low', hi = q === 'high';
  const group = new THREE.Group(); group.name = 'industrial';
  const R = rng(4242);

  // ------------------------------------------------------------ materials (one draw call each)
  const M = {
    clad: material(ctx, pbr(ctx, TX.corrugated(15), { seed: 21, normal: 3 }), { vertexColors: true, roughness: 0.55, metalness: 0.15 }),
    cont: material(ctx, pbr(ctx, TX.containerSide, { seed: 22, normal: 3.5 }), { vertexColors: true, roughness: 0.6, metalness: 0.12 }),
    conc: material(ctx, pbr(ctx, TX.concretePanel(), { seed: 23, normal: 1.6 }), { vertexColors: true, roughness: 0.93 }),
    steel: material(ctx, pbr(ctx, TX.paintedSteel, { seed: 24, size: 256, normal: 1 }), { vertexColors: true, roughness: 0.5, metalness: 0.2 }),
    plate: material(ctx, pbr(ctx, TX.diamondPlate, { seed: 25, size: 256, normal: 3 }), { vertexColors: true, roughness: 0.42, metalness: 0.3 }),
    wood: material(ctx, pbr(ctx, TX.crateFace, { seed: 26, size: 256, normal: 1.5 }), { vertexColors: true, roughness: 0.85 }),
    atlas: material(ctx, pbr(ctx, TX.atlas, { seed: 27, normal: 0.8 }), { vertexColors: true, roughness: 0.55, metalness: 0.05 }),
    fence: material(ctx, pbr(ctx, TX.chainLink, { seed: 28, size: 256, normal: 0.5 }), { vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.3 }),
    lamp: new THREE.MeshBasicMaterial({ vertexColors: true, fog: true }),
    beacon: new THREE.MeshBasicMaterial({ color: 0xff2a1a, fog: false }),
    sky: new THREE.MeshLambertMaterial({ vertexColors: true }),
  };
  const A: Accs = { clad: new Acc(), cont: new Acc(), conc: new Acc(), steel: new Acc(), plate: new Acc(), wood: new Acc(), atlas: new Acc(), fence: new Acc(), lamp: new Acc(), beacon: new Acc(), sky: new Acc() };
  const all = Object.values(A);
  /** run f twice: as authored (west/blue half) and point-mirrored (east/red half) */
  const mirrored = (f: (side: 0 | 1) => void) => { f(0); const m = new THREE.Matrix4().makeRotationY(Math.PI); all.forEach((a) => a.push(m)); f(1); all.forEach((a) => a.pop()); };
  const up = new THREE.Vector3(0, 1, 0);
  const popAll = () => all.forEach((a) => a.pop());
  /** cylinder between two points */
  const rod = (acc: Acc, a: V3, b: V3, r: number, col: RGB | number, seg = 6) => {
    const va = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(va), len = d.length();
    const m = new THREE.Matrix4().compose(va, new THREE.Quaternion().setFromUnitVectors(up, d.normalize()), new THREE.Vector3(1, 1, 1));
    acc.push(m); acc.cyl(0, 0, 0, r, len, { seg, col, caps: false, uv: 0.5 }); acc.pop();
  };
  const bx = (acc: Acc, b: Box, o: Parameters<Acc['box']>[6] = {}) => acc.box(b.min[0], b.min[1], b.min[2], b.max[0], b.max[1], b.max[2], o);
  const vary = (hex: number, amt = 0.08): RGB => { const k = 1 + (R() - 0.5) * 2 * amt; return rgb(hex, k); };

  const barrels: { x: number; z: number; y: number; r: number; h: number; c: number; ry: number }[] = [];

  // ------------------------------------------------------------ stairs bookkeeping (riser direction / open side)
  const stairBoxes = def.boxes.filter((b) => b.mat === 'stairs' || b.mat === 'cstairs');
  const touching = (a: Box, b: Box) => {
    const e = 1e-4;
    const xTouch = Math.abs(a.max[0] - b.min[0]) < e || Math.abs(b.max[0] - a.min[0]) < e, zTouch = Math.abs(a.max[2] - b.min[2]) < e || Math.abs(b.max[2] - a.min[2]) < e;
    const xOv = a.min[0] < b.max[0] - e && b.min[0] < a.max[0] - e, zOv = a.min[2] < b.max[2] - e && b.min[2] < a.max[2] - e;
    return (xTouch && zOv) || (zTouch && xOv);
  };
  const stairInfo = (b: Box) => {
    const nb = stairBoxes.filter((c) => c !== b && c.mat === b.mat && touching(b, c));
    const lower = nb.find((c) => c.max[1] < b.max[1]), higher = nb.find((c) => c.max[1] > b.max[1]);
    const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2;
    let dir: [number, number];
    if (lower) { const lx = (lower.min[0] + lower.max[0]) / 2 - cx, lz = (lower.min[2] + lower.max[2]) / 2 - cz; dir = Math.abs(lx) > Math.abs(lz) ? [Math.sign(lx), 0] : [0, Math.sign(lz)]; }
    else if (higher) { const hx = (higher.min[0] + higher.max[0]) / 2 - cx, hz = (higher.min[2] + higher.max[2]) / 2 - cz; dir = Math.abs(hx) > Math.abs(hz) ? [-Math.sign(hx), 0] : [0, -Math.sign(hz)]; }
    else dir = [0, -1];
    return { dir, lower, higher };
  };

  // ------------------------------------------------------------ collision boxes
  for (const b of def.boxes) {
    const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = x1 - x0, d = z1 - z0, h = y1 - y0;
    const east = cx > 0 || (cx === 0 && cz > 0);
    const onGround = y0 < 0.01;
    switch (b.mat) {
      case 'perimeter': bx(A.conc, b, { uv: 3, col: COL.concrete, ao: 1.4, aoK: 0.55, uo: [0.5, 0] }); break;
      case 'whwall': case 'whdoor': {
        const col = east ? COL.cladE : COL.cladW, trim = east ? COL.trimE : COL.trimW;
        // faces looking into the warehouse get a fake bounce-light boost (the interior only sees sky light)
        const inWh = (x: number, z: number) => Math.abs(x) > 17.15 && Math.abs(x) < 29.65 && Math.abs(z) < 9.85;
        const fIn = ([['X', x1 + 0.02, cz], ['x', x0 - 0.02, cz], ['Z', cx, z1 + 0.02], ['z', cx, z0 - 0.02]] as const).filter(([, x, z]) => inWh(x, z)).map(([f]) => f).join('');
        const fOut = 'XxZz'.split('').filter((f) => !fIn.includes(f)).join('');
        const boost = (c: number, k: number) => rgb(c, k);
        for (const [fs, k] of [[fOut, 1], [fIn, 1.45]] as const) {
          if (!fs) continue;
          if (onGround) {
            const bh = Math.min(0.9, h), e = 0.04;
            A.conc.box(x0 - e, 0, z0 - e, x1 + e, bh, z1 + e, { uv: 3, col: boost(COL.base, k), ao: 0.6, aoK: 0.5, faces: fs });
            if (h > bh) A.clad.box(x0, bh, z0, x1, y1, z1, { uv: 3, col: boost(col, k), faces: fs });
          } else A.clad.box(x0, y0, z0, x1, y1, z1, { uv: 3, col: boost(col, k), faces: fs });
        }
        if (onGround) { const e = 0.04; A.conc.box(x0 - e, 0, z0 - e, x1 + e, Math.min(0.9, h), z1 + e, { uv: 3, col: COL.base, faces: 'Y' }); if (h > 0.9) A.clad.box(x0, 0.9, z0, x1, y1, z1, { uv: 3, col, faces: 'Y' }); }
        else A.clad.box(x0, y0, z0, x1, y1, z1, { uv: 3, col, faces: 'Yy' });
        // corner flashings on vertical edges + cap flashing
        const t = 0.07, ys = onGround ? 0.9 : y0;
        for (const ex of [x0, x1]) for (const ez of [z0, z1]) A.steel.box(ex - t, ys, ez - t, ex + t, y1, ez + t, { col: trim, uv: 1, faces: 'XxZz' });
        if (y1 >= 7.49) A.steel.box(x0 - 0.06, y1 - 0.12, z0 - 0.06, x1 + 0.06, y1 + 0.04, z1 + 0.06, { col: trim, uv: 2 });
        else if (!onGround) A.steel.box(x0 - 0.05, y0 - 0.02, z0 - 0.05, x1 + 0.05, y0 + 0.1, z1 + 0.05, { col: trim, uv: 2, faces: 'XxZzy' });
        if (onGround && y1 < 7.49) A.steel.box(x0 - 0.05, y1 - 0.1, z0 - 0.05, x1 + 0.05, y1 + 0.02, z1 + 0.05, { col: trim, uv: 2, faces: 'XxZzy' });
        if (b.mat === 'whdoor') {
          // raised roller door: slat band + bottom bar on both faces of the header
          for (const [zf, s] of [[z0, -1], [z1, 1]] as const) {
            const zo = zf + s * 0.02;
            A.atlas.box(x0, y0, Math.min(zo, zf), x1, y0 + 0.75, Math.max(zo, zf), { mode: 'atlas', vr: TX.ATLAS.slats, uv: 1.5, col: 0xc9c9c4, faces: s > 0 ? 'Z' : 'z' });
            A.steel.box(x0, y0 - 0.02, Math.min(zf, zf + s * 0.06), x1, y0 + 0.08, Math.max(zf, zf + s * 0.06), { col: COL.dark, uv: 1 });
          }
        }
        break;
      }
      case 'slab': {
        if (Math.abs(cx) < 6) { // tower floor slab: concrete deck, dark steel fascia with yellow lip
          A.conc.box(x0, y1 - 0.02, z0, x1, y1, z1, { uv: 3, col: 0x9a978f, faces: 'Y' });
          A.steel.box(x0 - 0.03, y0, z0 - 0.03, x1 + 0.03, y1 - 0.02, z1 + 0.03, { col: COL.dark, uv: 2, faces: 'XxZzy' });
          A.steel.box(x0 - 0.04, y1 - 0.06, z0 - 0.04, x1 + 0.04, y1, z1 + 0.04, { col: COL.yellow, uv: 2, faces: 'XxZz' });
        } else { // mezzanine: diamond plate, steel edge beams, joists
          A.plate.box(x0, y0, z0, x1, y1, z1, { uv: 0.9, col: 0xc4c7c9, faces: 'Y' });
          A.steel.box(x0, y0, z0, x1, y1, z1, { uv: 2, col: 0x8f979e, faces: 'XxZzy' });
          if (!lo) for (let z = z0 + 0.8; z < z1 - 0.3; z += 1.6) A.steel.box(x0 + 0.05, y0 - 0.1, z - 0.05, x1 - 0.05, y0, z + 0.05, { col: 0x7b838a, faces: 'XxZzy' });
        }
        break;
      }
      case 'railing': {
        A.steel.box(x0 + 0.02, y0, z0, x1 - 0.02, y1 - 0.05, z1, { col: 0x6b7279, uv: 1.5 });
        A.steel.box(x0, y0, z0, x1, y0 + 0.15, z1, { col: COL.yellow, faces: 'XxZz' });
        rod(A.steel, [cx, y1 - 0.03, z0], [cx, y1 - 0.03, z1], 0.045, COL.yellow, 8);
        const n = Math.max(1, Math.round(d / 1.4));
        for (let i = 0; i <= n; i++) { const z = z0 + (d * i) / n; A.steel.box(x0 - 0.02, y0, Math.max(z0, z - 0.04), x1 + 0.02, y1, Math.min(z1, z + 0.04), { col: COL.yellow }); }
        break;
      }
      case 'column': {
        const col = COL.dark, f = 0.045;
        if (w >= d) { A.steel.box(x0, y0, z0, x1, y1, z0 + f, { col }); A.steel.box(x0, y0, z1 - f, x1, y1, z1, { col }); A.steel.box(cx - 0.025, y0, z0 + f, cx + 0.025, y1, z1 - f, { col }); }
        else { A.steel.box(x0, y0, z0, x0 + f, y1, z1, { col }); A.steel.box(x1 - f, y0, z0, x1, y1, z1, { col }); A.steel.box(x0 + f, y0, cz - 0.025, x1 - f, y1, cz + 0.025, { col }); }
        if (onGround) A.steel.box(x0 - 0.06, 0, z0 - 0.06, x1 + 0.06, 0.03, z1 + 0.06, { col: COL.dark });
        if (h > 2.9 && onGround && Math.abs(cx) > 9 && Math.abs(cx) < 13) { // bridge mid support: crosshead under the deck
          A.steel.box(x0 - 0.08, y1 - 0.25, -0.8, x1 + 0.08, y1, 0.8, { col: COL.dark });
          for (const s of [-1, 1]) rod(A.steel, [cx, y1 - 1.1, 0], [cx, y1 - 0.25, s * 0.7], 0.05, COL.dark, 5);
        }
        break;
      }
      case 'stairs': case 'cstairs': {
        const { dir, lower } = stairInfo(b), steel = b.mat === 'stairs';
        if (steel) {
          A.plate.box(x0, y1 - 0.04, z0, x1, y1, z1, { uv: 1, col: 0xaeb2b4, faces: 'Y' });
          A.steel.box(x0, y0, z0, x1, y1 - 0.04, z1, { col: 0x596067, uv: 1.5, faces: 'XxZz', ao: 0.5, aoK: 0.55 });
          A.steel.box(x0, y1 - 0.04, z0, x1, y1, z1, { col: 0x596067, faces: 'XxZz' });
        } else {
          A.conc.box(x0, y0, z0, x1, y1, z1, { uv: 2, col: 0xa8a49b, faces: 'XxZzY', ao: 0.6, aoK: 0.55 });
        }
        // yellow nosing strip on the leading edge
        const nose = 0.07, ny = y1 + 0.003;
        if (dir[0]) { const xe = dir[0] > 0 ? x1 : x0; A.atlas.box(Math.min(xe, xe - dir[0] * nose), y1, z0, Math.max(xe, xe - dir[0] * nose), ny, z1, { mode: 'atlas', vr: TX.ATLAS.hazard, uv: 0.6, faces: 'Y' }); }
        else { const ze = dir[1] > 0 ? z1 : z0; A.atlas.box(x0, y1, Math.min(ze, ze - dir[1] * nose), x1, ny, Math.max(ze, ze - dir[1] * nose), { mode: 'atlas', vr: TX.ATLAS.hazard, uv: 0.6, faces: 'Y' }); }
        // handrail on the open (outer) side
        const lateralX = dir[1] !== 0; // run along z -> lateral axis x
        const side = lateralX ? (Math.abs(x0) > Math.abs(x1) ? x0 + 0.06 : x1 - 0.06) : (Math.abs(z0) > Math.abs(z1) ? z0 + 0.06 : z1 - 0.06);
        const px = lateralX ? side : cx, pz = lateralX ? cz : side, top = y1 + 0.95, rc = steel ? COL.yellow : COL.yellow;
        rod(A.steel, [px, y1, pz], [px, top, pz], 0.025, rc, 5);
        if (lower) {
          const lcx = (lower.min[0] + lower.max[0]) / 2, lcz = (lower.min[2] + lower.max[2]) / 2;
          rod(A.steel, [px, top, pz], [lateralX ? side : lcx, lower.max[1] + 0.95, lateralX ? lcz : side], 0.03, rc, 6);
        }
        break;
      }
      case 'rack': rack(b); break;
      case 'crate': A.wood.box(x0, y0, z0, x1, y1, z1, { mode: 'face', col: vary(0xffffff, 0.07), ao: onGround ? 0.5 : 0, aoK: 0.6 }); break;
      case 'barrels': barrelPallet(b); break;
      case 'pallets': palletStack(b); break;
      case 'tower': {
        A.conc.box(x0, y0, z0, x1, y1, z1, { uv: 3, col: COL.tower, ao: onGround ? 1.0 : 0, aoK: 0.6, faces: onGround ? 'XxZzY' : 'XxZzYy' });
        if (onGround) A.conc.box(x0 - 0.03, 0, z0 - 0.03, x1 + 0.03, 0.45, z1 + 0.03, { uv: 2, col: COL.base, faces: 'XxZzY', ao: 0.3, aoK: 0.6 });
        // fake windows on long ground-floor segments (both faces)
        if (onGround && h > 2.9) {
          const along = w > d ? 'x' : 'z', len = Math.max(w, d);
          if (len > 2.6) {
            const c = along === 'x' ? cx : cz, ww = Math.min(2.4, len - 1.2);
            const outer = along === 'x' ? Math.sign(cz) : Math.sign(cx);
            for (const s of [-outer]) {
              if (along === 'x') {
                const zf = s < 0 ? z0 - 0.01 : z1 + 0.01;
                A.atlas.box(c - ww / 2, 1.25, Math.min(zf, zf - s * 0.005), c + ww / 2, 2.35, Math.max(zf, zf - s * 0.005), { mode: 'atlas', vr: TX.ATLAS.window, uv: 1.2, faces: s > 0 ? 'Z' : 'z' });
                A.steel.box(c - ww / 2 - 0.08, 1.15, Math.min(zf, zf + s * 0.06), c + ww / 2 + 0.08, 1.25, Math.max(zf, zf + s * 0.06), { col: COL.dark });
              } else {
                const xf = s < 0 ? x0 - 0.01 : x1 + 0.01;
                A.atlas.box(Math.min(xf, xf - s * 0.005), 1.25, c - ww / 2, Math.max(xf, xf - s * 0.005), 2.35, c + ww / 2, { mode: 'atlas', vr: TX.ATLAS.window, uv: 1.2, faces: s > 0 ? 'X' : 'x' });
                A.steel.box(Math.min(xf, xf + s * 0.06), 1.15, c - ww / 2 - 0.08, Math.max(xf, xf + s * 0.06), 1.25, c + ww / 2 + 0.08, { col: COL.dark });
              }
            }
          }
        }
        break;
      }
      case 'parapet': {
        A.conc.box(x0, y0, z0, x1, y1 - 0.06, z1, { uv: 3, col: COL.tower, faces: 'XxZz' });
        A.steel.box(x0 - 0.04, y1 - 0.06, z0 - 0.04, x1 + 0.04, y1, z1 + 0.04, { col: 0x8d9398 });
        break;
      }
      case 'cabinet': {
        A.steel.box(x0, y0, z0, x1, y1, z1, { col: 0x2b2e32, uv: 1, ao: 0.4, aoK: 0.6 });
        for (const zf of [z0 - 0.005, z1 + 0.005]) for (let i = 0; i < 4; i++) {
          const xa = x0 + 0.08 + i * (w - 0.16) / 4, xb = xa + (w - 0.16) / 4 - 0.06;
          A.atlas.box(xa, 0.25, Math.min(zf, cz), xb, 1.9, Math.max(zf, cz), { mode: 'atlas', vr: TX.ATLAS.louver, uv: 0.5, col: 0x5a5f66, faces: zf < cz ? 'z' : 'Z' });
          for (let k = 0; k < 3; k++) { const ly = 1.95 - k * 0.07, lc = R() < 0.7 ? 0x48ff6a : 0xffb020; A.lamp.box(xa + 0.05 + k * 0.06, ly, zf < cz ? zf - 0.01 : zf, xa + 0.09 + k * 0.06, ly + 0.03, zf < cz ? zf : zf + 0.01, { col: lc, faces: zf < cz ? 'z' : 'Z' }); }
        }
        break;
      }
      case 'hvac': hvac(b); break;
      case 'deck': {
        A.plate.box(x0, y0, z0, x1, y1, z1, { uv: 1, col: 0xb2b5b7, faces: 'Y' });
        A.steel.box(x0, y0, z0, x1, y1, z1, { col: 0x4b5157, faces: 'XxZzy', uv: 2 });
        for (const zz of [z0, z1 - 0.12]) A.steel.box(x0, y0 - 0.12, zz, x1, y0, zz + 0.12, { col: 0x43494f });
        if (!lo) for (let x = x0 + 1; x < x1 - 0.5; x += 2) A.steel.box(x - 0.05, y0 - 0.12, z0 + 0.12, x + 0.05, y0, z1 - 0.12, { col: 0x43494f, faces: 'XxZzy' });
        break;
      }
      case 'kick': {
        A.steel.box(x0, y0, z0, x1, y1, z1, { col: COL.yellow, uv: 1.5 });
        const n = Math.max(1, Math.round(w / 1.5)), top = y0 + 1.05, zc = cz;
        for (let i = 0; i <= n; i++) { const x = x0 + 0.05 + ((w - 0.1) * i) / n; rod(A.steel, [x, y1, zc], [x, top, zc], 0.025, COL.yellow, 5); }
        rod(A.steel, [x0, top, zc], [x1, top, zc], 0.035, COL.yellow, 8);
        break;
      }
      case 'container': container(b); break;
      case 'barrier': barrier(b); break;
      case 'transformer': transformer(b); break;
      case 'forklift': forklift(b); break;
      case 'forks': break; // drawn with the forklift
      case 'genset': genset(b); break;
      case 'booth': booth(b); break;
      case 'hut': hut(b); break;
      case 'craneleg': craneLeg(b); break;
      case 'mast': mast(b); break;
      default: A.conc.box(x0, y0, z0, x1, y1, z1, { uv: 2, col: COL.concrete, ao: onGround ? 0.8 : 0 });
    }
  }

  // ------------------------------------------------------------ prop builders (all inside their boxes)
  function container(b: Box) {
    const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, alongX = x1 - x0 > z1 - z0;
    const L = alongX ? x1 - x0 : z1 - z0, W = alongX ? z1 - z0 : x1 - x0, H = y1 - y0;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, seed = Math.abs(Math.round(cx * 7 + cz * 13 + y0 * 5));
    const flip = seed % 2 ? Math.PI : 0;
    const m = at(cx, y0, cz, (alongX ? 0 : Math.PI / 2) + flip);
    all.forEach((a) => a.push(m));
    const base = b.color ?? 0x777777, k = 0.92 + ((seed * 37) % 17) / 100, col = rgb(base, k), frame = rgb(base, k * 0.72);
    const ao = y0 < 0.01 ? 0.7 : 0.35, aoK = y0 < 0.01 ? 0.45 : 0.7;
    const l = L / 2, wz = W / 2, e = 0.03;
    // corrugated walls + roof
    A.cont.box(-l + 0.12, 0.14, -wz + e, l - 0.12, H - 0.12, wz - e, { uv: 2.6, col, faces: 'Zz', ao, aoK });
    A.cont.box(-l + 0.1, H - 0.12, -wz + 0.08, l - 0.1, H - 0.03, wz - 0.08, { uv: 2.6, col, faces: 'Y' });
    A.cont.box(-l + 0.06, 0.14, -wz + 0.12, -l + 0.1, H - 0.12, wz - 0.12, { uv: 2.6, col, faces: 'x', ao, aoK }); // blind end
    // door end (+x): two leaves, locking bars, cams
    A.cont.box(l - 0.1, 0.14, -wz + 0.12, l - 0.05, H - 0.12, wz - 0.12, { uv: 2.6, col: rgb(base, k * 0.95), faces: 'X', ao, aoK });
    A.steel.box(l - 0.05, 0.14, -0.015, l - 0.03, H - 0.12, 0.015, { col: frame });
    if (!lo) for (const z of [-wz * 0.72, -wz * 0.28, wz * 0.28, wz * 0.72]) {
      rod(A.steel, [l - 0.015, 0.18, z], [l - 0.015, H - 0.16, z], 0.022, rgb(base, k * 0.6), 5);
      A.steel.box(l - 0.04, 1.05, z - 0.02, l - 0.0, 1.12, z + 0.16, { col: 0x2c2c2c });
      for (const yy of [0.2, H - 0.22]) A.steel.box(l - 0.05, yy - 0.05, z - 0.05, l - 0.005, yy + 0.05, z + 0.05, { col: 0x303030 });
    }
    A.atlas.box(l - 0.035, 1.7, wz * 0.35, l - 0.03, 1.95, wz * 0.35 + 0.42, { mode: 'atlas', vr: TX.ATLAS.signs, ur: seed % 3 ? TX.SIGN.code1 : TX.SIGN.code2, faces: 'X' });
    // frame: posts, rails, castings
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) A.steel.box(sx > 0 ? l - 0.14 : -l, 0, sz > 0 ? wz - 0.14 : -wz, sx > 0 ? l : -l + 0.14, H, sz > 0 ? wz : -wz + 0.14, { col: frame, ao: ao * 0.6, aoK });
    for (const sz of [-1, 1]) {
      A.steel.box(-l + 0.14, 0, sz > 0 ? wz - 0.08 : -wz, l - 0.14, 0.16, sz > 0 ? wz : -wz + 0.08, { col: frame, aoK, ao: 0.16 });
      A.steel.box(-l + 0.14, H - 0.12, sz > 0 ? wz - 0.08 : -wz, l - 0.14, H, sz > 0 ? wz : -wz + 0.08, { col: frame });
    }
    for (const sx of [-1, 1]) { const xa = sx > 0 ? l - 0.12 : -l, xb = sx > 0 ? l : -l + 0.12; A.steel.box(xa, 0, -wz + 0.14, xb, 0.18, wz - 0.14, { col: frame }); A.steel.box(xa, H - 0.2, -wz + 0.14, xb, H, wz - 0.14, { col: frame }); }
    if (!lo) for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const yy of [0, H - 0.12]) {
      const xa = sx > 0 ? l - 0.17 : -l, za = sz > 0 ? wz - 0.15 : -wz; A.steel.box(xa, yy, za, xa + 0.17, yy + 0.12, za + 0.15, { col: 0x26282a });
    }
    // side marking: code placard near the top
    A.atlas.box(-l + 0.5, H - 0.75, wz - e - 0.005, -l + 1.6, H - 0.35, wz - e, { mode: 'atlas', vr: TX.ATLAS.signs, ur: seed % 2 ? TX.SIGN.code1 : TX.SIGN.code2, faces: 'Z' });
    all.forEach((a) => a.pop());
  }

  function barrier(b: Box) {
    const [x0, , z0] = b.min, [x1, y1, z1] = b.max, alongX = x1 - x0 > z1 - z0;
    const L = alongX ? x1 - x0 : z1 - z0, Wd = alongX ? z1 - z0 : x1 - x0, H = y1, hw = Wd / 2;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const m = at(cx, 0, cz, alongX ? Math.PI / 2 : 0);
    all.forEach((a) => a.push(m));
    const prof: [number, number][] = [[-hw, 0], [hw, 0], [hw, 0.08], [hw * 0.6, 0.3], [hw * 0.33, H], [-hw * 0.33, H], [-hw * 0.6, 0.3], [-hw, 0.08]];
    A.conc.extrude(prof, -L / 2, L / 2, { col: 0xc9c5bb, uv: 2, ao: 0.35, aoK: 0.55 });
    // hazard band on both sloped faces
    for (const s of [-1, 1]) {
      const ya = 0.5, yb = 0.85, xa = hw * 0.6 - (ya - 0.3) / (H - 0.3) * hw * 0.27 + 0.006, xb = hw * 0.6 - (yb - 0.3) / (H - 0.3) * hw * 0.27 + 0.006;
      const nx = (H - 0.3), ny = hw * 0.27, nl = Math.hypot(nx, ny);
      const z0l = -L / 2 + 0.1, z1l = L / 2 - 0.1, vr = TX.ATLAS.hazard, u0 = 0, u1 = (z1l - z0l) / 0.6;
      if (s > 0) A.atlas.quad([xa, ya, z1l], [xa, ya, z0l], [xb, yb, z0l], [xb, yb, z1l], [nx / nl, ny / nl, 0], [[u0, vr[0]], [u1, vr[0]], [u1, vr[1]], [u0, vr[1]]], [[1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1]]);
      else A.atlas.quad([-xa, ya, z0l], [-xa, ya, z1l], [-xb, yb, z1l], [-xb, yb, z0l], [-nx / nl, ny / nl, 0], [[u0, vr[0]], [u1, vr[0]], [u1, vr[1]], [u0, vr[1]]], [[1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1]]);
    }
    // forklift slots
    A.steel.box(-hw - 0.002, 0.02, -L * 0.3, hw + 0.002, 0.07, -L * 0.18, { col: 0x222222, faces: 'Xx' });
    A.steel.box(-hw - 0.002, 0.02, L * 0.18, hw + 0.002, 0.07, L * 0.3, { col: 0x222222, faces: 'Xx' });
    all.forEach((a) => a.pop());
  }

  function rack(b: Box) {
    const [x0, , z0] = b.min, [x1, y1, z1] = b.max, alongZ = z1 - z0 >= x1 - x0;
    const L = alongZ ? z1 - z0 : x1 - x0, D = alongZ ? x1 - x0 : z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const m = at(cx, 0, cz, alongZ ? Math.PI / 2 : 0);
    all.forEach((a) => a.push(m));
    const l = L / 2, d = D / 2, bays = Math.max(1, Math.round(L / 2.4)), levels = y1 > 3 ? [0, 1.08, 2.16] : [0, 1.2];
    for (let i = 0; i <= bays; i++) { const x = -l + (L * i) / bays; for (const s of [-1, 1]) A.steel.box(Math.max(-l, x - 0.05), 0, s > 0 ? d - 0.08 : -d, Math.min(l, x + 0.05), y1, s > 0 ? d : -d + 0.08, { col: COL.orange, uv: 1 }); }
    for (const ly of [...levels.slice(1), y1 - 0.1]) for (const s of [-1, 1]) A.steel.box(-l, ly - 0.12, s > 0 ? d - 0.06 : -d, l, ly, s > 0 ? d : -d + 0.06, { col: COL.blue, uv: 1 });
    for (let li = 0; li < levels.length; li++) {
      const ly = levels[li], top = li + 1 < levels.length ? levels[li + 1] - 0.14 : y1 - 0.14;
      for (let i = 0; i < bays; i++) {
        const xa = -l + (L * i) / bays + 0.08, xb = -l + (L * (i + 1)) / bays - 0.08;
        A.conc.box(xa, ly, -d + 0.04, xb, ly + 0.13, d - 0.04, { col: 0x8d6f4c, uv: 1, faces: 'XxZzY' });
        const hh = (top - ly - 0.13) * (0.75 + R() * 0.25);
        const wrap = R() < 0.4;
        A.atlas.box(xa + 0.04, ly + 0.13, -d + 0.06, xb - 0.04, ly + 0.13 + hh, d - 0.06, { mode: 'atlas', vr: TX.ATLAS.cardboard, uv: 1.2, col: wrap ? 0xdfe3e6 : 0xffffff, faces: 'XxZzY' });
      }
    }
    all.forEach((a) => a.pop());
  }

  function barrelPallet(b: Box) {
    const [x0, , z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    A.conc.box(x0 + 0.02, 0, z0 + 0.02, x1 - 0.02, 0.12, z1 - 0.02, { col: 0x8d6f4c, uv: 1, ao: 0.12, aoK: 0.5 });
    const r = Math.min(x1 - x0, z1 - z0) / 4 - 0.02, palette = [0x2d5aa0, 0xa83226, 0xd3a521, 0x3c6b3e, 0x3a3d40];
    const pc = palette[Math.floor(R() * palette.length)];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) barrels.push({ x: cx + sx * (r + 0.02), z: cz + sz * (r + 0.02), y: 0.12, r, h: y1 - 0.12, c: R() < 0.8 ? pc : palette[Math.floor(R() * palette.length)], ry: R() * 6 });
  }

  function palletStack(b: Box) {
    const [x0, , z0] = b.min, [x1, y1, z1] = b.max, n = Math.round(y1 / 0.144);
    for (let i = 0; i < n; i++) {
      const y = i * 0.144, j = (R() - 0.5) * 0.05, c = rgb(0x9a7a50, 0.85 + R() * 0.25);
      A.conc.box(x0 + j, y + 0.11, z0, x1 + j, y + 0.144, z1, { col: c, uv: 1, faces: 'XxZzY' });
      for (const t of [0, 0.5, 1]) { const zz = z0 + 0.05 + t * (z1 - z0 - 0.2); A.conc.box(x0 + j + 0.02, y, zz, x1 + j - 0.02, y + 0.11, zz + 0.1, { col: rgb(0x7d6040, 0.9), uv: 1, faces: 'XxZz', ao: i === 0 ? 0.11 : 0, aoK: 0.5 }); }
    }
  }

  function hvac(b: Box) {
    const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, cz = (z0 + z1) / 2;
    A.steel.box(x0, y0, z0, x1, y1, z1, { col: 0xa7acaf, uv: 1.5, ao: 0.3, aoK: 0.6 });
    for (const [zf, f] of [[z0 - 0.004, 'z'], [z1 + 0.004, 'Z']] as const) A.atlas.box(x0 + 0.12, y0 + 0.3, Math.min(zf, cz), x1 - 0.12, y1 - 0.25, Math.max(zf, cz), { mode: 'atlas', vr: TX.ATLAS.louver, uv: 0.6, col: 0x9aa0a4, faces: f });
    for (const fx of [-0.45, 0.45]) { const x = (x0 + x1) / 2 + fx; A.steel.cyl(x, y1, cz, 0.36, 0.08, { seg: 14, col: 0x45494d }); A.steel.cyl(x, y1 + 0.08, cz, 0.08, 0.04, { seg: 8, col: 0x222222 }); }
  }

  /** push a local frame at the box's bottom centre whose +z faces the map centre; returns half extents */
  function localFrame(b: Box) {
    const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2;
    const ry = Math.abs(cx) > Math.abs(cz) ? (cx < 0 ? Math.PI / 2 : -Math.PI / 2) : cz < 0 ? 0 : Math.PI;
    all.forEach((a) => a.push(at(cx, b.min[1], cz, ry)));
    const swap = Math.abs(Math.sin(ry)) > 0.5;
    return { hx: (swap ? b.max[2] - b.min[2] : b.max[0] - b.min[0]) / 2, hz: (swap ? b.max[0] - b.min[0] : b.max[2] - b.min[2]) / 2, h: b.max[1] - b.min[1] };
  }

  function transformer(b: Box) {
    const { hx, hz, h } = localFrame(b), tank = 0x667569;
    A.conc.box(-hx, 0, -hz, hx, 0.18, hz, { col: 0x9b978e, uv: 1, ao: 0.18, aoK: 0.5 });
    A.steel.box(-hx + 0.12, 0.18, -hz + 0.28, hx - 0.12, h - 0.35, hz - 0.28, { col: tank, ao: 0.6, aoK: 0.6 });
    A.steel.box(-hx + 0.08, h - 0.35, -hz + 0.24, hx - 0.08, h - 0.28, hz - 0.24, { col: rgb(tank, 0.8) });
    for (const s of [-1, 1]) for (let i = 0; i < 6; i++) {
      const x = -hx + 0.25 + (i * (2 * hx - 0.5)) / 5, za = s > 0 ? hz - 0.28 : -hz, zb = s > 0 ? hz : -hz + 0.28;
      A.steel.box(x - 0.025, 0.35, za, x + 0.025, h - 0.55, zb, { col: rgb(tank, 0.9) });
    }
    for (let i = 0; i < 3; i++) A.steel.cyl((i - 1) * 0.45, h - 0.28, -0.15, 0.07, 0.28, { seg: 8, col: 0x7a4a33 });
    A.steel.cyl(-hx * 0.6, h - 0.15, 0.25, 0.13, hx * 1.2, { axis: 'x', seg: 10, col: rgb(tank, 0.85) });
    A.atlas.box(-0.2, 0.9, hz - 0.28 + 0.001, 0.2, 1.3, hz - 0.28 + 0.004, { mode: 'atlas', vr: TX.ATLAS.signs, ur: TX.SIGN.danger, faces: 'Z' });
    popAll();
  }

  function forklift(b: Box) {
    const f = def.boxes.find((o) => o.mat === 'forks' && Math.abs((o.min[0] + o.max[0]) / 2 - (b.min[0] + b.max[0]) / 2) < 1 && Math.abs((o.min[2] + o.max[2]) / 2 - (b.min[2] + b.max[2]) / 2) < 3);
    const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2;
    const fdz = f ? (f.min[2] + f.max[2]) / 2 - cz : 1, fdx = f ? (f.min[0] + f.max[0]) / 2 - cx : 0;
    const alongZ = Math.abs(fdz) > Math.abs(fdx);
    const ry = alongZ ? (fdz > 0 ? 0 : Math.PI) : fdx > 0 ? Math.PI / 2 : -Math.PI / 2;
    const L = alongZ ? b.max[2] - b.min[2] : b.max[0] - b.min[0], W = alongZ ? b.max[0] - b.min[0] : b.max[2] - b.min[2];
    const l = L / 2, hw = W / 2, H = b.max[1];
    all.forEach((a) => a.push(at(cx, 0, cz, ry)));
    const Y = COL.yellow;
    A.steel.box(-hw + 0.05, 0.25, -l + 0.4, hw - 0.05, 1.05, l - 0.25, { col: Y, uv: 1 });
    A.steel.box(-hw + 0.05, 0.2, -l, hw - 0.05, 1.25, -l + 0.42, { col: 0x34373a, uv: 1, ao: 0.4, aoK: 0.6 });
    A.atlas.box(-hw + 0.1, 0.35, -l - 0.004, hw - 0.1, 0.55, -l, { mode: 'atlas', vr: TX.ATLAS.hazard, uv: 0.5, faces: 'z' });
    for (const [z, r] of [[l - 0.55, 0.32], [-l + 0.45, 0.27]] as const) for (const s of [-1, 1]) A.steel.cyl(s * (hw - 0.13) - 0.125, r, z, r, 0.25, { axis: 'x', seg: 12, col: 0x1b1b1c });
    for (const [px, pz] of [[-1, -0.65], [1, -0.65], [-1, l - 0.4], [1, l - 0.4]] as const) A.steel.box(px * (hw - 0.1) - 0.03, 1.05, pz - 0.03, px * (hw - 0.1) + 0.03, H - 0.06, pz + 0.03, { col: 0x2b2d30 });
    A.steel.box(-hw + 0.06, H - 0.08, -0.72, hw - 0.06, H - 0.02, l - 0.33, { col: 0x2b2d30 });
    A.steel.box(-0.3, 1.05, -0.55, 0.3, 1.3, -0.1, { col: 0x202224 }); A.steel.box(-0.3, 1.3, -0.62, 0.3, 1.8, -0.52, { col: 0x202224 });
    A.steel.box(-0.04, 1.05, 0.25, 0.04, 1.5, 0.33, { col: 0x202224 }); A.steel.cyl(0, 1.5, 0.25, 0.16, 0.03, { axis: 'z', seg: 10, col: 0x202224 });
    for (const s of [-1, 1]) A.steel.box(s * 0.36 - 0.05, 0.08, l - 0.18, s * 0.36 + 0.05, H - 0.02, l - 0.05, { col: 0x2f3236 });
    A.steel.box(-0.45, 0.12, l - 0.05, 0.45, 0.8, l, { col: 0x2f3236 });
    if (f) {
      for (const s of [-1, 1]) A.steel.box(s * 0.25 - 0.05, 0.0, l, s * 0.25 + 0.05, 0.06, l + 1.15, { col: 0x2a2a2a });
      A.conc.box(-0.5, 0.06, l + 0.05, 0.5, 0.17, l + 1.15, { col: 0x8d6f4c, uv: 1 });
    }
    all.forEach((a) => a.pop());
  }

  function genset(b: Box) {
    const { hx, hz, h } = localFrame(b), c = 0x5a7160;
    A.steel.box(-hx, 0, -hz, hx, 0.18, hz, { col: 0x2c2e30, ao: 0.18, aoK: 0.5 });
    A.steel.box(-hx + 0.03, 0.18, -hz + 0.03, hx - 0.03, h - 0.06, hz - 0.03, { col: c, uv: 1.5, ao: 0.5, aoK: 0.7 });
    A.steel.box(-hx, h - 0.06, -hz, hx, h, hz, { col: rgb(c, 0.8) });
    const long = hx > hz;
    for (const s of [-1, 1]) for (const t of [-0.5, 0.5]) {
      if (long) A.atlas.box(t * hx - hx * 0.4, 0.5, s > 0 ? hz - 0.03 : -hz + 0.025, t * hx + hx * 0.4, 1.5, s > 0 ? hz - 0.025 : -hz + 0.03, { mode: 'atlas', vr: TX.ATLAS.louver, uv: 0.6, col: rgb(c, 1.25), faces: s > 0 ? 'Z' : 'z' });
      else A.atlas.box(s > 0 ? hx - 0.03 : -hx + 0.025, 0.5, t * hz - hz * 0.4, s > 0 ? hx - 0.025 : -hx + 0.03, 1.5, t * hz + hz * 0.4, { mode: 'atlas', vr: TX.ATLAS.louver, uv: 0.6, col: rgb(c, 1.25), faces: s > 0 ? 'X' : 'x' });
    }
    A.steel.cyl(hx * 0.4, h, -hz * 0.6, 0.09, 0.75, { seg: 8, col: 0x2a2a2a });
    A.atlas.box(-0.2, 1.55, hz - 0.03, 0.2, 1.8, hz - 0.025, { mode: 'atlas', vr: TX.ATLAS.signs, ur: TX.SIGN.danger, faces: 'Z' });
    popAll();
  }

  function booth(b: Box) {
    const { hx, hz, h } = localFrame(b), c = 0xd8d4c8;
    A.steel.box(-hx, 0, -hz, hx, h, hz, { col: c, uv: 1.5, ao: 0.6, aoK: 0.6, faces: 'XxZz' });
    A.steel.box(-hx - 0.12, h - 0.02, -hz - 0.12, hx + 0.12, h + 0.12, hz + 0.12, { col: 0x4a4f54 });
    for (const s of [-1, 1]) A.atlas.box(s > 0 ? hx : -hx - 0.005, 1.1, -hz + 0.25, s > 0 ? hx + 0.005 : -hx, 1.85, hz - 0.25, { mode: 'atlas', vr: TX.ATLAS.window, uv: 1, faces: s > 0 ? 'X' : 'x' });
    A.atlas.box(-hx + 0.2, 1.1, hz, hx - 0.2, 1.85, hz + 0.005, { mode: 'atlas', vr: TX.ATLAS.window, uv: 1, faces: 'Z' });
    A.steel.box(-hx + 0.1, 0.2, hz, hx - 0.1, 0.9, hz + 0.03, { col: COL.yellow, faces: 'ZXx' });
    A.lamp.box(-0.1, h - 0.25, hz, 0.1, h - 0.15, hz + 0.06, { col: 0xfff0c8 });
    popAll();
  }

  function hut(b: Box) {
    const { hx, hz, h } = localFrame(b), c = 0xcbc6b6;
    A.steel.box(-hx, 0, -hz, hx, 0.25, hz, { col: 0x2f3235, ao: 0.25, aoK: 0.5 });
    A.clad.box(-hx, 0.25, -hz, hx, h - 0.15, hz, { col: c, uv: 2.5, faces: 'XxZz' });
    A.steel.box(-hx - 0.05, h - 0.15, -hz - 0.05, hx + 0.05, h, hz + 0.05, { col: 0x52575c });
    for (const ex of [-hx, hx]) for (const ez of [-hz, hz]) A.steel.box(ex - 0.06, 0.25, ez - 0.06, ex + 0.06, h - 0.15, ez + 0.06, { col: 0x52575c, faces: 'XxZz' });
    for (const wx of [-hx + 0.6, 0.3]) A.atlas.box(wx, 1.1, hz, wx + 1.4, 2.1, hz + 0.005, { mode: 'atlas', vr: TX.ATLAS.window, uv: 1.4, faces: 'Z' });
    const dx = hx > 0 ? hx - 1.3 : 0;
    A.steel.box(dx, 0.25, hz, dx + 0.9, 2.3, hz + 0.03, { col: 0x3c5a78, faces: 'ZXx' });
    A.steel.box(-hx + 0.4, h, -hz + 0.4, -hx + 1.4, h + 0.6, -hz + 1.3, { col: 0xb9bcbc, ao: 0.2, aoK: 0.7 });
    A.atlas.box(-hx + 0.45, h + 0.1, -hz + 1.3, -hx + 1.35, h + 0.5, -hz + 1.305, { mode: 'atlas', vr: TX.ATLAS.louver, uv: 0.5, faces: 'Z' });
    A.atlas.box(-hx + 0.3, 2.3, hz, -hx + 0.3 + 1.6, 2.62, hz + 0.006, { mode: 'atlas', vr: TX.ATLAS.signs, ur: TX.SIGN.control, faces: 'Z' });
    popAll();
  }

  function craneLeg(b: Box) {
    const [x0, , z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    A.steel.box(x0, 0, z0, x1, 0.7, z1, { col: 0x2f3236, ao: 0.4, aoK: 0.5 });
    for (const s of [-1, 1]) A.steel.cyl(cx, 0.26, cz + s * 0.3, 0.26, 0.9, { axis: 'x', seg: 10, col: 0x1e1f20 });
    A.steel.box(x0 + 0.08, 0.7, z0 + 0.08, x1 - 0.08, y1, z1 - 0.08, { col: COL.yellow, uv: 2 });
    for (let y = 1.6; y < y1 - 0.5; y += 1.6) A.steel.box(x0, y, z0, x1, y + 0.1, z1, { col: rgb(COL.yellow, 0.85) });
    A.atlas.box(x0 - 0.002, 0.75, z0 + 0.1, x1 + 0.002, 1.35, z1 - 0.1, { mode: 'atlas', vr: TX.ATLAS.hazard, uv: 0.8, faces: 'Xx' });
    A.atlas.box(x0 + 0.1, 0.75, z0 - 0.002, x1 - 0.1, 1.35, z1 + 0.002, { mode: 'atlas', vr: TX.ATLAS.hazard, uv: 0.8, faces: 'Zz' });
  }

  function mast(b: Box) {
    const [x0, , z0] = b.min, [x1, y1, z1] = b.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    A.conc.box(x0, 0, z0, x1, 0.8, z1, { col: 0xa9a59b, uv: 1, ao: 0.5, aoK: 0.55 });
    A.steel.cyl(cx, 0.8, cz, 0.17, y1 - 1.3, { seg: 10, r1: 0.1, col: 0x80868c });
    const toC = Math.atan2(cx, cz);
    all.forEach((a) => a.push(at(cx, y1 - 0.5, cz, toC)));
    A.steel.box(-1.3, -0.05, -0.05, 1.3, 0.05, 0.05, { col: 0x5c6167 });
    for (const lx of [-1.0, 0, 1.0]) {
      A.steel.box(lx - 0.3, -0.25, -0.18, lx + 0.3, 0.25, 0.1, { col: 0x3a3e42 });
      A.lamp.box(lx - 0.26, -0.21, -0.185, lx + 0.26, 0.21, -0.18, { col: 0xfff2d0, faces: 'z' });
    }
    all.forEach((a) => a.pop());
    A.beacon.cyl(cx, y1 - 0.05, cz, 0.08, 0.12, { seg: 6 });
  }

  // ------------------------------------------------------------ authored details (west half, mirrored to east)
  mirrored((side) => {
    const clad = side ? COL.cladE : COL.cladW, trim = side ? COL.trimE : COL.trimW;
    // warehouse roof: gable along z, skylight gaps, gutters, gable infill
    const ex0 = -30.35, ex1 = -16.45, ridgeX = (ex0 + ex1) / 2, eave = 7.5, ridge = 8.75, zr0 = -10.5, zr1 = 10.5;
    const slope = (xa: number, xb: number) => {
      const a = new THREE.Vector3(xa, eave, 0), bb = new THREE.Vector3(xb, ridge, 0), dvec = bb.clone().sub(a), len = dvec.length(); dvec.normalize();
      const n = new THREE.Vector3(-dvec.y * Math.sign(dvec.x), Math.abs(dvec.x), 0).normalize(), xax = new THREE.Vector3().crossVectors(n, dvec);
      const m = new THREE.Matrix4().makeBasis(xax, n, dvec).setPosition(a.clone().add(bb).multiplyScalar(0.5));
      A.clad.push(m); A.steel.push(m);
      const gaps = lo ? [[zr0, zr1]] : [[zr0, -5.4], [-3.8, 3.8], [5.4, zr1]];
      for (const [za, zb] of gaps) A.clad.box(Math.min(za * xax.z, zb * xax.z), -0.05, -len / 2, Math.max(za * xax.z, zb * xax.z), 0.05, len / 2, { uv: 3, col: rgb(clad, 0.8), faces: 'Yy' });
      if (!lo) for (const z of [-5.4, -3.8, 3.8, 5.4]) A.steel.box(z * xax.z - 0.05, -0.08, -len / 2, z * xax.z + 0.05, 0.1, len / 2, { col: 0x9da3a8 });
      if (!lo) A.lamp.push(m);
      if (!lo) for (const [za, zb] of [[-5.4, -3.8], [3.8, 5.4]]) A.lamp.box(Math.min(za * xax.z, zb * xax.z), -0.02, -len / 2 + 0.3, Math.max(za * xax.z, zb * xax.z), 0.02, len / 2 - 0.2, { col: 0x8f9a9e, faces: 'Yy' });
      if (!lo) A.lamp.pop();
      A.clad.pop(); A.steel.pop();
    };
    slope(ex0, ridgeX); slope(ex1, ridgeX);
    for (const zf of [-10.2, -9.8, 9.8, 10.2]) {
      const n: V3 = [0, 0, Math.abs(zf) > 10 ? Math.sign(zf) : -Math.sign(zf)], c = rgb(clad, 0.95);
      const L: V3 = [ex0 + 0.35, eave, zf], Rr: V3 = [ex1 - 0.35, eave, zf], T: V3 = [ridgeX, ridge - 0.05, zf];
      const uv = (p: V3): [number, number] => [p[0] / 3 * n[2], p[1] / 3];
      if (n[2] > 0) A.clad.quad(L, Rr, T, T, n, [uv(L), uv(Rr), uv(T), uv(T)], [c, c, c, c]);
      else A.clad.quad(Rr, L, T, T, n, [uv(Rr), uv(L), uv(T), uv(T)], [c, c, c, c]);
    }
    A.steel.box(ex1 - 0.15, eave - 0.25, zr0, ex1 + 0.1, eave, zr1, { col: trim });
    A.steel.box(ex0 - 0.1, eave - 0.25, zr0, ex0 + 0.15, eave, zr1, { col: trim });
    for (const z of [-10.35, 10.35]) rod(A.steel, [ex1 - 0.05, eave - 0.2, z], [ex1 - 0.05, 0.05, z], 0.06, trim, 6);
    // trusses + hanging lamps inside
    if (!lo) for (const z of [-8, -4, 0, 4, 8]) {
      A.steel.box(-29.6, 6.7, z - 0.06, -17.2, 6.85, z + 0.06, { col: 0x4d5359 });
      rod(A.steel, [-29.6, 7.35, z], [ridgeX, ridge - 0.15, z], 0.06, 0x4d5359, 4); rod(A.steel, [ridgeX, ridge - 0.15, z], [-17.2, 7.35, z], 0.06, 0x4d5359, 4);
      for (let i = 1; i < 6; i++) { const xa = -29.6 + i * 2.07, ya = 7.35 + (ridge - 0.15 - 7.35) * (1 - Math.abs(xa - ridgeX) / (ridgeX + 29.6)); rod(A.steel, [xa, 6.85, z], [xa, ya, z], 0.035, 0x4d5359, 4); if (i < 5) rod(A.steel, [xa, 6.85, z], [xa + 2.07, 7.35 + (ridge - 0.15 - 7.35) * (1 - Math.abs(xa + 2.07 - ridgeX) / (ridgeX + 29.6)), z], 0.03, 0x4d5359, 4); }
      for (const lx of [-26.5, -20.5]) {
        rod(A.steel, [lx, 6.7, z + 0.9], [lx, 6.35, z + 0.9], 0.012, 0x222222, 3);
        A.steel.cyl(lx, 6.12, z + 0.9, 0.34, 0.24, { seg: 12, r1: 0.08, col: 0x3a3f44, caps: false });
        A.lamp.box(lx - 0.2, 6.1, z + 0.7, lx + 0.2, 6.12, z + 1.1, { col: 0xfff0c8, faces: 'y' });
      }
    }
    // door frames with hazard-striped jambs on the roller doors (south & north walls)
    for (const zf of [-10.2, 9.8]) for (const zFace of [zf, zf + 0.4]) {
      const s = zFace === zf ? -1 : 1, za = Math.min(zFace, zFace + s * 0.05), zb = Math.max(zFace, zFace + s * 0.05);
      for (const xj of [-27.5, -24]) {
        const xa = xj < -25 ? xj - 0.22 : xj, xb = xj < -25 ? xj : xj + 0.22;
        A.steel.box(xa, 0.9, za, xb, 3.6, zb, { col: 0x2f3337 });
        A.atlas.box(xa, 0.05, za, xb, 1.6, zb, { mode: 'atlas', vr: TX.ATLAS.hazard, uv: 0.5, faces: s > 0 ? 'Z' : 'z' });
      }
      A.steel.box(-27.72, 4.35, za, -23.78, 4.55, zb, { col: 0x2f3337 });
      // sign + wall lamp above the door
      A.atlas.box(-26.35, 5.0, za - s * 0.01, -25.15, 6.2, zb, { mode: 'atlas', vr: TX.ATLAS.signs, ur: side ? TX.SIGN.whB : TX.SIGN.whA, faces: s > 0 ? 'Z' : 'z' });
      A.steel.box(-24.1, 4.75, Math.min(zFace, zFace + s * 0.45), -23.7, 4.95, Math.max(zFace, zFace + s * 0.45), { col: 0x2f3337 });
      A.lamp.box(-24.05, 4.72, Math.min(zFace + s * 0.1, zFace + s * 0.4), -23.75, 4.75, Math.max(zFace + s * 0.1, zFace + s * 0.4), { col: 0xfff0c8, faces: 'y' });
    }
    // inner wall (yard side): door frames, window frames, bridge portal, big letter, lamps
    const xo = -16.8;
    for (const [za, zb, hh] of [[-6.6, -4.6, 2.6], [4.6, 6.6, 2.6]] as const) {
      for (const xf of [xo, -17.2]) { const s = xf === xo ? 1 : -1, xa = Math.min(xf, xf + s * 0.05), xb = Math.max(xf, xf + s * 0.05);
        A.steel.box(xa, 0.9, za - 0.15, xb, hh + 0.15, za, { col: 0x2f3337 }); A.steel.box(xa, 0.9, zb, xb, hh + 0.15, zb + 0.15, { col: 0x2f3337 }); A.steel.box(xa, hh, za - 0.15, xb, hh + 0.15, zb + 0.15, { col: 0x2f3337 });
        A.atlas.box(xa, 0.05, za - 0.15, xb, 0.9, za, { mode: 'atlas', vr: TX.ATLAS.hazard, uv: 0.5, faces: s > 0 ? 'X' : 'x' }); A.atlas.box(xa, 0.05, zb, xb, 0.9, zb + 0.15, { mode: 'atlas', vr: TX.ATLAS.hazard, uv: 0.5, faces: s > 0 ? 'X' : 'x' }); }
      A.steel.box(xo, hh + 0.35, (za + zb) / 2 - 0.15, xo + 0.4, hh + 0.5, (za + zb) / 2 + 0.15, { col: 0x2f3337 });
      A.lamp.box(xo + 0.05, hh + 0.33, (za + zb) / 2 - 0.12, xo + 0.38, hh + 0.35, (za + zb) / 2 + 0.12, { col: 0xfff0c8, faces: 'y' });
    }
    for (const [za, zb] of [[-8, -4], [4, 8]]) for (const xf of [xo, -17.2]) {
      const s = xf === xo ? 1 : -1, xa = Math.min(xf, xf + s * 0.05), xb = Math.max(xf, xf + s * 0.05);
      A.steel.box(xa, 4.25, za - 0.1, xb, 4.35, zb + 0.1, { col: 0x2f3337 }); A.steel.box(xa, 5.45, za - 0.1, xb, 5.55, zb + 0.1, { col: 0x2f3337 });
      for (const zz of [za, zb]) A.steel.box(xa, 4.25, zz - 0.1, xb, 5.55, zz + 0.1, { col: 0x2f3337 });
      A.steel.box(-17.2, 4.35, (za + zb) / 2 - 0.04, -16.8, 5.45, (za + zb) / 2 + 0.04, { col: 0x2f3337 });
    }
    for (const xf of [xo, -17.2]) { const s = xf === xo ? 1 : -1, xa = Math.min(xf, xf + s * 0.06), xb = Math.max(xf, xf + s * 0.06);
      A.atlas.box(xa, 3.3, -1.2, xb, 5.9, -1.0, { mode: 'atlas', vr: TX.ATLAS.hazard, uv: 0.5, faces: s > 0 ? 'X' : 'x' });
      A.atlas.box(xa, 3.3, 1.0, xb, 5.9, 1.2, { mode: 'atlas', vr: TX.ATLAS.hazard, uv: 0.5, faces: s > 0 ? 'X' : 'x' });
      A.steel.box(xa, 5.9, -1.2, xb, 6.1, 1.2, { col: 0x2f3337 }); }
    A.atlas.box(xo + 0.005, 5.75, -7.1, xo + 0.01, 7.0, -5.85, { mode: 'atlas', vr: TX.ATLAS.signs, ur: side ? TX.SIGN.whB : TX.SIGN.whA, faces: 'X' });
    A.atlas.box(xo + 0.005, 5.75, 5.85, xo + 0.01, 7.0, 7.1, { mode: 'atlas', vr: TX.ATLAS.signs, ur: side ? TX.SIGN.whB : TX.SIGN.whA, faces: 'X' });
    // pipe bundle from the warehouse over the catwalk bridge to the tower roof, carried by frames on the bridge rails
    if (!lo) {
      const pc = [0x9a4b2f, 0xc9a133, 0x8d959b], pzs = [-0.32, 0, 0.32], pr = [0.11, 0.08, 0.1], py = 6.85;
      for (let i = 0; i < 3; i++) {
        rod(A.steel, [xo, py, pzs[i]], [-1.6, py, pzs[i]], pr[i], pc[i], 10);
        rod(A.steel, [-1.6, py + pr[i] * 0.5, pzs[i]], [-1.6, 6.4, pzs[i]], pr[i], pc[i], 10);
        A.steel.cyl(xo + 0.02, py, pzs[i], pr[i] + 0.06, 0.08, { axis: 'x', seg: 10, col: 0x3a3f44 });
      }
      for (const x of [-14.5, -11, -7.5]) {
        for (const s of [-1, 1]) rod(A.steel, [x, 4.35, s * 0.75], [x, py - 0.12, s * 0.75], 0.04, 0x3a3f44, 5);
        A.steel.box(x - 0.06, py - 0.24, -0.8, x + 0.06, py - 0.1, 0.8, { col: 0x3a3f44 });
      }
      A.steel.box(-2.0, 6.42, -0.6, -1.2, 6.55, 0.6, { col: 0x3a3f44 });
      // perimeter wall pipes along the south wall and the west wall (outside the warehouse)
      const runs: [V3, V3][] = [];
      for (let i = 0; i < 2; i++) {
        const off = 0.22 + i * 0.22, y = 3.55 + i * 0.32;
        runs.push([[-29.4, y, -30 + off], [29.4, y, -30 + off]], [[-30 + off, y, -29.4], [-30 + off, y, -10.6]], [[-30 + off, y, 10.6], [-30 + off, y, 29.4]]);
      }
      runs.forEach(([a, bb], k) => rod(A.steel, a, bb, k < 3 ? 0.11 : 0.07, k < 3 ? 0x8a4a32 : 0x8d959b, 8));
      for (let x = -28; x < 29; x += 3) A.steel.box(x - 0.04, 3.4, -30, x + 0.04, 3.95, -29.4, { col: 0x3a3f44 });
      for (const [za, zb] of [[-29, -10.6], [11, 29.4]]) for (let z = za; z < zb; z += 3) A.steel.box(-30, 3.4, z - 0.04, -29.4, 3.95, z + 0.04, { col: 0x3a3f44 });
    }
    // tower: roof on the corner posts, sign, door frames, roof clutter
    const T = 6.3;
    A.steel.box(-5.4, T, -3.9, 5.4, T + 0.12, 0, { col: 0x5a6066, faces: 'XxZzy' });
    A.clad.box(-5.4, T + 0.12, -3.9, 5.4, T + 0.22, 0, { col: 0x8d959b, uv: 3, faces: 'Y' });
    A.steel.box(-5.45, T + 0.05, -3.95, 5.45, T + 0.45, -3.85, { col: COL.dark });
    A.steel.box(-5.45, T + 0.05, -3.95, -5.35, T + 0.45, 0, { col: COL.dark });
    if (!lo) for (const x of [-3.3, -1.1, 1.1, 3.3]) A.steel.box(x - 0.06, T - 0.25, -3.6, x + 0.06, T, 0, { col: 0x4b5157 });
    A.steel.box(-5, T - 0.25, -3.5, 5, T, -3.3, { col: 0x4b5157 });
    A.atlas.box(0.4, 3.42, -3.512, 4.4, 4.28, -3.505, { mode: 'atlas', vr: TX.ATLAS.signs, ur: TX.SIGN.control, faces: 'z' });
    A.steel.box(1.9, T + 0.22, -3.2, 3.4, T + 1.1, -1.9, { col: 0xaeb3b6, ao: 0.3, aoK: 0.7 });
    A.atlas.box(1.95, T + 0.35, -3.205, 3.35, T + 0.95, -3.2, { mode: 'atlas', vr: TX.ATLAS.louver, uv: 0.6, faces: 'z' });
    rod(A.steel, [-3.5, T + 0.2, -2.5], [-3.5, T + 3.4, -2.5], 0.04, 0x8d959b, 5);
    for (let k = 0; k < 3; k++) rod(A.steel, [-3.5, T + 1.4 + k * 0.6, -2.5], [-3.0 + k * 0.05, T + 1.4 + k * 0.6, -2.5], 0.015, 0x8d959b, 3);
    if (side === 0) A.beacon.cyl(-3.5, T + 3.4, -2.5, 0.07, 0.12, { seg: 6 });
    for (const [xa, xb, z0, z1, f] of [[1, 3, -3.5, -3.2, 'z'], [-5, -4.7, -1, 1, 'x']] as const) {
      if (f === 'z') { for (const zf of [z0, z1]) { const s = zf === z0 ? -1 : 1, za = Math.min(zf, zf + s * 0.05), zb = Math.max(zf, zf + s * 0.05); A.steel.box(xa - 0.12, 0, za, xa, 2.52, zb, { col: COL.dark }); A.steel.box(xb, 0, za, xb + 0.12, 2.52, zb, { col: COL.dark }); A.steel.box(xa - 0.12, 2.4, za, xb + 0.12, 2.52, zb, { col: COL.dark }); } }
      else { for (const xf of [xa, xb]) { const s = xf === xa ? -1 : 1, xa2 = Math.min(xf, xf + s * 0.05), xb2 = Math.max(xf, xf + s * 0.05); A.steel.box(xa2, 0, z0 - 0.12, xb2, 2.52, z0, { col: COL.dark }); A.steel.box(xa2, 0, z1, xb2, 2.52, z1 + 0.12, { col: COL.dark }); A.steel.box(xa2, 2.4, z0 - 0.12, xb2, 2.52, z1 + 0.12, { col: COL.dark }); } }
    }
    // gantry crane girder (spans x at z = -16), trolley, operator cab, hook
    const gz = -16;
    A.steel.box(-15.4, 11, gz - 0.7, 15.4, 12.3, gz + 0.7, { col: COL.yellow, uv: 3 });
    A.steel.box(-15.5, 12.3, gz - 0.75, 15.5, 12.4, gz + 0.75, { col: rgb(COL.yellow, 0.8) });
    if (!lo) for (let x = -14; x <= 14; x += 2) A.steel.box(x - 0.04, 11.05, gz - 0.72, x + 0.04, 12.25, gz + 0.72, { col: rgb(COL.yellow, 0.82), faces: 'Zz' });
    for (const s of [-1, 1]) A.atlas.box(-15.4, 11.0, gz + s * 0.7, 15.4, 11.25, gz + s * 0.7 + s * 0.005, { mode: 'atlas', vr: TX.ATLAS.hazard, uv: 1, faces: s > 0 ? 'Z' : 'z' });
    const tx = side ? 5.5 : -3;
    A.steel.box(tx - 1.2, 12.4, gz - 0.9, tx + 1.2, 13.5, gz + 0.9, { col: 0x5c6167, ao: 0.3, aoK: 0.7 });
    for (const s of [-1, 1]) rod(A.steel, [tx + s * 0.2, 11.0, gz], [tx + s * 0.2, 8.2, gz], 0.025, 0x222222, 4);
    A.steel.box(tx - 0.35, 7.7, gz - 0.25, tx + 0.35, 8.25, gz + 0.25, { col: COL.yellow });
    A.steel.box(tx - 0.05, 7.25, gz - 0.05, tx + 0.05, 7.7, gz + 0.05, { col: 0x222222 });
    A.steel.box(-13.4, 9.3, gz - 0.7, -11.8, 11, gz + 0.7, { col: rgb(COL.yellow, 0.95), ao: 0.4, aoK: 0.8 });
    A.atlas.box(-13.35, 9.9, gz - 0.705, -11.85, 10.8, gz - 0.7, { mode: 'atlas', vr: TX.ATLAS.window, uv: 1.4, faces: 'z' });
    A.atlas.box(-13.35, 9.9, gz + 0.7, -11.85, 10.8, gz + 0.705, { mode: 'atlas', vr: TX.ATLAS.window, uv: 1.4, faces: 'Z' });
    for (const x of [-15.2, 15.2]) A.beacon.cyl(x, 12.4, gz, 0.08, 0.14, { seg: 6 });
    // perimeter wall: pilasters, cap, fence + barbed wire (south wall west half and west wall south half)
    const fenceRun = (p0: [number, number], p1: [number, number], nIn: [number, number]) => {
      const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), ux = (p1[0] - p0[0]) / len, uz = (p1[1] - p0[1]) / len;
      const n = Math.max(1, Math.round(len / 3));
      for (let i = 0; i <= n; i++) {
        const x = p0[0] + ux * len * i / n, z = p0[1] + uz * len * i / n;
        rod(A.steel, [x, 4.7, z], [x, 6.6, z], 0.04, 0x6c7277, 5);
        if (!lo) rod(A.steel, [x, 6.6, z], [x - nIn[0] * 0.35, 6.95, z - nIn[1] * 0.35], 0.025, 0x6c7277, 4);
        if (i < n) {
          const xb = p0[0] + ux * len * (i + 1) / n, zb = p0[1] + uz * len * (i + 1) / n, seg = len / n, u1 = seg / 0.5;
          A.fence.quad([x, 4.7, z], [xb, 4.7, zb], [xb, 6.5, zb], [x, 6.5, z], [nIn[0], 0, nIn[1]], [[0, 0], [u1, 0], [u1, 3.6], [0, 3.6]], [[1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1]]);
        }
      }
      rod(A.steel, [p0[0], 6.5, p0[1]], [p1[0], 6.5, p1[1]], 0.03, 0x6c7277, 5);
      if (!lo) for (let k = 0; k < 3; k++) rod(A.steel, [p0[0] - nIn[0] * (0.12 + k * 0.11), 6.72 + k * 0.1, p0[1] - nIn[1] * (0.12 + k * 0.11)], [p1[0] - nIn[0] * (0.12 + k * 0.11), 6.72 + k * 0.1, p1[1] - nIn[1] * (0.12 + k * 0.11)], 0.008, 0x55595d, 3);
    };
    fenceRun([-30.5, -30.5], [30.5, -30.5], [0, 1]);
    fenceRun([-30.5, -30.5], [-30.5, -10.3], [1, 0]);
    fenceRun([-30.5, 10.3], [-30.5, 30.5], [1, 0]);
    for (let x = -27; x < 28; x += 6) A.conc.box(x - 0.25, 0, -30.2, x + 0.25, 4.62, -30, { col: rgb(COL.concrete, 0.92), uv: 3, ao: 1.2, aoK: 0.55, faces: 'XxZY' });
    for (let z = -27; z < -10; z += 6) A.conc.box(-30.2, 0, z - 0.25, -30, 4.62, z + 0.25, { col: rgb(COL.concrete, 0.92), uv: 3, ao: 1.2, aoK: 0.55, faces: 'XZzY' });
    for (let z = 12; z < 30; z += 6) A.conc.box(-30.2, 0, z - 0.25, -30, 4.62, z + 0.25, { col: rgb(COL.concrete, 0.92), uv: 3, ao: 1.2, aoK: 0.55, faces: 'XZzY' });
    // wall-pack lamps and warning signs on the inner face of the perimeter
    const wallPack = (x: number, z: number, nx: number, nz: number) => {
      const ex = nx ? 0.28 : 0.22, ez = nz ? 0.28 : 0.22, bx0 = Math.min(x, x + nx * 0.28) - (nx ? 0 : 0.22), bx1 = Math.max(x, x + nx * 0.28) + (nx ? 0 : 0.22);
      const bz0 = Math.min(z, z + nz * 0.28) - (nz ? 0 : 0.22), bz1 = Math.max(z, z + nz * 0.28) + (nz ? 0 : 0.22);
      A.steel.box(bx0, 3.9, bz0, bx1, 4.15, bz1, { col: 0x3a3f44 }); A.lamp.box(bx0 + 0.03, 3.89, bz0 + 0.03, bx1 - 0.03, 3.9, bz1 - 0.03, { col: 0xfff0c8, faces: 'y' }); void ex; void ez;
    };
    for (const x of [-25.5, -14, 14, 25.5]) wallPack(x, -30, 0, 1);
    for (const z of [-20, 20]) wallPack(-30, z, 1, 0);
    for (const x of [-5, 5]) A.atlas.box(x - 0.25, 1.8, -30.005, x + 0.25, 2.3, -29.995, { mode: 'atlas', vr: TX.ATLAS.signs, ur: TX.SIGN.danger, faces: 'Z' });
    A.atlas.box(-30.005, 1.8, -17.25, -29.995, 2.3, -16.75, { mode: 'atlas', vr: TX.ATLAS.signs, ur: TX.SIGN.danger, faces: 'X' });
    A.conc.box(-31.1, 4.5, -31.1, 31.1, 4.7, -29.95, { col: 0x9d998f, uv: 3, faces: 'XxZzY' });
    A.conc.box(-31.1, 4.5, -29.95, -29.95, 4.7, -10.2, { col: 0x9d998f, uv: 3, faces: 'XxZzY' });
    A.conc.box(-31.1, 4.5, 10.2, -29.95, 4.7, 29.95, { col: 0x9d998f, uv: 3, faces: 'XxZzY' });
  });

  // outskirts (tanks, silos, sheds just beyond the walls) and the distant skyline
  outskirts(A, R, q, mirrored);
  skyline(A.sky, rng(99), q);

  // ------------------------------------------------------------ flush accumulators into meshes
  const meshes: [Acc, THREE.Material, boolean][] = [
    [A.clad, M.clad, true], [A.cont, M.cont, true], [A.conc, M.conc, true], [A.steel, M.steel, true], [A.plate, M.plate, true],
    [A.wood, M.wood, true], [A.atlas, M.atlas, false], [A.fence, M.fence, false], [A.lamp, M.lamp, false], [A.beacon, M.beacon, false], [A.sky, M.sky, false],
  ];
  let tris = 0;
  for (const [acc, mat, cast] of meshes) {
    const g = acc.build(); if (!g) continue; tris += acc.tris;
    const mesh = new THREE.Mesh(g, mat); mesh.castShadow = cast; mesh.receiveShadow = acc !== A.sky && acc !== A.lamp && acc !== A.beacon; group.add(mesh);
  }
  // instanced barrels (ribbed lathe)
  if (barrels.length) {
    const pts: THREE.Vector2[] = [];
    const prof: [number, number][] = [[0, 0], [0.93, 0], [1, 0.02], [1, 0.3], [1.04, 0.32], [1, 0.34], [1, 0.64], [1.04, 0.66], [1, 0.68], [1, 0.97], [0.95, 1], [0.9, 0.985], [0, 0.985]];
    for (const [r, y] of prof) pts.push(new THREE.Vector2(r, y));
    const lg = new THREE.LatheGeometry(pts, lo ? 10 : 16);
    lg.setAttribute('color', new THREE.Float32BufferAttribute(new Array(lg.attributes.position.count * 3).fill(1), 3));
    const im = new THREE.InstancedMesh(lg, M.steel, barrels.length);
    const c = new THREE.Color();
    barrels.forEach((b, i) => { im.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(b.x, b.y, b.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, b.ry, 0)), new THREE.Vector3(b.r, b.h, b.r))); im.setColorAt(i, c.setHex(b.c)); });
    im.castShadow = im.receiveShadow = true; im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere(); group.add(im);
    tris += (lg.index ? lg.index.count : lg.attributes.position.count) / 3 * barrels.length;
  }

  // ------------------------------------------------------------ ground: tiled slabs + painted overlay (markings, stains, contact AO)
  const gset = pbr(ctx, TX.groundSlabs, { seed: 31, size: hi ? 1024 : 512, normal: 0.9, rough: TX.groundRough });
  const ground = groundPlane(ctx, gset, 8, 340, 0xffffff); group.add(ground);
  const ov = paintOverlay(def, hi ? 1024 : 512);
  const ovTex = new THREE.CanvasTexture(ov); ovTex.colorSpace = THREE.SRGBColorSpace; ovTex.anisotropy = ctx.maxAniso;
  const ovMat = lo ? new THREE.MeshLambertMaterial({ map: ovTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
    : new THREE.MeshStandardMaterial({ map: ovTex, transparent: true, depthWrite: false, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const ovMesh = new THREE.Mesh(new THREE.PlaneGeometry(64, 64), ovMat); ovMesh.rotation.x = -Math.PI / 2; ovMesh.position.y = 0.005; ovMesh.receiveShadow = true; ovMesh.renderOrder = 1; group.add(ovMesh);
  group.userData.tris = tris;

  // blinking aviation beacons
  let t = 0;
  return {
    group,
    update(dt) { t += dt; const on = (t % 1.6) < 0.5; M.beacon.color.setHex(on ? 0xff3322 : 0x401010); },
  };
}
