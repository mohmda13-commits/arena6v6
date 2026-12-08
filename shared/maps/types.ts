// Map data shared by server (collision, LOS, loot, spawns, zone) and client (rendering, minimap, footsteps).
export type Surface = 'concrete' | 'metal' | 'wood' | 'sand' | 'dirt' | 'grass' | 'tile' | 'rock';
export interface Box {
  min: [number, number, number]; max: [number, number, number];
  /** visual material key, interpreted by the map's client builder */
  mat: string;
  color?: number;
  /** footstep surface when standing on it (default derived from mat) */
  surface?: Surface;
  /** skip in the client's generic box drawing (the map builder draws it itself, e.g. cars, rocks) */
  custom?: boolean;
}
/** smooth bump (h > 0) or dip (h < 0) of the terrain: h * (0.5 + 0.5 cos(pi d / r)) inside radius r */
export interface Hill { x: number; z: number; r: number; h: number }
/** dry river bed: polyline, half width w, depth d (cosine profile across) */
export interface Channel { pts: [number, number][]; w: number; d: number }
/** visual-only detail (no collision): window/door frames, signs, lamps, floors, debris... r = quarter turns */
export interface Deco { k: string; x: number; y: number; z: number; w?: number; h?: number; d?: number; r?: number; c?: number; t?: string; v?: number }
export interface MapTheme {
  skyTop: number; skyHorizon: number; skyGround: number;
  fog: number; fogNear: number; fogFar: number;
  sunDir: [number, number, number]; sunColor: number; sunIntensity: number;
  hemiSky: number; hemiGround: number; hemiIntensity: number;
  exposure: number;
}
export interface MapDef {
  id: string; name: string; nameAr: string; descAr: string;
  /** playable area is [-half, half] on x and z */
  half: number;
  boxes: Box[];
  hills: Hill[];
  channels: Channel[];
  /** team deathmatch respawn points [x, z] spread over the map (standable ground floor / outdoors); the server picks
   *  the safest one (far from enemies, out of their sight, near teammates) for each respawn */
  spawns: [number, number][];
  /** team deathmatch match-start points [x, z, yaw] per team: [team 0 (west), team 1 (east)], 6+ each */
  teamStart: [number, number, number][][];
  /** loot spots [x, y (floor height), z, tier 0..2] (unused in team deathmatch: keep empty) */
  loot: [number, number, number, number][];
  /** roads / paths drawn on the ground: [x0, z0, x1, z1, kind] */
  roads: [number, number, number, number, string][];
  deco: Deco[];
  ground: Surface;
  theme: MapTheme;
  minimap: { bg: string; solid: string; low: string; road: string; roof: string };
}
