export type Phase = 'pre' | 'play' | 'end';

// Client -> Server
export type C2S =
  | { t: 'join'; name: string; token: string; w?: number }
  | { t: 'i'; x: number; y: number; z: number; yaw: number; pitch: number; c?: number } // local state; c = stance 0 stand / 1 crouch / 2 slide
  | { t: 's'; d: number[]; rt: number } // shoot: flat list of pellet dirs [dx,dy,dz,...], rt = render time (lag comp)
  | { t: 'r' } // reload
  | { t: 'sw'; s: number } // switch to slot 0 (primary) / 1 (pistol)
  | { t: 'lo'; w: number } // choose primary weapon (applies on next spawn)
  | { t: 'ping'; c: number };

// Player entry in snapshot: [id, x, y, z, yaw, pitch, hp, alive, mag, reloading, weaponIdx, reserve, stance]
export type PState = number[];
export interface RosterEntry { id: number; name: string; team: number; bot: boolean; k: number; d: number; a: number; s: number }
// Events: ['f', shooter, ox,oy,oz, ex,ey,ez, hitFlesh, weaponIdx] | ['k', killer, victim, head, weaponIdx] | ['h', victim, attacker, dmg]
export type Ev = (string | number)[];

export type S2C =
  | { t: 'welcome'; id: number; team: number; token: string; room: string; map: string; mode: 'online' | 'bots' }
  | { t: 'map'; id: string } // map changed (rotation) -> client rebuilds the world
  | { t: 'full' }
  | { t: 'snap'; st: number; phase: Phase; left: number; sc: [number, number]; p: PState[]; ev: Ev[] }
  | { t: 'roster'; r: RosterEntry[] }
  | { t: 'spawn'; x: number; y: number; z: number; yaw: number; w: number }
  | { t: 'corr'; x: number; y: number; z: number }
  | { t: 'hit'; head: boolean; kill: boolean; dmg: number }
  | { t: 'xp'; kind: 'kill' | 'assist'; xp: number; head: boolean; multi: number; victim: string }
  | { t: 'end'; sc: [number, number]; winner: number; r: RosterEntry[] }
  | { t: 'pong'; c: number; st: number };
