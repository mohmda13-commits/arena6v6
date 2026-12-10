// Team deathmatch HUD (DOM inside #hud): team score + match clock, rotating minimap (teammates, enemies who
// fire, radar), kill feed, health, weapon slots with ammo, ping/FPS, scoreboard, and the lobby (two teams,
// loadout choice), start countdown, death / respawn screen and the match results. Bilingual via tr().
import './hud.css';
import type { MapDef } from '../../shared/maps/types';
import type { LobbyPlayer, ResultRow } from '../../shared/protocol';
import { WEAPONS } from '../../shared/weapons';
import { TDM, TEAMS, CLASSES, ALLY_COLOR, ENEMY_COLOR } from '../../shared/tdm';
import { tr, isAr } from './i18n';
import { FPS_CAPS, type Settings } from './game-api';
import { WEAPON_PATHS } from './ui/weapon-icons';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const mmss = (s: number) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
export const TOUCH = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
export const teamName = (t: number) => TEAMS[t]?.[isAr() ? 'ar' : 'en'] ?? '?';

// original weapon silhouettes (side view), viewBox 0 0 120 40
const ICONS = WEAPON_PATHS;
export const icon = (id: string, cls = '') => `<svg class="wicon ${cls}" viewBox="0 0 120 40"><path d="${ICONS[id] ?? ICONS.ar}"/></svg>`;
const G: Record<string, string> = {
  bullet: '<path fill="currentColor" stroke="none" d="M10 3c1.2 0 2 2.2 2 5v1h-4V8c0-2.8.8-5 2-5zM8 10h4v9H8zM7.5 20h5v1.6h-5z"/><path fill="currentColor" stroke="none" d="M15 6c1 0 1.7 1.8 1.7 4.2v.8h-3.4v-.8C13.3 7.8 14 6 15 6zM13.3 12h3.4v7.5h-3.4zM13 20.3h4v1.3h-4z" opacity=".55"/>',
  ads: '<circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
  up: '<path d="M6 13l6-6 6 6M6 19l6-6 6 6"/>', down: '<path d="M6 5l6 6 6-6M6 11l6 6 6-6"/>',
  reload: '<path d="M19 12a7 7 0 1 1-2.1-5"/><path d="M18 3v4.5h-4.5"/>', swap: '<path d="M4 8h13l-3-3M20 16H7l3 3"/>',
  pause: '<path d="M8 5v14M16 5v14" stroke-width="3"/>',
  man: '<path fill="currentColor" stroke="none" d="M12 3.5a3.2 3.2 0 1 1 0 6.4 3.2 3.2 0 0 1 0-6.4zM6 20.5c0-4.6 2.6-8.3 6-8.3s6 3.7 6 8.3z"/>',
  skull: '<path fill="currentColor" stroke="none" d="M12 3C7.6 3 4.5 6 4.5 10c0 2.3 1 4 2.5 5v3h2v-2h1.5v2h3v-2H15v2h2v-3c1.5-1 2.5-2.7 2.5-5C19.5 6 16.4 3 12 3zm-3 6.2a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6zm6 0a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6z"/>',
  shield: '<path fill="currentColor" stroke="none" d="M12 2l8 3v6c0 5-3.4 9.3-8 11-4.6-1.7-8-6-8-11V5z"/>',
  heart: '<path fill="currentColor" stroke="none" d="M12 21s-7.5-4.6-9.3-9.4C1.4 8 3.6 4.5 7 4.5c2 0 3.6 1.1 5 3 1.4-1.9 3-3 5-3 3.4 0 5.6 3.5 4.3 7.1C19.5 16.4 12 21 12 21z"/>',
  crown: '<path fill="currentColor" stroke="none" d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
  board: '<path d="M4 6h16M4 12h16M4 18h16"/><path d="M9 4v16"/>',
  target: '<circle cx="12" cy="12" r="7"/><path d="M12 3v4M12 17v4M3 12h4M17 12h4"/>',
  swapteam: '<path d="M7 7h11l-3-3M17 17H6l3 3"/>',
  wifi: '<path d="M2 9a15 15 0 0 1 20 0M5.5 12.5a10 10 0 0 1 13 0M9 16a5 5 0 0 1 6 0"/><circle cx="12" cy="19.5" r="1" fill="currentColor"/>',
};
const svg = (k: string, cls = '') => `<svg class="gl ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${G[k]}</svg>`;

