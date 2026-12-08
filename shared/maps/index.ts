// Map registry (battle royale uses a single hand-built town; the visual module loads per map on the client).
import type { MapDef } from './types';
import { sarab } from './sarab';
export * from './types';
export const MAPS: Record<string, MapDef> = { sarab };
export const MAP_IDS = ['sarab'];
export const DEFAULT_MAP = 'sarab';
export function getMap(id?: string | null): MapDef { return MAPS[id ?? ''] ?? sarab; }
