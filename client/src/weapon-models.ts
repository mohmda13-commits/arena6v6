// Procedural low-poly weapon designs (original), gloved hands, and the standalone showcase model.
// Design space: metres, x = right, y = up, barrel toward -Z; helpers take "f" = forward distance (z = -f).
import * as THREE from 'three';
import { Geo, PAL, side, sect, rrect, circle, cyl, vcyl, lathe, box, rbox, rail, limb, at, paletteMaterial, studioEnv } from './weapon-kit';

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
export type MovKind = 'handle' | 'bolt' | 'pump' | 'slide';
export interface WeaponDesign {
  idx: number; id: string;
  body: Geo; glass: Geo; mag: Geo; mov: Geo; stk: Geo; // mag/mov/stk are already re-pivoted around their pivots
  stkPivot: THREE.Vector3; // stock hinge (the viewmodel collapses the stock while aiming so it never fills the view)
  movKind: MovKind; magPivot: THREE.Vector3; movPivot: THREE.Vector3;
  sight: THREE.Vector3; muzzle: THREE.Vector3; eject: THREE.Vector3;
  magGrab: THREE.Vector3; handleGrab: THREE.Vector3; stock: THREE.Vector3;
  handR: HandPose; handL: HandPose;
  shell: 0 | 1 | 2 | 3; // rifle, pistol, shotgun hull, magnum
}

function blank(idx: number, id: string, movKind: MovKind): WeaponDesign {
  const z = () => new THREE.Vector3();
  return {
    idx, id, body: new Geo(), glass: new Geo(), mag: new Geo(), mov: new Geo(), stk: new Geo(), stkPivot: z(), movKind, magPivot: z(), movPivot: z(),
    sight: z(), muzzle: z(), eject: z(), magGrab: z(), handleGrab: z(), stock: z(), handR: null!, handL: null!, shell: 0,
  };
}
const rotZcyl = (r: number, h: number, x: number, y: number, f: number, seg = 12) => new THREE.CylinderGeometry(r, r, h, seg).rotateZ(Math.PI / 2).translate(x, y, -f);

/** Standard trigger group (guard loop + blade) between f0 and f0+0.055 under the receiver bottom y0. */
function trigger(B: Geo, f0: number, y0: number, pal: number = PAL.gunmetal) {
  B.add(side([[f0, y0], [f0 + 0.056, y0], [f0 + 0.056, y0 - 0.03], [f0 - 0.008, y0 - 0.03]], 0.01, 0.002,
    [[[f0 + 0.005, y0 - 0.005], [f0 + 0.05, y0 - 0.005], [f0 + 0.05, y0 - 0.024], [f0 - 0.001, y0 - 0.024]]]), pal);
  B.add(side([[f0 + 0.018, y0], [f0 + 0.026, y0], [f0 + 0.028, y0 - 0.011], [f0 + 0.022, y0 - 0.02], [f0 + 0.017, y0 - 0.017], [f0 + 0.02, y0 - 0.01]], 0.006, 0.0015), PAL.steel);
}
const GRIP_CURL = [[0.45, 1.0, 0.6], [1.5, 1.3, 0.6], [1.52, 1.32, 0.6], [1.55, 1.3, 0.55]];
const UNDER_CURL = [[1.05, 0.95, 0.5], [1.1, 1.0, 0.5], [1.12, 1.0, 0.5], [1.15, 1.0, 0.5]];
function gripHand(q: THREE.Vector3, rake: number, elbow: THREE.Vector3, side: 1 | -1 = 1, curl = GRIP_CURL, thumb: [number, number, number] = [0.55, 0.75, 0.35]): HandPose {
  return { side, q, palm: new THREE.Vector3(-side, 0, 0), fingers: new THREE.Vector3(0, -Math.sin(rake), -Math.cos(rake)), curl, thumb, elbow };
}
function underHand(q: THREE.Vector3, elbow: THREE.Vector3, tilt = 0.35, fwd = 0.55): HandPose {
  return { side: -1, q, palm: new THREE.Vector3(tilt, 1, 0).normalize(), fingers: new THREE.Vector3(1, 0, -fwd).normalize(), curl: UNDER_CURL, thumb: [0.15, -0.05, 0.1], elbow };
}

