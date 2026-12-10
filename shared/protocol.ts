// Wire protocol (JSON). Positions are rounded to cm, angles to mrad to keep messages small.
import type { Inv } from './tdm';

export type RoomState = 'lobby' | 'countdown' | 'start' | 'play' | 'end';

// Client -> Server
export type C2S =
  | { t: 'join'; name: string; token: string }
  | { t: 'go' } // private room host: start the countdown
  | { t: 'team'; tm: number } // lobby: switch team (only while it keeps the teams balanced)
  | { t: 'cls'; c: number } // choose the loadout used at the next spawn
  | { t: 'i'; x: number; y: number; z: number; yaw: number; pitch: number; c?: number } // local state; c = stance 0 stand / 1 crouch / 2 slide
  | { t: 's'; d: number[]; rt: number } // shoot: flat list of pellet dirs [dx,dy,dz,...], rt = render time (lag comp)
  | { t: 'r' } // reload
  | { t: 'sw'; s: number } // switch weapon slot (one weapon per loadout: kept for older clients, no effect)
  | { t: 'bots'; on: boolean } // private room host, lobby: fill the free team slots with bots (default on)
  | { t: 'blvl'; l: number } // private room host, lobby: bot difficulty 0 easy .. 3 expert (BOT_LEVELS)
  | { t: 'leave' } // leave the room now
  | { t: 'again' } // results screen: ready for the next match in this room
  | { t: 'ping'; c: number }
  | { t: 'dbg'; c: string; [k: string]: unknown }; // test servers only (ARENA_TEST=1)

/** Player entry in snapshot: [id, x, y, z, yaw, pitch, flags (F_*), weaponIdx or -1, stance] */
export type PState = number[];
/** Events:
 *  ['f', shooter, ox,oy,oz, ex,ey,ez, hitFlesh, weaponIdx]  shot
 *  ['k', killer|0, victim, head, weaponIdx, cause (CAUSE_*), assister|0]  kill
 *  ['s', id, x, y, z, yaw]  (re)spawn
 *  ['j', id, name, team, bot 0/1]  joined the match in progress (people, or a bot filling a slot) / ['x', id] left the match
 *  ['u', team, untilServerMs]  radar sweep for a team */
export type Ev = (string | number)[];
/** results row: [id, name, team, kills, deaths, assists, score, damage, accuracy %, bot 0/1] */
export type ResultRow = [number, string, number, number, number, number, number, number, number, number];
export interface LobbyPlayer { id: number; name: string; tm: number }
/** roster entry: [id, name, team, kills, deaths, assists, score, bot 0/1] */
export type RosterEntry = [number, string, number, number, number, number, number, number];

export type S2C =
  | { t: 'welcome'; id: number; token: string; room: string; pub: boolean; map: string; st: RoomState; max: number; v: string }
  | { t: 'reject'; reason: 'started' | 'full'; left: number }
  | { t: 'lobby'; st: RoomState; left: number; host: number; pl: LobbyPlayer[]; min: number; max: number; ts: number; bots: boolean; bl: number }
  /** match start (or joining / reconnecting mid-match): roster, scores, limits; go = freeze ends, end = time limit (server ms) */
  | { t: 'start'; go: number; end: number; tm: number; pl: RosterEntry[]; sc: [number, number]; lim: number; ra: [number, number] }
  /** your own (re)spawn */
  | { t: 'spawn'; x: number; y: number; z: number; yaw: number; prot: number }
  | { t: 'snap'; st: number; ph: RoomState; p: PState[]; ev: Ev[]; hp: number; sc: [number, number] }
  | { t: 'inv'; inv: Inv }
  | { t: 'corr'; x: number; y: number; z: number }
  | { t: 'hit'; head: boolean; kill: boolean; dmg: number }
  | { t: 'dmg'; from: number; dmg: number; x: number; z: number }
  /** you died: by = killer id (0 none), respawn at server time `at` */
  | { t: 'died'; by: number; byName: string; w: number; head: boolean; cause: number; at: number; hp: number }
  /** win = winning team, -1 draw; mvp = player id */
  | { t: 'end'; win: number; sc: [number, number]; r: ResultRow[]; dur: number; mvp: number; why: 'score' | 'time' | 'forfeit' }
  | { t: 'note'; k: string }
  | { t: 'pong'; c: number; st: number };
