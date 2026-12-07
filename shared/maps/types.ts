// Map data shared by server (collision, LOS, bots, spawns) and client (rendering, minimap, footsteps).
export type Surface = 'concrete' | 'metal' | 'wood' | 'sand' | 'dirt' | 'grass' | 'tile' | 'rock';
export interface Box {
  min: [number, number, number]; max: [number, number, number];
  /** visual material key, interpreted by the map's client builder */
  mat: string;
  color?: number;
  /** footstep surface when standing on it (default derived from mat) */
  surface?: Surface;
  /** skip in the client's generic box mesh (the map builder draws it itself) */
  custom?: boolean;
}
export interface MapTheme {
  skyTop: number; skyHorizon: number; skyGround: number;
  fog: number; fogNear: number; fogFar: number;
  sunDir: [number, number, number]; sunColor: number; sunIntensity: number;
  hemiSky: number; hemiGround: number; hemiIntensity: number;
  exposure: number;
}
export interface MapDef {
  id: string; name: string; nameAr: string; descAr: string;
  /** playable area is [-half, half] on x and z (perimeter walls/blockers must be boxes) */
  half: number;
  boxes: Box[];
  /** spawns[team] = list of [x, z] on the ground */
  spawns: [[number, number][], [number, number][]];
  ground: Surface;
  theme: MapTheme;
  minimap: { bg: string; solid: string; low: string };
}

/** Helper to author maps with boxes. Coordinates: x right, z toward red (+z), y up. */
export class MapBuilder {
  boxes: Box[] = [];
  /** centered box: cx, cz center; w (x size), d (z size), h height, y0 bottom */
  box(cx: number, cz: number, w: number, d: number, h: number, mat: string, y0 = 0, extra: Partial<Box> = {}) {
    const b: Box = { min: [cx - w / 2, y0, cz - d / 2], max: [cx + w / 2, y0 + h, cz + d / 2], mat, ...extra };
    this.boxes.push(b); return b;
  }
  /** add the box and its point-mirror (x,z) -> (-x,-z) for fair team sides */
  both(cx: number, cz: number, w: number, d: number, h: number, mat: string, y0 = 0, extra: Partial<Box> = {}) {
    this.box(cx, cz, w, d, h, mat, y0, extra); this.box(-cx, -cz, w, d, h, mat, y0, extra);
  }
  /** perimeter walls just outside [-half, half] */
  perimeter(half: number, h: number, mat: string, t = 1) {
    this.box(0, -half - t / 2, 2 * half + 2 * t, t, h, mat); this.box(0, half + t / 2, 2 * half + 2 * t, t, h, mat);
    this.box(-half - t / 2, 0, t, 2 * half, h, mat); this.box(half + t / 2, 0, t, 2 * half, h, mat);
  }
  /** straight staircase of n steps rising along +dir axis; returns top height */
  stairs(x: number, z: number, w: number, run: number, rise: number, n: number, axis: 'x' | 'z', sign: 1 | -1, mat: string, y0 = 0) {
    const sd = run / n, sh = rise / n;
    for (let i = 0; i < n; i++) {
      const o = (i + 0.5) * sd * sign;
      if (axis === 'z') this.box(x, z + o, w, sd, sh * (i + 1), mat, y0);
      else this.box(x + o, z, sd, w, sh * (i + 1), mat, y0);
    }
    return y0 + rise;
  }
}
