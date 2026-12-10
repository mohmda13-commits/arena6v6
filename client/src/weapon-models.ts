// Procedural weapon designs (original, stylized-realistic: wood furniture, blued/stamped steel), gloved hands,
// and the standalone showcase model. Four designs, indexed like shared/weapons.ts: ar, smg, sniper, shotgun.
// Design space: metres, x = right, y = up, barrel toward -Z; helpers take "f" = forward distance (z = -f).
import * as THREE from 'three';
import { Geo, PAL, side, sect, rrect, rsect, scaleSect, loft, circle, cyl, vcyl, lathe, box, rbox, limb, at, paletteMaterial, studioEnv } from './weapon-kit';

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

// ------------------------------------------------------------------ VK-7 Rifle (classic 7.62 pattern: wood furniture, stamped receiver)
function ar(): WeaponDesign {
  const d = blank(0, 'ar', 'handle'), B = d.body, sy = 0.05;
  // receiver (stamped steel box), ribbed dust cover, rivets, recoil spring button
  B.add(side([[-0.142, -0.03], [-0.128, -0.04], [0.122, -0.04], [0.128, -0.032], [0.128, 0.018], [-0.142, 0.018]], 0.042, 0.003), PAL.stamped);
  const cover = rsect(0.0436, 0.021, 0.002, 0.0135, 0, 0.0255, 4);
  B.add(loft([[-0.138, cover], [0.098, cover]]), PAL.blued);
  for (const f of [-0.118, -0.094, -0.07, -0.046]) { const r = scaleSect(cover, 1.07, 1.1, 0, 0.0255); B.add(loft([[f, r], [f + 0.007, r]]), PAL.blued); }
  B.add(box(0.009, 0.008, 0.008, 0, 0.025, -0.141), PAL.steel);
  for (const [f, y] of [[0.1, -0.012], [0.112, -0.029], [0.088, -0.029], [-0.06, -0.029], [-0.082, -0.029], [-0.118, -0.024]]) B.add(rotZcyl(0.0026, 0.0434, 0, y, f, 8), PAL.steel);
  // ejection port with the bolt carrier showing, selector lever (right side)
  B.add(box(0.003, 0.016, 0.074, 0.0198, 0.006, 0.04), PAL.bore);
  B.add(box(0.002, 0.007, 0.07, 0.0207, 0.0105, 0.042), PAL.steel);
  B.add(side([[-0.112, 0.004], [-0.1, -0.002], [-0.012, 0.006], [-0.002, 0.004], [0.0, -0.008], [-0.008, -0.009], [-0.012, 0.0], [-0.1, 0.013], [-0.112, 0.011]], 0.0026, 0.0008, undefined, 1), PAL.stamped, at(0.0226, 0, 0));
  B.add(rotZcyl(0.0042, 0.004, 0.0235, 0.007, -0.105, 10), PAL.steel);
  // trigger guard (long stamped loop), trigger, paddle mag release, pistol grip (bakelite)
  B.add(side([[-0.022, -0.04], [0.036, -0.04], [0.036, -0.046], [0.024, -0.066], [-0.01, -0.07], [-0.024, -0.062]],
    0.01, 0.002, [[[-0.016, -0.044], [0.03, -0.044], [0.02, -0.061], [-0.008, -0.064], [-0.017, -0.058]]]), PAL.blued);
  B.add(side([[0.012, -0.04], [0.02, -0.04], [0.022, -0.05], [0.016, -0.06], [0.011, -0.057], [0.014, -0.05]], 0.006, 0.0015), PAL.steel);
  B.add(side([[0.039, -0.04], [0.046, -0.04], [0.045, -0.06], [0.038, -0.058]], 0.016, 0.002), PAL.blued);
  B.add(side([[-0.052, -0.036], [-0.008, -0.036], [-0.011, -0.048], [-0.031, -0.13], [-0.037, -0.14], [-0.068, -0.143], [-0.077, -0.134], [-0.064, -0.06]], 0.03, 0.008), PAL.bakelite);
  // rear tangent sight: base, inclined leaf, range slider, notch plate
  B.add(side([[0.096, 0.016], [0.172, 0.016], [0.172, 0.026], [0.155, 0.034], [0.096, 0.035]], 0.032, 0.003), PAL.blued);
  B.add(side([[0.082, 0.034], [0.15, 0.034], [0.15, 0.039], [0.082, 0.0415]], 0.017, 0.0015, undefined, 1), PAL.blued);
  B.add(box(0.021, 0.009, 0.011, 0, 0.0385, 0.118), PAL.steel).add(box(0.006, 0.005, 0.006, 0.012, 0.039, 0.118), PAL.blued);
  B.add(sect([[-0.013, 0.034], [0.013, 0.034], [0.013, sy + 0.0005], [0.003, sy + 0.0005], [0.003, sy - 0.0042], [0.0018, sy - 0.0058], [-0.0018, sy - 0.0058], [-0.003, sy - 0.0042], [-0.003, sy + 0.0005], [-0.013, sy + 0.0005]], 0.005, 0.082, 0.0008), PAL.blued);
  // wooden handguards (upper over the gas tube, lower with a palm swell) + steel retainer band
  const UH = (s: number) => scaleSect(rsect(0.032, 0.028, 0.003, 0.012, 0, 0.025, 3), s, s, 0, 0.022);
  B.add(loft([[0.172, UH(0.92)], [0.18, UH(1)], [0.32, UH(1)], [0.33, UH(0.9)]]), PAL.wood);
  const LH = (w: number, yb: number, yt: number) => rsect(w, yt - yb, 0.015, 0.004, 0, (yb + yt) / 2, 3, w - 0.006);
  B.add(loft([[0.128, LH(0.042, -0.03, 0.01)], [0.15, LH(0.046, -0.032, 0.011)], [0.26, LH(0.05, -0.035, 0.012)], [0.345, LH(0.047, -0.033, 0.012)], [0.36, LH(0.041, -0.029, 0.01)]]), PAL.wood);
  B.add(loft([[0.359, LH(0.045, -0.032, 0.013)], [0.373, LH(0.045, -0.032, 0.013)]]), PAL.blued);
  // barrel, gas tube + gas block, front sight block with protective ears, cleaning rod, slant muzzle brake
  B.add(cyl(0.0098, 0.43, 0.125, 0, 12), PAL.blued);
  B.add(cyl(0.0085, 0.1, 0.325, 0.025, 12), PAL.blued);
  B.add(side([[0.415, -0.011], [0.442, -0.011], [0.452, 0.0], [0.452, 0.025], [0.442, 0.035], [0.415, 0.035]], 0.024, 0.003), PAL.blued);
  B.add(cyl(0.0135, 0.034, 0.497, 0, 12), PAL.blued);
  B.add(side([[0.497, 0.0], [0.531, 0.0], [0.531, 0.016], [0.524, 0.029], [0.504, 0.029], [0.497, 0.016]], 0.02, 0.003), PAL.blued);
  for (const x of [-0.0105, 0.0105]) B.add(side([[0.505, 0.024], [0.524, 0.024], [0.521, sy + 0.011], [0.508, sy + 0.011]], 0.003, 0.0008, undefined, 1), PAL.blued, at(x, 0, 0));
  B.add(box(0.005, sy - 0.026, 0.004, 0, (sy + 0.026) / 2, 0.5145), PAL.blued);
  B.add(box(0.008, 0.008, 0.022, 0, -0.016, 0.513), PAL.blued);
  B.add(cyl(0.003, 0.16, 0.37, -0.0168, 6), PAL.steel).add(box(0.0072, 0.0072, 0.006, 0, -0.0168, 0.533), PAL.steel);
  B.add(cyl(0.0108, 0.008, 0.552, 0, 12), PAL.steel);
  const brake = new THREE.CylinderGeometry(0.0128, 0.0128, 0.034, 14, 1).rotateX(Math.PI / 2).translate(0, 0, -0.577);
  const bp = brake.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < bp.count; i++) if (bp.getZ(i) < -0.59) bp.setZ(i, bp.getZ(i) + bp.getY(i) * 0.55); // slanted front (longer at the bottom)
  brake.computeVertexNormals();
  B.add(brake, PAL.blued);
  // charging handle on the right (animated: racked back)
  d.movPivot.copy(V(0.03, 0.0105, 0.072));
  d.mov.add(box(0.018, 0.006, 0.009, 0.03, 0.0105, 0.072), PAL.steel).add(rotZcyl(0.0068, 0.013, 0.0445, 0.012, 0.072, 10), PAL.steel);
  // curved (banana) steel magazine with lengthwise ribs and a team-coloured floor plate (animated)
  d.magPivot.copy(V(0, -0.04, 0.085));
  const R = 0.4, cf = 0.082, cy0 = -0.036, at0 = (t: number, o: number): [number, number] => [cf + R - (R - o) * Math.cos(t), cy0 - (R - o) * Math.sin(t)];
  const edge = (t0: number, t1: number, o: number, n: number) => Array.from({ length: n }, (_, i) => at0(t0 + (t1 - t0) * (i / (n - 1)), o));
  d.mag.add(side([...edge(0, 0.52, 0.033, 7), ...edge(0, 0.52, -0.035, 7).reverse()], 0.026, 0.003), PAL.blued);
  for (const o of [0.014, -0.016]) d.mag.add(side([...edge(0.05, 0.47, o + 0.0035, 5), ...edge(0.05, 0.47, o - 0.0035, 5).reverse()], 0.0292, 0.0012, undefined, 1), PAL.blued);
  d.mag.add(side([...edge(0.5, 0.548, 0.036, 2), ...edge(0.5, 0.548, -0.038, 2).reverse()], 0.03, 0.003), PAL.accent);
  Object.assign(d, { sight: V(0, sy, 0.0845), muzzle: V(0, 0, 0.592), eject: V(0.024, 0.01, 0.04), magGrab: V(0, -0.236, 0.14), handleGrab: V(0.046, 0.012, 0.072), stock: V(0, -0.068, -0.403), shell: 0 });
  // wooden fixed stock with steel butt plate (collapses while aiming)
  d.stkPivot.copy(V(0, 0, -0.142));
  const SS = (yb: number, yt: number, w: number) => rsect(w, yt - yb, 0.013, 0.01, 0, (yb + yt) / 2, 3, w - 0.004);
  const butt = SS(-0.124, -0.012, 0.044);
  d.stk.add(loft([[-0.392, butt], [-0.3, SS(-0.0917, -0.002, 0.042)], [-0.17, SS(-0.046, 0.012, 0.038)], [-0.15, SS(-0.037, 0.0135, 0.036)], [-0.13, SS(-0.032, 0.0135, 0.034)]]), PAL.wood);
  d.stk.add(loft([[-0.403, scaleSect(butt, 1.03, 1.02, 0, -0.068)], [-0.392, scaleSect(butt, 1.03, 1.02, 0, -0.068)]]), PAL.blued);
  d.handR = gripHand(V(0.0165, -0.09, -0.05), 0.3, V(0.15, -0.32, -0.42));
  d.handL = underHand(V(-0.012, -0.037, 0.27), V(-0.24, -0.3, 0.0));
  return d;
}