// ------------------------------------------------------------------ VK-7 Rifle
function ar(): WeaponDesign {
  const d = blank(0, 'ar', 'handle'), B = d.body, sy = 0.074;
  B.add(side([[-0.13, -0.012], [0.2, -0.012], [0.2, 0.034], [-0.12, 0.034], [-0.13, 0.026]], 0.046, 0.004), PAL.gunmetal);
  B.add(box(0.002, 0.016, 0.07, 0.0232, 0.009, 0.045), PAL.poly); // ejection port
  B.add(box(0.0016, 0.019, 0.074, 0.0236, 0.009, 0.045), PAL.anodized);
  B.add(rbox(0.01, 0.014, 0.024, 0.003, 0.026, 0.017, -0.065), PAL.anodized); // forward assist
  B.add(side([[-0.1, -0.012], [0.185, -0.012], [0.185, -0.026], [0.15, -0.044], [-0.005, -0.044], [-0.03, -0.04], [-0.1, -0.036]], 0.044, 0.004), PAL.anodized);
  B.add(side([[0.055, -0.038], [0.142, -0.038], [0.144, -0.088], [0.058, -0.088]], 0.04, 0.004), PAL.anodized); // magwell
  B.add(box(0.041, 0.006, 0.01, 0, -0.052, 0.04), PAL.steelWorn); // mag release
  B.add(side([[-0.042, -0.042], [-0.002, -0.042], [-0.03, -0.135], [-0.07, -0.142], [-0.078, -0.13], [-0.058, -0.06]], 0.032, 0.007), PAL.poly); // grip
  trigger(B, -0.006, -0.044, PAL.anodized);
  B.add(rbox(0.006, 0.008, 0.016, 0.002, -0.024, -0.02, -0.01), PAL.steelWorn); // safety
  // stock
  d.stkPivot.copy(V(0, 0.004, -0.12));
  d.stk.add(cyl(0.015, 0.2, -0.32, 0.004, 14), PAL.anodized);
  d.stk.add(side([[-0.2, 0.03], [-0.345, 0.034], [-0.35, -0.075], [-0.335, -0.08], [-0.27, -0.035], [-0.2, -0.024]], 0.042, 0.006), PAL.poly);
  d.stk.add(side([[-0.35, 0.036], [-0.366, 0.036], [-0.366, -0.083], [-0.35, -0.079]], 0.045, 0.004), PAL.rubber);
  d.stk.add(box(0.0428, 0.005, 0.08, 0, 0.012, -0.275), PAL.accent);
  // handguard + rail
  B.add(sect(rrect(0.056, 0.058, 0.012, 0, 0.003), 0.31, 0.2, 0.004), PAL.gunmetal);
  for (let i = 0; i < 4; i++) B.add(box(0.0575, 0.008, 0.032, 0, -0.004, 0.245 + i * 0.065), PAL.poly);
  for (let i = 0; i < 3; i++) B.add(box(0.016, 0.0595, 0.03, 0, 0.003, 0.27 + i * 0.07), PAL.poly);
  B.add(sect(rrect(0.0585, 0.0605, 0.012, 0, 0.003), 0.01, 0.495, 0.001), PAL.accent);
  rail(B, 0.62, -0.12, 0.034);
  B.add(side([[0.4, -0.025], [0.445, -0.025], [0.437, -0.048], [0.418, -0.048]], 0.022, 0.004), PAL.poly); // handstop
  // barrel + compensator
  B.add(cyl(0.0105, 0.17, 0.505, 0, 12), PAL.steel);
  B.add(lathe([[0.006, 0.7], [0.006, 0.72], [0.013, 0.722], [0.017, 0.716], [0.017, 0.671], [0.0155, 0.665], [0.0105, 0.665]], 0, 14), PAL.gunmetal);
  for (const f of [0.68, 0.693, 0.706]) { B.add(box(0.036, 0.006, 0.006, 0, 0, f), PAL.poly); B.add(box(0.006, 0.01, 0.006, 0, 0.014, f), PAL.poly); }
  // folded backup sights
  B.add(rbox(0.016, 0.008, 0.026, 0.002, 0, 0.046, 0.47), PAL.anodized); B.add(rbox(0.02, 0.008, 0.026, 0.002, 0, 0.046, -0.095), PAL.anodized);
  // red-dot sight
  B.add(rbox(0.028, 0.012, 0.052, 0.002, 0, 0.046, 0.03), PAL.gunmetal);
  B.add(sect(rrect(0.044, 0.042, 0.011, 0, sy), 0.045, 0.008, 0.003, [rrect(0.034, 0.031, 0.007, 0, sy)]), PAL.gunmetal);
  B.add(sect(rrect(0.046, 0.008, 0.003, 0, sy + 0.022), 0.02, 0.035, 0.002), PAL.gunmetal); // hood
  B.add(rotZcyl(0.0075, 0.008, 0.026, sy - 0.004, 0.025), PAL.accent);
  B.add(box(0.0022, 0.0022, 0.001, 0, sy, 0.0385), PAL.dotRed);
  d.glass.add(box(0.034, 0.031, 0.0015, 0, sy, 0.041), PAL.lens);
  // charging handle (animated)
  d.movPivot.copy(V(0, 0.028, -0.125));
  d.mov.add(box(0.05, 0.007, 0.016, 0, 0.028, -0.134), PAL.gunmetal).add(box(0.01, 0.009, 0.016, -0.027, 0.028, -0.136), PAL.anodized);
  // curved polymer magazine (animated)
  d.magPivot.copy(V(0, -0.044, 0.099));
  d.mag.add(side([[0.064, -0.044], [0.134, -0.044], [0.15, -0.13], [0.178, -0.212], [0.108, -0.226], [0.088, -0.135]], 0.026, 0.004), PAL.tan);
  d.mag.add(side([[0.104, -0.218], [0.184, -0.204], [0.188, -0.224], [0.106, -0.24]], 0.03, 0.004), PAL.poly);
  for (let i = 0; i < 3; i++) d.mag.add(box(0.0272, 0.004, 0.05, 0, -0.1 - i * 0.03, 0.115 + i * 0.012), PAL.tanDark);
  Object.assign(d, { sight: V(0, sy, 0.0385), muzzle: V(0, 0, 0.73), eject: V(0.026, 0.009, 0.045), magGrab: V(0, -0.236, 0.145), handleGrab: V(-0.03, 0.03, -0.14), stock: V(0, -0.02, -0.366), shell: 0 });
  d.handR = gripHand(V(0.017, -0.09, -0.052), 0.29, V(0.15, -0.32, -0.42));
  d.handL = underHand(V(-0.012, -0.028, 0.33), V(-0.24, -0.3, 0.02));
  return d;
}

