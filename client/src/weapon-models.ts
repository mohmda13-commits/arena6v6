// Procedural weapon designs (original, stylized: chunky bevelled forms, light lavender steel, painted orange wood,
// charcoal grips), gloved hands, and the standalone showcase model. Four designs, indexed like shared/weapons.ts:
// ar, smg, sniper, shotgun.
// Design space: metres, x = right, y = up, barrel toward -Z; helpers take "f" = forward distance (z = -f).
import * as THREE from 'three';
import { Geo, PAL, side, sect, rrect, rsect, scaleSect, loft, circle, cyl, vcyl, lathe, box, rbox, limb, at, crease, paletteMaterial, studioEnv, type P2 } from './weapon-kit';

const V = (x: number, y: number, f: number) => new THREE.Vector3(x, y, -f);

export interface HandPose {
  side: 1 | -1; // 1 right hand, -1 left hand
  q: THREE.Vector3; // contact point (palm centre touches the gun here)
  palm: THREE.Vector3; // palm normal, from the hand toward the gun
  fingers: THREE.Vector3; // finger direction (before curling)
  curl: number[][]; // 4 fingers (index..pinky) x 3 joints, radians toward the palm
  thumb: [number, number, number]; // yaw away from the palm side, pitch toward the palm, tip curl
  elbow: THREE.Vector3; // sleeve end (off screen)
}
export type MovKind = 'handle' | 'bolt' | 'pump';
export interface WeaponDesign {
  idx: number; id: string;
  body: Geo; glass: Geo; mag: Geo; mov: Geo; stk: Geo; // mag/mov/stk are already re-pivoted around their pivots
  stkPivot: THREE.Vector3; // stock hinge (the viewmodel collapses the stock while aiming so it never fills the view)
  movKind: MovKind; magPivot: THREE.Vector3; movPivot: THREE.Vector3;
  sight: THREE.Vector3; muzzle: THREE.Vector3; eject: THREE.Vector3;
  magGrab: THREE.Vector3; handleGrab: THREE.Vector3; stock: THREE.Vector3;
  handR: HandPose; handL: HandPose;
  shell: 0 | 1 | 2 | 3; // rifle, short (SMG), shotgun hull, magnum
}

function blank(idx: number, id: string, movKind: MovKind): WeaponDesign {
  const z = () => new THREE.Vector3();
  return {
    idx, id, body: new Geo(), glass: new Geo(), mag: new Geo(), mov: new Geo(), stk: new Geo(), stkPivot: z(), movKind, magPivot: z(), movPivot: z(),
    sight: z(), muzzle: z(), eject: z(), magGrab: z(), handleGrab: z(), stock: z(), handR: null!, handL: null!, shell: 0,
  };
}
const rotZcyl = (r: number, h: number, x: number, y: number, f: number, seg = 12) => new THREE.CylinderGeometry(r, r, h, seg).rotateZ(Math.PI / 2).translate(x, y, -f);

// ------------------------------------------------------------------ chunky shape helpers
/** Round the corners of a closed polygon: one radius for all corners or one per corner (0 = keep sharp), `seg` arc segments. */
function fillet(pts: P2, r: number | number[], seg = 2): P2 {
  const n = pts.length, o: P2 = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i], a = pts[(i + n - 1) % n], b = pts[(i + 1) % n], ri = typeof r === 'number' ? r : r[i] ?? 0;
    const ux = a[0] - p[0], uy = a[1] - p[1], vx = b[0] - p[0], vy = b[1] - p[1], lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
    const th = Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (lu * lv || 1))));
    if (ri <= 0 || lu < 1e-6 || lv < 1e-6 || th > Math.PI - 0.05) { o.push(p); continue; }
    const t = Math.min(ri / Math.tan(th / 2), lu * 0.48, lv * 0.48), rr = t * Math.tan(th / 2);
    const bx = ux / lu + vx / lv, by = uy / lu + vy / lv, bl = Math.hypot(bx, by), dc = rr / Math.sin(th / 2);
    const cx = p[0] + (bx / bl) * dc, cy = p[1] + (by / bl) * dc;
    const a0 = Math.atan2(p[1] + (uy / lu) * t - cy, p[0] + (ux / lu) * t - cx);
    let da = Math.atan2(p[1] + (vy / lv) * t - cy, p[0] + (vx / lv) * t - cx) - a0;
    while (da > Math.PI) da -= Math.PI * 2; while (da < -Math.PI) da += Math.PI * 2;
    for (let k = 0; k <= seg; k++) o.push([cx + Math.cos(a0 + (da * k) / seg) * rr, cy + Math.sin(a0 + (da * k) / seg) * rr]);
  }
  return o;
}
/** Chunky side profile: filleted outline (corner radii `r`, `fseg` segments) extruded across X with a generous rounded bevel. */
const S = (pts: P2, width: number, r: number | number[], bevel = width * 0.25, seg = 2, holes?: P2[], fseg = 1) => side(fillet(pts, r, fseg), width, bevel, holes, seg);
/** Part revolved around the barrel axis (profile [radius, forward]); creased normals: chamfers shade round, flats stay crisp. */
const turn = (pts: P2, y = 0, seg = 14) => crease(lathe(pts, y, seg).toNonIndexed(), 0.9);
/** Cylinder along the barrel axis with chamfered (rounded-looking) ends. */
const ccyl = (r: number, len: number, f0: number, y = 0, c = r * 0.25, seg = 14) =>
  turn([[0, f0], [r - c, f0], [r, f0 + c], [r, f0 + len - c], [r - c, f0 + len], [0, f0 + len]], y, seg);
/** Rounded section band (loft) from f0 to f1 with small chamfers at both ends. */
const band = (sec: P2, f0: number, f1: number, ch: number, cx: number, cy: number, k = 0.92) =>
  loft([[f0, scaleSect(sec, k, k, cx, cy)], [f0 + ch, sec], [f1 - ch, sec], [f1, scaleSect(sec, k, k, cx, cy)]]);