// ------------------------------------------------------------------ Hornet SMG (stamped tube receiver, wire stock, wooden foregrip)
function smg(): WeaponDesign {
  const d = blank(1, 'smg', 'handle'), B = d.body, sy = 0.05;
  const tube = rsect(0.042, 0.046, 0.017, 0.017, 0, 0.002, 4);
  B.add(loft([[-0.1, tube], [0.168, tube]]), PAL.stamped);
  B.add(loft([[-0.112, scaleSect(tube, 0.88, 0.88, 0, 0.002)], [-0.106, scaleSect(tube, 1.05, 1.05, 0, 0.002)], [-0.097, scaleSect(tube, 1.05, 1.05, 0, 0.002)]]), PAL.blued); // end cap
  B.add(cyl(0.007, 0.005, -0.116, 0.002, 12), PAL.steel); // cap release button
  B.add(loft([[0.16, scaleSect(tube, 1.05, 1.05, 0, 0.002)], [0.172, scaleSect(tube, 1.05, 1.05, 0, 0.002)]]), PAL.blued); // front collar
  B.add(box(0.007, 0.004, 0.2, 0, 0.0265, 0.04), PAL.stamped); // top rib
  B.add(box(0.004, 0.013, 0.042, 0.0195, 0.0055, 0.05), PAL.bore); // ejection port
  B.add(box(0.003, 0.005, 0.17, -0.0203, 0.004, 0.035), PAL.bore); // cocking slot (left)
  B.add(side([[-0.075, -0.016], [0.1, -0.016], [0.1, -0.027], [0.092, -0.034], [-0.068, -0.034], [-0.075, -0.028]], 0.028, 0.003), PAL.stamped);
  // magwell + trigger + grip
  B.add(side([[0.042, -0.026], [0.094, -0.026], [0.097, -0.084], [0.039, -0.084]], 0.032, 0.003), PAL.blued);
  trigger(B, -0.022, -0.034, PAL.blued);
  B.add(side([[-0.074, -0.032], [-0.026, -0.032], [-0.029, -0.045], [-0.047, -0.125], [-0.055, -0.135], [-0.085, -0.137], [-0.093, -0.127], [-0.08, -0.055]], 0.03, 0.008), PAL.poly);
  // slotted barrel shroud, barrel + muzzle nut
  const slot = (f: number): [number, number][] => [[f, -0.007], [f + 0.024, -0.007], [f + 0.024, 0.007], [f, 0.007]];
  B.add(side([[0.168, -0.0125], [0.29, -0.0125], [0.29, 0.0125], [0.168, 0.0125]], 0.034, 0.0075, [slot(0.182), slot(0.214), slot(0.246)]), PAL.stamped);
  B.add(cyl(0.0085, 0.16, 0.16, 0, 12), PAL.blued);
  B.add(cyl(0.0112, 0.018, 0.302, 0, 12), PAL.blued).add(cyl(0.0048, 0.001, 0.3202, 0, 10), PAL.bore);
  // front: hooded post; rear: aperture with protective wings
  B.add(side([[0.262, 0.012], [0.292, 0.012], [0.292, 0.024], [0.27, 0.027], [0.262, 0.024]], 0.012, 0.002), PAL.blued);
  B.add(box(0.005, 0.016, 0.008, 0, 0.033, 0.279), PAL.blued);
  B.add(sect(circle(0.0112, 16, 0, sy), 0.008, 0.275, 0.0012, [circle(0.0084, 16, 0, sy)]), PAL.blued);
  B.add(box(0.003, sy - 0.024, 0.003, 0, (sy + 0.024) / 2, 0.279), PAL.blued);
  B.add(box(0.018, 0.012, 0.022, 0, 0.03, -0.086), PAL.blued);
  B.add(sect(rsect(0.024, 0.028, 0.004, 0.009, 0, sy, 3), 0.004, -0.092, 0.0008, [circle(0.0058, 16, 0, sy)]), PAL.blued);
  for (const x of [-0.0148, 0.0148]) B.add(side([[-0.104, 0.026], [-0.072, 0.026], [-0.078, sy + 0.01], [-0.098, sy + 0.01]], 0.003, 0.0008, undefined, 1), PAL.blued, at(x, 0, 0));
  // wooden vertical foregrip with finger grooves
  B.add(box(0.02, 0.012, 0.034, 0, -0.025, 0.178), PAL.blued);
  B.add(side([[0.158, -0.03], [0.198, -0.03], [0.2, -0.042], [0.195, -0.052], [0.2, -0.064], [0.195, -0.075], [0.2, -0.087], [0.195, -0.098], [0.198, -0.11], [0.19, -0.12], [0.162, -0.12], [0.156, -0.112], [0.158, -0.07]], 0.032, 0.01), PAL.wood);
  B.add(side([[0.16, -0.117], [0.192, -0.117], [0.19, -0.127], [0.162, -0.127]], 0.03, 0.003), PAL.blued);
  // cocking knob (left, animated)
  d.movPivot.copy(V(-0.028, 0.004, 0.105));
  d.mov.add(box(0.01, 0.005, 0.008, -0.025, 0.004, 0.105), PAL.steel).add(rotZcyl(0.0065, 0.011, -0.034, 0.004, 0.105, 10), PAL.blued);
  // straight stick magazine (animated)
  d.magPivot.copy(V(0, -0.05, 0.069));
  d.mag.add(side([[0.048, -0.05], [0.088, -0.05], [0.09, -0.235], [0.05, -0.235]], 0.024, 0.0025), PAL.blued);
  d.mag.add(side([[0.062, -0.09], [0.076, -0.09], [0.077, -0.222], [0.063, -0.222]], 0.0265, 0.001, undefined, 1), PAL.blued);
  d.mag.add(side([[0.045, -0.23], [0.094, -0.23], [0.094, -0.243], [0.045, -0.243]], 0.028, 0.003), PAL.accent);
  // folding wire stock (collapses while aiming)
  B.add(rotZcyl(0.0055, 0.046, 0, -0.012, -0.104, 10), PAL.blued);
  d.stkPivot.copy(V(0, 0, -0.104));
  for (const x of [-0.0175, 0.0175]) d.stk.add(limb(V(x, 0.008, -0.1), V(x, 0.014, -0.335), 0.0045, 0.0045, 6), PAL.blued);
  d.stk.add(limb(V(0, -0.014, -0.106), V(0, -0.07, -0.336), 0.0048, 0.0048, 6), PAL.blued);
  d.stk.add(side([[-0.346, 0.026], [-0.332, 0.024], [-0.328, -0.078], [-0.342, -0.082]], 0.046, 0.004), PAL.blued);
  d.stk.add(side([[-0.346, 0.026], [-0.356, 0.025], [-0.356, -0.081], [-0.342, -0.082]], 0.048, 0.004), PAL.rubber);
  Object.assign(d, { sight: V(0, sy, -0.09), muzzle: V(0, 0, 0.322), eject: V(0.022, 0.008, 0.05), magGrab: V(0, -0.248, 0.07), handleGrab: V(-0.038, 0.004, 0.105), stock: V(0, -0.03, -0.356), shell: 1 });
  d.handR = gripHand(V(0.0155, -0.088, -0.068), 0.28, V(0.15, -0.32, -0.42));
  d.handL = gripHand(V(-0.0165, -0.075, 0.172), 0.05, V(-0.22, -0.34, -0.06), -1, [[1.3, 1.2, 0.5], [1.38, 1.25, 0.55], [1.4, 1.3, 0.55], [1.42, 1.3, 0.5]], [0.45, 0.6, 0.3]);
  return d;
}