// ------------------------------------------------------------------ Hornet SMG
function smg(): WeaponDesign {
  const d = blank(1, 'smg', 'handle'), B = d.body, sy = 0.068;
  B.add(side([[-0.11, -0.046], [0.15, -0.046], [0.2, -0.014], [0.2, 0.026], [0.17, 0.034], [-0.11, 0.034], [-0.12, 0.02], [-0.12, -0.03]], 0.05, 0.006), PAL.polyGray);
  B.add(side([[-0.105, 0.028], [0.165, 0.028], [0.165, 0.042], [-0.1, 0.042]], 0.044, 0.003), PAL.gunmetal);
  rail(B, 0.22, -0.08, 0.042);
  B.add(box(0.002, 0.014, 0.05, 0.0252, 0.012, 0.06), PAL.poly);
  B.add(box(0.002, 0.006, 0.12, -0.0252, 0.02, 0.09), PAL.poly); // charging slot
  for (let i = 0; i < 3; i++) B.add(box(0.0505, 0.003, 0.05, 0, -0.03 + i * 0.008, 0.16), PAL.poly); // vents
  // integral suppressor
  B.add(lathe([[0.007, 0.395], [0.007, 0.405], [0.021, 0.405], [0.025, 0.392], [0.025, 0.21], [0.021, 0.198], [0.012, 0.198]], 0.006, 18), PAL.gunmetal);
  B.add(cyl(0.0258, 0.012, 0.228, 0.006, 18), PAL.accent);
  for (const f of [0.3, 0.32, 0.34, 0.36]) B.add(cyl(0.0256, 0.003, f, 0.006, 18), PAL.poly);
  // vertical foregrip
  B.add(box(0.022, 0.01, 0.07, 0, -0.05, 0.13), PAL.gunmetal);
  B.add(rbox(0.03, 0.09, 0.034, 0.012, 0, -0.098, 0.13), PAL.poly);
  B.add(rbox(0.035, 0.012, 0.039, 0.005, 0, -0.144, 0.13), PAL.polyGray);
  // grip, trigger, magwell
  B.add(side([[-0.058, -0.044], [-0.02, -0.044], [-0.045, -0.13], [-0.084, -0.136], [-0.092, -0.124], [-0.074, -0.058]], 0.03, 0.007), PAL.poly);
  trigger(B, -0.022, -0.046, PAL.polyGray);
  B.add(side([[0.03, -0.04], [0.082, -0.04], [0.084, -0.066], [0.028, -0.066]], 0.032, 0.004), PAL.polyGray);
  // folding wire stock
  B.add(rbox(0.05, 0.03, 0.03, 0.006, 0, -0.01, -0.118), PAL.polyGray);
  d.stkPivot.copy(V(0, 0, -0.12));
  d.stk.add(box(0.006, 0.006, 0.21, 0.018, 0.012, -0.215), PAL.steel).add(box(0.006, 0.006, 0.21, -0.018, 0.012, -0.215), PAL.steel);
  d.stk.add(box(0.006, 0.006, 0.2, 0, -0.038, -0.215), PAL.steel);
  d.stk.add(rbox(0.046, 0.1, 0.016, 0.006, 0, -0.018, -0.322), PAL.rubber);
  // holo sight with ring reticle
  B.add(rbox(0.03, 0.012, 0.056, 0.002, 0, 0.047, 0.026), PAL.gunmetal);
  B.add(sect(rrect(0.042, 0.036, 0.012, 0, sy), 0.05, 0.0, 0.003, [rrect(0.034, 0.028, 0.008, 0, sy)]), PAL.gunmetal);
  B.add(new THREE.TorusGeometry(0.0055, 0.00045, 4, 28).translate(0, sy, -0.0365), PAL.dotRed);
  B.add(box(0.0016, 0.0016, 0.001, 0, sy, 0.0365), PAL.dotRed);
  B.add(rbox(0.012, 0.01, 0.02, 0.003, 0.024, sy - 0.01, 0.012), PAL.polyGray);
  d.glass.add(box(0.034, 0.028, 0.0015, 0, sy, 0.039), PAL.lens);
  // side charging handle (animated)
  d.movPivot.copy(V(-0.03, 0.02, 0.14));
  d.mov.add(box(0.012, 0.01, 0.018, -0.031, 0.02, 0.14), PAL.gunmetal).add(rotZcyl(0.007, 0.012, -0.041, 0.02, 0.14), PAL.poly);
  // straight magazine (animated)
  d.magPivot.copy(V(0, -0.044, 0.055));
  d.mag.add(side([[0.036, -0.044], [0.074, -0.044], [0.082, -0.205], [0.044, -0.205]], 0.024, 0.003), PAL.poly);
  d.mag.add(side([[0.04, -0.2], [0.088, -0.2], [0.088, -0.216], [0.04, -0.216]], 0.028, 0.003), PAL.accent);
  Object.assign(d, { sight: V(0, sy, 0.0365), muzzle: V(0, 0.006, 0.41), eject: V(0.026, 0.012, 0.06), magGrab: V(0, -0.222, 0.064), handleGrab: V(-0.052, 0.02, 0.14), stock: V(0, -0.02, -0.33), shell: 1 });
  d.handR = gripHand(V(0.016, -0.09, -0.068), 0.28, V(0.15, -0.32, -0.42));
  d.handL = gripHand(V(-0.016, -0.1, 0.122), 0.05, V(-0.22, -0.34, -0.06), -1, [[1.3, 1.2, 0.5], [1.38, 1.25, 0.55], [1.4, 1.3, 0.55], [1.42, 1.3, 0.5]], [0.45, 0.6, 0.3]);
  return d;
}

