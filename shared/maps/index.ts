// Map registry. Layout data is small and shared; heavy visuals load per map on the client (client/src/maps).
import type { MapDef } from './types';
import { desert } from './desert';
import { industrial } from './industrial';
import { forest } from './forest';
export * from './types';
export const MAPS: Record<string, MapDef> = { desert, industrial, forest };
export const MAP_IDS = ['desert', 'industrial', 'forest'];
export function getMap(id: string | null | undefined): MapDef { return MAPS[id ?? ''] ?? industrial; }
export function nextMap(id: string) { return MAP_IDS[(MAP_IDS.indexOf(id) + 1) % MAP_IDS.length]; }
