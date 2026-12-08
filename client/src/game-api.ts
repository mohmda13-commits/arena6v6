// Contract between the UI shell (main.ts, ui/*) and the in-match game (App in app.ts).
export type Quality = 'low' | 'medium' | 'high' | 'ultra';
export type Lang = 'ar' | 'en';

export interface Settings {
  quality: Quality | 'auto';
  /** frame-rate cap: 30 | 60 | 90 | 120, or 0 = as fast as the display allows */
  fpsCap: number;
  /** automatic resolution scaling to hold the frame-rate target */
  dynRes: boolean;
  sens: number; // mouse look sensitivity multiplier 0.2..3 (1 = default)
  touchSens: number; // touch look sensitivity multiplier 0.2..3
  adsSens: number; // extra multiplier while aiming 0.3..1.5
  fov: number; // base field of view 65..100 (default 75)
  volume: number; // master SFX volume 0..1
  music: number; // menu music volume 0..1
  invertY: boolean;
  showFps: boolean;
  lang: Lang;
}
export const DEFAULT_SETTINGS: Settings = {
  quality: 'auto', fpsCap: 60, dynRes: true, sens: 1, touchSens: 1, adsSens: 0.8, fov: 75, volume: 0.8, music: 0.5, invertY: false, showFps: false, lang: 'ar',
};
export const FPS_CAPS = [30, 60, 90, 120, 0];
export const QUALITIES: Quality[] = ['low', 'medium', 'high', 'ultra'];

export interface AppOptions {
  /** room id: 'pub-N' (public matchmaking room) or a private room code */
  room: string;
  name: string;
  settings: Settings;
}

/** one finished team deathmatch, for the local profile */
export interface MatchResult {
  won: boolean;
  draw: boolean;
  kills: number;
  deaths: number;
  assists: number;
  score: number; // personal points (kills, headshots, assists)
  damage: number;
  mvp: boolean;
  teamScore: number;
  enemyScore: number;
  durMs: number;
}

/**
 * Usage from the UI shell:
 *   const app = new App(canvas, opts);   // loads the map + connects to the room (lobby first)
 *   app.onExit = () => {...};             // player left (menu button / leave)
 *   app.onMatchEnd = (r) => {...};        // every finished match (profile stats)
 *   app.onReject = (reason) => {...};     // room refused us ('started' = results screen / almost over, 'full'); app is disposed by the shell
 *   app.applySettings(settings);          // live settings change
 *   app.dispose();                        // frees GPU memory, sockets, listeners
 */
export interface GameHandle {
  onExit: (() => void) | null;
  onMatchEnd: ((r: MatchResult) => void) | null;
  onReject: ((reason: 'started' | 'full', left: number) => void) | null;
  applySettings(s: Settings): void;
  dispose(): void;
}
