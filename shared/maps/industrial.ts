// Industrial yard: warehouses, containers, lanes. (Migrated from the v1 arena.)
import { MapBuilder, MapDef } from './types';

const B = new MapBuilder();
function add(cx: number, cz: number, w: number, d: number, h: number, mat: string, y0 = 0, color?: number) {
  B.box(cx, cz, w, d, h, mat, y0, color !== undefined ? { color } : {});
}
const CONT = [0x2f6f9e, 0xb5462f, 0x3d7d4a, 0xc9902c, 0x6b6f78, 0x8a3b6b];
// mirrored items (defined for z<0 side, mirrored to z>0)
function both(cx: number, cz: number, w: number, d: number, h: number, mat: string, y0 = 0, color?: number) {
  add(cx, cz, w, d, h, mat, y0, color);
  add(-cx, -cz, w, d, h, mat, y0, color);
}

// perimeter
const H = 30;
add(0, -H - 0.5, 62, 1, 4.5, 'wall');
add(0, H + 0.5, 62, 1, 4.5, 'wall');
add(-H - 0.5, 0, 1, 60, 4.5, 'wall');
add(H + 0.5, 0, 1, 60, 4.5, 'wall');

// warehouses (x 12..22, z -6..6), mirrored in x via both()
function warehouse(sx: number) {
  const x0 = 12 * sx, x1 = 22 * sx, cx = 17 * sx, t = 0.4, h = 5;
  const outer = x1, inner = x0;
  add(outer, 0, t, 12, h, 'concrete'); // back wall (solid)
  // inner wall with door 3m in middle (z -1.5..1.5)
  add(inner, -3.75, t, 4.5, h, 'concrete');
  add(inner, 3.75, t, 4.5, h, 'concrete');
  add(inner, 0, t, 3, 1.8, 'concrete', 3.2);
  // front/back (z=±6) with 3m door at center x
  for (const z of [-6, 6]) {
    add(cx - 3.25 * sx, z, 3.5, t, h, 'concrete');
    add(cx + 3.25 * sx, z, 3.5, t, h, 'concrete');
    add(cx, z, 3, t, 1.8, 'concrete', 3.2);
  }
  add(cx, 0, 10.6, 12.6, 0.3, 'roof', h);
  // interior crates
  add(cx + 2.5 * sx, -3.5, 1.2, 1.2, 1.2, 'crate');
  add(cx + 2.5 * sx, -2.2, 1.2, 1.2, 1.2, 'crate');
  add(cx + 2.5 * sx, -2.85, 1.2, 1.2, 1.2, 'crate', 1.2);
  add(cx - 1.5 * sx, 3.2, 1.2, 1.2, 1.2, 'crate');
  add(cx + 3.6 * sx, 3.5, 2.4, 1.2, 1.1, 'metal');
}
warehouse(-1);
warehouse(1);

// center cover
add(0, 0, 6, 2.4, 2.6, 'container', 0, CONT[4]);
add(-4.5, 3.8, 1.2, 1.2, 1.2, 'crate');
add(4.5, -3.8, 1.2, 1.2, 1.2, 'crate');

// mirrored side
both(-5, -10, 6, 2.4, 2.6, 'container', 0, CONT[0]);
both(-5, -10, 6, 2.4, 2.6, 'container', 2.6, CONT[3]);
both(6.5, -9, 2.4, 6, 2.6, 'container', 0, CONT[1]);
both(-24, -18, 6, 2.4, 2.6, 'container', 0, CONT[2]);
both(23.5, -20, 2.4, 6, 2.6, 'container', 0, CONT[5]);
both(23.5, -20, 2.4, 6, 2.6, 'container', 2.6, CONT[0]);
both(0, -17, 3.2, 0.6, 1.1, 'barrier');
both(-12, -15, 3.2, 0.6, 1.1, 'barrier');
both(12, -15, 3.2, 0.6, 1.1, 'barrier');
both(-8.5, -21, 1.2, 1.2, 1.2, 'crate');
both(-7.3, -21, 1.2, 1.2, 1.2, 'crate');
both(-7.9, -21, 1.2, 1.2, 1.2, 'crate', 1.2);
both(9, -21.5, 1.2, 1.2, 1.2, 'crate');
both(-26, -7, 0.6, 3.2, 1.1, 'barrier');
both(26, -8, 0.6, 3.2, 1.1, 'barrier');
both(-3, -5.5, 3.2, 0.6, 1.1, 'barrier');
both(-17, -12, 1.2, 1.2, 1.2, 'crate');
both(-15.8, -12.3, 1.2, 1.2, 1.2, 'crate');
both(17, -12, 6, 2.4, 2.6, 'container', 0, CONT[3]);
both(-27.5, -26, 1.2, 1.2, 1.2, 'crate');

export const industrial: MapDef = {
  id: 'industrial', name: 'Foundry Yard', nameAr: 'المنطقة الصناعية', descAr: 'مستودعات وحاويات وممرات ضيقة',
  half: 30, boxes: B.boxes, ground: 'concrete',
  spawns: [
    [-10, -6, -2, 2, 6, 10].map((x) => [x, -27] as [number, number]),
    [-10, -6, -2, 2, 6, 10].map((x) => [x, 27] as [number, number]),
  ],
  theme: {
    skyTop: 0x3b78d1, skyHorizon: 0xc7dbee, skyGround: 0x8d949c, fog: 0xc4d3e0, fogNear: 45, fogFar: 160,
    sunDir: [-0.5, 0.8, 0.35], sunColor: 0xffeed8, sunIntensity: 2.6, hemiSky: 0xcfe3ff, hemiGround: 0x6a5a48, hemiIntensity: 1.25, exposure: 1.05,
  },
  minimap: { bg: 'rgba(30,38,48,.85)', solid: '#b9c2cc', low: '#6f7883' },
};