/** bot difficulty names (BOT_LEVELS order) */
const BOT_LEVEL_NAMES: [string, string][] = [['سهل', 'Easy'], ['متوسط', 'Normal'], ['صعب', 'Hard'], ['محترف', 'Expert']];
const botLevelName = (l: number) => { const n = BOT_LEVEL_NAMES[l] ?? BOT_LEVEL_NAMES[1]; return tr(n[0], n[1]); };
export interface LobbyView { room: string; pub: boolean; st: string; left: number; host: number; me: number; myTeam: number; cls: number; pl: LobbyPlayer[]; min: number; max: number; ts: number; link: string; bots: boolean; bl: number }
export interface DeathView { by: string; w: number; head: boolean; cause: number; killerHp: number; cls: number; kills: number; deaths: number }
/** scoreboard row: [id, name, team, kills, deaths, assists, score, alive, bot] */
export type BoardRow = [number, string, number, number, number, number, number, boolean, boolean];
export interface BoardView { me: number; myTeam: number; sc: [number, number]; lim: number; secs: number; rows: BoardRow[] }
export interface EndView { win: number; myTeam: number; me: number; sc: [number, number]; rows: ResultRow[]; dur: number; mvp: number; why: string; lobbyIn: number }

function markup() {
  return `
<div id="scope"><div class="ring"></div></div>
<div id="lowhp"></div><div id="dmg"></div><div id="dmgdirs"></div>
<div id="tl">
  <div id="mmwrap"><canvas id="minimap" width="200" height="200"></canvas></div>
  <div id="evlog"></div>
</div>
<div id="score">
  <div class="st ally"><small></small><b>0</b><i><u></u></i></div>
  <div class="sclock">${svg('clock')}<b>10:00</b><small></small></div>
  <div class="st foe"><small></small><b>0</b><i><u></u></i></div>
</div>
<div id="tr">
  <div class="cnt" id="ckd">${svg('skull')}<b>0</b><span>/</span><em>0</em></div>
  <button id="tboard" class="hb" aria-label="scoreboard">${svg('board')}</button>
  <button id="tpause" class="hb" aria-label="pause">${svg('pause')}</button>
</div>
<div id="netw"><span id="nbars"><i></i><i></i><i></i><i></i></span><span id="nping">—</span><span id="nfps"></span></div>
<div id="feed"></div>
<div id="cross"><i></i><i></i><i></i><i></i><b></b></div>
<div id="hitm"><i></i><i></i><i></i><i></i></div>
<div id="dmgnums"></div>
<div id="cmsg"></div>
<div id="prot" class="hidden">${svg('shield')}<span>${tr('حماية الظهور', 'Spawn protection')}</span></div>
<div id="vit"><div class="bar hp">${svg('heart', 'hi')}<i><b></b><u></u></i><em>100</em></div></div>
<div id="wpn"><button class="slot" data-s="0"></button></div>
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
</div>
<div id="lobby" class="ovl hidden"></div>
<div id="startcd" class="hidden"><small></small><b></b><p></p></div>
<div id="death" class="hidden"></div>
<div id="board" class="panel hidden"></div>
<div id="endscr" class="ovl hidden"></div>
<div id="pause" class="ovl hidden"><div class="card"><h2>${tr('القائمة', 'Menu')}</h2>
  <button id="presume" class="pri">${tr('استئناف', 'Resume')}</button>
  <div id="pcls"></div>
  <button id="pleave" class="warn">${tr('مغادرة المباراة', 'Leave match')}</button>
  <p class="note" id="pnote"></p>
  <div id="pset"></div>
  <p class="keys">${TOUCH ? tr('العصا يسارًا للحركة (ادفعها للأمام بالكامل للركض) • اسحب الشاشة للتصويب • اسحب زر الإطلاق للتصويب أثناء الإطلاق • زر الجدول أعلى اليمين لترتيب اللاعبين', 'Left stick to move (push fully forward to sprint) • drag the screen to aim • drag the fire button to aim while firing • the table button top right shows the scoreboard')
    : tr('WASD حركة • Shift ركض • Space قفز • C انحناء/انزلاق • R تعبئة • Tab جدول اللاعبين • Esc القائمة', 'WASD move • Shift sprint • Space jump • C crouch/slide • R reload • Tab scoreboard • Esc menu')}</p></div></div>
<div id="rotate">${svg('swap')}<span>${tr('أدر جهازك أفقيًا لتجربة أفضل', 'Turn your device sideways for the best experience')}</span></div>
<div id="netbanner" class="hidden"></div>
<div id="clickto" class="hidden">${tr('انقر للعب', 'Click to play')}</div>
<div id="loadmap" class="hidden"><i class="spin"></i><span></span></div>`;
}

/** loadout buttons (lobby, death screen, pause menu) */
function classPick(cur: number, title: string) {
  const L = isAr() ? 'ar' : 'en';
  return `<div class="cls"><h4>${title}</h4><div class="clsr">${CLASSES.map((c, i) => `<button class="cb${i === cur ? ' on' : ''}" data-act="cls" data-c="${i}">${icon(WEAPONS[c.w].id)}<b>${c[L]}</b><small>${esc(WEAPONS[c.w].name)}</small></button>`).join('')}</div></div>`;
}

