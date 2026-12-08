// Map registry (team deathmatch uses a single hand-built map; the visual module loads per map on the client).
import type { MapDef } from './types';
import { souq } from './souq';
export * from './types';
export const MAPS: Record<string, MapDef> = { souq };
export const MAP_IDS = ['souq'];
export const DEFAULT_MAP = 'souq';
export function getMap(id?: string | null): MapDef { return MAPS[id ?? ''] ?? souq; }
