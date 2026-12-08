// Battle royale HUD (DOM inside #hud): minimap with safe zones, compass, alive/kills counters, armour + health,
// weapon slots with ammo, heals, zone timer, kill feed, ping/FPS, pickup prompt, bag, full map, and the
// lobby / start countdown / elimination / spectator / LAST SURVIVOR result screens. Bilingual via tr().
import './hud.css';
import type { MapDef } from '../../shared/maps/types';
import type { LobbyPlayer, ResultRow } from '../../shared/protocol';
import { WEAPONS } from '../../shared/weapons';
import { RARITY, AMMO, HEALS, ARMOR, BR, type Circle, type Inv } from '../../shared/br';
import { tr, isAr } from './i18n';
import { FPS_CAPS, type Settings } from './game-api';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const mmss = (s: number) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
export const TOUCH = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

// original weapon silhouettes (side view), viewBox 0 0 120 40
const ICONS: Record<string, string> = {
  ar: 'M4 16h18l4-3h46l2 2h26v2h14v4h-14v3H74l-3 3h-8l3 10h-9l-4-10h-9l-2 9h-9l1-9H26l-8 7H8l4-9H4z',
  smg: 'M14 14h50l2 3h24v5H66l-2 2h-4l2 12h-8l-3-12h-9l-2 8h-8l1-8H22l-6 6h-6l2-8h-2z',
  sniper: 'M2 18h10l6-2h34v-5h20v5h4l2 2h40v3H78v3H52l-2 6h-7l-3-6H30l-10 8H8l6-9H2z',
  shotgun: 'M4 17h14l6-3h34l2 2h52v3H60v3H90v4H58l-2-1H38l-2 8h-8l1-8H24l-9 7H6l5-9H4z',
  pistol: 'M30 12h52l3 3v6H52l-3 2h-4l-6 15h-9l5-16h-5z',
};
export const icon = (id: string, cls = '') => `<svg class="wicon ${cls}" viewBox="0 0 120 40"><path d="${ICONS[id] ?? ICONS.ar}"/></svg>`;
const G: Record<string, string> = {
  bullet: '<path fill="currentColor" stroke="none" d="M10 3c1.2 0 2 2.2 2 5v1h-4V8c0-2.8.8-5 2-5zM8 10h4v9H8zM7.5 20h5v1.6h-5z"/><path fill="currentColor" stroke="none" d="M15 6c1 0 1.7 1.8 1.7 4.2v.8h-3.4v-.8C13.3 7.8 14 6 15 6zM13.3 12h3.4v7.5h-3.4zM13 20.3h4v1.3h-4z" opacity=".55"/>',
  ads: '<circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
  up: '<path d="M6 13l6-6 6 6M6 19l6-6 6 6"/>', down: '<path d="M6 5l6 6 6-6M6 11l6 6 6-6"/>',
  reload: '<path d="M19 12a7 7 0 1 1-2.1-5"/><path d="M18 3v4.5h-4.5"/>', swap: '<path d="M4 8h13l-3-3M20 16H7l3 3"/>',
  pause: '<path d="M8 5v14M16 5v14" stroke-width="3"/>',
  man: '<path fill="currentColor" stroke="none" d="M12 3.5a3.2 3.2 0 1 1 0 6.4 3.2 3.2 0 0 1 0-6.4zM6 20.5c0-4.6 2.6-8.3 6-8.3s6 3.7 6 8.3z"/>',
  skull: '<path fill="currentColor" stroke="none" d="M12 3C7.6 3 4.5 6 4.5 10c0 2.3 1 4 2.5 5v3h2v-2h1.5v2h3v-2H15v2h2v-3c1.5-1 2.5-2.7 2.5-5C19.5 6 16.4 3 12 3zm-3 6.2a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6zm6 0a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6z"/>',
  hand: '<path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V12m0-6.5V4.5a1.5 1.5 0 0 1 3 0V12m0-6a1.5 1.5 0 0 1 3 0v7m-9 0-1.6-1.8a1.6 1.6 0 0 0-2.5 2L8 18c1.2 1.6 2.7 2.5 5 2.5 3.3 0 5-2.4 5-5.5V8"/>',
  cross: '<path d="M10 4h4v6h6v4h-6v6h-4v-6H4v-4h6z" fill="currentColor" stroke="none"/>',
  bag: '<path d="M6 8h12l1 12H5zM9 8V6a3 3 0 0 1 6 0v2"/>',
  map: '<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/>',
  shield: '<path fill="currentColor" stroke="none" d="M12 2l8 3v6c0 5-3.4 9.3-8 11-4.6-1.7-8-6-8-11V5z"/>',
  heart: '<path fill="currentColor" stroke="none" d="M12 21s-7.5-4.6-9.3-9.4C1.4 8 3.6 4.5 7 4.5c2 0 3.6 1.1 5 3 1.4-1.9 3-3 5-3 3.4 0 5.6 3.5 4.3 7.1C19.5 16.4 12 21 12 21z"/>',
  zone: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5" stroke-dasharray="2 2"/>',
  crown: '<path fill="currentColor" stroke="none" d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"/>',
  left: '<path d="M15 5l-7 7 7 7"/>', right: '<path d="M9 5l7 7-7 7"/>', eye: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  wifi: '<path d="M2 9a15 15 0 0 1 20 0M5.5 12.5a10 10 0 0 1 13 0M9 16a5 5 0 0 1 6 0"/><circle cx="12" cy="19.5" r="1" fill="currentColor"/>',
};
const svg = (k: string, cls = '') => `<svg class="gl ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${G[k]}</svg>`;

export interface LobbyView { room: string; pub: boolean; st: string; left: number; host: number; me: number; pl: LobbyPlayer[]; min: number; max: number; link: string }
export interface ElimView { place: number; n: number; by: string; cause: number; kills: number; dmg: number; survivedMs: number; canSpectate: boolean }
export interface SpecView { name: string; hp: number; ap: number; alive: number; idx: number; total: number }
export interface EndView { win: number[]; names: Map<number, string>; me: number; rows: ResultRow[]; n: number; dur: number; lobbyIn: number }

