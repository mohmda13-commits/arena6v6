// Ground loot visuals: low-poly item models drawn with InstancedMesh (one draw call per model kind), a rarity
// ring under every item and a light beam above rare+ items. Instance buffers are rebuilt only when items change.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RARITY, AMMO, K_WEAPON, K_AMMO, K_HEAL, K_ARMOR, decItem, itemRarity, itemName, type Item, type ItemTuple } from '../../shared/br';
import { WEAPONS } from '../../shared/weapons';
import { PICK_R } from '../../shared/constants';
import type { Quality } from './game-api';

const CAP = 400;
type Part = [w: number, h: number, d: number, x: number, y: number, z: number, color: number, rotX?: number];

function boxes(parts: Part[], cyl: [r: number, len: number, x: number, y: number, z: number, color: number][] = []) {
  const geos: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, color: number) => {
    const n = g.attributes.position.count, c = new Float32Array(n * 3), col = new THREE.Color(color);
    for (let i = 0; i < n; i++) col.toArray(c, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    geos.push(g.index ? g.toNonIndexed() : g);
  };
  for (const [w, h, d, x, y, z, color, rx] of parts) { const g = new THREE.BoxGeometry(w, h, d); if (rx) g.rotateX(rx); g.translate(x, y, z); add(g, color); }
  for (const [r, len, x, y, z, color] of cyl) { const g = new THREE.CylinderGeometry(r, r, len, 7).rotateX(Math.PI / 2); g.translate(x, y, z); add(g, color); }
  for (const g of geos) { g.deleteAttribute('uv'); }
  const m = mergeGeometries(geos)!; geos.forEach((g) => g.dispose());
  m.computeVertexNormals();
  return m;
}
const GM = 0x3a3f46, POLY = 0x24262a, TAN = 0x8f7a55, WOOD = 0x6b4a2a, STEEL = 0x5b6067;
/** [body, accent] per weapon index */
function weaponGeos(i: number): [THREE.BufferGeometry, THREE.BufferGeometry] {
  const id = WEAPONS[i].id;
  let body: THREE.BufferGeometry, acc: THREE.BufferGeometry;
  if (id === 'ar') {
    body = boxes([[0.06, 0.09, 0.42, 0, 0, -0.02, GM], [0.055, 0.07, 0.26, 0, 0.005, -0.34, TAN], [0.05, 0.12, 0.24, 0, -0.02, 0.3, TAN], [0.035, 0.15, 0.055, 0, -0.11, -0.08, POLY, 0.25], [0.03, 0.09, 0.035, 0, -0.09, 0.08, POLY, -0.3], [0.03, 0.03, 0.12, 0, 0.065, 0, POLY]], [[0.012, 0.3, 0, 0.01, -0.6, STEEL]]);
    acc = boxes([[0.064, 0.02, 0.2, 0, 0.02, -0.04, 0xffffff]]);
  } else if (id === 'smg') {
    body = boxes([[0.055, 0.085, 0.32, 0, 0, 0, POLY], [0.035, 0.2, 0.05, 0, -0.13, -0.06, GM], [0.03, 0.09, 0.035, 0, -0.08, 0.09, POLY, -0.3], [0.03, 0.05, 0.18, 0, 0.0, 0.24, GM]], [[0.014, 0.16, 0, 0.01, -0.23, STEEL]]);
    acc = boxes([[0.058, 0.018, 0.16, 0, 0.02, 0.01, 0xffffff]]);
  } else if (id === 'sniper') {
    body = boxes([[0.06, 0.09, 0.5, 0, 0, 0, 0x3d4438], [0.05, 0.13, 0.32, 0, -0.02, 0.4, 0x3d4438], [0.04, 0.1, 0.06, 0, -0.09, -0.04, POLY], [0.03, 0.1, 0.035, 0, -0.09, 0.12, POLY, -0.3]], [[0.014, 0.6, 0, 0.01, -0.55, STEEL], [0.027, 0.32, 0, 0.1, -0.02, POLY]]);
    acc = boxes([[0.064, 0.02, 0.24, 0, 0.03, 0.05, 0xffffff]]);
  } else if (id === 'shotgun') {
    body = boxes([[0.06, 0.09, 0.36, 0, 0, 0, GM], [0.05, 0.11, 0.28, 0, -0.02, 0.3, WOOD], [0.055, 0.055, 0.2, 0, -0.045, -0.3, WOOD], [0.03, 0.09, 0.035, 0, -0.08, 0.1, POLY, -0.3]], [[0.016, 0.5, 0, 0.025, -0.35, STEEL], [0.014, 0.4, 0, -0.01, -0.3, GM]]);
    acc = boxes([[0.064, 0.02, 0.18, 0, 0.03, 0.02, 0xffffff]]);
  } else {
    body = boxes([[0.035, 0.05, 0.19, 0, 0, 0, GM], [0.032, 0.11, 0.045, 0, -0.07, 0.06, POLY, -0.25], [0.03, 0.02, 0.06, 0, -0.035, 0.0, POLY]]);
    acc = boxes([[0.037, 0.012, 0.08, 0, 0.026, -0.02, 0xffffff]]);
  }
  // authored upright (x right, y up, barrel toward -z): lay it on its side, resting on the ground
  const rot = new THREE.Matrix4().makeRotationZ(Math.PI / 2);
  body.applyMatrix4(rot); acc.applyMatrix4(rot);
  body.computeBoundingBox(); const dy = -body.boundingBox!.min.y + 0.005;
  body.translate(0, dy, 0); acc.translate(0, dy, 0);
  return [body, acc];
}