export class Hud {
  paused = false; boardOpen = false;
  onSlot: ((s: number) => void) | null = null;
  onPause: ((open: boolean) => void) | null = null;
  onLeave: (() => void) | null = null;
  onStart: (() => void) | null = null;
  onAgain: (() => void) | null = null;
  onMenu: (() => void) | null = null;
  onTeam: (() => void) | null = null;
  onBots: (() => void) | null = null;
  onClass: ((c: number) => void) | null = null;
  onBoard: ((open: boolean) => void) | null = null;
  onRetry: (() => void) | null = null;
  onSetting: ((patch: Partial<Settings>) => void) | null = null;
  root: HTMLElement;
  private q = new Map<string, HTMLElement>();
  private last: Record<string, string | number> = {};
  private hitT = 0; private cmsgT = 0;
  private mm: CanvasRenderingContext2D; private mmBase: HTMLCanvasElement = document.createElement('canvas'); private mmPx = 3;
  private dmgEls: HTMLElement[] = []; private dmgI = 0;
  private nums: HTMLElement[] = []; private numI = 0;
  private ac = new AbortController();
  private mmT = 0;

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
    tap(this.$('tpause'), () => this.onPause?.(!this.paused));
    tap(this.$('tboard'), () => this.onBoard?.(!this.boardOpen));
    tap(this.$('presume'), () => this.onPause?.(false));
    tap(this.$('pleave'), () => this.onLeave?.());
    // delegated buttons inside dynamic overlays: plain clicks, so the panels can still scroll on touch screens
    for (const id of ['lobby', 'death', 'endscr', 'board', 'netbanner', 'pcls']) this.$(id).addEventListener('click', (e) => {
      e.stopPropagation();
      const b = (e.target as Element).closest<HTMLElement>('[data-act]'); if (!b) return;
      const a = b.dataset.act!;
      if (a === 'start') this.onStart?.(); else if (a === 'leave' || a === 'menu') this.onMenu?.(); else if (a === 'again') this.onAgain?.();
      else if (a === 'copy') this.copy(b.dataset.v || ''); else if (a === 'share') this.share(b.dataset.v || '');
      else if (a === 'team') this.onTeam?.(); else if (a === 'bots') this.onBots?.(); else if (a === 'cls') this.onClass?.(Number(b.dataset.c));
      else if (a === 'boardclose') this.onBoard?.(false);
      else if (a === 'retry') this.onRetry?.();
    }, o);
    for (const id of ['lobby', 'death', 'endscr', 'board', 'pause', 'netbanner']) this.$(id).addEventListener('mousedown', (e) => e.stopPropagation(), o);
    for (const id of ['death', 'board']) this.$(id).addEventListener('touchstart', (e) => e.stopPropagation(), { ...o, passive: true });
    const pset = this.$('pset');
    pset.addEventListener('input', (e) => this.settingInput(e.target as HTMLInputElement), o);
    pset.addEventListener('change', (e) => this.settingInput(e.target as HTMLInputElement), o);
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

  // ---------------------------------------------------------------- minimap
  /** pre-render the map once */
  setMap(def: MapDef) {
    const half = def.half, px = 4, S = Math.ceil(half * 2 * px);
    const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d')!;
    g.fillStyle = def.minimap.bg; g.fillRect(0, 0, S, S);
    g.save(); g.translate(S / 2, S / 2); g.scale(px, px);
    for (const h of def.hills) { const gr = g.createRadialGradient(h.x, h.z, 0, h.x, h.z, h.r); gr.addColorStop(0, 'rgba(255,240,210,.22)'); gr.addColorStop(1, 'rgba(255,240,210,0)'); g.fillStyle = gr; g.beginPath(); g.arc(h.x, h.z, h.r, 0, 7); g.fill(); }
    for (const r of def.roads) { g.fillStyle = r[4] === 'dirt' ? 'rgba(120,96,64,.55)' : def.minimap.road; g.fillRect(r[0], r[1], r[2] - r[0], r[3] - r[1]); }
    const sorted = [...def.boxes].sort((a, b) => a.max[1] - b.max[1]);
    for (const b of sorted) {
      if (b.min[1] > 4 && b.mat !== 'roof') continue;
      const tall = b.max[1] - Math.max(0, b.min[1]);
      g.fillStyle = b.mat === 'roof' ? def.minimap.roof : tall > 2.2 ? def.minimap.solid : def.minimap.low;
      g.fillRect(b.min[0], b.min[2], b.max[0] - b.min[0], b.max[2] - b.min[2]);
    }
    g.restore();
    this.mmBase = c; this.mmPx = px;
  }