// ------------------------------------------------------------------ Longbow .50 (bolt action, walnut stock)
function sniper(): WeaponDesign {
  const d = blank(2, 'sniper', 'bolt'), B = d.body, sy = 0.074;
  // round action, recoil lug ring, ejection port, scope base
  B.add(cyl(0.0175, 0.26, -0.13, 0, 16), PAL.blued);
  B.add(cyl(0.0188, 0.012, 0.128, 0, 16), PAL.blued);
  B.add(box(0.004, 0.012, 0.075, 0.0158, 0.007, -0.022), PAL.bore);
  B.add(box(0.017, 0.006, 0.24, 0, 0.0195, 0.0), PAL.blued);
  for (const f of [-0.085, -0.035, 0.035, 0.085]) B.add(box(0.0176, 0.0024, 0.003, 0, 0.0216, f), PAL.bore);
  // heavy barrel + ported muzzle brake
  B.add(cyl(0.0138, 0.1, 0.14, 0, 16), PAL.blued);
  B.add(cyl(0.0138, 0.02, 0.24, 0, 16, 0.0124), PAL.blued);
  B.add(cyl(0.0124, 0.46, 0.26, 0, 16, 0.0112), PAL.blued);
  const port = (f: number): [number, number][] => [[f, -0.0075], [f + 0.016, -0.0075], [f + 0.016, 0.0075], [f, 0.0075]];
  B.add(side([[0.712, -0.0118], [0.79, -0.0118], [0.79, 0.0118], [0.712, 0.0118]], 0.034, 0.0075, [port(0.722), port(0.745), port(0.768)]), PAL.blued);
  B.add(cyl(0.0058, 0.0012, 0.7935, 0, 10), PAL.bore);
  // walnut stock: action bed + wrist + pistol grip (body), tapered lofted forend, bottom metal
  B.add(side([[0.15, -0.004], [0.15, -0.058], [0.13, -0.061], [-0.035, -0.061], [-0.042, -0.064], [-0.05, -0.08], [-0.06, -0.11], [-0.066, -0.13], [-0.068, -0.142], [-0.078, -0.15],
    [-0.1, -0.152], [-0.11, -0.146], [-0.114, -0.13], [-0.112, -0.105], [-0.118, -0.09], [-0.135, -0.082], [-0.17, -0.083], [-0.17, -0.0185], [-0.155, -0.018], [-0.13, 0.002], [0.13, 0.002]], 0.044, 0.013), PAL.walnut);
  B.add(side([[-0.07, -0.146], [-0.112, -0.148], [-0.112, -0.157], [-0.072, -0.155]], 0.036, 0.003), PAL.poly);
  const FE = (w: number, yb: number, yt: number) => rsect(w, yt - yb, 0.018, 0.008, 0, (yb + yt) / 2, 3, w - 0.006);
  B.add(loft([[0.14, FE(0.046, -0.06, -0.002)], [0.3, FE(0.046, -0.053, -0.003)], [0.47, FE(0.042, -0.046, -0.004)], [0.495, FE(0.038, -0.041, -0.006)], [0.506, FE(0.03, -0.034, -0.009)]]), PAL.walnut);
  B.add(side([[-0.045, -0.058], [0.135, -0.058], [0.135, -0.065], [-0.045, -0.065]], 0.03, 0.002), PAL.blued);
  trigger(B, -0.032, -0.064, PAL.blued);
  // folded bipod under the forend tip
  B.add(box(0.026, 0.012, 0.03, 0, -0.05, 0.462), PAL.blued).add(rotZcyl(0.005, 0.036, 0, -0.058, 0.464, 8), PAL.steel);
  for (const x of [-0.012, 0.012]) {
    B.add(box(0.008, 0.008, 0.13, x, -0.061, 0.4), PAL.blued).add(box(0.006, 0.006, 0.04, x, -0.061, 0.32), PAL.steel).add(box(0.012, 0.012, 0.016, x, -0.061, 0.295), PAL.rubber);
  }
  // scope: ocular + eyecup, power ring, tube, objective bell, turrets, rings
  B.add(lathe([[0.0, -0.198], [0.0215, -0.198], [0.0255, -0.194], [0.0265, -0.182], [0.0265, -0.142], [0.0225, -0.132], [0.0168, -0.108], [0.0168, 0.085], [0.0195, 0.105],
    [0.0305, 0.155], [0.0315, 0.165], [0.0315, 0.252], [0.029, 0.258], [0.0, 0.258]], sy, 18), PAL.blued);
  B.add(cyl(0.0255, 0.018, -0.216, sy, 18), PAL.rubber).add(cyl(0.0272, 0.014, -0.17, sy, 18), PAL.rubber);
  B.add(cyl(0.021, 0.001, -0.1992, sy, 18), PAL.lens).add(cyl(0.0275, 0.001, 0.258, sy, 18), PAL.lens);
  B.add(sect(rrect(0.036, 0.036, 0.008, 0, sy), 0.036, -0.003, 0.002), PAL.blued);
  B.add(vcyl(0.0115, 0.022, 0, sy + 0.025, 0.015, 14), PAL.blued).add(vcyl(0.012, 0.006, 0, sy + 0.038, 0.015, 14), PAL.accent);
  B.add(rotZcyl(0.0115, 0.02, 0.026, sy, 0.015, 14), PAL.blued).add(rotZcyl(0.012, 0.006, 0.038, sy, 0.015, 14), PAL.accent);
  B.add(rotZcyl(0.0125, 0.016, -0.024, sy, 0.015, 14), PAL.blued);
  for (const f of [-0.072, 0.07]) {
    B.add(cyl(0.0198, 0.016, f, sy, 16), PAL.blued).add(box(0.0405, 0.0016, 0.0166, 0, sy, f + 0.008), PAL.bore);
    B.add(side([[f - 0.002, 0.021], [f + 0.018, 0.021], [f + 0.016, sy - 0.012], [f, sy - 0.012]], 0.018, 0.002), PAL.blued);
    B.add(box(0.005, 0.006, 0.006, 0.0105, 0.031, f + 0.008), PAL.steel);
  }
  d.glass.add(cyl(0.021, 0.0015, -0.2015, sy, 18), PAL.lens).add(cyl(0.0285, 0.0015, 0.2595, sy, 18), PAL.lens);
  // bolt (animated: lift around the bore, then pull back)
  d.movPivot.copy(V(0, 0, -0.06));
  d.mov.add(cyl(0.0152, 0.042, -0.172, 0, 14), PAL.blued).add(cyl(0.0085, 0.022, -0.194, 0.002, 10), PAL.blued);
  d.mov.add(cyl(0.0128, 0.13, -0.13, 0, 14), PAL.steel);
  d.mov.add(limb(V(0.012, 0, -0.1), V(0.046, -0.02, -0.114), 0.0042, 0.0038, 8), PAL.steel);
  d.mov.add(new THREE.SphereGeometry(0.0105, 12, 8).translate(0.05, -0.024, 0.116), PAL.poly);
  // detachable box magazine (animated)
  d.magPivot.copy(V(0, -0.061, 0.08));
  d.mag.add(side([[0.05, -0.04], [0.11, -0.04], [0.111, -0.098], [0.049, -0.098]], 0.032, 0.003), PAL.blued);
  d.mag.add(side([[0.045, -0.095], [0.115, -0.095], [0.115, -0.106], [0.045, -0.106]], 0.036, 0.003), PAL.stamped);
  d.mag.add(box(0.0366, 0.0035, 0.026, 0, -0.1, 0.08), PAL.accent);
  // butt: Monte Carlo comb (clears the bolt's travel), left cheekpiece, sling stud, rubber pad (collapses while aiming)
  d.stkPivot.copy(V(0, 0, -0.15));
  d.stk.add(side([[-0.15, -0.0185], [-0.272, -0.0185], [-0.3, 0.006], [-0.318, 0.016], [-0.43, 0.019], [-0.455, 0.012], [-0.47, 0.004], [-0.472, -0.006], [-0.472, -0.118], [-0.466, -0.128],
    [-0.3, -0.1], [-0.2, -0.088], [-0.15, -0.083]], 0.046, 0.013), PAL.walnut);
  d.stk.add(side([[-0.3, -0.008], [-0.44, -0.006], [-0.452, -0.028], [-0.44, -0.05], [-0.31, -0.046], [-0.294, -0.026]], 0.01, 0.003), PAL.walnut, at(-0.0225, 0, 0));
  d.stk.add(vcyl(0.004, 0.012, 0, -0.112, -0.41, 8), PAL.steel);
  d.stk.add(side([[-0.47, 0.006], [-0.49, 0.006], [-0.492, -0.128], [-0.468, -0.13]], 0.048, 0.006), PAL.rubber);
  Object.assign(d, { sight: V(0, sy, -0.2), muzzle: V(0, 0, 0.795), eject: V(0.02, 0.008, -0.02), magGrab: V(0, -0.108, 0.08), handleGrab: V(0.05, -0.024, -0.116), stock: V(0, -0.062, -0.492), shell: 3 });
  d.handR = gripHand(V(0.0215, -0.105, -0.09), 0.3, V(0.15, -0.34, -0.44));
  d.handL = underHand(V(-0.012, -0.056, 0.25), V(-0.24, -0.3, 0.02));
  return d;
}