// ------------------------------------------------------------------ Longbow .50 (bolt action)
function sniper(): WeaponDesign {
  const d = blank(2, 'sniper', 'bolt'), B = d.body, sy = 0.078;
  B.add(cyl(0.019, 0.25, -0.12, 0.004, 16), PAL.gunmetal);
  B.add(box(0.002, 0.016, 0.06, 0.0185, 0.012, -0.01), PAL.poly);
  B.add(side([[-0.145, -0.008], [0.16, -0.008], [0.16, -0.05], [0.11, -0.056], [-0.02, -0.056], [-0.145, -0.046]], 0.054, 0.006), PAL.tan);
  B.add(sect(rrect(0.058, 0.06, 0.016, 0, 0), 0.37, 0.15, 0.004), PAL.tan);
  for (let i = 0; i < 5; i++) B.add(box(0.0595, 0.012, 0.036, 0, 0.002, 0.2 + i * 0.062), PAL.tanDark);
  B.add(sect(rrect(0.0596, 0.0616, 0.016, 0, 0), 0.012, 0.5, 0.001), PAL.accent);
  rail(B, 0.26, -0.115, 0.022);
  B.add(cyl(0.0135, 0.37, 0.5, 0.004, 14), PAL.steel);
  for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2 + Math.PI / 4; B.add(box(0.004, 0.004, 0.3, Math.sin(a) * 0.0122, 0.004 + Math.cos(a) * 0.0122, 0.68), PAL.poly); }
  B.add(sect(rrect(0.044, 0.036, 0.008, 0, 0.004), 0.08, 0.86, 0.003), PAL.gunmetal);
  for (const f of [0.876, 0.897, 0.918]) B.add(box(0.046, 0.022, 0.011, 0, 0.004, f), PAL.poly);
  // skeleton stock
  d.stkPivot.copy(V(0, 0, -0.14));
  d.stk.add(side([[-0.14, 0.03], [-0.48, 0.04], [-0.5, 0.03], [-0.5, -0.1], [-0.47, -0.11], [-0.3, -0.05], [-0.2, -0.045], [-0.14, -0.04]], 0.05, 0.006,
    [[[-0.31, 0.012], [-0.44, 0.016], [-0.455, -0.07], [-0.44, -0.085], [-0.33, -0.038]]]), PAL.tan);
  d.stk.add(side([[-0.29, 0.034], [-0.44, 0.038], [-0.44, 0.058], [-0.31, 0.054]], 0.04, 0.005), PAL.poly);
  d.stk.add(side([[-0.5, 0.042], [-0.52, 0.042], [-0.52, -0.112], [-0.5, -0.102]], 0.054, 0.004), PAL.rubber);
  d.stk.add(box(0.0505, 0.006, 0.08, 0, -0.03, -0.24), PAL.accent);
  B.add(side([[-0.068, -0.05], [-0.03, -0.05], [-0.044, -0.142], [-0.084, -0.148], [-0.092, -0.135], [-0.082, -0.065]], 0.034, 0.007), PAL.poly);
  trigger(B, -0.012, -0.054, PAL.gunmetal);
  // folded bipod
  B.add(box(0.042, 0.016, 0.03, 0, -0.036, 0.49), PAL.gunmetal);
  for (const x of [-0.013, 0.013]) { B.add(box(0.01, 0.01, 0.2, x, -0.038, 0.385), PAL.gunmetal); B.add(rbox(0.014, 0.014, 0.02, 0.004, x, -0.038, 0.275), PAL.rubber); }
  // scope
  B.add(lathe([[0.0, -0.17], [0.024, -0.17], [0.027, -0.15], [0.027, -0.115], [0.0165, -0.085], [0.0165, 0.12], [0.024, 0.165], [0.031, 0.19], [0.031, 0.25], [0.028, 0.256], [0.0, 0.256]], sy, 22), PAL.gunmetal);
  B.add(cyl(0.0275, 0.022, -0.192, sy, 20), PAL.rubber);
  B.add(cyl(0.028, 0.003, 0.246, sy, 20), PAL.lens); B.add(cyl(0.0225, 0.003, -0.168, sy, 20), PAL.lens);
  B.add(vcyl(0.013, 0.022, 0, sy + 0.025, 0.02, 16), PAL.gunmetal); B.add(vcyl(0.0135, 0.005, 0, sy + 0.034, 0.02, 16), PAL.accent);
  B.add(rotZcyl(0.012, 0.02, 0.025, sy, 0.02, 16), PAL.gunmetal); B.add(rotZcyl(0.015, 0.016, -0.024, sy, 0.02, 16), PAL.gunmetal);
  for (const f of [-0.045, 0.095]) {
    B.add(sect(circle(0.021, 18, 0, sy), 0.018, f, 0.002, [circle(0.0163, 18, 0, sy)]), PAL.gunmetal);
    B.add(box(0.024, 0.03, 0.018, 0, 0.044, f + 0.009), PAL.gunmetal);
  }
  d.glass.add(cyl(0.023, 0.002, -0.174, sy, 20), PAL.lens).add(cyl(0.029, 0.002, 0.252, sy, 20), PAL.lens);
  // bolt (animated: lift around the bore, then pull back)
  d.movPivot.copy(V(0, 0.004, -0.06));
  d.mov.add(cyl(0.016, 0.045, -0.168, 0.004, 14), PAL.gunmetal).add(cyl(0.012, 0.1, -0.12, 0.004, 12), PAL.steel);
  d.mov.add(limb(V(0.012, 0.004, -0.075), V(0.052, -0.022, -0.09), 0.0045, 0.004, 8), PAL.steel);
  d.mov.add(new THREE.SphereGeometry(0.0115, 12, 8).translate(0.056, -0.026, 0.091), PAL.poly);
  // box magazine (animated)
  d.magPivot.copy(V(0, -0.05, 0.105));
  d.mag.add(side([[0.06, -0.05], [0.15, -0.05], [0.15, -0.118], [0.06, -0.118]], 0.038, 0.004), PAL.gunmetal);
  d.mag.add(side([[0.056, -0.115], [0.154, -0.115], [0.154, -0.128], [0.056, -0.128]], 0.04, 0.003), PAL.poly);
  Object.assign(d, { sight: V(0, sy, -0.174), muzzle: V(0, 0.004, 0.945), eject: V(0.024, 0.012, -0.01), magGrab: V(0, -0.132, 0.105), handleGrab: V(0.056, -0.026, -0.091), stock: V(0, -0.03, -0.52), shell: 3 });
  d.handR = gripHand(V(0.019, -0.1, -0.075), 0.15, V(0.15, -0.34, -0.44));
  d.handL = underHand(V(-0.012, -0.031, 0.34), V(-0.24, -0.3, 0.04));
  return d;
}