function markup() {
  const k = (s: string) => (TOUCH ? '' : `<kbd>${s}</kbd>`);
  return `
<div id="scope"><div class="ring"></div></div>
<div id="lowhp"></div><div id="dmg"></div><div id="zonefx"></div><div id="dmgdirs"></div>
<div id="tl">
  <div id="mmwrap"><canvas id="minimap" width="200" height="200"></canvas></div>
  <div id="zinfo" class="hidden">${svg('zone', 'zi')}<span id="ztxt"></span><b id="ztime"></b></div>
  <div id="evlog"></div>
</div>
<div id="tlb" class="tonly"><button id="tmap" class="hb" aria-label="map">${svg('map')}</button><button id="tbag" class="hb" aria-label="bag">${svg('bag')}</button></div>
<div id="compass"><div id="cwin"><div id="cstrip"></div></div><i class="ctick"></i><b id="cdeg">0</b></div>
<div id="tr">
  <div class="cnt" id="calive">${svg('man')}<b>0</b><small>${tr('أحياء', 'ALIVE')}</small></div>
  <div class="cnt" id="ckills">${svg('skull')}<b>0</b><small>${tr('إقصاء', 'KILLS')}</small></div>
  <button id="tpause" class="hb" aria-label="pause">${svg('pause')}</button>
</div>
<div id="netw"><span id="nbars"><i></i><i></i><i></i><i></i></span><span id="nping">—</span><span id="nfps"></span></div>
<div id="feed"></div>
<div id="cross"><i></i><i></i><i></i><i></i><b></b></div>
<div id="hitm"><i></i><i></i><i></i><i></i></div>
<div id="dmgnums"></div>
<div id="cmsg"></div>
<div id="outz" class="hidden">${svg('zone')}<span>${tr('أنت خارج المنطقة الآمنة — عُد إلى الدائرة', 'Outside the safe zone — get back in the circle')}</span></div>
<div id="pick" class="hidden"><button id="tpick" class="pk">${TOUCH ? svg('hand') : '<kbd>E</kbd>'}</button><span class="pn"></span><small class="pr"></small></div>
<div id="usebar" class="hidden"><span></span><i><b></b></i></div>
<div id="vit">
  <div class="bar ap none"><span class="lv">${svg('shield')}</span><i><b style="width:0"></b></i><em></em></div>
  <div class="bar hp">${svg('heart', 'hi')}<i><b></b><u></u></i><em>100</em></div>
</div>
<div id="heals">${HEALS.map((h, i) => `<button class="heal" data-h="${i}"><span class="hk">${k(String(i + 4))}</span><span class="hn"></span><b>0</b></button>`).join('')}</div>
<div id="wpn"><button class="slot" data-s="0"></button><button class="slot" data-s="1"></button></div>
<div id="rel" class="hidden"></div>
<div id="stance"></div>
<div id="touch" class="hidden">
  <div id="joy"><div id="knob"></div></div>
  <button id="tfire" class="tb big">${svg('bullet')}</button>
  <button id="tfire2" class="tb">${svg('bullet')}</button>
  <button id="tads" class="tb">${svg('ads')}</button>
  <button id="tjump" class="tb">${svg('up')}</button>
  <button id="tcrouch" class="tb">${svg('down')}</button>
  <button id="treload" class="tb sm">${svg('reload')}</button>
  <button id="tswap" class="tb sm">${svg('swap')}</button>
  <button id="theal" class="tb sm">${svg('cross')}<b class="badge">0</b></button>
</div>
<div id="lobby" class="ovl hidden"></div>
<div id="startcd" class="hidden"><small></small><b></b><p></p></div>
<div id="elim" class="ovl hidden"></div>
<div id="spec" class="hidden"></div>
<div id="endscr" class="ovl hidden"></div>
<div id="bag" class="panel hidden"></div>
<div id="bigmap" class="panel hidden"><div class="bmh"><b>${tr('خريطة بلدة سراب', 'Map of Sarab')}</b><span id="bmz"></span><button class="x" data-act="mapclose">✕</button></div><canvas width="720" height="720"></canvas>
  <div class="legend"><span><i class="lz"></i>${tr('المنطقة الحالية', 'Current zone')}</span><span><i class="ln"></i>${tr('المنطقة القادمة', 'Next zone')}</span><span><i class="lme"></i>${tr('أنت', 'You')}</span></div></div>
<div id="pause" class="ovl hidden"><div class="card"><h2>${tr('القائمة', 'Menu')}</h2>
  <button id="presume" class="pri">${tr('استئناف', 'Resume')}</button>
  <button id="pleave" class="warn">${tr('مغادرة المباراة', 'Leave match')}</button>
  <p class="note" id="pnote"></p>
  <div id="pset"></div>
  <p class="keys">${TOUCH ? tr('العصا يسارًا للحركة (ادفعها للأمام بالكامل للركض) • اسحب الشاشة للتصويب • اسحب زر الإطلاق للتصويب أثناء الإطلاق • ✋ التقاط • ✚ علاج • الحقيبة والخريطة أعلى اليمين', 'Left stick to move (push fully forward to sprint) • drag the screen to aim • drag the fire button to aim while firing • ✋ pick up • ✚ heal • bag and map top right')
    : tr('WASD حركة • Shift ركض • Space قفز • C انحناء/انزلاق • R تعبئة • 1/2/Q تبديل • E التقاط • H علاج • 4/5/6 ضمادة/إسعاف/صفيحة • Tab الحقيبة • M الخريطة • Esc القائمة', 'WASD move • Shift sprint • Space jump • C crouch/slide • R reload • 1/2/Q weapons • E pick up • H heal • 4/5/6 bandage/medkit/plate • Tab bag • M map • Esc menu')}</p></div></div>
<div id="rotate">${svg('swap')}<span>${tr('أدر جهازك أفقيًا لتجربة أفضل', 'Turn your device sideways for the best experience')}</span></div>
<div id="netbanner" class="hidden"></div>
<div id="clickto" class="hidden">${tr('انقر للعب', 'Click to play')}</div>
<div id="loadmap" class="hidden"><i class="spin"></i><span></span></div>`;
}

export class Hud {
  paused = false; bagOpen = false; mapOpen = false;
  onSlot: ((s: number) => void) | null = null;
  onHeal: ((h: number) => void) | null = null;
  onPause: ((open: boolean) => void) | null = null;
  onLeave: (() => void) | null = null;
  onStart: (() => void) | null = null;
  onAgain: (() => void) | null = null;
  onMenu: (() => void) | null = null;
  onSpectate: (() => void) | null = null;
  onSpecDir: ((d: number) => void) | null = null;
  onBag: ((open: boolean) => void) | null = null;
  onMap: ((open: boolean) => void) | null = null;
  onRetry: (() => void) | null = null;
  onSetting: ((patch: Partial<Settings>) => void) | null = null;
  root: HTMLElement;
  private q = new Map<string, HTMLElement>();
  private last: Record<string, string | number> = {};
  private hitT = 0; private cmsgT = 0;
  private mm: CanvasRenderingContext2D; private mmBase: HTMLCanvasElement = document.createElement('canvas'); private mmHalf = 80; private mmPx = 3;
  private dmgEls: HTMLElement[] = []; private dmgI = 0;
  private nums: HTMLElement[] = []; private numI = 0;
  private ac = new AbortController();
  private cstripW = 0; private cw = 0; private mmT = 0;