/** Faceted (flat shaded) version of a geometry: the low-poly sleeve look. */
const facet = (g: THREE.BufferGeometry, angle = 0.3) => crease(g.index ? g.toNonIndexed() : g, angle);

/** Chunky trigger group (guard loop + blade) between f0 and f0+0.058 under the receiver bottom y0. */
function trigger(B: Geo, f0: number, y0: number, pal: number = PAL.blued) {
  B.add(S([[f0, y0], [f0 + 0.058, y0], [f0 + 0.058, y0 - 0.033], [f0 - 0.01, y0 - 0.033]], 0.011, [0, 0, 0.01, 0.01], 0.0026, 1,
    [fillet([[f0 + 0.005, y0 - 0.004], [f0 + 0.051, y0 - 0.004], [f0 + 0.051, y0 - 0.026], [f0 - 0.001, y0 - 0.026]], [0, 0, 0.006, 0.006], 1)], 1), pal);
  B.add(S([[f0 + 0.018, y0], [f0 + 0.029, y0], [f0 + 0.031, y0 - 0.011], [f0 + 0.024, y0 - 0.023], [f0 + 0.016, y0 - 0.02], [f0 + 0.021, y0 - 0.01]], 0.007,
    [0, 0, 0.003, 0.003, 0.0025, 0.003], 0.002, 1, undefined, 1), PAL.steel);
}
const GRIP_CURL = [[0.45, 1.0, 0.6], [1.5, 1.3, 0.6], [1.52, 1.32, 0.6], [1.55, 1.3, 0.55]];
const UNDER_CURL = [[1.05, 0.95, 0.5], [1.1, 1.0, 0.5], [1.12, 1.0, 0.5], [1.15, 1.0, 0.5]];
function gripHand(q: THREE.Vector3, rake: number, elbow: THREE.Vector3, side: 1 | -1 = 1, curl = GRIP_CURL, thumb: [number, number, number] = [0.55, 0.75, 0.35]): HandPose {
  return { side, q, palm: new THREE.Vector3(-side, 0, 0), fingers: new THREE.Vector3(0, -Math.sin(rake), -Math.cos(rake)), curl, thumb, elbow };
}
function underHand(q: THREE.Vector3, elbow: THREE.Vector3, tilt = 0.35, fwd = 0.55): HandPose {
  return { side: -1, q, palm: new THREE.Vector3(tilt, 1, 0).normalize(), fingers: new THREE.Vector3(1, 0, -fwd).normalize(), curl: UNDER_CURL, thumb: [0.15, -0.05, 0.1], elbow };
}