// ------------------------------------------------------------------ Breacher 12 (pump)
function shotgun(): WeaponDesign {
  const d = blank(3, 'shotgun', 'pump'), B = d.body, sy = 0.05;
  B.add(side([[-0.1, -0.042], [0.165, -0.042], [0.165, 0.034], [-0.06, 0.034], [-0.1, 0.018]], 0.05, 0.005), PAL.gunmetal);
  B.add(box(0.03, 0.002, 0.1, 0, -0.0425, 0.08), PAL.poly);
  B.add(box(0.002, 0.022, 0.06, 0.0252, 0.006, 0.075), PAL.poly);
  // side saddle with spare shells (visible from the shooter's view)
  B.add(rbox(0.006, 0.046, 0.12, 0.002, -0.028, -0.004, 0.06), PAL.polyGray);
  for (let i = 0; i < 4; i++) { const f = 0.018 + i * 0.028; B.add(vcyl(0.0105, 0.05, -0.0415, 0.006, f, 12), PAL.hull); B.add(vcyl(0.0112, 0.013, -0.0415, -0.025, f, 12), PAL.brass); }
  // barrel, tube, muzzle
  B.add(cyl(0.012, 0.46, 0.165, 0.014, 14), PAL.steel);
  B.add(cyl(0.0125, 0.39, 0.165, -0.017, 14), PAL.gunmetal);
  B.add(cyl(0.014, 0.022, 0.555, -0.017, 14), PAL.gunmetal);
  B.add(sect(rrect(0.03, 0.06, 0.01, 0, -0.002), 0.016, 0.535, 0.002), PAL.gunmetal);
  B.add(lathe([[0.0105, 0.6], [0.0175, 0.6], [0.0175, 0.655], [0.012, 0.655]], 0.014, 14), PAL.gunmetal);
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; B.add(new THREE.ConeGeometry(0.0045, 0.014, 4).rotateX(-Math.PI / 2).translate(Math.cos(a) * 0.0138, 0.014 + Math.sin(a) * 0.0138, -0.662), PAL.gunmetal); }
  // sights: ghost ring + fibre front blade
  B.add(side([[0.59, 0.024], [0.612, 0.024], [0.612, 0.044], [0.604, 0.048], [0.596, 0.048]], 0.007, 0.0015), PAL.gunmetal);
  B.add(cyl(0.0024, 0.01, 0.594, sy, 8), PAL.dotGreen);
  B.add(sect(circle(0.0105, 18, 0, sy), 0.006, -0.045, 0.001, [circle(0.0058, 18, 0, sy)]), PAL.gunmetal);
  for (const x of [-0.016, 0.016]) B.add(box(0.004, 0.026, 0.016, x, sy - 0.004, -0.042), PAL.gunmetal);
  B.add(box(0.036, 0.008, 0.03, 0, 0.037, -0.04), PAL.gunmetal);
  // stock + grip
  B.add(side([[-0.07, -0.04], [-0.03, -0.04], [-0.05, -0.128], [-0.09, -0.134], [-0.098, -0.12], [-0.085, -0.056]], 0.034, 0.007), PAL.poly);
  d.stkPivot.copy(V(0, 0, -0.1));
  d.stk.add(side([[-0.1, 0.022], [-0.4, 0.014], [-0.405, -0.1], [-0.385, -0.106], [-0.2, -0.045], [-0.1, -0.036]], 0.044, 0.006), PAL.poly);
  d.stk.add(side([[-0.405, 0.016], [-0.425, 0.016], [-0.425, -0.106], [-0.405, -0.102]], 0.046, 0.004), PAL.rubber);
  trigger(B, -0.03, -0.042, PAL.gunmetal);
  // pump (animated)
  d.movPivot.copy(V(0, -0.012, 0.33));
  const P = d.mov;
  P.add(sect(rrect(0.054, 0.046, 0.016, 0, -0.012), 0.18, 0.24, 0.004), PAL.poly);
  for (let f = 0.262; f < 0.39; f += 0.02) P.add(sect(rrect(0.0556, 0.0476, 0.016, 0, -0.012), 0.006, f, 0.001), PAL.polyGray);
  P.add(sect(rrect(0.0556, 0.0476, 0.016, 0, -0.012), 0.01, 0.4, 0.001), PAL.accent);
  for (const x of [-0.022, 0.022]) P.add(box(0.004, 0.006, 0.09, x, -0.014, 0.2), PAL.steel);
  // the "mag" is the single shell carried by the left hand during reload
  d.magPivot.copy(V(0, -0.05, 0.08));
  d.mag.add(cyl(0.0105, 0.05, 0.08, -0.05, 12), PAL.hull).add(cyl(0.0112, 0.013, 0.067, -0.05, 12), PAL.brass);
  Object.assign(d, { sight: V(0, sy, -0.042), muzzle: V(0, 0.014, 0.67), eject: V(0.026, 0.008, 0.075), magGrab: V(0, -0.056, 0.08), handleGrab: V(0, -0.035, 0.33), stock: V(0, -0.04, -0.425), shell: 2 });
  d.handR = gripHand(V(0.018, -0.084, -0.077), 0.22, V(0.15, -0.32, -0.42));
  d.handL = underHand(V(-0.012, -0.036, 0.33), V(-0.24, -0.3, 0.04));
  return d;
}