  constructor() {
    let root = document.getElementById('hud');
    if (!root) { root = document.createElement('div'); root.id = 'hud'; document.body.append(root); }
    this.root = root;
    root.innerHTML = markup(); root.setAttribute('dir', 'ltr');
    root.classList.remove('hidden'); root.classList.toggle('is-touch', TOUCH); root.classList.toggle('ar', isAr());
    if (TOUCH) this.$('touch').classList.remove('hidden');
    this.mm = (this.$('minimap') as HTMLCanvasElement).getContext('2d')!;
    for (let i = 0; i < 4; i++) { const d = document.createElement('div'); d.className = 'dmgdir'; d.innerHTML = '<i></i>'; this.$('dmgdirs').append(d); this.dmgEls.push(d); }
    for (let i = 0; i < 10; i++) { const d = document.createElement('div'); d.className = 'dn'; this.$('dmgnums').append(d); this.nums.push(d); }
    this.buildCompass();
    this.$('heals').querySelectorAll<HTMLElement>('.heal').forEach((b, i) => { b.querySelector('.hn')!.textContent = HEALS[i][isAr() ? 'ar' : 'en']; });
    const o = { signal: this.ac.signal };
    const tap = (el: Element, fn: (e: Event) => void) => {
      let touched = 0, sx = 0, sy = 0;
      el.addEventListener('click', (e) => { e.stopPropagation(); if (performance.now() - touched > 600) fn(e); }, o);
      el.addEventListener('touchstart', (e) => { e.stopPropagation(); const t = (e as TouchEvent).changedTouches[0]; sx = t.clientX; sy = t.clientY; }, { ...o, passive: true });
      el.addEventListener('touchend', (e) => {
        e.stopPropagation(); const t = (e as TouchEvent).changedTouches[0];
        if (Math.hypot(t.clientX - sx, t.clientY - sy) > 14) return; // a drag, not a tap
        e.preventDefault(); touched = performance.now(); fn(e);
      }, { ...o, passive: false });
      el.addEventListener('mousedown', (e) => e.stopPropagation(), o);
    };
    this.root.querySelectorAll<HTMLElement>('.slot').forEach((b) => tap(b, () => this.onSlot?.(Number(b.dataset.s))));
    this.root.querySelectorAll<HTMLElement>('.heal').forEach((b) => tap(b, () => this.onHeal?.(Number(b.dataset.h))));
    tap(this.$('tpause'), () => this.onPause?.(!this.paused));
    tap(this.$('presume'), () => this.onPause?.(false));
    tap(this.$('pleave'), () => this.onLeave?.());
    tap(this.$('mmwrap'), () => this.onMap?.(!this.mapOpen));
    // delegated buttons inside dynamic overlays: plain clicks, so the panels can still scroll on touch screens
    for (const id of ['lobby', 'elim', 'spec', 'endscr', 'bag', 'bigmap', 'netbanner']) this.$(id).addEventListener('click', (e) => {
      e.stopPropagation();
      const b = (e.target as Element).closest<HTMLElement>('[data-act]'); if (!b) return;
      const a = b.dataset.act!;
      if (a === 'start') this.onStart?.(); else if (a === 'leave' || a === 'menu') this.onMenu?.(); else if (a === 'again') this.onAgain?.();
      else if (a === 'spectate') this.onSpectate?.(); else if (a === 'prev') this.onSpecDir?.(-1); else if (a === 'next') this.onSpecDir?.(1);
      else if (a === 'copy') this.copy(b.dataset.v || ''); else if (a === 'share') this.share(b.dataset.v || '');
      else if (a === 'bagclose') this.onBag?.(false); else if (a === 'mapclose') this.onMap?.(false);
      else if (a === 'heal') this.onHeal?.(Number(b.dataset.h)); else if (a === 'slot') this.onSlot?.(Number(b.dataset.s));
      else if (a === 'retry') this.onRetry?.();
    }, o);
    for (const id of ['lobby', 'elim', 'endscr', 'bag', 'bigmap', 'pause', 'spec', 'netbanner']) this.$(id).addEventListener('mousedown', (e) => e.stopPropagation(), o);
    const pset = this.$('pset');
    pset.addEventListener('input', (e) => this.settingInput(e.target as HTMLInputElement), o);
    pset.addEventListener('change', (e) => this.settingInput(e.target as HTMLInputElement), o);
    addEventListener('resize', () => { this.cw = 0; }, o);
  }

  private settingInput(el: HTMLInputElement | HTMLSelectElement) {
    const k = el.dataset.k as keyof Settings | undefined; if (!k) return;
    let v: number | boolean | string;
    if (el instanceof HTMLInputElement && el.type === 'checkbox') v = el.checked;
    else if (el instanceof HTMLInputElement && el.type === 'range') { v = Number(el.value); const o = el.parentElement?.querySelector('output'); if (o) o.textContent = k === 'volume' ? Math.round(v * 100) + '%' : v.toFixed(2); }
    else v = k === 'fpsCap' ? Number(el.value) : el.value;
    this.onSetting?.({ [k]: v } as Partial<Settings>);
  }

  $(id: string) { let e = this.q.get(id); if (!e) { e = this.root.querySelector<HTMLElement>('#' + id)!; this.q.set(id, e); } return e; }
  private changed(k: string, v: string | number) { if (this.last[k] === v) return false; this.last[k] = v; return true; }

  // ---------------------------------------------------------------- map images
  /** pre-render the map once (minimap + full map) */
  setMap(def: MapDef) {
    const half = def.half, px = 3, S = Math.ceil(half * 2 * px);
    const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d')!;
    g.fillStyle = def.minimap.bg; g.fillRect(0, 0, S, S);
    g.save(); g.translate(S / 2, S / 2); g.scale(px, px);
    // terrain shading: hills lighter, wadi darker
    for (const h of def.hills) { const gr = g.createRadialGradient(h.x, h.z, 0, h.x, h.z, h.r); gr.addColorStop(0, 'rgba(255,240,210,.28)'); gr.addColorStop(1, 'rgba(255,240,210,0)'); g.fillStyle = gr; g.beginPath(); g.arc(h.x, h.z, h.r, 0, 7); g.fill(); }
    for (const ch of def.channels) { g.strokeStyle = 'rgba(70,52,30,.45)'; g.lineWidth = ch.w * 0.8; g.lineCap = 'round'; g.lineJoin = 'round'; g.beginPath(); ch.pts.forEach(([x, z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z))); g.stroke(); }
    for (const r of def.roads) { g.fillStyle = r[4] === 'dirt' ? 'rgba(120,96,64,.55)' : def.minimap.road; g.fillRect(r[0], r[1], r[2] - r[0], r[3] - r[1]); }
    const sorted = [...def.boxes].sort((a, b) => a.max[1] - b.max[1]);
    for (const b of sorted) {
      if (b.min[1] > 4 && b.mat !== 'roof') continue;
      const tall = b.max[1] - Math.max(0, b.min[1]);
      g.fillStyle = b.mat === 'roof' ? def.minimap.roof : tall > 2.2 ? def.minimap.solid : def.minimap.low;
      g.fillRect(b.min[0], b.min[2], b.max[0] - b.min[0], b.max[2] - b.min[2]);
    }
    g.restore();
    g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 2; g.strokeRect(1, 1, S - 2, S - 2);
    this.mmBase = c; this.mmPx = px; this.mmHalf = half;
  }

  private drawZone(g: CanvasRenderingContext2D, now: Circle | null, next: Circle | null, k: number, ox: number, oz: number, lw: number) {
    if (now && now.r > 0) {
      // darken everything outside the current safe circle
      g.save(); g.beginPath(); g.rect(-4000, -4000, 8000, 8000); g.arc((now.x - ox) * k, (now.z - oz) * k, now.r * k, 0, Math.PI * 2, true);
      g.fillStyle = 'rgba(40,90,200,.32)'; g.fill('evenodd'); g.restore();
      g.strokeStyle = '#7fc3ff'; g.lineWidth = lw; g.beginPath(); g.arc((now.x - ox) * k, (now.z - oz) * k, now.r * k, 0, 7); g.stroke();
    }
    if (next && (!now || Math.abs(next.r - now.r) > 0.5 || Math.hypot(next.x - now.x, next.z - now.z) > 0.5)) {
      g.setLineDash([lw * 3, lw * 2.5]); g.strokeStyle = '#ffffff'; g.lineWidth = lw * 0.9;
      g.beginPath(); g.arc((next.x - ox) * k, (next.z - oz) * k, Math.max(0.5, next.r * k), 0, 7); g.stroke(); g.setLineDash([]);
    }
  }