// ------------------------------------------------------------------ VK-7 Rifle (chunky 7.62 carbine: one-piece wood handguard, ring-hooded front sight)
function ar(): WeaponDesign {
  const d = blank(0, 'ar', 'handle'), B = d.body, sy = 0.05;
  // receiver: rounded box with a wider lower step, domed top cover with a rear latch
  B.add(S([[-0.142, -0.026], [-0.124, -0.044], [0.122, -0.044], [0.13, -0.034], [0.13, 0.02], [-0.142, 0.02]], 0.046, [0.008, 0.014, 0.008, 0.008, 0, 0], 0.007, 2, undefined, 2), PAL.blued);
  B.add(S([[-0.122, -0.047], [0.12, -0.047], [0.12, -0.02], [-0.122, -0.02]], 0.051, 0.006, 0.006, 1), PAL.blued);
  const cov = rsect(0.046, 0.026, 0.003, 0.017, 0, 0.029, 3);
  B.add(band(cov, -0.141, 0.1, 0.008, 0, 0.029, 0.88), PAL.stamped);
  B.add(S([[-0.15, 0.018], [-0.138, 0.018], [-0.138, 0.04], [-0.146, 0.036]], 0.02, 0.004, 0.005, 1), PAL.gunmetal);
  // ejection port with the bolt carrier showing, selector lever (right side)
  B.add(box(0.003, 0.017, 0.074, 0.0222, 0.004, 0.04), PAL.bore);
  B.add(box(0.003, 0.007, 0.068, 0.0232, 0.007, 0.042), PAL.steel);
  B.add(S([[-0.118, 0.001], [-0.106, -0.008], [-0.026, -0.003], [-0.012, -0.013], [-0.006, -0.007], [-0.022, 0.006], [-0.106, 0.01]], 0.004, [0.005, 0, 0, 0.003, 0.003, 0, 0], 0.0013, 1), PAL.steel, at(0.0245, 0, 0));
  B.add(S([[-0.112, -0.03], [0.066, -0.03], [0.066, 0.009], [-0.112, 0.009]], 0.005, 0.006, 0.0016, 1), PAL.stamped, at(-0.0235, 0, 0)); // left side panel
  // trigger guard (long loop), trigger, pistol grip (charcoal)
  B.add(S([[-0.024, -0.046], [0.04, -0.046], [0.04, -0.052], [0.027, -0.075], [-0.012, -0.079], [-0.027, -0.068]], 0.012, [0, 0, 0.004, 0.008, 0.008, 0.006], 0.003, 1,
    [fillet([[-0.016, -0.05], [0.032, -0.05], [0.021, -0.068], [-0.008, -0.072], [-0.019, -0.063]], [0.003, 0.003, 0.005, 0.005, 0.004], 1)]), PAL.blued);
  B.add(S([[0.01, -0.046], [0.021, -0.046], [0.023, -0.057], [0.016, -0.069], [0.009, -0.066], [0.013, -0.057]], 0.008, [0, 0, 0.003, 0.003, 0.0025, 0.003], 0.0022, 1), PAL.steel);
  B.add(S([[-0.057, -0.04], [-0.006, -0.04], [-0.01, -0.054], [-0.03, -0.136], [-0.037, -0.149], [-0.072, -0.151], [-0.083, -0.139], [-0.068, -0.062]], 0.035,
    [0, 0, 0.01, 0.01, 0.01, 0.012, 0.012, 0.014], 0.01), PAL.bakelite);
  // rear sight: chunky ramp block + big U-notch plate (sight point = top of the notch)
  B.add(S([[0.094, 0.016], [0.174, 0.016], [0.174, 0.03], [0.152, 0.042], [0.094, 0.044]], 0.036, [0, 0, 0.006, 0.01, 0.006], 0.006), PAL.blued);
  B.add(sect(fillet([[-0.019, 0.034], [0.019, 0.034], [0.019, sy + 0.001], [0.0055, sy + 0.001], [0.0055, sy - 0.0075], [-0.0055, sy - 0.0075], [-0.0055, sy + 0.001], [-0.019, sy + 0.001]],
    [0, 0, 0.006, 0, 0.003, 0.003, 0, 0.006], 1), 0.008, 0.0805, 0.0018), PAL.steel);
  // one-piece wooden handguard with a palm swell, steel nose cap
  const HG = (w: number, yb: number, yt: number) => rsect(w, yt - yb, 0.019, 0.016, 0, (yb + yt) / 2, 3, w - 0.008);
  B.add(loft([[0.13, HG(0.048, -0.038, 0.027)], [0.142, HG(0.056, -0.044, 0.036)], [0.25, HG(0.061, -0.048, 0.038)], [0.346, HG(0.056, -0.044, 0.036)], [0.358, HG(0.049, -0.039, 0.029)]]), PAL.wood);
  B.add(band(HG(0.052, -0.041, 0.032), 0.354, 0.378, 0.004, 0, -0.0045), PAL.blued);
  // thick barrel + gas tube, gas block with the ring-hooded front sight, slotted muzzle brake
  B.add(cyl(0.0155, 0.14, 0.37, 0, 14), PAL.blued);
  B.add(cyl(0.0115, 0.08, 0.37, 0.028, 12), PAL.blued);
  B.add(S([[0.44, -0.021], [0.5, -0.021], [0.5, 0.026], [0.49, 0.041], [0.452, 0.041], [0.44, 0.034]], 0.036, 0.009, 0.008), PAL.blued);
  const hc = sy - 0.002;
  B.add(sect(circle(0.0178, 12, 0, hc), 0.013, 0.477, 0.002, [circle(0.0124, 12, 0, hc)]), PAL.blued);
  B.add(box(0.0072, sy - 0.036, 0.0055, 0, (sy + 0.036) / 2, 0.4835), PAL.steel);
  B.add(ccyl(0.021, 0.064, 0.506, 0, 0.005, 12), PAL.blued);
  for (const f of [0.525, 0.549]) B.add(box(0.0432, 0.0092, 0.014, 0, 0.001, f), PAL.bore);
  B.add(cyl(0.009, 0.001, 0.5705, 0, 10), PAL.bore);
  // charging handle on the right (animated: racked back)
  d.movPivot.copy(V(0.03, 0.0105, 0.072));
  d.mov.add(box(0.022, 0.008, 0.011, 0.033, 0.0105, 0.072), PAL.steel).add(rotZcyl(0.0095, 0.017, 0.047, 0.0115, 0.072, 12), PAL.steel);
  // big curved steel magazine with a raised panel and a team-coloured floor plate (animated)
  d.magPivot.copy(V(0, -0.04, 0.085));
  const R = 0.4, cf = 0.082, cy0 = -0.04, at0 = (t: number, o: number): [number, number] => [cf + R - (R - o) * Math.cos(t), cy0 - (R - o) * Math.sin(t)];
  const edge = (t0: number, t1: number, o: number, n: number) => Array.from({ length: n }, (_, i) => at0(t0 + (t1 - t0) * (i / (n - 1)), o));
  d.mag.add(side([...edge(0, 0.53, 0.037, 7), ...edge(0, 0.53, -0.038, 7).reverse()], 0.033, 0.007), PAL.blued);
  d.mag.add(side([...edge(0.07, 0.46, 0.012, 5), ...edge(0.07, 0.46, -0.015, 5).reverse()], 0.0365, 0.0022, undefined, 1), PAL.stamped);
  d.mag.add(side(fillet([...edge(0.505, 0.565, 0.041, 2), ...edge(0.505, 0.565, -0.042, 2).reverse()], [0, 0.006, 0.006, 0], 1), 0.038, 0.007), PAL.accent);
  Object.assign(d, { sight: V(0, sy, 0.0845), muzzle: V(0, 0, 0.571), eject: V(0.024, 0.01, 0.04), magGrab: V(0, -0.24, 0.142), handleGrab: V(0.047, 0.0115, 0.072), stock: V(0, -0.069, -0.408), shell: 0 });
  // wooden fixed stock with a charcoal butt pad (collapses while aiming)
  d.stkPivot.copy(V(0, 0, -0.142));
  const SS = (yb: number, yt: number, w: number) => rsect(w, yt - yb, 0.019, 0.013, 0, (yb + yt) / 2, 3, w - 0.006);
  const butt = SS(-0.13, -0.008, 0.052);
  d.stk.add(loft([[-0.394, butt], [-0.3, SS(-0.097, 0.003, 0.05)], [-0.17, SS(-0.05, 0.016, 0.045)], [-0.15, SS(-0.041, 0.017, 0.043)], [-0.13, SS(-0.034, 0.017, 0.042)]]), PAL.wood);
  d.stk.add(band(scaleSect(butt, 1.02, 1.02, 0, -0.069), -0.408, -0.392, 0.004, 0, -0.069, 0.9), PAL.rubber);
  d.handR = gripHand(V(0.019, -0.09, -0.05), 0.3, V(0.15, -0.32, -0.42));
  d.handL = underHand(V(-0.013, -0.047, 0.27), V(-0.24, -0.3, 0.0));
  return d;
}

