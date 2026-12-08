// Local player profile: name, preferences, settings and lifetime team deathmatch stats (localStorage, no server).
import { DEFAULT_SETTINGS, FPS_CAPS, type Settings, type MatchResult } from './game-api';

const KEY = 'arena.tdm.stats.v1';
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
  matches: number; wins: number; kills: number; deaths: number; assists: number; damage: number; xp: number;
  mvps: number; mostKills: number; bestScore: number; playedMs: number;
}
const EMPTY: Stats = { matches: 0, wins: 0, kills: 0, deaths: 0, assists: 0, damage: 0, xp: 0, mvps: 0, mostKills: 0, bestScore: 0, playedMs: 0 };

export interface Prefs { introSeen: boolean; controlsSeen: boolean }
const DEFAULT_PREFS: Prefs = { introSeen: false, controlsSeen: false };

/** XP needed to go from level n to n+1. */
export const xpForLevel = (n: number) => 600 + 250 * (n - 1);
export function levelInfo(xp: number) {
  let lvl = 1, rest = Math.max(0, Math.floor(xp));
  while (rest >= xpForLevel(lvl) && lvl < 999) { rest -= xpForLevel(lvl); lvl++; }
  return { level: lvl, into: rest, need: xpForLevel(lvl), frac: rest / xpForLevel(lvl) };
}
/** XP for a finished match: personal score, the result and time played */
export function matchXp(r: MatchResult) {
  return Math.round(Math.max(0, r.score) * 1.2 + Math.min(1500, r.damage) * 0.2 + (r.won ? 500 : r.draw ? 250 : 100) + (r.mvp ? 250 : 0) + Math.min(600, r.durMs / 1000) * 0.5);
}

class Profile {
  name: string;
  stats: Stats;
  prefs: Prefs;
  settings: Settings;
  private listeners = new Set<() => void>();

  constructor() {
    this.name = (store.get('name') || '').replace(/[\u0000-\u001f<>&"]/g, '').slice(0, 16);
    if (!this.name) { this.name = 'Soldier' + Math.floor(Math.random() * 900 + 100); store.set('name', this.name); }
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
    const s = this.stats, n = (v: number) => Math.max(0, Math.round(v) || 0);
    s.matches++;
    if (r.won) s.wins++;
    if (r.mvp) s.mvps++;
    s.kills += n(r.kills); s.deaths += n(r.deaths); s.assists += n(r.assists); s.damage += n(r.damage);
    s.mostKills = Math.max(s.mostKills, n(r.kills));
    s.bestScore = Math.max(s.bestScore, n(r.score));
    s.playedMs += n(r.durMs);
    s.xp += matchXp(r);
    store.set(KEY, JSON.stringify(s));
    this.emit();
  }

  get winRate() { return this.stats.matches ? this.stats.wins / this.stats.matches : 0; }
  get avgKills() { return this.stats.matches ? this.stats.kills / this.stats.matches : 0; }
  get kd() { return this.stats.kills / Math.max(1, this.stats.deaths); }
}

export const profile = new Profile();