// ------------------------------------------------------------------ Breacher 12 (pump action, wood furniture)
function shotgun(): WeaponDesign {
  const d = blank(3, 'shotgun', 'pump'), B = d.body, yb = 0.012, yt = -0.018, sy = 0.037;
  // receiver: ejection + loading ports, matted top rib
  B.add(side([[-0.105, -0.04], [0.16, -0.04], [0.16, 0.026], [0.152, 0.032], [-0.07, 0.032], [-0.1, 0.022], [-0.105, 0.008]], 0.05, 0.006), PAL.blued);
  B.add(box(0.009, 0.0025, 0.21, 0, 0.0332, 0.045), PAL.stamped);
  B.add(box(0.003, 0.024, 0.075, 0.0245, 0.007, 0.085), PAL.bore);
  B.add(box(0.002, 0.012, 0.05, 0.0256, 0.004, 0.072), PAL.steel);
  B.add(box(0.03, 0.003, 0.1, 0, -0.0405, 0.085), PAL.bore);
  B.add(side([[-0.1, -0.026], [0.035, -0.026], [0.042, -0.041], [-0.1, -0.041]], 0.0514, 0.002, undefined, 1), PAL.stamped); // trigger plate
  for (const f of [-0.07, 0.012]) B.add(rotZcyl(0.0028, 0.0526, 0, -0.019, f, 8), PAL.steel);
  B.add(box(0.008, 0.004, 0.01, 0.0, -0.043, 0.045), PAL.steel); // action release
  // side saddle with spare shells (left side, visible to the shooter)
  B.add(side([[-0.002, -0.032], [0.122, -0.032], [0.122, 0.02], [-0.002, 0.02]], 0.005, 0.0015, undefined, 1), PAL.poly, at(-0.0275, 0, 0));
  B.add(box(0.0056, 0.005, 0.124, -0.0275, 0.0165, 0.06), PAL.accent);
  for (let i = 0; i < 4; i++) { const f = 0.012 + i * 0.028; B.add(vcyl(0.0102, 0.046, -0.0405, 0.004, f, 10), PAL.hull).add(vcyl(0.0108, 0.012, -0.0405, -0.024, f, 10), PAL.brass); }
  trigger(B, -0.03, -0.04, PAL.blued);
  B.add(rotZcyl(0.0042, 0.052, 0, -0.033, -0.03, 10), PAL.steel); // cross-bolt safety
  // barrel with vent rib + brass bead, magazine tube, barrel clamp
  B.add(cyl(0.0118, 0.465, 0.16, yb, 16), PAL.blued);
  B.add(cyl(0.0128, 0.012, 0.612, yb, 16), PAL.blued).add(cyl(0.0088, 0.001, 0.6245, yb, 12), PAL.bore);
  B.add(box(0.0075, 0.003, 0.44, 0, 0.0305, 0.39), PAL.stamped);
  for (let f = 0.19; f < 0.6; f += 0.05) B.add(box(0.004, 0.006, 0.006, 0, 0.0265, f), PAL.stamped);
  B.add(box(0.003, 0.004, 0.004, 0, 0.032, 0.606), PAL.stamped).add(new THREE.SphereGeometry(0.0044, 10, 8).translate(0, sy, -0.606), PAL.brass);
  B.add(cyl(0.0112, 0.42, 0.16, yt, 14), PAL.blued);
  B.add(cyl(0.0122, 0.022, 0.578, yt, 14), PAL.blued).add(cyl(0.0126, 0.006, 0.584, yt, 14), PAL.stamped);
  B.add(side([[0.552, yt - 0.012], [0.566, yt - 0.012], [0.566, yb + 0.004], [0.552, yb + 0.004]], 0.018, 0.003), PAL.blued);
  // wooden stock: semi-pistol grip (body) + butt with spacer and recoil pad (collapses while aiming)
  B.add(side([[-0.098, 0.022], [-0.098, -0.034], [-0.045, -0.034], [-0.049, -0.05], [-0.062, -0.076], [-0.073, -0.096], [-0.082, -0.106], [-0.098, -0.11], [-0.112, -0.104], [-0.124, -0.088], [-0.15, -0.074], [-0.19, -0.072], [-0.19, 0.0015], [-0.15, 0.007], [-0.115, 0.016]], 0.04, 0.012), PAL.wood);
  d.stkPivot.copy(V(0, 0, -0.18));
  d.stk.add(side([[-0.17, 0.0042], [-0.4, -0.011], [-0.406, -0.018], [-0.406, -0.118], [-0.4, -0.126], [-0.19, -0.072], [-0.17, -0.072]], 0.044, 0.013), PAL.wood);
  d.stk.add(side([[-0.405, -0.014], [-0.41, -0.014], [-0.41, -0.123], [-0.405, -0.122]], 0.044, 0.002, undefined, 1), PAL.white);
  d.stk.add(side([[-0.409, -0.013], [-0.43, -0.013], [-0.432, -0.122], [-0.409, -0.124]], 0.046, 0.005), PAL.rubber);
  // ribbed wooden pump (animated) + action bars
  d.movPivot.copy(V(0, yt, 0.335));
  const P = (s: number) => scaleSect(rsect(0.054, 0.048, 0.02, 0.014, 0, -0.018, 3, 0.05), s, s, 0, -0.018);
  const secs: [number, [number, number][]][] = [[0.232, P(0.86)], [0.242, P(1)]];
  for (let i = 0; i < 7; i++) { const f = 0.264 + i * 0.024; secs.push([f - 0.005, P(1)], [f, P(0.935)], [f + 0.005, P(1)]); }
  secs.push([0.428, P(1)], [0.438, P(0.88)]);
  d.mov.add(loft(secs), PAL.wood);
  for (const x of [-0.019, 0.019]) d.mov.add(box(0.003, 0.006, 0.1, x, -0.008, 0.2), PAL.steel);
  // the "mag" is the single shell carried by the left hand during reload
  d.magPivot.copy(V(0, -0.05, 0.08));
  d.mag.add(cyl(0.0102, 0.05, 0.08, -0.05, 10), PAL.hull).add(cyl(0.0108, 0.012, 0.068, -0.05, 10), PAL.brass);
  Object.assign(d, { sight: V(0, sy, -0.06), muzzle: V(0, yb, 0.626), eject: V(0.026, 0.008, 0.085), magGrab: V(0, -0.054, 0.085), handleGrab: V(0, -0.044, 0.335), stock: V(0, -0.068, -0.432), shell: 2 });
  d.handR = gripHand(V(0.0205, -0.08, -0.088), 0.38, V(0.15, -0.32, -0.44));
  d.handL = underHand(V(-0.012, -0.045, 0.335), V(-0.24, -0.3, 0.04));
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
