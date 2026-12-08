// Local player profile: name, preferences, settings and lifetime stats (localStorage, no server).
import { DEFAULT_SETTINGS, type Settings, type MatchResult, type Difficulty } from './game-api';
import { MAP_IDS } from '../../shared/maps';

const KEY = 'arena6v6.profile.v1';
const SKEY = 'arena6v6.settings.v1';
const PKEY = 'arena6v6.prefs.v1';

export const store = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode / sandbox */ } },
};
function readJSON<T>(k: string): Partial<T> {
  try { const v = JSON.parse(store.get(k) || 'null'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
const clamp = (v: unknown, lo: number, hi: number, d: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

export interface Stats {
  matches: number; wins: number; losses: number; draws: number;
  kills: number; deaths: number; assists: number; xp: number;
  best: number; mvp: number; maps: Record<string, number>;
}
const EMPTY: Stats = { matches: 0, wins: 0, losses: 0, draws: 0, kills: 0, deaths: 0, assists: 0, xp: 0, best: 0, mvp: 0, maps: {} };

export interface Prefs {
  weapon: number; map: string;
  bots: number; difficulty: Difficulty; duration: number;
  introSeen: boolean;
}
const DEFAULT_PREFS: Prefs = { weapon: 0, map: 'industrial', bots: 11, difficulty: 'normal', duration: 300, introSeen: false };

/** XP needed to go from level n to n+1. */
export const xpForLevel = (n: number) => 600 + 250 * (n - 1);
export function levelInfo(xp: number) {
  let lvl = 1, rest = Math.max(0, Math.floor(xp));
  while (rest >= xpForLevel(lvl) && lvl < 999) { rest -= xpForLevel(lvl); lvl++; }
  return { level: lvl, into: rest, need: xpForLevel(lvl), frac: rest / xpForLevel(lvl) };
}
/** XP earned for a finished match (score already contains kill/assist XP). */
export function matchXp(r: MatchResult) {
  return Math.max(0, Math.round(r.score)) + (r.won === true ? 300 : r.won === null ? 150 : 100) + (r.mvp ? 200 : 0);
}

class Profile {
  name: string;
  stats: Stats;
  prefs: Prefs;
  settings: Settings;
  private listeners = new Set<() => void>();

  constructor() {
    this.name = (store.get('name') || '').slice(0, 16);
    if (!this.name) { this.name = 'Player' + Math.floor(Math.random() * 900 + 100); store.set('name', this.name); }
    const s = readJSON<Stats>(KEY);
    this.stats = { ...EMPTY, ...s, maps: { ...(s.maps && typeof s.maps === 'object' ? s.maps : {}) } };
    const p = readJSON<Prefs>(PKEY);
    const legacyW = store.get('weapon');
    this.prefs = {
      weapon: clamp(p.weapon ?? legacyW, 0, 3, 0) | 0,
      map: MAP_IDS.includes(p.map as string) ? (p.map as string) : DEFAULT_PREFS.map,
      bots: clamp(p.bots, 1, 11, DEFAULT_PREFS.bots) | 0,
      difficulty: (['easy', 'normal', 'hard'] as const).includes(p.difficulty as Difficulty) ? (p.difficulty as Difficulty) : 'normal',
      duration: [180, 300, 600].includes(Number(p.duration)) ? Number(p.duration) : DEFAULT_PREFS.duration,
      introSeen: !!p.introSeen,
    };
    const st = readJSON<Settings>(SKEY);
    const legacyQ = store.get('quality');
    const q = st.quality ?? legacyQ;
    this.settings = {
      quality: (['auto', 'low', 'medium', 'high'] as const).includes(q as Settings['quality']) ? (q as Settings['quality']) : DEFAULT_SETTINGS.quality,
      sens: clamp(st.sens, 0.2, 3, DEFAULT_SETTINGS.sens),
      fov: clamp(st.fov, 65, 100, DEFAULT_SETTINGS.fov),
      volume: clamp(st.volume, 0, 1, DEFAULT_SETTINGS.volume),
      music: clamp(st.music, 0, 1, DEFAULT_SETTINGS.music),
      invertY: typeof st.invertY === 'boolean' ? st.invertY : DEFAULT_SETTINGS.invertY,
      showFps: typeof st.showFps === 'boolean' ? st.showFps : DEFAULT_SETTINGS.showFps,
    };
  }

  onChange(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private emit() { for (const f of this.listeners) f(); }

  setName(n: string) {
    const v = n.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
    if (!v) return;
    this.name = v; store.set('name', v); this.emit();
  }
  setPrefs(p: Partial<Prefs>) {
    this.prefs = { ...this.prefs, ...p };
    store.set(PKEY, JSON.stringify(this.prefs));
    if (p.weapon !== undefined) store.set('weapon', String(this.prefs.weapon));
    this.emit();
  }
  setSettings(s: Partial<Settings>) {
    this.settings = { ...this.settings, ...s };
    store.set(SKEY, JSON.stringify(this.settings));
    this.emit();
  }
  resetSettings() { this.setSettings({ ...DEFAULT_SETTINGS }); }

  record(r: MatchResult) {
    const s = this.stats;
    s.matches++;
    if (r.won === true) s.wins++; else if (r.won === false) s.losses++; else s.draws++;
    s.kills += Math.max(0, r.kills | 0); s.deaths += Math.max(0, r.deaths | 0); s.assists += Math.max(0, r.assists | 0);
    s.xp += matchXp(r);
    s.best = Math.max(s.best, Math.round(r.score) || 0);
    if (r.mvp) s.mvp++;
    if (r.map) s.maps[r.map] = (s.maps[r.map] || 0) + 1;
    store.set(KEY, JSON.stringify(s));
    this.emit();
  }

  get kd() { const s = this.stats; return s.deaths ? s.kills / s.deaths : s.kills; }
  get favoriteMap(): string | null {
    let best: string | null = null, n = 0;
    for (const [k, v] of Object.entries(this.stats.maps)) if (v > n) { n = v; best = k; }
    return best;
  }
}

export const profile = new Profile();
