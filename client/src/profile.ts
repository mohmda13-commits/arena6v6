// Local player profile: name, preferences, settings and lifetime battle royale stats (localStorage, no server).
import { DEFAULT_SETTINGS, FPS_CAPS, type Settings, type MatchResult } from './game-api';

const KEY = 'arena.br.stats.v1';
const SKEY = 'arena.br.settings.v1';
const PKEY = 'arena.br.prefs.v1';

export const store = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode / sandbox */ } },
};
function readJSON<T>(k: string): Partial<T> {
  try { const v = JSON.parse(store.get(k) || 'null'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
const clamp = (v: unknown, lo: number, hi: number, d: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

export interface Stats {
  matches: number; wins: number; top3: number; kills: number; damage: number; xp: number;
  bestPlace: number; // 0 = none yet
  mostKills: number; survivedMs: number;
}
const EMPTY: Stats = { matches: 0, wins: 0, top3: 0, kills: 0, damage: 0, xp: 0, bestPlace: 0, mostKills: 0, survivedMs: 0 };

export interface Prefs { introSeen: boolean; controlsSeen: boolean }
const DEFAULT_PREFS: Prefs = { introSeen: false, controlsSeen: false };

/** XP needed to go from level n to n+1. */
export const xpForLevel = (n: number) => 600 + 250 * (n - 1);
export function levelInfo(xp: number) {
  let lvl = 1, rest = Math.max(0, Math.floor(xp));
  while (rest >= xpForLevel(lvl) && lvl < 999) { rest -= xpForLevel(lvl); lvl++; }
  return { level: lvl, into: rest, need: xpForLevel(lvl), frac: rest / xpForLevel(lvl) };
}
/** XP for a finished match: kills, placement (relative to the lobby size) and survival time */
export function matchXp(r: MatchResult) {
  const rank = r.n > 1 ? 1 - (r.place - 1) / (r.n - 1) : 1; // 1 = winner, 0 = first out
  return Math.round(r.kills * 120 + Math.min(1500, r.damage) * 0.3 + rank * 300 + (r.won ? 400 : 0) + Math.min(480, r.survivedMs / 1000) * 0.5);
}

class Profile {
  name: string;
  stats: Stats;
  prefs: Prefs;
  settings: Settings;
  private listeners = new Set<() => void>();

  constructor() {
    this.name = (store.get('name') || '').replace(/[\u0000-\u001f<>&"]/g, '').slice(0, 16);
    if (!this.name) { this.name = 'Survivor' + Math.floor(Math.random() * 900 + 100); store.set('name', this.name); }
    const s = readJSON<Stats>(KEY);
    this.stats = { ...EMPTY };
    for (const k of Object.keys(EMPTY) as (keyof Stats)[]) this.stats[k] = clamp(s[k], 0, 1e12, 0);
    const p = readJSON<Prefs>(PKEY);
    this.prefs = { introSeen: !!p.introSeen, controlsSeen: !!p.controlsSeen };
    const st = readJSON<Settings>(SKEY), D = DEFAULT_SETTINGS;
    this.settings = {
      quality: (['auto', 'low', 'medium', 'high', 'ultra'] as const).includes(st.quality as Settings['quality']) ? (st.quality as Settings['quality']) : D.quality,
      fpsCap: FPS_CAPS.includes(Number(st.fpsCap)) ? Number(st.fpsCap) : D.fpsCap,
      dynRes: typeof st.dynRes === 'boolean' ? st.dynRes : D.dynRes,
      sens: clamp(st.sens, 0.2, 3, D.sens),
      touchSens: clamp(st.touchSens, 0.2, 3, D.touchSens),
      adsSens: clamp(st.adsSens, 0.3, 1.5, D.adsSens),
      fov: clamp(st.fov, 65, 100, D.fov),
      volume: clamp(st.volume, 0, 1, D.volume),
      music: clamp(st.music, 0, 1, D.music),
      invertY: typeof st.invertY === 'boolean' ? st.invertY : D.invertY,
      showFps: typeof st.showFps === 'boolean' ? st.showFps : D.showFps,
      lang: st.lang === 'en' || st.lang === 'ar' ? st.lang : (navigator.language || '').toLowerCase().startsWith('ar') || !navigator.language ? 'ar' : D.lang,
    };
  }

  onChange(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private emit() { for (const f of this.listeners) f(); }

  setName(n: string) {
    const v = n.replace(/[\u0000-\u001f<>&"]/g, '').trim().slice(0, 16);
    if (!v) return;
    this.name = v; store.set('name', v); this.emit();
  }
  setPrefs(p: Partial<Prefs>) { this.prefs = { ...this.prefs, ...p }; store.set(PKEY, JSON.stringify(this.prefs)); this.emit(); }
  setSettings(s: Partial<Settings>) { this.settings = { ...this.settings, ...s }; store.set(SKEY, JSON.stringify(this.settings)); this.emit(); }
  resetSettings() { this.setSettings({ ...DEFAULT_SETTINGS, lang: this.settings.lang }); }

  record(r: MatchResult) {
    const s = this.stats;
    s.matches++;
    if (r.won) s.wins++;
    if (r.place <= 3) s.top3++;
    s.kills += Math.max(0, r.kills | 0);
    s.damage += Math.max(0, Math.round(r.damage));
    s.mostKills = Math.max(s.mostKills, r.kills | 0);
    s.bestPlace = s.bestPlace ? Math.min(s.bestPlace, r.place) : r.place;
    s.survivedMs += Math.max(0, r.survivedMs);
    s.xp += matchXp(r);
    store.set(KEY, JSON.stringify(s));
    this.emit();
  }
  get winRate() { return this.stats.matches ? this.stats.wins / this.stats.matches : 0; }
  get avgKills() { return this.stats.matches ? this.stats.kills / this.stats.matches : 0; }
}

export const profile = new Profile();