// ------------------------------------------------------------------ P9 Sidearm
function pistol(): WeaponDesign {
  const d = blank(4, 'pistol', 'slide'), sy = 0.041, B = d.body, S = d.mov;
  d.movPivot.copy(V(0, 0.016, 0));
  S.add(side([[-0.088, 0.0], [0.104, 0.0], [0.104, 0.025], [0.098, 0.032], [-0.083, 0.032], [-0.088, 0.027]], 0.027, 0.004), PAL.gunmetal);
  for (let i = 0; i < 6; i++) S.add(box(0.0284, 0.02, 0.0022, 0, 0.015, -0.078 + i * 0.006), PAL.poly);
  for (let i = 0; i < 3; i++) S.add(box(0.0284, 0.016, 0.0022, 0, 0.014, 0.07 + i * 0.006), PAL.poly);
  S.add(box(0.016, 0.002, 0.03, 0.002, 0.0322, 0.012), PAL.poly).add(box(0.013, 0.0016, 0.026, 0.002, 0.033, 0.012), PAL.steelWorn);
  S.add(cyl(0.0058, 0.002, 0.104, 0.014, 10), PAL.poly);
  S.add(box(0.0276, 0.0025, 0.1, 0, 0.005, 0.0), PAL.accent);
  S.add(box(0.022, 0.004, 0.01, 0, 0.034, -0.078), PAL.gunmetal);
  for (const x of [-0.0068, 0.0068]) { S.add(box(0.0062, 0.007, 0.01, x, 0.0375, -0.078), PAL.gunmetal); S.add(box(0.002, 0.002, 0.001, x, 0.0372, -0.0835), PAL.dotGreen); }
  S.add(box(0.0042, 0.009, 0.007, 0, 0.0365, 0.092), PAL.gunmetal).add(box(0.0022, 0.0022, 0.001, 0, 0.0372, 0.0884), PAL.dotGreen);
  // frame + grip
  B.add(side([[-0.075, -0.022], [0.104, -0.022], [0.104, 0.0], [-0.08, 0.0]], 0.025, 0.003), PAL.poly);
  B.add(box(0.022, 0.006, 0.05, 0, -0.025, 0.075), PAL.poly);
  for (let i = 0; i < 4; i++) B.add(box(0.024, 0.003, 0.005, 0, -0.029, 0.058 + i * 0.012), PAL.poly);
  B.add(side([[-0.094, -0.004], [-0.075, -0.022], [-0.022, -0.022], [-0.04, -0.118], [-0.086, -0.126], [-0.102, -0.112], [-0.096, -0.03]], 0.03, 0.007), PAL.poly);
  B.add(side([[-0.036, -0.036], [-0.05, -0.104], [-0.084, -0.11], [-0.088, -0.04]], 0.0312, 0.002), PAL.polyGray);
  B.add(side([[-0.024, -0.022], [0.03, -0.022], [0.03, -0.048], [-0.03, -0.05]], 0.01, 0.002, [[[-0.019, -0.026], [0.025, -0.026], [0.025, -0.043], [-0.024, -0.045]]]), PAL.poly);
  B.add(side([[0.002, -0.022], [0.01, -0.022], [0.011, -0.034], [0.006, -0.04], [0.002, -0.037]], 0.006, 0.0015), PAL.poly);
  B.add(box(0.003, 0.006, 0.022, -0.0145, -0.003, 0.018), PAL.gunmetal);
  B.add(cyl(0.007, 0.024, 0.08, 0.014, 10), PAL.steel);
  // magazine (animated)
  d.magPivot.copy(V(0, -0.02, -0.055));
  d.mag.add(side([[-0.035, -0.02], [-0.071, -0.02], [-0.081, -0.118], [-0.043, -0.116]], 0.02, 0.002), PAL.gunmetal);
  d.mag.add(side([[-0.038, -0.113], [-0.087, -0.119], [-0.089, -0.131], [-0.038, -0.126]], 0.027, 0.003), PAL.poly);
  Object.assign(d, { sight: V(0, sy, -0.078), muzzle: V(0, 0.014, 0.11), eject: V(0.012, 0.034, 0.01), magGrab: V(0, -0.135, -0.062), handleGrab: V(0, 0.03, -0.07), stock: V(0, -0.06, -0.09), shell: 1 });
  d.handR = gripHand(V(0.016, -0.072, -0.064), 0.2, V(0.12, -0.32, -0.36));
  d.handL = { side: -1, q: V(-0.036, -0.088, -0.05), palm: new THREE.Vector3(1, 0.15, 0).normalize(), fingers: new THREE.Vector3(0.1, -0.2, -1).normalize(),
    curl: [[1.15, 1.0, 0.5], [1.25, 1.05, 0.5], [1.3, 1.05, 0.5], [1.3, 1.0, 0.5]], thumb: [0.05, 0.1, 0.05], elbow: V(-0.2, -0.32, -0.24) };
  return d;
}

