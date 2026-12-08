// Battle royale rules shared by the authoritative server and the client (HUD, prediction, visuals).
import { WEAPONS } from './weapons';

export const BR = {
  MAX_PLAYERS: 12,
  MIN_PLAYERS: 2,
  /** public room: auto countdown once MIN_PLAYERS are waiting (shortened when the lobby fills up) */
  LOBBY_SECONDS: 30, LOBBY_BUSY: 12, LOBBY_FULL: 5, BUSY_AT: 8,
  /** private room: countdown after the host presses start */
  PRIVATE_SECONDS: 5,
  /** in-world freeze before GO (players placed at their start points) */
  START_SECONDS: 5,
  /** results screen, then the room returns to its lobby */
  END_SECONDS: 15,
  /** a participant who loses the connection keeps their body this long (can reconnect), then is eliminated */
  RECONNECT_MS: 30_000,
  /** hard cap (safety): highest health + armor wins */
  MAX_MATCH_MS: 11 * 60_000,
  /** public matchmaking rooms pub-1 .. pub-N */
  PUBLIC_ROOMS: 6,
};

// ---------------------------------------------------------------- rarity
export interface Rarity { id: string; ar: string; en: string; color: string; hex: number; mul: number }
export const RARITY: Rarity[] = [
  { id: 'common', ar: 'عادي', en: 'Common', color: '#c4c9d1', hex: 0xc4c9d1, mul: 1 },
  { id: 'uncommon', ar: 'غير شائع', en: 'Uncommon', color: '#5ad16a', hex: 0x5ad16a, mul: 1.06 },
  { id: 'rare', ar: 'نادر', en: 'Rare', color: '#3c9dff', hex: 0x3c9dff, mul: 1.12 },
  { id: 'epic', ar: 'ملحمي', en: 'Epic', color: '#b25cff', hex: 0xb25cff, mul: 1.18 },
  { id: 'legendary', ar: 'أسطوري', en: 'Legendary', color: '#ffb02e', hex: 0xffb02e, mul: 1.25 },
];

// ---------------------------------------------------------------- items
export const AMMO = [
  { id: 'light', ar: 'ذخيرة خفيفة', en: 'Light ammo', max: 160, pack: 30, color: '#e8c36a' },
  { id: 'rifle', ar: 'ذخيرة بندقية', en: 'Rifle ammo', max: 160, pack: 30, color: '#7fd0a0' },
  { id: 'shell', ar: 'خرطوش', en: 'Shells', max: 40, pack: 10, color: '#ff7a5c' },
  { id: 'heavy', ar: 'ذخيرة ثقيلة', en: 'Heavy ammo', max: 25, pack: 6, color: '#8fb8ff' },
];
/** heal: hp restored up to cap (bandage/medkit) or armor points (plate); ms = use time */
export const HEALS = [
  { id: 'bandage', ar: 'ضمادة', en: 'Bandage', hp: 15, cap: 75, ap: 0, ms: 2500, max: 10, pack: 3, rarity: 0 },
  { id: 'medkit', ar: 'حقيبة إسعاف', en: 'Med kit', hp: 100, cap: 100, ap: 0, ms: 6000, max: 3, pack: 1, rarity: 2 },
  { id: 'plate', ar: 'صفيحة درع', en: 'Armor plate', hp: 0, cap: 0, ap: 25, ms: 3000, max: 6, pack: 2, rarity: 1 },
];
/** armor level 1..3: max armor points (armor absorbs damage before health) */
export const ARMOR = [
  { lvl: 0, cap: 0, rarity: 0, ar: 'بدون درع', en: 'No armor' },
  { lvl: 1, cap: 50, rarity: 1, ar: 'درع خفيف', en: 'Light vest' },
  { lvl: 2, cap: 75, rarity: 2, ar: 'درع متوسط', en: 'Tactical vest' },
  { lvl: 3, cap: 100, rarity: 3, ar: 'درع ثقيل', en: 'Heavy vest' },
];

/** item kinds on the ground */
export const K_WEAPON = 0, K_AMMO = 1, K_HEAL = 2, K_ARMOR = 3;
/** ground item: s = weapon idx / ammo type / heal type / armor level; q = rounds in mag / count / count / armor points */
export interface Item { id: number; k: number; s: number; r: number; q: number; x: number; y: number; z: number }
export type ItemTuple = [number, number, number, number, number, number, number, number];
export const encItem = (it: Item): ItemTuple => [it.id, it.k, it.s, it.r, it.q, Math.round(it.x * 100) / 100, Math.round(it.y * 100) / 100, Math.round(it.z * 100) / 100];
export const decItem = (t: number[]): Item => ({ id: t[0], k: t[1], s: t[2], r: t[3], q: t[4], x: t[5], y: t[6], z: t[7] });
export function itemRarity(it: Pick<Item, 'k' | 's' | 'r'>) {
  if (it.k === K_WEAPON) return it.r;
  if (it.k === K_HEAL) return HEALS[it.s]?.rarity ?? 0;
  if (it.k === K_ARMOR) return ARMOR[it.s]?.rarity ?? 1;
  return 0;
}
export function itemName(it: Pick<Item, 'k' | 's' | 'r'>, lang: 'ar' | 'en') {
  if (it.k === K_WEAPON) return WEAPONS[it.s]?.name ?? '?';
  if (it.k === K_AMMO) return AMMO[it.s]?.[lang] ?? '?';
  if (it.k === K_HEAL) return HEALS[it.s]?.[lang] ?? '?';
  return ARMOR[it.s]?.[lang] ?? '?';
}

/** player inventory as sent to its owner */
export interface Inv {
  /** weapon slots: [weapon idx, rarity, rounds in mag] or null */
  sl: ([number, number, number] | null)[];
  cur: number;
  am: number[]; // per AMMO type
  ar: [number, number]; // armor level, armor points
  h: number[]; // per HEALS type
  /** healing in progress: [heal type, ms left] */
  use: [number, number] | null;
}

// ---------------------------------------------------------------- safe zone
/** [wait seconds before shrinking, shrink seconds, end radius (m), damage per second outside during this phase] */
export const ZONE_PHASES: [number, number, number, number][] = [
  [60, 45, 62, 1],
  [40, 35, 42, 2],
  [35, 30, 26, 4],
  [30, 25, 14, 7],
  [25, 20, 6, 11],
  [20, 25, 0, 16],
];
export const ZONE_FINAL_DPS = 25;
export interface Circle { x: number; z: number; r: number }
/** zone message state: phase i, circle a (start) -> b (end); shrink from t0 to t1 (server ms) */
export interface ZoneState { i: number; a: Circle; b: Circle; t0: number; t1: number; dps: number }
export function zoneCircle(z: ZoneState, now: number): Circle {
  if (now <= z.t0) return z.a;
  if (now >= z.t1) return z.b;
  const k = (now - z.t0) / Math.max(1, z.t1 - z.t0);
  return { x: z.a.x + (z.b.x - z.a.x) * k, z: z.a.z + (z.b.z - z.a.z) * k, r: z.a.r + (z.b.r - z.a.r) * k };
}
export const outside = (c: Circle, x: number, z: number) => (x - c.x) ** 2 + (z - c.z) ** 2 > c.r * c.r;

/** player snapshot flags */
export const F_ALIVE = 1, F_DC = 2, F_HEAL = 4, F_RELOAD = 8;

/** small deterministic colour palette for players (outfits) */
export const OUTFITS = 8;
