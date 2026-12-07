// PLACEHOLDER visuals for the forest map (map author replaces this file).
import * as THREE from 'three';
import type { MapDef } from '../../../shared/maps/types';
import { KitCtx, MapVisual, P, pbr, material, drawBoxes, groundPlane } from './kit';

export function build(def: MapDef, ctx: KitCtx): MapVisual {
  const group = new THREE.Group();
  const wall = material(ctx, pbr(ctx, P.plaster('#8a8f86'), { seed: 11 }), { vertexColors: true });
  drawBoxes(def, group, () => ({ mat: wall, uv: 3 }));
  group.add(groundPlane(ctx, pbr(ctx, P.ground('#4f6b3a', 'rgba(0,0,0,.06)'), { seed: 12 }), 4));
  return { group };
}