// ------------------------------------------------------------------ Hornet SMG (chunky tube receiver, slotted shroud, frame stock, wooden foregrip)
function smg(): WeaponDesign {
  const d = blank(1, 'smg', 'handle'), B = d.body, sy = 0.054;
  const tube = rsect(0.05, 0.056, 0.021, 0.021, 0, 0.004, 3), ring = rsect(0.05, 0.056, 0.021, 0.021, 0, 0.004, 2);
  B.add(band(tube, -0.104, 0.166, 0.006, 0, 0.004, 0.9), PAL.blued);
  B.add(band(scaleSect(tube, 1.08, 1.08, 0, 0.004), -0.122, -0.098, 0.005, 0, 0.004, 0.86), PAL.gunmetal); // end cap
  B.add(band(scaleSect(ring, 1.06, 1.06, 0, 0.004), 0.156, 0.174, 0.004, 0, 0.004, 0.9), PAL.gunmetal); // front collar
  B.add(box(0.004, 0.016, 0.046, 0.0235, 0.008, 0.05), PAL.bore); // ejection port
  B.add(box(0.003, 0.006, 0.17, -0.0243, 0.006, 0.035), PAL.bore); // cocking slot (left)
  B.add(S([[-0.078, -0.016], [0.102, -0.016], [0.102, -0.03], [0.092, -0.04], [-0.07, -0.04], [-0.078, -0.032]], 0.036, [0, 0, 0.006, 0.008, 0.008, 0.006], 0.008), PAL.blued);
  // magwell + trigger + grip
  B.add(S([[0.038, -0.03], [0.101, -0.03], [0.103, -0.092], [0.036, -0.092]], 0.04, [0, 0, 0.009, 0.009], 0.009), PAL.blued);
  trigger(B, -0.022, -0.04);
  B.add(S([[-0.077, -0.038], [-0.026, -0.038], [-0.03, -0.052], [-0.048, -0.131], [-0.056, -0.143], [-0.089, -0.145], [-0.098, -0.133], [-0.083, -0.06]], 0.036,
    [0, 0, 0.01, 0.01, 0.01, 0.012, 0.012, 0.014], 0.01, 1), PAL.poly);
  // chunky shroud with three big pill slots, barrel + muzzle nut
  B.add(band(rsect(0.046, 0.04, 0.009, 0.009, 0, 0.002, 2), 0.168, 0.29, 0.006, 0, 0.002, 0.9), PAL.blued);
  for (const f of [0.182, 0.212, 0.242]) B.add(side(fillet([[f, -0.005], [f + 0.022, -0.005], [f + 0.022, 0.009], [f, 0.009]], 0.0069, 1), 0.0468, 0), PAL.bore);
  B.add(cyl(0.011, 0.03, 0.29, 0, 12), PAL.blued);
  B.add(ccyl(0.016, 0.026, 0.298, 0, 0.0045, 10), PAL.gunmetal).add(cyl(0.0068, 0.001, 0.3242, 0, 10), PAL.bore);
  // front: square-hooded post on a ramp; rear: chunky aperture
  B.add(S([[0.254, 0.016], [0.29, 0.016], [0.29, 0.03], [0.268, 0.036], [0.254, 0.032]], 0.016, [0, 0, 0.004, 0.004, 0.004], 0.004, 1), PAL.blued);
  B.add(sect(rrect(0.032, 0.03, 0.008, 0, sy - 0.002), 0.011, 0.27, 0.0018, [rrect(0.022, 0.02, 0.005, 0, sy - 0.002)]), PAL.blued);
  B.add(box(0.007, sy - 0.032, 0.0055, 0, (sy + 0.032) / 2, 0.2755), PAL.steel);
  B.add(S([[-0.108, 0.026], [-0.07, 0.026], [-0.075, 0.04], [-0.102, 0.04]], 0.024, 0.004, 0.005, 1), PAL.blued);
  B.add(sect(rsect(0.036, 0.036, 0.007, 0.015, 0, sy - 0.002, 2), 0.008, -0.094, 0.002, [circle(0.0072, 8, 0, sy)]), PAL.blued);
  // chunky wooden vertical foregrip with finger grooves on a steel mount
  B.add(S([[0.154, -0.022], [0.202, -0.022], [0.202, -0.036], [0.154, -0.036]], 0.028, 0.003, 0.005, 1), PAL.blued);
  B.add(S([[0.156, -0.03], [0.202, -0.03], [0.206, -0.046], [0.199, -0.06], [0.206, -0.075], [0.199, -0.09], [0.206, -0.105], [0.202, -0.118], [0.192, -0.128], [0.162, -0.128], [0.153, -0.118], [0.155, -0.07]], 0.04,
    [0, 0, 0.005, 0.006, 0.005, 0.006, 0.005, 0.008, 0.012, 0.012, 0.008, 0.02], 0.012, 1), PAL.wood);
  B.add(S([[0.157, -0.122], [0.198, -0.122], [0.196, -0.137], [0.159, -0.137]], 0.038, 0.005, 0.008, 1), PAL.blued);
  // cocking knob (left, animated)
  d.movPivot.copy(V(-0.028, 0.006, 0.105));
  d.mov.add(box(0.012, 0.007, 0.01, -0.028, 0.006, 0.105), PAL.steel).add(rotZcyl(0.0088, 0.014, -0.04, 0.006, 0.105, 12), PAL.steel);
  // chunky stick magazine with a raised panel (animated)
  d.magPivot.copy(V(0, -0.05, 0.069));
  d.mag.add(side([[0.044, -0.05], [0.092, -0.05], [0.095, -0.24], [0.047, -0.24]], 0.03, 0.007), PAL.blued);
  d.mag.add(side([[0.06, -0.096], [0.079, -0.096], [0.081, -0.222], [0.062, -0.222]], 0.0335, 0.0015, undefined, 1), PAL.stamped);
  d.mag.add(side(fillet([[0.041, -0.234], [0.099, -0.234], [0.099, -0.252], [0.041, -0.252]], [0, 0, 0.006, 0.006], 1), 0.036, 0.007), PAL.accent);
  // folding frame stock: hinge, open frame, butt plate + pad (collapses while aiming)
  B.add(rotZcyl(0.008, 0.052, 0, -0.012, -0.104, 8), PAL.gunmetal);
  d.stkPivot.copy(V(0, 0, -0.104));
  d.stk.add(S([[-0.098, 0.018], [-0.34, 0.028], [-0.34, -0.084], [-0.104, -0.024], [-0.096, -0.014]], 0.016, [0.004, 0, 0, 0.004, 0.004], 0.005, 1,
    [fillet([[-0.142, 0.006], [-0.326, 0.014], [-0.326, -0.064], [-0.142, -0.017]], 0.006, 1)]), PAL.blued);
  d.stk.add(S([[-0.334, 0.03], [-0.35, 0.03], [-0.35, -0.088], [-0.334, -0.088]], 0.05, 0.005, 0.009, 1), PAL.blued);
  d.stk.add(S([[-0.35, 0.03], [-0.362, 0.029], [-0.362, -0.087], [-0.35, -0.088]], 0.052, [0, 0.006, 0.006, 0], 0.008, 1), PAL.rubber);
  Object.assign(d, { sight: V(0, sy, -0.09), muzzle: V(0, 0, 0.325), eject: V(0.023, 0.01, 0.05), magGrab: V(0, -0.258, 0.07), handleGrab: V(-0.04, 0.006, 0.105), stock: V(0, -0.03, -0.362), shell: 1 });
  d.handR = gripHand(V(0.0185, -0.092, -0.068), 0.28, V(0.15, -0.32, -0.42));
  d.handL = gripHand(V(-0.0205, -0.078, 0.177), 0.05, V(-0.22, -0.34, -0.06), -1, [[1.3, 1.2, 0.5], [1.38, 1.25, 0.55], [1.4, 1.3, 0.55], [1.42, 1.3, 0.5]], [0.45, 0.6, 0.3]);
  return d;
}