  /** rotating minimap around the player: teammates (blue arrows), enemies currently revealed (red), north marker */
  minimap(me: { x: number; z: number; yaw: number }, marks: { x: number; z: number; ally: boolean; yaw?: number }[]) {
    const t = performance.now(); if (t - this.mmT < 32) return; this.mmT = t;
    const g = this.mm, S = 200, k = 2.6; // px per metre
    g.save(); g.clearRect(0, 0, S, S);
    g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 2, 0, 7); g.clip();
    g.fillStyle = '#20232a'; g.fillRect(0, 0, S, S);
    g.translate(S / 2, S / 2); g.rotate(me.yaw);
    const sz = (this.mmBase.width * k) / this.mmPx;
    g.drawImage(this.mmBase, -me.x * k - sz / 2, -me.z * k - sz / 2, sz, sz);
    for (const d of marks) {
      const x = (d.x - me.x) * k, z = (d.z - me.z) * k;
      g.fillStyle = d.ally ? ALLY_COLOR : ENEMY_COLOR; g.strokeStyle = '#000'; g.lineWidth = 1.2;
      if (d.ally && d.yaw !== undefined) {
        g.save(); g.translate(x, z); g.rotate(-d.yaw);
        g.beginPath(); g.moveTo(0, -6); g.lineTo(4.5, 4.5); g.lineTo(0, 2); g.lineTo(-4.5, 4.5); g.closePath(); g.fill(); g.stroke(); g.restore();
      } else { g.beginPath(); g.arc(x, z, 4.2, 0, 7); g.fill(); g.stroke(); }
    }
    g.restore();
    g.fillStyle = '#ffd54a'; g.strokeStyle = '#000'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(S / 2, S / 2 - 8); g.lineTo(S / 2 + 6, S / 2 + 6); g.lineTo(S / 2, S / 2 + 2.5); g.lineTo(S / 2 - 6, S / 2 + 6); g.closePath(); g.fill(); g.stroke();
    g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 2; g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 2, 0, 7); g.stroke();
    const a = me.yaw - Math.PI / 2, nx = S / 2 + Math.cos(a) * (S / 2 - 15), ny = S / 2 + Math.sin(a) * (S / 2 - 15);
    g.fillStyle = 'rgba(0,0,0,.6)'; g.beginPath(); g.arc(nx, ny, 10, 0, 7); g.fill();
    g.fillStyle = '#ffb02e'; g.font = 'bold 13px system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(isAr() ? 'ش' : 'N', nx, ny + 1);
  }
  radar(on: boolean) { if (this.changed('rad', +on)) this.$('mmwrap').classList.toggle('radar', on); }

  // ---------------------------------------------------------------- status
  /** top: both team scores (yours first), progress to the limit, time left */
  scoreTop(ally: number, foe: number, lim: number, secs: number, myTeam: number) {
    const key = `${ally}|${foe}|${lim}|${myTeam}|${isAr()}`;
    if (this.changed('sc', key)) {
      const el = this.$('score');
      for (const [cls, v] of [['ally', ally], ['foe', foe]] as const) {
        const b = el.querySelector<HTMLElement>(`.${cls} b`)!;
        if (b.textContent !== String(v)) { b.textContent = String(v); b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
        el.querySelector<HTMLElement>(`.${cls} u`)!.style.width = Math.min(100, (v / lim) * 100) + '%';
      }
      el.querySelector('.ally small')!.textContent = teamName(myTeam);
      el.querySelector('.foe small')!.textContent = teamName(1 - myTeam);
      el.querySelector('.sclock small')!.textContent = tr(`الهدف ${lim}`, `FIRST TO ${lim}`);
      el.classList.toggle('lead', ally > foe); el.classList.toggle('behind', ally < foe);
    }
    const s = Math.max(0, Math.ceil(secs));
    if (this.changed('tm', s)) { const c = this.$('score').querySelector<HTMLElement>('.sclock')!; c.querySelector('b')!.textContent = mmss(s); c.classList.toggle('low', s <= 60); }
  }
  kd(k: number, d: number) {
    if (!this.changed('kd', k + '/' + d)) return;
    const el = this.$('ckd'), b = el.querySelector('b')!;
    if (b.textContent !== String(k)) { b.textContent = String(k); b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
    el.querySelector('em')!.textContent = String(d);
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
  /** short centre message */
  msg(text: string, cls = '', ms = 2600) {
    const el = this.$('cmsg'); el.textContent = text; el.className = 'on ' + cls;
    clearTimeout(this.cmsgT); this.cmsgT = window.setTimeout(() => (el.className = ''), ms);
  }
  event(text: string, cls = '') {
    const el = document.createElement('div'); el.className = cls; el.textContent = text;
    const f = this.$('evlog'); f.append(el); while (f.children.length > 4) f.firstChild!.remove();
    setTimeout(() => el.remove(), 5000);
  }
  /** kill feed: names coloured by side (yours blue, enemies red); cause 0 gun / 1 self / 2 left */
  feed(killer: string, victim: string, head: boolean, weapon: number, cause: number, mine: boolean, killerAlly: boolean, victimAlly: boolean) {
    const el = document.createElement('div'); if (mine) el.className = 'mine';
    const k = killerAlly ? 'al' : 'fo', v = victimAlly ? 'al' : 'fo';
    if (cause === 0 && killer) el.innerHTML = `<bdi class="${k}">${esc(killer)}</bdi>${icon(WEAPONS[weapon]?.id ?? 'ar')}${head ? svg('target', 'hs') : ''}<bdi class="${v}">${esc(victim)}</bdi>`;
    else el.innerHTML = `${svg('skull', 'sk')}<bdi class="${v}">${esc(victim)}</bdi>`;
    const f = this.$('feed'); f.prepend(el); while (f.children.length > 5) f.lastChild!.remove();
    setTimeout(() => el.remove(), 6500);
  }

  // ---------------------------------------------------------------- player status
  vitals(hp: number) {
    hp = Math.max(0, Math.round(hp));
    if (!this.changed('hp', hp)) return;
    const bar = this.$('vit').querySelector<HTMLElement>('.hp')!;
    bar.querySelector<HTMLElement>('b')!.style.width = hp + '%';
    bar.querySelector('em')!.textContent = String(hp);
    bar.className = 'bar hp' + (hp <= 30 ? ' low' : hp <= 60 ? ' mid' : '');
    this.$('lowhp').style.opacity = hp > 0 && hp <= 45 ? String(0.9 - hp / 50) : '0';
    bar.querySelector<HTMLElement>('u')!.style.width = hp + '%';
  }
  protect(on: boolean) { if (this.changed('pr', +on)) this.$('prot').classList.toggle('hidden', !on); }
  /** slots: [weapon, mag] ; res: reserve rounds per slot; reloadFrac -1 none */
  weapons(sl: ([number, number] | null)[], cur: number, res: number[], reloadFrac: number) {
    const sk = JSON.stringify(sl) + cur + res.join() + (isAr() ? 'a' : 'e');
    if (this.changed('sl', sk)) {
      this.last.rf = -2;
      const cards = this.root.querySelectorAll<HTMLElement>('.slot');
      cards.forEach((c, i) => {
        const s = sl[i];
        if (!s) { c.className = 'slot empty'; c.innerHTML = ''; return; }
        const on = i === cur, w = WEAPONS[s[0]], low = s[1] <= Math.ceil(w.mag * 0.25);
        c.className = 'slot' + (on ? ' on' : '') + (low ? ' low' : '');
        c.innerHTML = `<span class="key">${TOUCH ? '' : i + 1}</span>${icon(w.id)}<span class="am"><b>${s[1]}</b>/${res[i]}</span><span class="wn">${esc(w.name)}</span><span class="rl"><i></i></span>`;
      });
    }
    const rf = reloadFrac < 0 ? -1 : Math.round(reloadFrac * 40) / 40;
    if (this.changed('rf', rf)) { const bar = this.root.querySelector<HTMLElement>('.slot.on .rl i'); if (bar) bar.style.width = rf < 0 ? '0' : rf * 100 + '%'; }
    const s = sl[cur], mag = s ? s[1] : 0, reserve = s ? res[cur] : 0;
    const txt = !s ? '' : reloadFrac >= 0 ? tr('إعادة تعبئة…', 'Reloading…') : mag === 0 ? (reserve > 0 ? (TOUCH ? tr('اضغط ⟳ للتعبئة', 'Tap ⟳ to reload') : tr('R  إعادة التعبئة', 'R  Reload')) : tr('نفدت الذخيرة', 'Out of ammo')) : '';
    if (this.changed('rel', txt)) { const rel = this.$('rel'); rel.textContent = txt; rel.classList.toggle('hidden', !txt); }
  }
  stance(s: number) { if (!this.changed('st', s)) return; this.$('tcrouch').classList.toggle('on', s > 0); this.$('stance').textContent = s === 2 ? tr('انزلاق', 'Slide') : s === 1 ? tr('انحناء', 'Crouch') : ''; }
  adsBtn(on: boolean) { if (this.changed('ads', +on)) this.$('tads').classList.toggle('on', on); }
  crosshair(spreadPx: number, visible: boolean) { const c = this.$('cross'); c.style.setProperty('--g', Math.round(4 + spreadPx) + 'px'); c.style.opacity = visible ? '1' : '0'; }
  scope(on: boolean) { if (this.changed('scp', +on)) this.$('scope').classList.toggle('on', on); }
  hitMarker(head: boolean, kill: boolean, blocked: boolean) {
    const h = this.$('hitm'); h.className = ''; void h.offsetWidth;
    h.className = 'on' + (kill ? ' kill' : head ? ' head' : blocked ? ' blocked' : '');
    clearTimeout(this.hitT); this.hitT = window.setTimeout(() => (h.className = ''), kill ? 420 : 200);
  }
  /** floating damage number at screen position (px) */
  dmgNum(x: number, y: number, n: number, head: boolean) {
    const d = this.nums[this.numI++ % this.nums.length];
    d.textContent = String(n); d.className = 'dn'; void d.offsetWidth;
    d.className = 'dn on' + (head ? ' head' : '');
    d.style.left = x + 'px'; d.style.top = y + 'px';
  }
  damageFrom(angleRad: number) {
    const d = this.dmgEls[this.dmgI++ % this.dmgEls.length];
    d.style.transform = `rotate(${angleRad}rad)`; d.className = 'dmgdir'; void d.offsetWidth; d.className = 'dmgdir on';
    const v = this.$('dmg'); v.style.transition = 'none'; v.style.opacity = '0.55'; void v.offsetWidth; v.style.transition = ''; v.style.opacity = '0';
  }
  /** which HUD parts are visible: 'lobby' | 'play' | 'dead' | 'end' */
  mode(m: string) { if (this.changed('mode', m)) this.root.dataset.mode = m; }

  // ---------------------------------------------------------------- lobby / start / death / board / end
  lobby(v: LobbyView | null) {
    const el = this.$('lobby');
    if (!v) { if (this.changed('lb', '')) el.classList.add('hidden'); return; }
    const key = JSON.stringify(v) + isAr(); if (!this.changed('lb', key)) return;
    el.classList.remove('hidden');
    const isHost = !v.pub && v.host === v.me, n = v.pl.length, need = Math.max(0, v.min - n);
    const col = (t: number) => {
      const ps = v.pl.filter((p) => p.tm === t);
      const li = Array.from({ length: v.ts }, (_, i) => {
        const p = ps[i];
        return p ? `<li class="${p.id === v.me ? 'me' : ''}">${p.id === v.host && !v.pub ? svg('crown', 'cr') : svg('man')}<span dir="auto">${esc(p.name)}</span>${p.id === v.me ? `<em>${tr('أنت', 'you')}</em>` : ''}</li>`
          : v.bots ? `<li class="free bot">${svg('man')}<span>${tr('بوت (يُستبدل عند دخول لاعب)', 'Bot (replaced when a player joins)')}</span></li>` : `<li class="free">${tr('مكان شاغر', 'Open slot')}</li>`;
      }).join('');
      return `<div class="lteam ${t === v.myTeam ? 'mine' : 'other'}"><h4><b>${teamName(t)}</b><span>${ps.length}/${v.ts}</span></h4><ul class="lpl">${li}</ul></div>`;
    };
    let status: string;
    if (v.st === 'countdown') status = `<div class="cd"><small>${tr('تبدأ المباراة خلال', 'Match starts in')}</small><b>${v.left}</b></div>`;
    else if (need > 0) status = `<div class="wait"><i class="spin"></i>${tr('بانتظار لاعب آخر على الأقل للبدء — أو شغّل البوتات', 'Waiting for at least one more player — or turn bots on')}</div>`;
    else if (v.pub) status = `<div class="wait"><i class="spin"></i>${tr('سيبدأ العد التنازلي تلقائيًا', 'Countdown starts automatically')}</div>`;
    else if (isHost) status = `<button class="btn-start" data-act="start">${tr('ابدأ المباراة', 'Start match')} <small>${n}/${v.max}</small></button>`;
    else status = `<div class="wait"><i class="spin"></i>${tr('بانتظار المضيف لبدء المباراة', 'Waiting for the host to start')}</div>`;
    el.innerHTML = `<div class="lcard">
      <div class="lh"><div><small>${v.pub ? tr('مباراة عامة', 'Public match') : tr('غرفة خاصة', 'Private room')}</small><h2>ARENA 6v6</h2><p>${tr('قتال فرق', 'Team deathmatch')} • ${tr('السوق القديم', 'Old Souq')} • ${tr(`أول فريق يصل ${TDM.SCORE_LIMIT}`, `first to ${TDM.SCORE_LIMIT}`)}${v.bots ? ` • ${tr('البوتات تكمل الفرق', 'bots fill the teams')} (${botLevelName(v.bl)})` : ''}</p></div>
        <div class="lcount"><b>${n}</b><span>/${v.max}</span></div></div>
      ${v.pub ? '' : `<div class="linv"><span>${tr('رمز الغرفة', 'Room code')}</span><b dir="ltr">${esc(v.room)}</b><input readonly dir="ltr" value="${esc(v.link)}"/><button data-act="copy" data-v="${esc(v.link)}">${tr('نسخ الرابط', 'Copy link')}</button>${'share' in navigator ? `<button data-act="share" data-v="${esc(v.link)}">${tr('مشاركة', 'Share')}</button>` : ''}</div>`}
      <div class="lteams scroll">${col(v.myTeam)}${col(1 - v.myTeam)}</div>
      ${status}
      ${classPick(v.cls, tr('عتادك', 'Your loadout'))}
      <div class="lfoot"><button class="lswap" data-act="team">${svg('swapteam')}${tr('بدّل الفريق', 'Switch team')}</button>${isHost ? `<button class="lbots${v.bots ? ' on lv' + v.bl : ''}" data-act="bots" title="${tr('البوتات ومستواها — اضغط للتغيير', 'Bots and their level — tap to change')}">${svg('man')}<span class="lbl">${tr('البوتات', 'Bots')}:</span> ${v.bots ? `${botLevelName(v.bl)}<b dir="ltr">${'●'.repeat(v.bl + 1)}${'○'.repeat(3 - v.bl)}</b>` : tr('إيقاف', 'Off')}</button>` : ''}<button class="lleave" data-act="leave">${tr('مغادرة', 'Leave')}</button></div></div>`;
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
  /** death screen (bottom panel so the death cam stays visible): who killed you, respawn countdown, loadout */
  death(v: DeathView | null) {
    const el = this.$('death');
    if (!v) { if (this.changed('dt', '')) { el.classList.add('hidden'); delete this.last.ds; } return; }
    if (!this.changed('dt', JSON.stringify(v) + isAr())) return;
    el.classList.remove('hidden'); delete this.last.ds;
    const how = v.cause === 0 && v.by
      ? `${tr('قُتلت على يد', 'Killed by')} <bdi class="fo">${esc(v.by)}</bdi>${icon(WEAPONS[v.w]?.id ?? 'ar')}${v.head ? `<em>${tr('طلقة رأس', 'headshot')}</em>` : ''}${v.killerHp > 0 ? `<small>${tr('بقي له', 'left at')} ${v.killerHp} ${tr('صحة', 'HP')}</small>` : ''}`
      : tr('سقطت', 'You died');
    el.innerHTML = `<div class="dcard"><p class="dhow">${how}</p>
      <div class="dres"><small>${tr('العودة خلال', 'Respawn in')}</small><b class="dsec">-</b></div>
      ${classPick(v.cls, tr('اختر عتادك للظهور القادم', 'Pick your loadout for the next spawn'))}
      <p class="dkd">${tr('قتلاتك', 'Kills')} <b>${v.kills}</b> • ${tr('وفياتك', 'Deaths')} <b>${v.deaths}</b></p></div>`;
  }
  deathTick(secs: number) { if (!this.changed('ds', secs)) return; const b = this.$('death').querySelector('.dsec'); if (b) b.textContent = secs > 0 ? String(secs) : '…'; }

  board(open: boolean, v: BoardView | null) {
    this.boardOpen = open;
    const el = this.$('board'); el.classList.toggle('hidden', !open);
    this.$('tboard').classList.toggle('on', open);
    if (!open || !v) { delete this.last.bd; return; }
    const tm = `${mmss(v.secs)} • ${tr(`الهدف ${v.lim}`, `first to ${v.lim}`)}`;
    const key = JSON.stringify({ ...v, secs: 0 }) + isAr();
    if (!this.changed('bd', key)) { const t = el.querySelector('.bh1 span'); if (t && t.textContent !== tm) t.textContent = tm; return; }
    const table = (t: number) => {
      const rows = v.rows.filter((r) => r[2] === t).sort((a, b) => b[6] - a[6] || b[3] - a[3]);
      return `<div class="bt ${t === v.myTeam ? 'mine' : 'other'}"><h4><b>${teamName(t)}</b><span>${v.sc[t]}</span></h4><table><tr><th></th><th>${tr('اللاعب', 'Player')}</th><th>${tr('ق', 'K')}</th><th>${tr('م', 'D')}</th><th>${tr('مس', 'A')}</th><th>${tr('نقاط', 'Score')}</th></tr>
        ${rows.map((r, i) => `<tr class="${r[0] === v.me ? 'me' : ''}${r[7] ? '' : ' dead'}"><td>${i + 1}</td><td><span class="nm" dir="auto">${esc(r[1])}${r[8] ? '<small class="btag">BOT</small>' : ''}</span></td><td>${r[3]}</td><td>${r[4]}</td><td>${r[5]}</td><td>${r[6]}</td></tr>`).join('') || `<tr><td colspan="6" class="none">${tr('لا يوجد لاعبون', 'No players')}</td></tr>`}</table></div>`;
    };
    el.innerHTML = `<div class="bh1"><b>${tr('جدول اللاعبين', 'Scoreboard')}</b><span>${tm}</span><button class="x" data-act="boardclose">✕</button></div>
      <div class="bcols scroll">${table(v.myTeam)}${table(1 - v.myTeam)}</div>`;
  }

  end(v: EndView | null) {
    const el = this.$('endscr');
    if (!v) { if (this.changed('en', '')) { el.classList.add('hidden'); el.innerHTML = ''; } delete this.last.et; return; }
    const key = JSON.stringify({ ...v, lobbyIn: 0 }) + isAr(); if (!this.changed('en', key)) return;
    const wasHidden = el.classList.contains('hidden'); delete this.last.et;
    el.classList.remove('hidden');
    const res = v.win < 0 ? 'draw' : v.win === v.myTeam ? 'win' : 'lose';
    const title = res === 'draw' ? tr('تعادل', 'DRAW') : res === 'win' ? tr('انتصار', 'VICTORY') : tr('هزيمة', 'DEFEAT');
    const why = v.why === 'score' ? tr(`وصل الفريق الفائز إلى ${TDM.SCORE_LIMIT} قتلة`, 'Score limit reached') : v.why === 'forfeit' ? tr('غادر الفريق الآخر', 'The other team left') : tr('انتهى الوقت', 'Time is up');
    const mine = v.rows.find((r) => r[0] === v.me), mvp = v.rows.find((r) => r[0] === v.mvp);
    const table = (t: number) => {
      const rows = v.rows.filter((r) => r[2] === t);
      return `<div class="bt ${t === v.myTeam ? 'mine' : 'other'}"><h4><b>${teamName(t)}</b><span>${v.sc[t]}</span></h4><table><tr><th>${tr('اللاعب', 'Player')}</th><th>${tr('ق', 'K')}</th><th>${tr('م', 'D')}</th><th>${tr('مس', 'A')}</th><th>${tr('نقاط', 'Score')}</th><th>${tr('دقة', 'Acc')}</th></tr>
        ${rows.map((r) => `<tr class="${r[0] === v.me ? 'me' : ''}"><td><span class="nm" dir="auto">${r[0] === v.mvp ? svg('crown', 'mv') : ''}${esc(r[1])}${r[9] ? '<small class="btag">BOT</small>' : ''}</span></td><td>${r[3]}</td><td>${r[4]}</td><td>${r[5]}</td><td>${r[6]}</td><td>${r[8]}%</td></tr>`).join('') || `<tr><td colspan="6" class="none">—</td></tr>`}</table></div>`;
    };
    el.innerHTML = `<div class="endbg ${res}"></div><div class="ecard2 ${res}${wasHidden ? ' intro' : ''}">
      <div class="eh"><small>${why}</small><h1>${title}</h1>
        <div class="esc"><span class="al">${v.sc[v.myTeam]}</span><i>—</i><span class="fo">${v.sc[1 - v.myTeam]}</span></div>
        ${mvp ? `<p class="you">${svg('crown', 'mv')}${tr('أفضل لاعب', 'MVP')}: <bdi>${esc(mvp[1])}</bdi></p>` : ''}</div>
      ${mine ? `<div class="estats"><span><b>${mine[3]}</b>${tr('قتلات', 'kills')}</span><span><b>${mine[4]}</b>${tr('وفيات', 'deaths')}</span><span><b>${mine[5]}</b>${tr('مساعدات', 'assists')}</span><span><b>${mine[6]}</b>${tr('نقاط', 'score')}</span><span><b>${mine[8]}%</b>${tr('دقة', 'accuracy')}</span></div>` : ''}
      <div class="etable scroll">${table(v.myTeam)}${table(1 - v.myTeam)}</div>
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
  pause(open: boolean, note = '', st?: Settings, cls = -1) {
    this.paused = open; this.$('pause').classList.toggle('hidden', !open); this.$('pnote').textContent = note;
    if (!open || !st) return;
    this.$('pcls').innerHTML = cls >= 0 ? classPick(cls, tr('العتاد (يُطبَّق عند الظهور القادم)', 'Loadout (applies at your next spawn)')) : '';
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
  /** mark the chosen loadout in every open picker */
  setClass(c: number) { this.root.querySelectorAll<HTMLElement>('.cb').forEach((b) => b.classList.toggle('on', Number(b.dataset.c) === c)); }

  private async copy(text: string) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch { /* fallback */ }
    if (!ok) { const inp = this.$('lobby').querySelector<HTMLInputElement>('input'); if (inp) { inp.focus(); inp.select(); try { ok = document.execCommand('copy'); } catch { ok = false; } } }
    this.event(ok ? tr('تم نسخ رابط الدعوة ✓', 'Invite link copied ✓') : tr('انسخ الرابط يدويًا', 'Copy the link manually'), ok ? 'join' : 'warn');
  }
  private share(url: string) { try { void navigator.share({ title: 'ARENA 6v6', text: tr('انضم إلى فريقي في ARENA 6v6', 'Join my ARENA 6v6 match'), url }).catch(() => {}); } catch { this.copy(url); } }

  dispose() {
    this.ac.abort(); clearTimeout(this.hitT); clearTimeout(this.cmsgT);
    this.root.innerHTML = ''; this.root.classList.add('hidden'); this.q.clear(); delete this.root.dataset.mode;
  }
}