// model kinds: 0..4 weapons, 5 ammo box, 6 bandage, 7 medkit, 8 plate, 9 vest
const N_KINDS = 10;
function modelOf(it: Item) {
  if (it.k === K_WEAPON) return Math.max(0, Math.min(4, it.s));
  if (it.k === K_AMMO) return 5;
  if (it.k === K_HEAL) return 6 + Math.max(0, Math.min(2, it.s));
  return 9;
}
const ARMOR_TINT = [0xffffff, 0xb8b0a0, 0x7f93a8, 0x6e5a8a];

export class Loot {
  items = new Map<number, Item>();
  group = new THREE.Group();
  private meshes: THREE.InstancedMesh[] = [];
  private accents: (THREE.InstancedMesh | null)[] = [];
  private ring: THREE.InstancedMesh; private beam: THREE.InstancedMesh; private sel: THREE.Mesh;
  private dirty = new Set<number>(); private ringDirty = false;
  private geos: THREE.BufferGeometry[] = []; private mats: THREE.Material[] = []; private texs: THREE.Texture[] = [];
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private p = new THREE.Vector3(); private s = new THREE.Vector3(1, 1, 1); private c = new THREE.Color();
  private up = new THREE.Vector3(0, 1, 0);
  private t = 0; private selId = 0;