// ------------------------------------------------------------------ Longbow .50 (bolt action, orange wood stock, big scope)
function sniper(): WeaponDesign {
  const d = blank(2, 'sniper', 'bolt'), B = d.body, sy = 0.076;
  // round action, recoil lug ring, ejection port, scope base
  B.add(ccyl(0.021, 0.262, -0.132, 0, 0.004, 14), PAL.blued);
  B.add(cyl(0.0228, 0.016, 0.124, 0, 14), PAL.gunmetal);
  B.add(box(0.004, 0.014, 0.075, 0.0192, 0.007, -0.022), PAL.bore);
  B.add(S([[-0.12, 0.016], [0.12, 0.016], [0.12, 0.028], [-0.12, 0.028]], 0.022, 0.004, 0.004, 1), PAL.gunmetal);
  // heavy tapered barrel + chunky ported muzzle brake
  B.add(turn([[0, 0.13], [0.0185, 0.13], [0.0185, 0.24], [0.016, 0.262], [0.0148, 0.716], [0, 0.716]], 0, 14), PAL.blued);
  B.add(S([[0.712, -0.018], [0.804, -0.018], [0.804, 0.018], [0.712, 0.018]], 0.044, 0.007, 0.007), PAL.blued);
  for (const f of [0.728, 0.754, 0.78]) B.add(box(0.0452, 0.019, 0.015, 0, 0, f + 0.0075), PAL.bore);
  B.add(cyl(0.0078, 0.001, 0.8045, 0, 10), PAL.bore);
  // wooden stock: action bed + wrist + pistol grip (body), tapered lofted forend, bottom metal
  B.add(S([[0.15, -0.004], [0.15, -0.064], [-0.034, -0.066], [-0.046, -0.082], [-0.06, -0.12], [-0.066, -0.142], [-0.08, -0.155], [-0.104, -0.157], [-0.116, -0.144], [-0.114, -0.106],
    [-0.122, -0.09], [-0.14, -0.086], [-0.17, -0.087], [-0.17, -0.0185], [-0.15, -0.016], [-0.13, 0.004], [0.13, 0.004]], 0.052,
    [0, 0.015, 0.012, 0, 0, 0.015, 0.015, 0.015, 0.015, 0, 0.015, 0, 0, 0, 0, 0.015, 0], 0.015), PAL.walnut);
  const FE = (w: number, yb: number, yt: number) => rsect(w, yt - yb, 0.021, 0.009, 0, (yb + yt) / 2, 3, w - 0.006);
  B.add(loft([[0.14, FE(0.052, -0.064, -0.002)], [0.3, FE(0.052, -0.059, -0.003)], [0.47, FE(0.048, -0.052, -0.004)], [0.496, FE(0.044, -0.047, -0.006)], [0.508, FE(0.034, -0.038, -0.01)]]), PAL.walnut);
  B.add(S([[-0.046, -0.06], [0.136, -0.06], [0.136, -0.071], [-0.046, -0.071]], 0.036, 0.004, 0.004, 1), PAL.blued);
  trigger(B, -0.034, -0.07);
  // big scope: ocular bell, power ring, tube, objective bell, chunky turrets with team-coloured caps, rings
  B.add(turn([[0, -0.2], [0.024, -0.2], [0.0305, -0.194], [0.032, -0.18], [0.032, -0.142], [0.0275, -0.13], [0.021, -0.11], [0.021, 0.085], [0.0245, 0.104],
    [0.037, 0.152], [0.038, 0.164], [0.038, 0.25], [0.0345, 0.258], [0, 0.258]], sy, 14), PAL.blued);
  B.add(turn([[0.0235, -0.2], [0.0235, -0.214], [0.027, -0.218], [0.0305, -0.214], [0.0305, -0.2]], sy, 12), PAL.rubber).add(cyl(0.033, 0.014, -0.17, sy, 16), PAL.rubber);
  B.add(cyl(0.0245, 0.001, -0.2012, sy, 12), PAL.lens).add(cyl(0.0345, 0.001, 0.2585, sy, 12), PAL.lens);
  B.add(sect(rrect(0.046, 0.046, 0.012, 0, sy), 0.04, -0.005, 0.003), PAL.blued);
  B.add(vcyl(0.0145, 0.026, 0, sy + 0.03, 0.015, 14), PAL.blued).add(vcyl(0.0152, 0.009, 0, sy + 0.046, 0.015, 14), PAL.accent);
  B.add(rotZcyl(0.0145, 0.026, 0.032, sy, 0.015, 14), PAL.blued).add(rotZcyl(0.0152, 0.009, 0.048, sy, 0.015, 14), PAL.accent);
  B.add(rotZcyl(0.0155, 0.02, -0.029, sy, 0.015, 14), PAL.blued);
  for (const f of [-0.074, 0.066]) {
    B.add(ccyl(0.025, 0.022, f, sy, 0.004, 12), PAL.gunmetal);
    B.add(S([[f - 0.002, 0.024], [f + 0.024, 0.024], [f + 0.021, sy - 0.016], [f + 0.001, sy - 0.016]], 0.024, 0.003, 0.004, 1), PAL.gunmetal);
  }
  d.glass.add(cyl(0.0245, 0.0015, -0.2015, sy, 18), PAL.lens).add(cyl(0.0345, 0.0015, 0.2595, sy, 18), PAL.lens);
  // bolt (animated: lift around the bore, then pull back)
  d.movPivot.copy(V(0, 0, -0.06));
  d.mov.add(ccyl(0.0185, 0.044, -0.176, 0, 0.004, 12), PAL.blued).add(cyl(0.0105, 0.022, -0.198, 0.002, 10), PAL.gunmetal);
  d.mov.add(cyl(0.0155, 0.13, -0.13, 0, 14), PAL.steel);
  d.mov.add(limb(V(0.015, 0, -0.1), V(0.05, -0.021, -0.114), 0.0058, 0.005, 8), PAL.steel);
  d.mov.add(new THREE.SphereGeometry(0.0145, 12, 8).translate(0.055, -0.026, 0.116), PAL.poly);
  // detachable box magazine (animated)
  d.magPivot.copy(V(0, -0.061, 0.08));
  d.mag.add(S([[0.05, -0.04], [0.114, -0.04], [0.115, -0.104], [0.049, -0.104]], 0.038, [0, 0, 0.005, 0.005], 0.007), PAL.blued);
  d.mag.add(S([[0.045, -0.1], [0.119, -0.1], [0.119, -0.115], [0.045, -0.115]], 0.042, [0, 0, 0.005, 0.005], 0.007), PAL.accent);
  // butt: raised comb (clears the bolt's travel), left cheekpiece, rubber pad (collapses while aiming)
  d.stkPivot.copy(V(0, 0, -0.15));
  d.stk.add(S([[-0.15, -0.0185], [-0.272, -0.0185], [-0.3, 0.008], [-0.318, 0.02], [-0.43, 0.023], [-0.455, 0.016], [-0.47, 0.006], [-0.472, -0.006], [-0.472, -0.122], [-0.466, -0.132],
    [-0.3, -0.104], [-0.2, -0.091], [-0.15, -0.087]], 0.052, [0, 0.015, 0.015, 0.015, 0.015, 0, 0, 0, 0, 0, 0.015, 0, 0], 0.015), PAL.walnut);
  d.stk.add(S([[-0.3, -0.008], [-0.44, -0.006], [-0.452, -0.028], [-0.44, -0.05], [-0.31, -0.046], [-0.294, -0.026]], 0.012, [0.004, 0.008, 0.008, 0.008, 0.008, 0.008], 0.004, 1), PAL.walnut, at(-0.026, 0, 0));
  d.stk.add(S([[-0.47, 0.009], [-0.492, 0.009], [-0.494, -0.132], [-0.468, -0.134]], 0.054, [0, 0.007, 0.007, 0], 0.008), PAL.rubber);
  Object.assign(d, { sight: V(0, sy, -0.2), muzzle: V(0, 0, 0.804), eject: V(0.022, 0.008, -0.02), magGrab: V(0, -0.117, 0.08), handleGrab: V(0.055, -0.026, -0.116), stock: V(0, -0.062, -0.494), shell: 3 });
  d.handR = gripHand(V(0.0265, -0.107, -0.09), 0.3, V(0.15, -0.34, -0.44));
  d.handL = underHand(V(-0.013, -0.061, 0.25), V(-0.24, -0.3, 0.02));
  return d;
}

