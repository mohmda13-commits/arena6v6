// Contract between the menu/UI shell (main.ts, ui/*) and the in-match game (App in app.ts).
export type Quality = 'low' | 'medium' | 'high';
export type Difficulty = 'easy' | 'normal' | 'hard';

export interface Settings {
  quality: Quality | 'auto';
  sens: number; // look sensitivity multiplier 0.2..3 (1 = default)
  fov: number; // base field of view 65..100 (default 75)
  volume: number; // master SFX volume 0..1
  music: number; // menu music volume 0..1
  invertY: boolean;
  showFps: boolean;
}
export const DEFAULT_SETTINGS: Settings = { quality: 'auto', sens: 1, fov: 75, volume: 0.8, music: 0.5, invertY: false, showFps: true };

export interface AppOptions {
  mode: 'online' | 'bots';
  name: string;
  weapon: number; // primary weapon index 0..3 (see shared/weapons.ts PRIMARIES)
  map: string; // map id from shared/maps MAP_IDS. Online quick play (room 'main') rotates maps server-side.
  room?: string; // online only; 'main' = quick play, anything else = private room
  bots?: number; // bots mode: 1..11 bots total (split between both teams)
  difficulty?: Difficulty; // bots mode
  duration?: number; // bots mode: match length in seconds (e.g. 180, 300, 600)
  settings: Settings;
}

export interface MatchResult {
  mode: 'online' | 'bots'; map: string;
  won: boolean | null; // null = draw
  kills: number; deaths: number; assists: number; score: number;
  mvp: boolean; // player had the top score
}

/**
 * Usage from the UI shell:
 *   const app = new App(canvas, opts);           // starts loading the chosen map + connects
 *   app.onExit = () => {...};                     // player chose "leave match" in the pause menu
 *   app.onMatchEnd = (r: MatchResult) => {...};   // every finished match (for profile stats)
 *   app.onLoadout = (w) => {...};                 // player changed primary weapon in-game
 *   app.applySettings(settings);                  // live settings change
 *   app.dispose();                                // frees GPU memory, sockets, listeners
 */
export interface GameHandle {
  onExit: (() => void) | null;
  onMatchEnd: ((r: MatchResult) => void) | null;
  onLoadout: ((w: number) => void) | null;
  applySettings(s: Settings): void;
  dispose(): void;
}
