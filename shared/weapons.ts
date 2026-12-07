// Weapon definitions shared by client (feel, visuals) and server (authoritative damage/ammo).
export interface WeaponDef {
  id: string; name: string; slot: 0 | 1;
  dmg: number; headMul: number; pellets: number;
  fireMs: number; auto: boolean; mag: number; reserve: number; reloadMs: number;
  hip: number; ads: number; move: number; // spread (radians) hip / aimed / extra while moving
  falloff: [number, number, number]; // start m, end m, min multiplier
  recoil: number; adsFov: number; adsMs: number; speed: number; // move speed multiplier
}
export const WEAPONS: WeaponDef[] = [
  { id: 'ar', name: 'VK-7 Rifle', slot: 0, dmg: 25, headMul: 1.8, pellets: 1, fireMs: 100, auto: true, mag: 30, reserve: 120, reloadMs: 2000, hip: 0.035, ads: 0.003, move: 0.02, falloff: [25, 60, 0.7], recoil: 0.011, adsFov: 52, adsMs: 220, speed: 1 },
  { id: 'smg', name: 'Hornet SMG', slot: 0, dmg: 19, headMul: 1.6, pellets: 1, fireMs: 66, auto: true, mag: 32, reserve: 160, reloadMs: 1700, hip: 0.028, ads: 0.01, move: 0.008, falloff: [12, 32, 0.55], recoil: 0.007, adsFov: 60, adsMs: 160, speed: 1.08 },
  { id: 'sniper', name: 'Longbow .50', slot: 0, dmg: 105, headMul: 2, pellets: 1, fireMs: 1150, auto: false, mag: 5, reserve: 25, reloadMs: 2700, hip: 0.1, ads: 0, move: 0.05, falloff: [200, 300, 1], recoil: 0.06, adsFov: 18, adsMs: 320, speed: 0.9 },
  { id: 'shotgun', name: 'Breacher 12', slot: 0, dmg: 15, headMul: 1.4, pellets: 8, fireMs: 780, auto: false, mag: 6, reserve: 30, reloadMs: 2400, hip: 0.075, ads: 0.055, move: 0.01, falloff: [7, 20, 0.25], recoil: 0.045, adsFov: 62, adsMs: 200, speed: 0.98 },
  { id: 'pistol', name: 'P9 Sidearm', slot: 1, dmg: 28, headMul: 1.8, pellets: 1, fireMs: 170, auto: false, mag: 12, reserve: 60, reloadMs: 1300, hip: 0.022, ads: 0.006, move: 0.01, falloff: [15, 40, 0.6], recoil: 0.018, adsFov: 62, adsMs: 140, speed: 1.1 },
];
export const PRIMARIES = [0, 1, 2, 3];
export const PISTOL = 4;
export const SWITCH_MS = 380;
export function falloffMul(w: WeaponDef, dist: number) {
  const [s, e, m] = w.falloff;
  if (dist <= s) return 1;
  if (dist >= e) return m;
  return 1 - (1 - m) * ((dist - s) / (e - s));
}
export const XP_KILL = 100, XP_ASSIST = 50, XP_HEAD = 25;