// ------------------------------------------------------------------ Breacher 12 (pump action, wood furniture)
function shotgun(): WeaponDesign {
  const d = blank(3, 'shotgun', 'pump'), B = d.body, yb = 0.012, yt = -0.02, sy = 0.042;
  // receiver: ejection + loading ports, flat top rib
  B.add(S([[-0.105, -0.044], [0.16, -0.044], [0.16, 0.03], [0.15, 0.036], [-0.07, 0.036], [-0.1, 0.026], [-0.105, 0.008]], 0.056, [0.01, 0, 0, 0.006, 0.012, 0.012, 0.01], 0.011, 2, undefined, 2), PAL.blued);
  B.add(box(0.012, 0.004, 0.21, 0, 0.0375, 0.045), PAL.stamped);
  B.add(box(0.003, 0.026, 0.076, 0.0272, 0.006, 0.085), PAL.bore);
  B.add(box(0.002, 0.013, 0.05, 0.0282, 0.004, 0.072), PAL.steel);
  B.add(box(0.032, 0.003, 0.1, 0, -0.0445, 0.085), PAL.bore);
  // side saddle with spare shells (left side, visible to the shooter)
  B.add(S([[-0.004, -0.034], [0.124, -0.034], [0.124, 0.022], [-0.004, 0.022]], 0.006, 0.004, 0.0018, 1), PAL.poly, at(-0.031, 0, 0));
  B.add(box(0.0066, 0.006, 0.126, -0.031, 0.0185, 0.06), PAL.accent);
  for (let i = 0; i < 4; i++) { const f = 0.014 + i * 0.03; B.add(vcyl(0.0118, 0.048, -0.0458, 0.003, f, 10), PAL.hull).add(vcyl(0.0124, 0.013, -0.0458, -0.0265, f, 10), PAL.brass); }
  trigger(B, -0.03, -0.044);
  B.add(rotZcyl(0.005, 0.06, 0, -0.037, -0.03, 10), PAL.steel); // cross-bolt safety
  // thick barrel with a solid rib + big brass bead, magazine tube with a chunky cap, barrel clamp
  B.add(cyl(0.0165, 0.452, 0.16, yb, 16), PAL.blued);
  B.add(ccyl(0.0185, 0.018, 0.61, yb, 0.0045, 16), PAL.gunmetal).add(cyl(0.0112, 0.001, 0.6285, yb, 12), PAL.bore);
  B.add(box(0.01, 0.006, 0.45, 0, 0.0305, 0.385), PAL.stamped);
  B.add(box(0.0045, 0.006, 0.007, 0, 0.0365, 0.604), PAL.stamped).add(new THREE.SphereGeometry(0.0062, 10, 8).translate(0, sy, -0.604), PAL.brass);
  B.add(cyl(0.0155, 0.41, 0.16, yt, 14), PAL.blued);
  B.add(ccyl(0.0168, 0.03, 0.57, yt, 0.0045, 14), PAL.gunmetal);
  B.add(S([[0.546, yt - 0.018], [0.566, yt - 0.018], [0.566, yb + 0.008], [0.546, yb + 0.008]], 0.026, 0.005, 0.006, 1), PAL.blued);
  // wooden stock: semi-pistol grip (body) + butt with recoil pad (collapses while aiming)
  B.add(S([[-0.098, 0.024], [-0.098, -0.036], [-0.045, -0.036], [-0.049, -0.052], [-0.062, -0.078], [-0.073, -0.098], [-0.082, -0.108], [-0.098, -0.112], [-0.112, -0.106], [-0.124, -0.09],
    [-0.15, -0.076], [-0.19, -0.074], [-0.19, 0.0015], [-0.15, 0.008], [-0.115, 0.018]], 0.05, [0, 0, 0, 0.012, 0, 0, 0.014, 0.014, 0.014, 0, 0, 0, 0, 0, 0], 0.014, 2, undefined, 2), PAL.wood);
  d.stkPivot.copy(V(0, 0, -0.18));
  d.stk.add(S([[-0.17, 0.0042], [-0.4, -0.011], [-0.406, -0.018], [-0.406, -0.118], [-0.4, -0.126], [-0.19, -0.074], [-0.17, -0.074]], 0.052, [0, 0.015, 0, 0, 0.015, 0, 0], 0.015), PAL.wood);
  d.stk.add(S([[-0.405, -0.013], [-0.432, -0.013], [-0.434, -0.124], [-0.405, -0.126]], 0.054, [0, 0.008, 0.008, 0], 0.008), PAL.rubber);
  // chunky ribbed wooden pump (animated) + action bars
  d.movPivot.copy(V(0, yt, 0.335));
  const P = (s: number) => scaleSect(rsect(0.064, 0.058, 0.024, 0.018, 0, -0.02, 3, 0.06), s, s, 0, -0.02);
  const secs: [number, P2][] = [[0.232, P(0.86)], [0.244, P(1)]];
  for (let i = 0; i < 4; i++) { const f = 0.274 + i * 0.042; secs.push([f - 0.008, P(1)], [f, P(0.92)], [f + 0.008, P(1)]); }
  secs.push([0.426, P(1)], [0.438, P(0.88)]);
  d.mov.add(loft(secs), PAL.wood);
  for (const x of [-0.023, 0.023]) d.mov.add(box(0.003, 0.008, 0.1, x, -0.009, 0.2), PAL.steel);
  // the "mag" is the single shell carried by the left hand during reload
  d.magPivot.copy(V(0, -0.05, 0.08));
  d.mag.add(cyl(0.0118, 0.054, 0.08, -0.05, 10), PAL.hull).add(cyl(0.0124, 0.013, 0.067, -0.05, 10), PAL.brass);
  Object.assign(d, { sight: V(0, sy, -0.06), muzzle: V(0, yb, 0.629), eject: V(0.029, 0.008, 0.085), magGrab: V(0, -0.056, 0.085), handleGrab: V(0, -0.05, 0.335), stock: V(0, -0.07, -0.434), shell: 2 });
  d.handR = gripHand(V(0.0255, -0.082, -0.088), 0.38, V(0.15, -0.32, -0.44));
  d.handL = underHand(V(-0.014, -0.05, 0.335), V(-0.24, -0.3, 0.04));
  return d;
}

