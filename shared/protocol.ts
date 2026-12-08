// Wire protocol (JSON). Positions are rounded to cm, angles to mrad to keep messages small.
import type { Inv, ItemTuple } from './br';

export type RoomState = 'lobby' | 'countdown' | 'start' | 'play' | 'end';

// Client -> Server
export type C2S =
  | { t: 'join'; name: string; token: string }
  | { t: 'go' } // private room host: start the countdown
  | { t: 'i'; x: number; y: number; z: number; yaw: number; pitch: number; c?: number } // local state; c = stance 0 stand / 1 crouch / 2 slide
  | { t: 's'; d: number[]; rt: number } // shoot: flat list of pellet dirs [dx,dy,dz,...], rt = render time (lag comp)
  | { t: 'r' } // reload
  | { t: 'sw'; s: number } // switch to weapon slot 0 / 1
  | { t: 'pk'; id: number } // pick up ground item
  | { t: 'use'; h: number } // start using a heal (HEALS index)
  | { t: 'cx' } // cancel heal
  | { t: 'leave' } // leave the match now (eliminated if alive)
  | { t: 'again' } // results screen: ready for the next match in this room
  | { t: 'ping'; c: number }
  | { t: 'dbg'; c: string; [k: string]: unknown }; // test servers only (ARENA_TEST=1)

/** Player entry in snapshot: [id, x, y, z, yaw, pitch, flags (F_*), weaponIdx or -1, stance, rarity] */
export type PState = number[];
/** Events: ['f', shooter, ox,oy,oz, ex,ey,ez, hitFlesh, weaponIdx] | ['k', killer|0, victim, head, weaponIdx, cause 0 gun / 1 zone / 2 left]
 *  | ['L', ...ItemTuple] item added/updated | ['R', itemId] item removed */
export type Ev = (string | number)[];
/** results row: [id, name, place, kills, damage, survived ms, accuracy %] */
export type ResultRow = [number, string, number, number, number, number, number];
export interface LobbyPlayer { id: number; name: string }

export type S2C =
  | { t: 'welcome'; id: number; token: string; room: string; pub: boolean; map: string; st: RoomState; max: number; v: string }
  | { t: 'reject'; reason: 'started' | 'full'; left: number }
  | { t: 'lobby'; st: RoomState; left: number; host: number; pl: LobbyPlayer[]; min: number; max: number }
  | { t: 'start'; go: number; n: number; pl: [number, string, number][]; x: number; y: number; z: number; yaw: number }
  | { t: 'snap'; st: number; ph: RoomState; al: number; p: PState[]; ev: Ev[]; y: [number, number]; sp?: [number, number, number][] }
  | { t: 'inv'; inv: Inv }
  | { t: 'loot'; it: ItemTuple[] }
  | { t: 'zone'; i: number; a: [number, number, number]; b: [number, number, number]; t0: number; t1: number; dps: number }
  | { t: 'corr'; x: number; y: number; z: number }
  | { t: 'hit'; head: boolean; kill: boolean; dmg: number; ab: number; brk: boolean }
  | { t: 'dmg'; from: number; dmg: number; x: number; z: number }
  | { t: 'elim'; by: number; byName: string; cause: number; place: number; n: number }
  | { t: 'end'; win: number[]; r: ResultRow[]; n: number; dur: number }
  | { t: 'note'; k: string }
  | { t: 'pong'; c: number; st: number };
