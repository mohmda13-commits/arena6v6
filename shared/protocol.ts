// Client -> Server
export type C2S =
  | { t: 'join'; name: string; token: string }
  | { t: 'i'; x: number; y: number; z: number; yaw: number; pitch: number } // local state
  | { t: 's'; dx: number; dy: number; dz: number; rt: number } // shoot (rt = render time, for lag comp)
  | { t: 'r' } // reload
  | { t: 'ping'; c: number };

// Player entry in snapshot: [id, x, y, z, yaw, pitch, hp, alive, ammo, reloading]
export type PState = [number, number, number, number, number, number, number, number, number, number];
export interface RosterEntry { id: number; name: string; team: number; bot: boolean; k: number; d: number }
// Events: ['f', shooter, ox,oy,oz, ex,ey,ez] fire | ['k', killer, victim, head] | ['h', victim, attacker, dmg]
export type Ev = (string | number)[];

export type S2C =
  | { t: 'welcome'; id: number; team: number; token: string; room: string }
  | { t: 'full' }
  | { t: 'snap'; st: number; phase: 'play' | 'end'; left: number; sc: [number, number]; p: PState[]; ev: Ev[] }
  | { t: 'roster'; r: RosterEntry[] }
  | { t: 'spawn'; x: number; y: number; z: number; yaw: number }
  | { t: 'corr'; x: number; y: number; z: number }
  | { t: 'hit'; head: boolean; kill: boolean }
  | { t: 'end'; sc: [number, number]; winner: number; r: RosterEntry[] }
  | { t: 'pong'; c: number; st: number };