const DESIGNS = [ar, smg, sniper, shotgun];
/** Number of weapon designs (indices match shared/weapons.ts WEAPONS). */
export const DESIGN_COUNT = DESIGNS.length;
/** Fresh (uncached) design: geometry builders are consumed by Geo.build(). */
export function design(idx: number): WeaponDesign {
  const d = (DESIGNS[idx] ?? ar)();
  d.mag.translate(-d.magPivot.x, -d.magPivot.y, -d.magPivot.z);
  d.mov.translate(-d.movPivot.x, -d.movPivot.y, -d.movPivot.z);
  d.stk.translate(-d.stkPivot.x, -d.stkPivot.y, -d.stkPivot.z);
  return d;
}

// ------------------------------------------------------------------ hands
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _w = new THREE.Vector3(), _dir = new THREE.Vector3();
const _p = new THREE.Vector3(), _p2 = new THREE.Vector3(), _d = new THREE.Vector3(), _R = new THREE.Matrix4(), _R2 = new THREE.Matrix4();
const FINGER_X = [-0.029, -0.0098, 0.0098, 0.029], FINGER_R = [0.0098, 0.0104, 0.01, 0.009];
const FINGER_L = [[0.04, 0.025, 0.02], [0.044, 0.028, 0.022], [0.041, 0.026, 0.021], [0.032, 0.021, 0.018]];