  constructor(scene: THREE.Scene, quality: Quality) {
    const lit = (o: THREE.MeshStandardMaterialParameters) => quality === 'low' ? new THREE.MeshLambertMaterial({ vertexColors: o.vertexColors, color: o.color as number | undefined }) : new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.25, ...o });
    const bodyMat = lit({ vertexColors: true }); this.mats.push(bodyMat);
    const accMat = new THREE.MeshBasicMaterial({ color: 0xffffff }); this.mats.push(accMat);
    const mk = (g: THREE.BufferGeometry, mat: THREE.Material, shadow: boolean) => {
      this.geos.push(g);
      const im = new THREE.InstancedMesh(g, mat, CAP); im.count = 0; im.visible = false; im.castShadow = shadow && quality !== 'low'; im.receiveShadow = false;
      im.frustumCulled = false; this.group.add(im); return im;
    };
    for (let i = 0; i < 5; i++) { const [b, a] = weaponGeos(i); this.meshes.push(mk(b, bodyMat, true)); this.accents.push(mk(a, accMat, false)); }
    // ammo box (tinted per ammo type), bandage roll, medkit, armour plate, vest (tinted per level)
    this.meshes.push(mk(boxes([[0.3, 0.16, 0.18, 0, 0.08, 0, 0xffffff], [0.31, 0.03, 0.19, 0, 0.165, 0, 0x2a2a2a], [0.06, 0.02, 0.04, 0, 0.19, 0, 0x777777]]), bodyMat, true)); this.accents.push(null);
    { const roll = new THREE.CylinderGeometry(0.06, 0.06, 0.11, 10).rotateZ(Math.PI / 2); const g = boxes([[0.11, 0.025, 0.035, 0, 0.13, 0, 0xc0392b], [0.03, 0.025, 0.11, 0, 0.13, 0, 0xc0392b]]); roll.deleteAttribute('uv'); const n = roll.attributes.position.count, cc = new Float32Array(n * 3).fill(0.92); roll.setAttribute('color', new THREE.BufferAttribute(cc, 3)); roll.translate(0, 0.06, 0); const m = mergeGeometries([roll.toNonIndexed(), g])!; roll.dispose(); g.dispose(); this.meshes.push(mk(m, bodyMat, true)); this.accents.push(null); }
    this.meshes.push(mk(boxes([[0.34, 0.2, 0.22, 0, 0.1, 0, 0xc23b2e], [0.35, 0.04, 0.23, 0, 0.21, 0, 0xe8e2d8], [0.12, 0.01, 0.04, 0, 0.235, 0, 0xc23b2e], [0.04, 0.01, 0.12, 0, 0.235, 0, 0xc23b2e], [0.12, 0.04, 0.03, 0, 0.26, 0, 0x333333]]), bodyMat, true)); this.accents.push(null);
    this.meshes.push(mk(boxes([[0.26, 0.035, 0.32, 0, 0.02, 0, 0x4a5058], [0.27, 0.012, 0.012, 0, 0.04, 0.155, 0x5ad16a], [0.27, 0.012, 0.012, 0, 0.04, -0.155, 0x5ad16a]]), bodyMat, true)); this.accents.push(null);
    this.meshes.push(mk(boxes([[0.46, 0.09, 0.5, 0, 0.05, 0, 0xffffff], [0.5, 0.06, 0.12, 0, 0.06, -0.2, 0xd0d0d0], [0.08, 0.1, 0.06, -0.16, 0.12, 0.22, 0x303030], [0.08, 0.1, 0.06, 0.16, 0.12, 0.22, 0x303030], [0.3, 0.02, 0.2, 0, 0.1, 0.05, 0x9a9a9a]]), bodyMat, true)); this.accents.push(null);
    // rarity ring
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false });
    this.mats.push(ringMat);
    const rg = new THREE.RingGeometry(0.42, 0.52, 28).rotateX(-Math.PI / 2); this.geos.push(rg);
    this.ring = new THREE.InstancedMesh(rg, ringMat, CAP * 2); this.ring.count = 0; this.ring.frustumCulled = false; this.ring.renderOrder = 2; this.group.add(this.ring);
    // light beam (rare and up): two crossed quads with a vertical fade
    const bt = beamTex(); this.texs.push(bt);
    const beamMat = new THREE.MeshBasicMaterial({ map: bt, color: 0xffffff, transparent: true, opacity: quality === 'low' ? 0.5 : 0.75, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    this.mats.push(beamMat);
    const q1 = new THREE.PlaneGeometry(0.32, 3.2).translate(0, 1.6, 0), q2 = q1.clone().rotateY(Math.PI / 2);
    const bg = mergeGeometries([q1, q2])!; q1.dispose(); q2.dispose(); this.geos.push(bg);
    this.beam = new THREE.InstancedMesh(bg, beamMat, CAP); this.beam.count = 0; this.beam.frustumCulled = false; this.beam.renderOrder = 3; this.group.add(this.beam);
    // selection marker (targeted item)
    const sg = new THREE.RingGeometry(0.55, 0.62, 32).rotateX(-Math.PI / 2); this.geos.push(sg);
    const sm = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false }); this.mats.push(sm);
    this.sel = new THREE.Mesh(sg, sm); this.sel.visible = false; this.sel.renderOrder = 4; this.group.add(this.sel);
    scene.add(this.group);
  }

  // ---------------------------------------------------------------- data
  clear() { this.items.clear(); for (let i = 0; i < N_KINDS; i++) this.dirty.add(i); this.ringDirty = true; }
  set(list: ItemTuple[]) { this.clear(); for (const t of list) this.items.set(t[0], decItem(t)); }
  put(t: ItemTuple) {
    const it = decItem(t), old = this.items.get(it.id);
    if (old) this.dirty.add(modelOf(old));
    this.items.set(it.id, it); this.dirty.add(modelOf(it)); this.ringDirty = true;
  }
  remove(id: number) { const it = this.items.get(id); if (!it) return; this.items.delete(id); this.dirty.add(modelOf(it)); this.ringDirty = true; if (id === this.selId) this.select(null); }

  /** best item to pick up for a player standing at (x,y,z) looking along (fx,fz) */
  target(x: number, y: number, z: number, fx: number, fz: number): Item | null {
    let best: Item | null = null, bs = Infinity;
    const fl = Math.hypot(fx, fz) || 1;
    for (const it of this.items.values()) {
      const dx = it.x - x, dz = it.z - z, dy = it.y - y;
      if (dy < -1.2 || dy > 1.8) continue;
      const d = Math.hypot(dx, dz); if (d > PICK_R) continue;
      const facing = d > 0.01 ? (dx * fx + dz * fz) / (d * fl) : 1;
      const s = d * (1.6 - facing * 0.6) - (it.k === K_WEAPON ? 0.05 : 0);
      if (s < bs) { bs = s; best = it; }
    }
    return best;
  }
  near(x: number, y: number, z: number, r: number, out: Item[]) {
    out.length = 0;
    for (const it of this.items.values()) if (Math.abs(it.x - x) < r && Math.abs(it.z - z) < r && Math.hypot(it.x - x, it.z - z) < r && it.y - y > -1.2 && it.y - y < 1.8) out.push(it);
    return out;
  }
  select(it: Item | null) {
    this.selId = it?.id ?? 0;
    this.sel.visible = !!it;
    if (it) { this.sel.position.set(it.x, it.y + 0.03, it.z); (this.sel.material as THREE.MeshBasicMaterial).color.set(RARITY[itemRarity(it)]?.hex ?? 0xffffff); }
  }
  static label(it: Item, lang: 'ar' | 'en') {
    const name = itemName(it, lang), r = RARITY[itemRarity(it)];
    const qty = it.k === K_WEAPON ? '' : it.k === K_ARMOR ? ` (${it.q})` : ` ×${it.q}`;
    return { name: name + qty, rarity: r[lang], color: r.color };
  }

  // ---------------------------------------------------------------- per frame
  update(dt: number) {
    this.t += dt;
    if (this.sel.visible) { const k = 1 + Math.sin(this.t * 6) * 0.08; this.sel.scale.set(k, 1, k); }
    if (!this.dirty.size && !this.ringDirty) return;
    // rebuild only the instance buffers whose content changed
    const buckets: Item[][] = Array.from({ length: N_KINDS }, () => []);
    for (const it of this.items.values()) buckets[modelOf(it)].push(it);
    for (const k of this.dirty) {
      const list = buckets[k], im = this.meshes[k], acc = this.accents[k];
      const n = Math.min(CAP, list.length);
      for (let i = 0; i < n; i++) {
        const it = list[i];
        this.q.setFromAxisAngle(this.up, (it.id * 2.39996) % (Math.PI * 2));
        this.p.set(it.x, it.y, it.z);
        this.m.compose(this.p, this.q, this.s);
        im.setMatrixAt(i, this.m);
        if (k === 5) im.setColorAt(i, this.c.set(AMMO[it.s]?.color ?? '#ffffff'));
        else if (k === 9) im.setColorAt(i, this.c.set(ARMOR_TINT[it.s] ?? 0xffffff));
        if (acc) { acc.setMatrixAt(i, this.m); acc.setColorAt(i, this.c.set(RARITY[it.r]?.hex ?? 0xffffff)); }
      }
      im.count = n; im.visible = n > 0; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
      if (acc) { acc.count = n; acc.visible = n > 0; acc.instanceMatrix.needsUpdate = true; if (acc.instanceColor) acc.instanceColor.needsUpdate = true; }
    }
    this.dirty.clear();
    if (this.ringDirty) {
      this.ringDirty = false;
      let ri = 0, bi = 0;
      for (const it of this.items.values()) {
        const r = itemRarity(it), col = this.c.set(RARITY[r]?.hex ?? 0xffffff);
        this.m.makeTranslation(it.x, it.y + 0.02, it.z);
        if (ri < this.ring.instanceMatrix.count) { this.ring.setMatrixAt(ri, this.m); this.ring.setColorAt(ri, col); ri++; }
        if (r >= 2 && bi < CAP) { this.beam.setMatrixAt(bi, this.m); this.beam.setColorAt(bi, col.multiplyScalar(0.5 + r * 0.15)); bi++; }
      }
      this.ring.count = ri; this.ring.visible = ri > 0; this.ring.instanceMatrix.needsUpdate = true; if (this.ring.instanceColor) this.ring.instanceColor.needsUpdate = true;
      this.beam.count = bi; this.beam.visible = bi > 0; this.beam.instanceMatrix.needsUpdate = true; if (this.beam.instanceColor) this.beam.instanceColor.needsUpdate = true;
    }
  }

  dispose() {
    for (const g of this.geos) g.dispose(); for (const m of this.mats) m.dispose(); for (const t of this.texs) t.dispose();
    for (const im of [...this.meshes, ...this.accents, this.ring, this.beam]) im?.dispose();
    this.group.removeFromParent(); this.items.clear();
  }
}

function beamTex() {
  const c = document.createElement('canvas'); c.width = 32; c.height = 128;
  const g = c.getContext('2d')!;
  const gx = g.createLinearGradient(0, 0, 32, 0); gx.addColorStop(0, 'rgba(255,255,255,0)'); gx.addColorStop(0.5, 'rgba(255,255,255,1)'); gx.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gx; g.fillRect(0, 0, 32, 128);
  g.globalCompositeOperation = 'destination-in';
  const gy = g.createLinearGradient(0, 0, 0, 128); gy.addColorStop(0, 'rgba(0,0,0,0)'); gy.addColorStop(0.75, 'rgba(0,0,0,0.6)'); gy.addColorStop(1, 'rgba(0,0,0,1)');
  g.fillStyle = gy; g.fillRect(0, 0, 32, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