const DESIGNS = [ar, smg, sniper, shotgun, pistol];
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
const _p = new THREE.Vector3(), _p2 = new THREE.Vector3(), _d = new THREE.Vector3(), _M = new THREE.Matrix4(), _R = new THREE.Matrix4(), _R2 = new THREE.Matrix4();
const FINGER_X = [-0.029, -0.0098, 0.0098, 0.029], FINGER_R = [0.0092, 0.0097, 0.0093, 0.0083];
const FINGER_L = [[0.04, 0.025, 0.02], [0.044, 0.028, 0.022], [0.041, 0.026, 0.021], [0.032, 0.021, 0.018]];

/** Gloved hand + sleeve for a pose, appended to `geo` in gun space. Returns the wrist position. */
export function handGeo(geo: Geo, h: HandPose): THREE.Vector3 {
  const s = h.side;
  _z.copy(h.fingers).normalize().negate();
  _y.copy(h.palm).normalize().negate(); _y.addScaledVector(_z, -_y.dot(_z)).normalize();
  _x.crossVectors(_y, _z);
  const palmN = _p2.copy(_y).negate();
  const wrist = new THREE.Vector3().copy(h.q).addScaledVector(palmN, -0.016).addScaledVector(_z, 0.046);
  const M = new THREE.Matrix4().makeBasis(_x, _y, _z).setPosition(wrist);
  const L = (g: THREE.BufferGeometry, pal: number) => geo.add(g, pal, M);
  // palm + back-of-hand padding
  L(rbox(0.08, 0.03, 0.092, 0.012, 0, 0, 0.046, 2), PAL.glove);
  L(rbox(0.066, 0.009, 0.024, 0.004, 0, 0.016, 0.074), PAL.gloveLeather);
  L(rbox(0.05, 0.008, 0.04, 0.004, s * 0.004, 0.015, 0.035), PAL.gloveLeather);
  // fingers
  for (let i = 0; i < 4; i++) {
    _p.set(s * FINGER_X[i], -0.007, -0.084);
    let ang = 0;
    for (let j = 0; j < 3; j++) {
      ang += h.curl[i][j];
      _d.set(0, -Math.sin(ang), -Math.cos(ang));
      const len = FINGER_L[i][j], a = _p.clone(), b = _w.copy(_p).addScaledVector(_d, len).clone();
      L(limb(a, b, FINGER_R[i] * (1 - j * 0.06), FINGER_R[i] * (1 - j * 0.06), 7, true), j === 0 ? PAL.gloveLeather : PAL.glove);
      _p.copy(b);
    }
  }
  // thumb
  const [yaw, pitch, curl] = h.thumb;
  _R.makeRotationY(s * yaw).multiply(_R2.makeRotationX(-pitch));
  _p.set(-s * 0.03, -0.008, -0.022);
  _d.set(0, 0, -1).applyMatrix4(_R);
  const t0 = _p.clone(), t1 = _p.clone().addScaledVector(_d, 0.04);
  L(limb(t0, t1, 0.0112, 0.0105, 7, true), PAL.glove);
  _R.multiply(_R2.makeRotationX(-curl));
  _d.set(0, 0, -1).applyMatrix4(_R);
  L(limb(t1, t1.clone().addScaledVector(_d, 0.03), 0.0102, 0.0102, 7, true), PAL.glove);
  // cuff + sleeve toward the elbow (world/gun space)
  _dir.subVectors(h.elbow, wrist).normalize();
  const W = (k: number) => wrist.clone().addScaledVector(_dir, k);
  geo.add(limb(W(-0.012), W(0.05), 0.034, 0.037, 12), PAL.glove);
  geo.add(limb(W(0.012), W(0.032), 0.0385, 0.0385, 12), PAL.gloveLeather);
  geo.add(limb(W(0.045), h.elbow, 0.04, 0.056, 12), PAL.sleeve);
  geo.add(limb(W(0.04), W(0.08), 0.0445, 0.046, 12), PAL.sleeveDark);
  return wrist;
}

// ------------------------------------------------------------------ standalone model (menu showcase)
/** Uniform scale so the VK-7 rifle is ~1 unit long; all weapons share it (pistol stays small). */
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
  const mat = paletteMaterial(team, { normalScale: 0.4 });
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