/** Chunky gloved hand + faceted team-colour sleeve for a pose, appended to `geo` in gun space. Returns the wrist position. */
export function handGeo(geo: Geo, h: HandPose): THREE.Vector3 {
  const s = h.side;
  _z.copy(h.fingers).normalize().negate();
  _y.copy(h.palm).normalize().negate(); _y.addScaledVector(_z, -_y.dot(_z)).normalize();
  _x.crossVectors(_y, _z);
  const palmN = _p2.copy(_y).negate();
  const wrist = new THREE.Vector3().copy(h.q).addScaledVector(palmN, -0.016).addScaledVector(_z, 0.046);
  const M = new THREE.Matrix4().makeBasis(_x, _y, _z).setPosition(wrist);
  const L = (g: THREE.BufferGeometry, pal: number) => geo.add(g, pal, M);
  // palm block + one knuckle pad
  L(rbox(0.082, 0.032, 0.094, 0.013, 0, 0, 0.046, 2), PAL.glove);
  L(rbox(0.07, 0.011, 0.026, 0.005, 0, 0.0165, 0.074, 1), PAL.gloveLeather);
  // fingers
  for (let i = 0; i < 4; i++) {
    _p.set(s * FINGER_X[i], -0.007, -0.084);
    let ang = 0;
    for (let j = 0; j < 3; j++) {
      ang += h.curl[i][j];
      _d.set(0, -Math.sin(ang), -Math.cos(ang));
      const len = FINGER_L[i][j], a = _p.clone(), b = _w.copy(_p).addScaledVector(_d, len).clone();
      L(limb(a, b, FINGER_R[i] * (1 - j * 0.06), FINGER_R[i] * (1 - j * 0.06), 7, true), PAL.glove);
      _p.copy(b);
    }
  }
  // thumb
  const [yaw, pitch, curl] = h.thumb;
  _R.makeRotationY(s * yaw).multiply(_R2.makeRotationX(-pitch));
  _p.set(-s * 0.03, -0.008, -0.022);
  _d.set(0, 0, -1).applyMatrix4(_R);
  const t0 = _p.clone(), t1 = _p.clone().addScaledVector(_d, 0.04);
  L(limb(t0, t1, 0.0118, 0.011, 7, true), PAL.glove);
  _R.multiply(_R2.makeRotationX(-curl));
  _d.set(0, 0, -1).applyMatrix4(_R);
  L(limb(t1, t1.clone().addScaledVector(_d, 0.03), 0.0108, 0.0108, 7, true), PAL.glove);
  // glove cuff, then a chunky faceted team-colour cuff and sleeve toward the elbow (gun space)
  _dir.subVectors(h.elbow, wrist).normalize();
  const W = (k: number) => wrist.clone().addScaledVector(_dir, k);
  geo.add(limb(W(-0.014), W(0.042), 0.036, 0.041, 10), PAL.glove);
  geo.add(facet(limb(W(0.03), W(0.074), 0.052, 0.056, 7)), PAL.sleeveDark);
  geo.add(facet(limb(W(0.068), h.elbow, 0.048, 0.064, 7)), PAL.sleeve);
  return wrist;
}

// ------------------------------------------------------------------ standalone model (menu showcase)
/** Uniform scale so the VK-7 rifle is ~1 unit long; all weapons share it. */
export const SHOWCASE_SCALE = 0.92;
let glassMatShared: THREE.MeshStandardMaterial | null = null;
export function glassMaterial() {
  return (glassMatShared ??= new THREE.MeshStandardMaterial({ color: 0x9fd8ff, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.22, depthWrite: false, envMapIntensity: 1.5 }));
}
export function buildShowcase(idx: number, team: number): THREE.Group {
  const d = design(idx), g = new THREE.Group();
  g.name = `weapon-${d.id}`;
  const all = new Geo();
  all.parts.push(...d.body.parts);
  if (d.id !== 'shotgun') all.addGeo(d.mag, at(d.magPivot.x, d.magPivot.y, d.magPivot.z)); else d.mag.build().dispose();
  all.addGeo(d.mov, at(d.movPivot.x, d.movPivot.y, d.movPivot.z));
  all.addGeo(d.stk, at(d.stkPivot.x, d.stkPivot.y, d.stkPivot.z));
  d.body.parts = [];
  const geo = all.build();
  const glass = d.glass.empty ? null : d.glass.build();
  const bb = geo.boundingBox!, c = bb.getCenter(new THREE.Vector3());
  geo.translate(-c.x, -c.y, -c.z); geo.computeBoundingSphere();
  const mat = paletteMaterial(team, { normalScale: 0.12 });
  const mesh = new THREE.Mesh(geo, mat); mesh.castShadow = mesh.receiveShadow = true; mesh.name = 'body'; g.add(mesh);
  if (glass) {
    glass.translate(-c.x, -c.y, -c.z);
    const gm = new THREE.Mesh(glass, new THREE.MeshStandardMaterial({ color: 0x9fd8ff, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.3, depthWrite: false }));
    gm.name = 'glass'; gm.renderOrder = 1; g.add(gm);
  }
  g.scale.setScalar(SHOWCASE_SCALE);
  g.userData.envMap = studioEnv(); // optional: scene.environment = model.userData.envMap for nicer metal
  return g;
}