  /** rotating minimap around the player (north marker rotates) */
  minimap(me: { x: number; z: number; yaw: number }, now: Circle | null, next: Circle | null, marks: { x: number; z: number; c: string }[] = []) {
    const t = performance.now(); if (t - this.mmT < 32) return; this.mmT = t;
    const g = this.mm, S = 200, k = 2.2; // px per metre
    g.save(); g.clearRect(0, 0, S, S);
    g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 2, 0, 7); g.clip();
    g.fillStyle = '#2a241d'; g.fillRect(0, 0, S, S);
    g.translate(S / 2, S / 2); g.rotate(me.yaw);
    const sz = this.mmBase.width * k / this.mmPx;
    g.drawImage(this.mmBase, -me.x * k - sz / 2, -me.z * k - sz / 2, sz, sz);
    this.drawZone(g, now, next, k, me.x, me.z, 2);
    for (const d of marks) { g.fillStyle = d.c; g.beginPath(); g.arc((d.x - me.x) * k, (d.z - me.z) * k, 4, 0, 7); g.fill(); }
    // line toward the safe zone when outside
    if (now && Math.hypot(me.x - now.x, me.z - now.z) > now.r) {
      g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 1.5; g.setLineDash([4, 4]);
      g.beginPath(); g.moveTo(0, 0); g.lineTo((now.x - me.x) * k, (now.z - me.z) * k); g.stroke(); g.setLineDash([]);
    }
    g.restore();
    g.fillStyle = '#ffd54a'; g.strokeStyle = '#000'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(S / 2, S / 2 - 8); g.lineTo(S / 2 + 6, S / 2 + 6); g.lineTo(S / 2, S / 2 + 2.5); g.lineTo(S / 2 - 6, S / 2 + 6); g.closePath(); g.fill(); g.stroke();
    g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 2; g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 2, 0, 7); g.stroke();
    // north marker on the rim
    const a = me.yaw - Math.PI / 2, nx = S / 2 + Math.cos(a) * (S / 2 - 15), ny = S / 2 + Math.sin(a) * (S / 2 - 15);
    g.fillStyle = 'rgba(0,0,0,.6)'; g.beginPath(); g.arc(nx, ny, 10, 0, 7); g.fill();
    g.fillStyle = '#ffb02e'; g.font = 'bold 13px system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(isAr() ? 'ش' : 'N', nx, ny + 1);
  }

  bigmap(open: boolean, me: { x: number; z: number; yaw: number } | null, now: Circle | null, next: Circle | null, zoneText = '') {
    this.mapOpen = open;
    const el = this.$('bigmap'); el.classList.toggle('hidden', !open);
    if (!open) return;
    this.$('bmz').textContent = zoneText;
    const cv = el.querySelector('canvas')!, g = cv.getContext('2d')!, S = cv.width, k = S / (this.mmHalf * 2);
    g.save(); g.clearRect(0, 0, S, S); g.drawImage(this.mmBase, 0, 0, S, S);
    g.translate(S / 2, S / 2);
    this.drawZone(g, now, next, k, 0, 0, 3);
    // grid letters
    g.strokeStyle = 'rgba(0,0,0,.18)'; g.lineWidth = 1; g.fillStyle = 'rgba(0,0,0,.45)'; g.font = 'bold 14px system-ui'; g.textAlign = 'center';
    for (let i = 1; i < 8; i++) { const p = -S / 2 + (S / 8) * i; g.beginPath(); g.moveTo(p, -S / 2); g.lineTo(p, S / 2); g.moveTo(-S / 2, p); g.lineTo(S / 2, p); g.stroke(); }
    for (let i = 0; i < 8; i++) { g.fillText('ABCDEFGH'[i], -S / 2 + (S / 8) * (i + 0.5), -S / 2 + 16); g.fillText(String(i + 1), -S / 2 + 10, -S / 2 + (S / 8) * (i + 0.5) + 5); }
    if (me) {
      g.translate(me.x * k, me.z * k); g.rotate(-me.yaw + Math.PI);
      g.fillStyle = '#ffd54a'; g.strokeStyle = '#000'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(0, 11); g.lineTo(8, -8); g.lineTo(0, -3); g.lineTo(-8, -8); g.closePath(); g.fill(); g.stroke();
    }
    g.restore();
  }

  // ---------------------------------------------------------------- compass
  private buildCompass() {
    const strip = this.$('cstrip'); let h = '';
    const L = isAr() ? ['ش', 'شر', 'ق', 'جش', 'ج', 'جغ', 'غ', 'شغ'] : ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    // 3 repetitions of 360° so we can scroll seamlessly; 2 px per degree
    for (let rep = 0; rep < 3; rep++) for (let d = 0; d < 360; d += 15) {
      const major = d % 45 === 0;
      h += `<span class="${major ? 'mj' : ''}${d === 0 ? ' n' : ''}" style="left:${(rep * 360 + d) * 2}px">${major ? L[d / 45] : d % 30 === 0 ? d : '·'}</span>`;
    }
    strip.innerHTML = h + '<i class="zmark hidden"></i>'; this.cstripW = 360 * 2;
  }
  /** yaw: camera yaw (0 = looking north/-z); zoneBearing: absolute bearing to the zone centre in degrees or null */
  compass(yaw: number, zoneBearing: number | null) {
    let deg = (-yaw * 180) / Math.PI; deg = ((deg % 360) + 360) % 360;
    const key = Math.round(deg * 2) + '|' + (zoneBearing === null ? '-' : Math.round(zoneBearing));
    if (!this.changed('cmp', key)) return;
    const strip = this.$('cstrip');
    if (!this.cw) this.cw = this.$('cwin').clientWidth || 360;
    const w = this.cw;
    strip.style.transform = `translateX(${-(this.cstripW + deg * 2) + w / 2}px)`;
    this.$('cdeg').textContent = String(Math.round(deg) % 360);
    const zm = strip.querySelector<HTMLElement>('.zmark')!;
    if (zoneBearing === null) zm.classList.add('hidden');
    else {
      zm.classList.remove('hidden'); let d = zoneBearing - deg; d = ((d + 540) % 360) - 180;
      const lim = w / 4 - 5; zm.classList.toggle('edge', Math.abs(d) > lim); d = Math.max(-lim, Math.min(lim, d));
      zm.style.left = (this.cstripW + deg * 2 + d * 2) + 'px';
    }
  }

  // ---------------------------------------------------------------- status
  counts(alive: number, kills: number) {
    if (this.changed('al', alive)) { const b = this.$('calive').querySelector('b')!; b.textContent = String(alive); b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
    if (this.changed('kl', kills)) { const b = this.$('ckills').querySelector('b')!; b.textContent = String(kills); b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
  }
  /** mode: 'wait' (shrinks in secs) | 'shrink' (shrinking, ends in secs) | 'final' | 'none' */
  zoneInfo(mode: string, secs: number, phase: number) {
    const key = mode + Math.ceil(secs) + phase; if (!this.changed('zi', key)) return;
    const el = this.$('zinfo'); el.className = mode === 'none' ? 'hidden' : mode + (mode === 'wait' && secs <= 10 ? ' soon' : '');
    this.$('ztxt').textContent = mode === 'wait' ? tr('تتقلص المنطقة خلال', 'Zone shrinks in') : mode === 'shrink' ? tr('المنطقة تتقلص', 'Zone shrinking') : tr('المنطقة الأخيرة', 'Final zone');
    this.$('ztime').textContent = mode === 'final' ? '' : mmss(secs);
  }
  outside(on: boolean, dps: number) {
    if (!this.changed('oz', on ? dps : -1)) return;
    this.$('outz').classList.toggle('hidden', !on);
    this.$('zonefx').classList.toggle('on', on);
    this.$('zonefx').style.setProperty('--k', String(Math.min(1, 0.35 + dps / 25)));
  }
  net(ping: number, state: string, fps: number, showFps: boolean) {
    const lvl = state !== 'open' ? 0 : ping < 70 ? 4 : ping < 120 ? 3 : ping < 200 ? 2 : 1;
    if (this.changed('nl', lvl)) { const el = this.$('netw'); el.dataset.l = String(lvl); }
    if (this.changed('np', state === 'open' ? ping : -1)) this.$('nping').textContent = state === 'open' ? `${ping} ms` : tr('غير متصل', 'offline');
    const f = showFps ? `${fps} FPS` : '';
    if (this.changed('nf', f)) this.$('nfps').textContent = f;
  }
  banner(text: string | null, retry = false) {
    const key = (text ?? '') + retry; if (!this.changed('bn', key)) return;
    const b = this.$('netbanner'); b.classList.toggle('hidden', !text);
    if (text) b.innerHTML = `${svg('wifi')}<span>${esc(text)}</span>${retry ? `<button data-act="retry">${tr('إعادة المحاولة', 'Retry')}</button><button data-act="menu">${tr('القائمة', 'Menu')}</button>` : '<i class="spin"></i>'}`;
  }
  loading(text: string | null) { const el = this.$('loadmap'); el.classList.toggle('hidden', !text); if (text) el.querySelector('span')!.textContent = text; }
  clickTo(on: boolean) { this.$('clickto').classList.toggle('hidden', !on); }
  /** short centre message (zone shrinking, armour broken…) */
  msg(text: string, cls = '', ms = 2600) {
    const el = this.$('cmsg'); el.textContent = text; el.className = 'on ' + cls;
    clearTimeout(this.cmsgT); this.cmsgT = window.setTimeout(() => (el.className = ''), ms);
  }
  event(text: string, cls = '') {
    const el = document.createElement('div'); el.className = cls; el.textContent = text;
    const f = this.$('evlog'); f.append(el); while (f.children.length > 4) f.firstChild!.remove();
    setTimeout(() => el.remove(), 5000);
  }
  /** kill feed: killer/victim names (already plain text), cause 0 gun / 1 zone / 2 left */
  feed(killer: string, victim: string, head: boolean, weapon: number, cause: number, mine: boolean) {
    const el = document.createElement('div'); if (mine) el.className = 'mine';
    if (cause === 0 && killer) el.innerHTML = `<bdi class="k">${esc(killer)}</bdi>${icon(WEAPONS[weapon]?.id ?? 'ar')}${head ? svg('skull', 'hs') : ''}<bdi class="v">${esc(victim)}</bdi>`;
    else if (cause === 1) el.innerHTML = `${svg('zone', 'zc')}<span class="v">${esc(victim)}</span><small>${tr('سقط في المنطقة', 'lost to the zone')}</small>`;
    else el.innerHTML = `<span class="v">${esc(victim)}</span><small>${tr('غادر المباراة', 'left the match')}</small>`;
    const f = this.$('feed'); f.prepend(el); while (f.children.length > 5) f.lastChild!.remove();
    setTimeout(() => el.remove(), 7000);
  }

  // ---------------------------------------------------------------- player status
  vitals(hp: number, ap: number, apLvl: number) {
    hp = Math.max(0, Math.round(hp)); ap = Math.max(0, Math.round(ap));
    if (this.changed('hp', hp)) {
      const bar = this.$('vit').querySelector<HTMLElement>('.hp')!;
      bar.querySelector<HTMLElement>('b')!.style.width = hp + '%';
      bar.querySelector('em')!.textContent = String(hp);
      bar.className = 'bar hp' + (hp <= 25 ? ' low' : hp <= 50 ? ' mid' : '');
      this.$('lowhp').style.opacity = hp > 0 && hp <= 35 ? String(0.85 - hp / 50) : '0';
      // trailing "lost health" ghost bar
      const u = bar.querySelector<HTMLElement>('u')!; u.style.width = hp + '%';
    }
    const cap = ARMOR[apLvl]?.cap ?? 0, key = `${ap}/${apLvl}`;
    if (this.changed('ap', key)) {
      const bar = this.$('vit').querySelector<HTMLElement>('.ap')!;
      bar.classList.toggle('none', apLvl === 0);
      bar.querySelector<HTMLElement>('b')!.style.width = cap ? (ap / cap) * 100 + '%' : '0';
      bar.querySelector<HTMLElement>('b')!.style.background = RARITY[ARMOR[apLvl]?.rarity ?? 1]?.color ?? '#9ad';
      bar.querySelector('em')!.textContent = apLvl ? String(ap) : '';
      bar.querySelector('.lv')!.innerHTML = apLvl ? `${svg('shield')}<b>${apLvl}</b>` : svg('shield');
    }
  }
  /** slots: [weapon, rarity, mag] or null; res: reserve ammo per slot; reloadFrac -1 none */
  weapons(sl: ([number, number, number] | null)[], cur: number, res: number[], reloadFrac: number, magOverride: number) {
    const sk = JSON.stringify(sl) + cur + res.join() + magOverride + (isAr() ? 'a' : 'e');
    if (this.changed('sl', sk)) {
      this.last.rf = -2;
      const cards = this.root.querySelectorAll<HTMLElement>('.slot');
      sl.forEach((s, i) => {
        const on = i === cur && !!s, c = cards[i];
        if (!s) { c.className = 'slot empty'; c.innerHTML = `<span class="key">${TOUCH ? '' : i + 1}</span><span class="em">${tr('فارغ', 'Empty')}</span>`; return; }
        const w = WEAPONS[s[0]], r = RARITY[s[1]] ?? RARITY[0], mag = on && magOverride >= 0 ? magOverride : s[2];
        const low = mag <= Math.ceil(w.mag * 0.25);
        c.className = 'slot' + (on ? ' on' : '') + (low ? ' low' : '');
        c.style.setProperty('--rc', r.color);
        c.innerHTML = `<span class="key">${TOUCH ? '' : i + 1}</span>${icon(w.id)}<span class="am"><b>${mag}</b>/${res[i]}</span><span class="wn">${esc(w.name)}</span><span class="rr">${r[isAr() ? 'ar' : 'en']}</span><span class="rl"><i></i></span>`;
      });
    }
    const rf = reloadFrac < 0 ? -1 : Math.round(reloadFrac * 40) / 40;
    if (this.changed('rf', rf)) { const bar = this.root.querySelector<HTMLElement>('.slot.on .rl i'); if (bar) bar.style.width = rf < 0 ? '0' : rf * 100 + '%'; }
    const s = sl[cur], mag = s ? (magOverride >= 0 ? magOverride : s[2]) : 0, reserve = s ? res[cur] : 0;
    const txt = !s ? '' : reloadFrac >= 0 ? tr('إعادة تعبئة…', 'Reloading…') : mag === 0 ? (reserve > 0 ? (TOUCH ? tr('اضغط ⟳ للتعبئة', 'Tap ⟳ to reload') : tr('R  إعادة التعبئة', 'R  Reload')) : tr('لا ذخيرة — ابحث عن ذخيرة', 'No ammo — find some')) : '';
    if (this.changed('rel', txt)) { const rel = this.$('rel'); rel.textContent = txt; rel.classList.toggle('hidden', !txt); }
  }
  heals(h: number[], useKind: number, frac: number) {
    const key = h.join() + '|' + useKind;
    if (this.changed('he', key)) {
      this.root.querySelectorAll<HTMLElement>('.heal').forEach((b, i) => {
        b.querySelector('b')!.textContent = String(h[i] ?? 0); b.classList.toggle('none', !(h[i] > 0)); b.classList.toggle('using', useKind === i);
      });
      const tot = h.reduce((a, b) => a + b, 0), th = this.$('theal');
      th.querySelector('.badge')!.textContent = String(tot); th.classList.toggle('none', tot === 0); th.classList.toggle('on', useKind >= 0);
    }
    const ub = this.$('usebar');
    if (useKind < 0) { if (this.changed('ub', -1)) ub.classList.add('hidden'); return; }
    if (this.changed('ub', useKind)) { ub.classList.remove('hidden'); ub.querySelector('span')!.textContent = tr('جارٍ استخدام ', 'Using ') + HEALS[useKind][isAr() ? 'ar' : 'en'] + '…'; }
    (ub.querySelector('b') as HTMLElement).style.width = Math.round(frac * 100) + '%';
  }
  pick(label: { name: string; rarity: string; color: string } | null) {
    const key = label ? label.name + label.color : ''; if (!this.changed('pk', key)) return;
    const el = this.$('pick'); el.classList.toggle('hidden', !label);
    if (!label) return;
    el.querySelector('.pn')!.textContent = label.name; (el.querySelector('.pn') as HTMLElement).style.color = label.color;
    el.querySelector('.pr')!.textContent = label.rarity; el.style.setProperty('--rc', label.color);
  }
  stance(s: number) { if (!this.changed('st', s)) return; this.$('tcrouch').classList.toggle('on', s > 0); this.$('stance').textContent = s === 2 ? tr('انزلاق', 'Slide') : s === 1 ? tr('انحناء', 'Crouch') : ''; }
  adsBtn(on: boolean) { if (this.changed('ads', +on)) this.$('tads').classList.toggle('on', on); }
  crosshair(spreadPx: number, visible: boolean) { const c = this.$('cross'); c.style.setProperty('--g', Math.round(4 + spreadPx) + 'px'); c.style.opacity = visible ? '1' : '0'; }
  scope(on: boolean) { if (this.changed('sc', +on)) this.$('scope').classList.toggle('on', on); }
  hitMarker(head: boolean, kill: boolean, armor: boolean) {
    const h = this.$('hitm'); h.className = ''; void h.offsetWidth;
    h.className = 'on' + (kill ? ' kill' : head ? ' head' : armor ? ' armor' : '');
    clearTimeout(this.hitT); this.hitT = window.setTimeout(() => (h.className = ''), kill ? 420 : 200);
  }
  /** floating damage number at screen position (px) */
  dmgNum(x: number, y: number, n: number, head: boolean, armor: boolean) {
    const d = this.nums[this.numI++ % this.nums.length];
    d.textContent = String(n); d.className = 'dn'; void d.offsetWidth;
    d.className = 'dn on' + (head ? ' head' : armor ? ' armor' : '');
    d.style.left = x + 'px'; d.style.top = y + 'px';
  }
  damageFrom(angleRad: number) {
    const d = this.dmgEls[this.dmgI++ % this.dmgEls.length];
    d.style.transform = `rotate(${angleRad}rad)`; d.className = 'dmgdir'; void d.offsetWidth; d.className = 'dmgdir on';
    const v = this.$('dmg'); v.style.transition = 'none'; v.style.opacity = '0.55'; void v.offsetWidth; v.style.transition = ''; v.style.opacity = '0';
  }
  /** which HUD parts are visible: 'lobby' | 'play' | 'dead' | 'spec' | 'end' */
  mode(m: string) {
    if (!this.changed('mode', m)) return;
    this.root.dataset.mode = m;
  }

  // ---------------------------------------------------------------- bag (inventory)
  bag(open: boolean, inv: Inv | null) {
    this.bagOpen = open;
    const el = this.$('bag'); el.classList.toggle('hidden', !open);
    if (!open || !inv) return;
    const L = isAr() ? 'ar' : 'en';
    const slots = inv.sl.map((s, i) => {
      if (!s) return `<div class="bw empty"><span class="key">${i + 1}</span>${tr('خانة فارغة', 'Empty slot')}</div>`;
      const w = WEAPONS[s[0]], r = RARITY[s[1]] ?? RARITY[0];
      return `<button class="bw${inv.cur === i ? ' on' : ''}" data-act="slot" data-s="${i}" style="--rc:${r.color}"><span class="key">${i + 1}</span>${icon(w.id)}<b>${esc(w.name)}</b><small>${r[L]} • ${s[2]}/${w.mag} • ${AMMO[w.ammo][L]}</small></button>`;
    }).join('');
    const ammo = AMMO.map((a, i) => `<div class="ba"><i style="background:${a.color}"></i><span>${a[L]}</span><b>${inv.am[i]}</b><small>/${a.max}</small></div>`).join('');
    const heals = HEALS.map((h, i) => `<button class="bh${inv.h[i] ? '' : ' none'}" data-act="heal" data-h="${i}" style="--rc:${RARITY[h.rarity].color}"><span class="key">${TOUCH ? '' : i + 4}</span><b>${h[L]}</b><small>${h.ap ? `+${h.ap} ${tr('درع', 'armor')}` : `+${h.hp} ${tr('صحة', 'HP')}${h.cap < 100 ? ` (${tr('حتى', 'up to')} ${h.cap})` : ''}`} • ${(h.ms / 1000).toFixed(1)}s</small><em>${inv.h[i]}/${h.max}</em></button>`).join('');
    const ar = ARMOR[inv.ar[0]];
    el.innerHTML = `<div class="bh1"><b>${tr('الحقيبة', 'Bag')}</b><button class="x" data-act="bagclose">✕</button></div>
      <div class="bcols scroll"><div><h4>${tr('الأسلحة', 'Weapons')}</h4>${slots}<h4>${tr('الدرع', 'Armor')}</h4>
        <div class="barm" style="--rc:${RARITY[ar.rarity].color}">${svg('shield')}<b>${ar[L]}</b><small>${inv.ar[0] ? `${inv.ar[1]} / ${ar.cap}` : tr('ابحث عن درع لتقليل الضرر', 'Find a vest to absorb damage')}</small></div></div>
        <div><h4>${tr('الذخيرة', 'Ammo')}</h4>${ammo}<h4>${tr('العلاج', 'Heals')}</h4>${heals}</div></div>
      <p class="bnote">${tr('التقط سلاحًا جديدًا ليحل محل السلاح الذي بيدك عند امتلاء الخانتين. العلاج يتوقف عند إطلاق النار.', 'Picking up a weapon with both slots full swaps out the one in your hands. Firing cancels healing.')}</p>`;
  }

  // ---------------------------------------------------------------- lobby / start / end screens
  lobby(v: LobbyView | null) {
    const el = this.$('lobby');
    if (!v) { if (this.changed('lb', '')) el.classList.add('hidden'); return; }
    const key = JSON.stringify(v) + isAr(); if (!this.changed('lb', key)) return;
    el.classList.remove('hidden');
    const isHost = !v.pub && v.host === v.me, n = v.pl.length, need = Math.max(0, v.min - n);
    const slots = Array.from({ length: v.max }, (_, i) => {
      const p = v.pl[i];
      return p ? `<li class="${p.id === v.me ? 'me' : ''}">${p.id === v.host && !v.pub ? svg('crown', 'cr') : svg('man')}<span dir="auto">${esc(p.name)}</span>${p.id === v.me ? `<em>${tr('أنت', 'you')}</em>` : ''}</li>` : `<li class="free">${tr('بانتظار لاعب…', 'Waiting…')}</li>`;
    }).join('');
    let status: string;
    if (v.st === 'countdown') status = `<div class="cd"><small>${tr('تبدأ المباراة خلال', 'Match starts in')}</small><b>${v.left}</b></div>`;
    else if (need > 0) status = `<div class="wait"><i class="spin"></i>${need === 1 ? tr('بانتظار لاعب واحد على الأقل للبدء', 'Waiting for at least one more player') : tr(`بانتظار ${need} لاعبين على الأقل`, `Waiting for ${need} more players`)}</div>`;
    else if (v.pub) status = `<div class="wait"><i class="spin"></i>${tr('سيبدأ العد التنازلي تلقائيًا', 'Countdown starts automatically')}</div>`;
    else if (isHost) status = `<button class="btn-start" data-act="start">${tr('ابدأ المباراة', 'Start match')} <small>${n}/${v.max}</small></button>`;
    else status = `<div class="wait"><i class="spin"></i>${tr('بانتظار المضيف لبدء المباراة', 'Waiting for the host to start')}</div>`;
    el.innerHTML = `<div class="lcard">
      <div class="lh"><div><small>${v.pub ? tr('مباراة عامة', 'Public match') : tr('غرفة خاصة', 'Private room')}</small><h2>ARENA — LAST SURVIVOR</h2><p>${tr('بلدة سراب', 'Sarab')} • ${tr('فردي', 'Solo')} • ${tr('حتى', 'up to')} ${v.max} ${tr('لاعبًا', 'players')}</p></div>
        <div class="lcount"><b>${n}</b><span>/${v.max}</span></div></div>
      ${v.pub ? '' : `<div class="linv"><span>${tr('رمز الغرفة', 'Room code')}</span><b dir="ltr">${esc(v.room)}</b><input readonly dir="ltr" value="${esc(v.link)}"/><button data-act="copy" data-v="${esc(v.link)}">${tr('نسخ الرابط', 'Copy link')}</button>${'share' in navigator ? `<button data-act="share" data-v="${esc(v.link)}">${tr('مشاركة', 'Share')}</button>` : ''}</div>`}
      <ul class="lpl scroll">${slots}</ul>
      ${status}
      <div class="lrules"><span>${svg('heart')}${tr('حياة واحدة، لا عودة', 'One life, no respawn')}</span><span>${svg('zone')}${tr('المنطقة الآمنة تتقلص', 'The safe zone shrinks')}</span><span>${svg('crown')}${tr('آخر من يبقى يفوز', 'Last one standing wins')}</span><span>${svg('wifi')}${tr('عند الانقطاع: 30 ثانية للعودة', 'Disconnected: 30 s to return')}</span></div>
      <button class="lleave" data-act="leave">${tr('مغادرة', 'Leave')}</button></div>`;
  }
  /** big countdown during the start freeze: secs > 0, 0 = GO, null hides */
  startCount(secs: number | null, sub = '') {
    const key = secs === null ? 'x' : String(secs) + sub; if (!this.changed('scd', key)) return;
    const el = this.$('startcd'); el.classList.toggle('hidden', secs === null);
    if (secs === null) return;
    el.querySelector('small')!.textContent = secs > 0 ? tr('استعد', 'Get ready') : '';
    const b = el.querySelector('b')!; b.textContent = secs > 0 ? String(secs) : tr('انطلق!', 'GO!'); b.classList.toggle('go', secs <= 0);
    b.style.animation = 'none'; void b.offsetWidth; b.style.animation = '';
    el.querySelector('p')!.textContent = sub;
  }
  elim(v: ElimView | null) {
    const el = this.$('elim');
    if (!v) { if (this.changed('el', '')) el.classList.add('hidden'); return; }
    if (!this.changed('el', JSON.stringify(v))) return;
    el.classList.remove('hidden');
    const how = v.cause === 0 && v.by ? tr(`أقصاك ${v.by}`, `Eliminated by ${v.by}`) : v.cause === 1 ? tr('سقطت في المنطقة', 'You were lost to the zone') : tr('غادرت المباراة', 'You left the match');
    el.innerHTML = `<div class="ecard"><small>${tr('تم إقصاؤك', 'ELIMINATED')}</small><h2>#${v.place}<span>/${v.n}</span></h2><p>${esc(how)}</p>
      <div class="estats"><span><b>${v.kills}</b>${tr('إقصاء', 'kills')}</span><span><b>${Math.round(v.dmg)}</b>${tr('ضرر', 'damage')}</span><span><b>${mmss(v.survivedMs / 1000)}</b>${tr('نجاة', 'survived')}</span></div>
      <div class="ebtn">${v.canSpectate ? `<button class="pri" data-act="spectate">${svg('eye')}${tr('مشاهدة اللاعبين', 'Spectate')}</button>` : ''}<button data-act="menu">${tr('القائمة الرئيسية', 'Main menu')}</button></div>
      <p class="enote">${tr('يمكنك البقاء لمشاهدة نهاية المباراة والنتائج.', 'Stay to watch the end of the match and the results.')}</p></div>`;
  }
  spec(v: SpecView | null) {
    const el = this.$('spec');
    if (!v) { if (this.changed('sp', '')) el.classList.add('hidden'); return; }
    if (!this.changed('sp', JSON.stringify(v) + isAr())) return;
    el.classList.remove('hidden');
    el.innerHTML = `<button class="sb" data-act="prev">${svg(isAr() ? 'right' : 'left')}</button>
      <div class="si"><small>${tr('تشاهد', 'Spectating')} ${v.idx + 1}/${v.total}</small><b dir="auto">${esc(v.name)}</b>
        <span class="sv"><i class="sap" style="width:${Math.min(100, v.ap)}%"></i></span><span class="sv"><i class="shp" style="width:${Math.max(0, Math.min(100, v.hp))}%"></i></span></div>
      <button class="sb" data-act="next">${svg(isAr() ? 'left' : 'right')}</button>
      <button class="sm" data-act="menu">${tr('القائمة', 'Menu')}</button>`;
  }
  end(v: EndView | null) {
    const el = this.$('endscr');
    if (!v) { if (this.changed('en', '')) { el.classList.add('hidden'); el.innerHTML = ''; } delete this.last.et; return; }
    const key = JSON.stringify({ ...v, names: [...v.names], lobbyIn: 0 }) + isAr(); if (!this.changed('en', key)) return;
    const wasHidden = el.classList.contains('hidden'); delete this.last.et;
    el.classList.remove('hidden');
    const meWon = v.win.includes(v.me), draw = v.win.length > 1;
    const mine = v.rows.find((r) => r[0] === v.me);
    const winNames = v.win.map((id) => esc(v.names.get(id) ?? '?')).join(' • ');
    const rows = v.rows.map((r) => `<tr class="${r[0] === v.me ? 'me' : ''}${r[2] === 1 ? ' w' : ''}"><td>#${r[2]}</td><td><span class="nm" dir="auto">${esc(r[1])}</span></td><td>${r[3]}</td><td>${r[4]}</td><td>${mmss(r[5] / 1000)}</td><td>${r[6]}%</td></tr>`).join('');
    el.innerHTML = `<div class="endbg"></div><div class="ecard2${wasHidden ? ' intro' : ''}">
      <div class="eh"><small>${draw ? tr('تعادل', 'DRAW') : meWon ? tr('انتصار', 'VICTORY') : tr('انتهت المباراة', 'MATCH OVER')}</small>
        <h1 dir="ltr">LAST SURVIVOR</h1><h3>${winNames}</h3>
        ${meWon ? `<p class="you">${draw ? tr('تشاركت المركز الأول', 'You share first place') : tr('أنت آخر الناجين!', 'You are the last survivor!')}</p>` : mine ? `<p class="you">${tr('ترتيبك', 'Your place')} <b>#${mine[2]}</b> ${tr('من', 'of')} ${v.n}</p>` : ''}</div>
      ${mine ? `<div class="estats"><span><b>#${mine[2]}</b>${tr('الترتيب', 'place')}</span><span><b>${mine[3]}</b>${tr('إقصاء', 'kills')}</span><span><b>${mine[4]}</b>${tr('ضرر', 'damage')}</span><span><b>${mmss(mine[5] / 1000)}</b>${tr('نجاة', 'survived')}</span><span><b>${mine[6]}%</b>${tr('دقة', 'accuracy')}</span></div>` : ''}
      <div class="etable scroll"><table><tr><th>#</th><th>${tr('اللاعب', 'Player')}</th><th>${tr('إقصاء', 'Kills')}</th><th>${tr('ضرر', 'Dmg')}</th><th>${tr('نجاة', 'Time')}</th><th>${tr('دقة', 'Acc')}</th></tr>${rows}</table></div>
      <div class="ebtn"><button class="pri" data-act="again">${tr('العب مجددًا', 'Play again')}</button><button data-act="menu">${tr('القائمة الرئيسية', 'Main menu')}</button></div>
      <p class="enote">${tr('مدة المباراة', 'Match length')} ${mmss(v.dur / 1000)} • ${tr('العودة إلى غرفة الانتظار خلال', 'Back to the lobby in')} <b class="lin">${v.lobbyIn}</b>${tr(' ث', 's')}</p></div>`;
  }
  /** results screen: seconds until the room returns to its lobby (updates only that number) */
  endTick(secs: number) {
    if (!this.changed('et', secs)) return;
    const b = this.$('endscr').querySelector('.lin'); if (b) b.textContent = String(secs);
  }
  /** results screen: 'play again' pressed, waiting for the others */
  endReady() {
    const b = this.$('endscr').querySelector<HTMLButtonElement>('[data-act="again"]'); if (!b) return;
    b.disabled = true; b.classList.add('wait'); b.innerHTML = `<i class="spin"></i>${tr('بانتظار بقية اللاعبين…', 'Waiting for the others…')}`;
  }
  pause(open: boolean, note = '', st?: Settings) {
    this.paused = open; this.$('pause').classList.toggle('hidden', !open); this.$('pnote').textContent = note;
    if (!open || !st) return;
    const range = (k: keyof Settings, label: string, min: number, max: number, step: number) => {
      const v = Number(st[k]);
      return `<label class="ps"><span>${label}</span><input type="range" data-k="${k}" min="${min}" max="${max}" step="${step}" value="${v}"/><output>${k === 'volume' ? Math.round(v * 100) + '%' : v.toFixed(2)}</output></label>`;
    };
    const q = (['auto', 'low', 'medium', 'high', 'ultra'] as const).map((v) => `<option value="${v}"${st.quality === v ? ' selected' : ''}>${{ auto: tr('تلقائي', 'Auto'), low: tr('منخفضة', 'Low'), medium: tr('متوسطة', 'Medium'), high: tr('عالية', 'High'), ultra: tr('فائقة', 'Ultra') }[v]}</option>`).join('');
    const f = FPS_CAPS.map((v) => `<option value="${v}"${st.fpsCap === v ? ' selected' : ''}>${v ? v + ' FPS' : tr('بلا حد', 'Unlimited')}</option>`).join('');
    this.$('pset').innerHTML = `<h4>${tr('إعدادات سريعة', 'Quick settings')}</h4>
      ${TOUCH ? range('touchSens', tr('حساسية اللمس', 'Touch sensitivity'), 0.2, 3, 0.05) : range('sens', tr('حساسية الماوس', 'Mouse sensitivity'), 0.2, 3, 0.05)}
      ${range('adsSens', tr('حساسية التصويب', 'Aim sensitivity'), 0.3, 1.5, 0.05)}
      ${range('volume', tr('الصوت', 'Volume'), 0, 1, 0.05)}
      <label class="ps"><span>${tr('الرسومات', 'Graphics')}</span><select data-k="quality">${q}</select></label>
      <label class="ps"><span>${tr('حد الإطارات', 'Frame cap')}</span><select data-k="fpsCap">${f}</select></label>
      <label class="ps chk"><span>${tr('عرض FPS', 'Show FPS')}</span><input type="checkbox" data-k="showFps"${st.showFps ? ' checked' : ''}/></label>`;
  }

  private async copy(text: string) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch { /* fallback */ }
    if (!ok) { const inp = this.$('lobby').querySelector<HTMLInputElement>('input'); if (inp) { inp.focus(); inp.select(); try { ok = document.execCommand('copy'); } catch { ok = false; } } }
    this.event(ok ? tr('تم نسخ رابط الدعوة ✓', 'Invite link copied ✓') : tr('انسخ الرابط يدويًا', 'Copy the link manually'), ok ? 'join' : 'warn');
  }
  private share(url: string) { try { void navigator.share({ title: 'ARENA — LAST SURVIVOR', text: tr('انضم إلى مباراتي في ARENA — LAST SURVIVOR', 'Join my ARENA — LAST SURVIVOR match'), url }).catch(() => {}); } catch { this.copy(url); } }

  dispose() {
    this.ac.abort(); clearTimeout(this.hitT); clearTimeout(this.cmsgT);
    this.root.innerHTML = ''; this.root.classList.add('hidden'); this.q.clear(); delete this.root.dataset.mode;
  }
}

export { BR };
