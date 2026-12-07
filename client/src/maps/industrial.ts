// Industrial yard visuals (starter version; map author refines).
import * as THREE from 'three';
import type { MapDef } from '../../../shared/maps/types';
import { KitCtx, MapVisual, P, pbr, material, drawBoxes, groundPlane, Batcher, shade } from './kit';

export function build(def: MapDef, ctx: KitCtx): MapVisual {
  const group = new THREE.Group();
  const concrete = material(ctx, pbr(ctx, P.concrete('#a09d95'), { seed: 3 }), { vertexColors: true, roughness: 0.9 });
  const metal = material(ctx, pbr(ctx, P.metalSheet('#ffffff', 10), { seed: 4, normal: 3 }), { vertexColors: true, roughness: 0.55, metalness: 0.3 });
  const wood = material(ctx, pbr(ctx, P.planks('#a7773f'), { seed: 5 }), { vertexColors: true });
  const barrier = material(ctx, pbr(ctx, P.concrete('#c9c6bd'), { seed: 6 }), { vertexColors: true });
  drawBoxes(def, group, (b) => {
    switch (b.mat) {
      case 'container': return { mat: metal, uv: 2.4 };
      case 'metal': case 'roof': case 'catwalk': return { mat: metal, uv: 2, color: 0x8f99a6 };
      case 'crate': return { mat: wood, uv: 1.2, uvMode: 'face' };
      case 'barrier': return { mat: barrier, uv: 3 };
      case 'wall': return { mat: concrete, uv: 3, color: 0xb8b6b0 };
      default: return { mat: concrete, uv: 3, color: 0xd8d4cc };
    }
  });
  group.add(groundPlane(ctx, pbr(ctx, P.ground('#55575a', 'rgba(30,30,30,.1)'), { seed: 8, size: 512 }), 3));
  // painted lines
  const lines = new Batcher(), lm = new THREE.MeshBasicMaterial({ color: 0xe8c547, transparent: true, opacity: 0.55, depthWrite: false });
  for (const x of [-9, 9]) for (let z = -24; z <= 24; z += 4) { const g = new THREE.PlaneGeometry(0.15, 2); g.rotateX(-Math.PI / 2); g.translate(x, 0.01, z); lines.add(lm, g); }
  lines.flush(group, false);
  void shade;
  return { group };
}
