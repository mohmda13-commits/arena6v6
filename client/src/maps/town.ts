// Builds the whole town: texture arrays, geometry bins (architecture, details, flat finishes, decals),
// terrain chunks, roads, foliage, the flag and the radio tower's warning light, as meshes in one group.
import * as THREE from 'three';
import type { MapDef } from '../../../shared/maps/types';
import { type BuildCtx, Probe, makeT } from './ctx';
import { Acc, Bins } from './geo';
import type { KitCtx, QualityPreset } from './kit';
import { buildTextures } from './tex';
import { arrayMaterial, decalMaterial, flagMaterial, foliageMaterial } from './mat';
import { drawBoxes } from './build-boxes';
import { drawOpenings } from './build-openings';
import { collectSigns, drawDeco } from './build-deco';
import { drawProps, setOuterHeight } from './props';
import { buildTerrain, drawRoads, makeGround } from './terrain';
import { drawClutter } from './clutter';
import { drawMarket } from './market';

export interface CullItem { o: THREE.Object3D; x0: number; z0: number; x1: number; z1: number }
export interface Town {
  group: THREE.Group;
  /** meshes hidden beyond the detail distance (xz bounds) */
  cull: CullItem[];
  /** shared animation clock (flag shader) */
  time: { value: number };
  /** blinking warning lights */
  blink: THREE.Object3D[];
  stats: { texMs: number; geoMs: number; meshes: number; tris: number };
}

export async function buildTown(def: MapDef, ctx: KitCtx, q: QualityPreset): Promise<Town> {
  const t0 = performance.now();
  const tex = await buildTextures(ctx, def, collectSigns(def), { size: q.tex, nsize: q.nrm, decal: q.decal, foliage: q.foliage });
  const t1 = performance.now();
  const c: BuildCtx = {
    def, q, tex, quality: ctx.quality,
    main: new Bins(40), detail: new Bins(20), flat: new Bins(40), decal: new Bins(20), fol: new Acc(), flag: new Acc(),
    probe: new Probe(def.boxes, def.half), T: makeT(def), occ: [], openings: [], lights: [],
  };
  const g = makeGround(def);
  setOuterHeight(g.h);
  drawBoxes(c);
  drawOpenings(c);
  drawDeco(c);
  drawProps(c);
  drawMarket(c);
  const outerFlat = new Acc(), outerMain = new Acc();
  drawRoads(c, g, outerFlat, outerMain);
  drawClutter(c, g);
  const ter = buildTerrain(c, g);

  const lam = q.lambert;
  const mMain = arrayMaterial(ctx, tex, 'main', lam), mFlat = arrayMaterial(ctx, tex, 'flat', lam), mTer = arrayMaterial(ctx, tex, 'terrain', lam);
  const mDec = decalMaterial(tex, lam), mFol = foliageMaterial(tex, lam);
  const time = { value: 0 }, mFlag = flagMaterial(tex, lam, time);
  const group = new THREE.Group(); group.name = `map:${def.id}`;
  const cull: CullItem[] = [];
  let tris = 0, meshes = 0;
  const add = (geo: THREE.BufferGeometry | null, mat: THREE.Material, cast: boolean, culled = false, name = '') => {
    if (!geo) return null;
    const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = true; m.matrixAutoUpdate = false; m.name = name;
    group.add(m); meshes++; tris += (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
    if (culled && geo.boundingBox) { const b = geo.boundingBox; cull.push({ o: m, x0: b.min.x, z0: b.min.z, x1: b.max.x, z1: b.max.z }); }
    return m;
  };
  const blend = (geo: THREE.BufferGeometry | null) => { if (geo) (geo.attributes.layer as THREE.BufferAttribute).normalized = true; return geo; };
  for (const A of c.main.map.values()) add(A.build(), mMain, true, false, 'main');
  for (const A of c.detail.map.values()) add(A.build(), mMain, q.detailShadows, true, 'detail');
  for (const A of c.flat.map.values()) add(A.build(), mFlat, false, false, 'flat');
  for (const A of c.decal.map.values()) { const m = add(A.build(false), mDec, false, true, 'decal'); if (m) m.renderOrder = 1; }
  for (const A of ter.chunks) add(blend(A.build()), mTer, false, false, 'terrain');
  add(blend(ter.outer.build()), mTer, false, false, 'terrain-outer');
  add(outerFlat.build(), mFlat, false, false, 'outer-roads');
  add(outerMain.build(), mMain, false, false, 'outer');
  add(c.fol.build(false), mFol, true, false, 'foliage');
  add(c.flag.build(), mFlag, true, false, 'flag');
  // radio tower warning light (blinks in update)
  const blink: THREE.Object3D[] = [];
  if (c.lights.length) {
    const geo = new THREE.SphereGeometry(0.16, 10, 8), mat = new THREE.MeshBasicMaterial({ color: 0xff2a14, fog: false, toneMapped: false });
    for (const [x, y, z] of c.lights) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.updateMatrix(); m.matrixAutoUpdate = false; group.add(m); blink.push(m); }
  }
  return { group, cull, time, blink, stats: { texMs: t1 - t0, geoMs: performance.now() - t1, meshes, tris } };
}
