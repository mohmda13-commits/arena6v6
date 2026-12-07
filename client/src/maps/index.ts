// Loads ONLY the selected map's visual module (separate chunk per map) and builds it.
import * as THREE from 'three';
import type { MapDef } from '../../../shared/maps/types';
import { applyTheme, disposeDeep, KitCtx, MapBuildFn, MapVisual, Quality } from './kit';

const loaders: Record<string, () => Promise<{ build: MapBuildFn }>> = {
  desert: () => import('./desert'),
  industrial: () => import('./industrial'),
  forest: () => import('./forest'),
};

export interface LoadedMap extends MapVisual { sun: THREE.DirectionalLight; dispose(): void }

export async function loadMap(def: MapDef, scene: THREE.Scene, renderer: THREE.WebGLRenderer, quality: Quality): Promise<LoadedMap> {
  const mod = await (loaders[def.id] ?? loaders.industrial)();
  const ctx: KitCtx = { quality, renderer, maxAniso: renderer.capabilities.getMaxAnisotropy() };
  const vis = await mod.build(def, ctx);
  const sun = applyTheme(scene, vis.group, def, ctx);
  scene.add(vis.group);
  return { ...vis, sun, dispose: () => { disposeDeep(vis.group); scene.fog = null; } };
}
