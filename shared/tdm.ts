// Team deathmatch rules (ARENA 6v6), shared by the authoritative server and the client (HUD, prediction, menus).
import { WEAPONS } from './weapons';

export const TDM = {
  MAX_PLAYERS: 12,
  TEAM_SIZE: 6,
  MIN_PLAYERS: 2,
  /** public room: countdown once MIN_PLAYERS wait in the lobby (shorter when many are waiting) */
  LOBBY_SECONDS: 15, LOBBY_BUSY: 8, LOBBY_FULL: 5, BUSY_AT: 6,
  /** public room with bots: one person is enough, the countdown is short */
  LOBBY_BOTS: 10,
  /** private room: countdown after the host presses start */
  PRIVATE_SECONDS: 5,
  /** in-world freeze at match start (players at their team start points) */
  START_SECONDS: 5,
  /** match ends at the score limit (team kills) or when the time runs out */
  SCORE_LIMIT: 50,
  MATCH_MS: 10 * 60_000,
  /** a public room still accepts players joining in progress until this much time is left */
  JOIN_MIN_LEFT_MS: 60_000,
  /** delay between death and respawn; spawn protection afterwards (ends early when you fire) */
  RESPAWN_MS: 4000,
  PROTECT_MS: 2000,
  /** health regeneration after not taking damage for a while */
  REGEN_DELAY_MS: 4500, REGEN_PER_S: 34,
  /** damage dealt within this window before a kill earns an assist */
  ASSIST_MS: 10_000,
  /** kills in a row (without dying) that call in the team radar sweep, and how long it lasts */
  RADAR_STREAK: 4, RADAR_MS: 20_000,
  /** an enemy who fires shows on the minimap this long */
  FIRE_REVEAL_MS: 2200,
  /** results screen, then the room returns to its lobby */
  END_SECONDS: 15,
  /** a player who loses the connection keeps team, score and slot this long */
  RECONNECT_MS: 30_000,
  /** a team with nobody connected for this long during play loses by forfeit */
  FORFEIT_MS: 45_000,
  /** public matchmaking rooms pub-1 .. pub-N */
  PUBLIC_ROOMS: 6,
  /** points for the personal score */
  PTS_KILL: 100, PTS_HEAD: 25, PTS_ASSIST: 50,
};

/** two teams; the client colours them by relation (yours blue, enemies red) */
export const TEAMS = [
  { ar: 'الصقور', en: 'FALCONS' },
  { ar: 'الذئاب', en: 'WOLVES' },
];
export const ALLY_COLOR = '#45a8ff', ENEMY_COLOR = '#ff5148';

/** loadouts: one weapon each (the game has exactly four). Reserve ammo is refilled on every respawn. */
export const CLASSES = [
  { id: 'assault', ar: 'هجوم', en: 'Assault', w: 0, descAr: 'بندقية متوازنة لكل المسافات', descEn: 'Balanced rifle for every range' },
  { id: 'rusher', ar: 'اقتحام', en: 'Rusher', w: 1, descAr: 'رشاش سريع وحركة أسرع', descEn: 'Fast SMG, faster movement' },
  { id: 'sniper', ar: 'قنّاص', en: 'Sniper', w: 2, descAr: 'طلقة قاتلة من بعيد', descEn: 'One-shot power at range' },
  { id: 'breacher', ar: 'مداهمة', en: 'Breacher', w: 3, descAr: 'خرطوش للقتال القريب', descEn: 'Shotgun for close quarters' },
];
/** reserve rounds carried for a weapon at spawn */
/** Bot difficulty levels (0 easy, 1 normal, 2 hard, 3 expert). Skill drives reaction, aim, tracking, turn and run speed;
 *  the multipliers widen the gap between levels: react = reaction time, err = aim error/spread, hear = hearing range,
 *  scan = time between looks around (lower notices you sooner), head = chance to go for the head on a new target. */
export const BOT_LEVELS = [
  { id: 'easy', skill: [0.0, 0.2], react: 2.0, err: 2.1, hear: 0.6, scan: 1.6, head: 0 },
  { id: 'normal', skill: [0.35, 0.6], react: 1, err: 1, hear: 1, scan: 1, head: 0.1 },
  { id: 'hard', skill: [0.6, 0.82], react: 0.78, err: 0.72, hear: 1.25, scan: 0.8, head: 0.3 },
  { id: 'expert', skill: [0.85, 1.0], react: 0.55, err: 0.5, hear: 1.5, scan: 0.6, head: 0.65 },
] as const;
export const BOT_LEVEL_DEFAULT = 1;

export const reserveFor = (w: number) => Math.max(20, WEAPONS[w].mag * 4);

/** player inventory as sent to its owner: slots [weapon idx, rounds in mag, reserve rounds], current slot */
export interface Inv { sl: [number, number, number][]; cur: number; cls: number }

/** player snapshot flags */
export const F_ALIVE = 1, F_DC = 2, F_RELOAD = 4, F_PROT = 8;
/** death causes */
export const CAUSE_GUN = 0, CAUSE_SELF = 1, CAUSE_LEFT = 2;
