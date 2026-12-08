// In-match HUD: builds its own DOM inside #hud (layout: score bar top, weapon cards bottom-center,
// segmented health bottom-left, round transparent touch buttons on the right, kill feed top-right,
// event log top-left). Original look; all icons are inline SVG drawn here.
import './hud.css';
import type { RosterEntry } from '../../shared/protocol';
import type { MapDef } from '../../shared/maps/types';
import { WEAPONS, PRIMARIES } from '../../shared/weapons';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

// Simple original weapon silhouettes (side view), viewBox 0 0 120 40
export const ICONS: Record<string, string> = {
  ar: 'M4 16h18l4-3h46l2 2h26v2h14v4h-14v3H74l-3 3h-8l3 10h-9l-4-10h-9l-2 9h-9l1-9H26l-8 7H8l4-9H4z',
  smg: 'M14 14h50l2 3h24v5H66l-2 2h-4l2 12h-8l-3-12h-9l-2 8h-8l1-8H22l-6 6h-6l2-8h-2z',
  sniper: 'M2 18h10l6-2h34v-5h20v5h4l2 2h40v3H78v3H52l-2 6h-7l-3-6H30l-10 8H8l6-9H2z',
  shotgun: 'M4 17h14l6-3h34l2 2h52v3H60v3H90v4H58l-2-1H38l-2 8h-8l1-8H24l-9 7H6l5-9H4z',
  pistol: 'M30 12h52l3 3v6H52l-3 2h-4l-6 15h-9l5-16h-5z',
};
export const icon = (id: string, cls = '') => `<svg class="wicon ${cls}" viewBox="0 0 120 40"><path d="${ICONS[id] ?? ICONS.ar}"/></svg>`;

// UI glyphs (24x24 viewBox, stroke based unless noted)
const G = {
  bullet: '<path fill="currentColor" stroke="none" d="M10 3c1.2 0 2 2.2 2 5v1h-4V8c0-2.8.8-5 2-5zM8 10h4v9H8zM7.5 20h5v1.6h-5z"/><path fill="currentColor" stroke="none" d="M15 6c1 0 1.7 1.8 1.7 4.2v.8h-3.4v-.8C13.3 7.8 14 6 15 6zM13.3 12h3.4v7.5h-3.4zM13 20.3h4v1.3h-4z" opacity=".55"/>',
  ads: '<circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
  up: '<path d="M6 13l6-6 6 6M6 19l6-6 6 6"/>',
  down: '<path d="M6 5l6 6 6-6M6 11l6 6 6-6"/>',
  reload: '<path d="M19 12a7 7 0 1 1-2.1-5"/><path d="M18 3v4.5h-4.5"/>',
  swap: '<path d="M4 8h13l-3-3M20 16H7l3 3"/>',
  pause: '<path d="M8 5v14M16 5v14" stroke-width="3"/>',
  heart: '<path fill="currentColor" stroke="none" d="M12 21s-7.5-4.6-9.3-9.4C1.4 8 3.6 4.5 7 4.5c2 0 3.6 1.1 5 3 1.4-1.9 3-3 5-3 3.4 0 5.6 3.5 4.3 7.1C19.5 16.4 12 21 12 21z"/>',
  skull: '<path fill="currentColor" stroke="none" d="M12 3C7.6 3 4.5 6 4.5 10c0 2.3 1 4 2.5 5v3h2v-2h1.5v2h3v-2H15v2h2v-3c1.5-1 2.5-2.7 2.5-5C19.5 6 16.4 3 12 3zm-3 6.2a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6zm6 0a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6z"/>',
  man: '<path fill="currentColor" stroke="none" d="M12 3.5a3.2 3.2 0 1 1 0 6.4 3.2 3.2 0 0 1 0-6.4zM6 20.5c0-4.6 2.6-8.3 6-8.3s6 3.7 6 8.3z"/>',
};
const svg = (k: keyof typeof G, cls = '') => `<svg class="gl ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${G[k]}</svg>`;

const TOUCH = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

const MARKUP = `
<div id="scope"><div class="ring"></div></div>
<div id="lowhp"></div><div id="dmg"></div><div id="dmgdirs"></div>
<div id="tl"><canvas id="minimap" width="140" height="140"></canvas><div id="evlog"></div></div>
<div id="top">
  <div class="tm blue"><div class="pips" id="pb"></div><div class="sc" id="sb">0</div></div>
  <div class="tmid"><i class="chev l"></i><div id="timer">5:00</div><i class="chev r"></i></div>
  <div class="tm red"><div class="sc" id="sr">0</div><div class="pips" id="pr"></div></div>
</div>
<div id="feed"></div>
<button id="tpause" class="hb" aria-label="pause">${svg('pause')}</button>
<div id="cross"><i></i><i></i><i></i><i></i><b></b></div>
<div id="hitm"><i></i><i></i><i></i><i></i></div>
<div id="xptotal"></div><div id="xpbox"></div><div id="medal"></div>
<div id="vit">${svg('heart', 'heart')}<div id="hpseg">${'<i><b></b></i>'.repeat(10)}</div><div id="hptxt"><b id="hpnum">100</b><span> / 100</span></div></div>
<div id="slots"><button class="slot" data-s="0"></button><button class="slot" data-s="1"></button></div>
<div id="rel" class="hidden"></div>
<div id="stance"></div>
<div id="info"></div>
<div id="touch" class="hidden">
  <div id="joy"><div id="knob"></div></div>
  <button id="tfire" class="tb big">${svg('bullet')}</button>
  <button id="tfire2" class="tb">${svg('bullet')}</button>
  <button id="tads" class="tb">${svg('ads')}</button>
  <button id="tjump" class="tb">${svg('up')}</button>
  <button id="tcrouch" class="tb">${svg('down')}</button>
  <button id="treload" class="tb sm">${svg('reload')}</button>
  <button id="tswap" class="tb sm">${svg('swap')}</button>
</div>
<div id="pre" class="hidden"><div class="pm"></div><div class="pt">تبدأ المباراة خلال</div><div class="pc">5</div><div class="ph"></div></div>
<div id="dead" class="hidden"><div id="deadtxt"></div><div class="lbl">السلاح عند العودة</div><div id="deadload" class="loadout mini"></div></div>
<div id="banner" class="hidden"></div>
<div id="board" class="hidden"></div>
<div id="pause" class="hidden"><div class="card"><h2>القائمة</h2>
  <button id="presume" class="pri">استئناف</button><button id="pboard">لوحة النتائج</button><button id="pleave" class="warn">مغادرة المباراة</button>
  <div id="pboardbox"></div>
  <p class="keys">${TOUCH ? 'العصا يسار للحركة (ادفعها للأمام بالكامل للركض) • اسحب الشاشة للتصويب • اسحب زر الإطلاق للتصويب أثناء الإطلاق • ⇊ انحناء (أثناء الركض = انزلاق)' : 'WASD حركة • Shift ركض • C انحناء (أثناء الركض = انزلاق) • Space قفز • R تعبئة • 1/2/Q/عجلة تبديل • زر أيمن تصويب • Tab نتائج • Esc إيقاف'}</p></div></div>
<div id="clickto" class="hidden">انقر للعب</div>
<div id="loadmap" class="hidden"><i class="spin"></i><span></span></div>`;

export interface PipInfo { team: number; alive: boolean; me: boolean }

export class Hud {
  boardOpen = false; paused = false;
  onSlot: ((s: number) => void) | null = null;
  onPause: ((open: boolean) => void) | null = null;
  onLeave: (() => void) | null = null;
  onNext: (() => void) | null = null;
  onBoard: (() => string) | null = null;
  private root: HTMLElement;
  private q = new Map<string, HTMLElement>();
  private last = { hp: -1, top: '', dead: '\u0000', slots: '', pips: '', pre: '', rel: -2, stance: -1 };
  private hitT = 0; private ending = false;
  private mm: CanvasRenderingContext2D; private mmBase: HTMLCanvasElement = document.createElement('canvas');
  private dmgEls: HTMLElement[] = []; private dmgI = 0;
  private xpTotal = 0; private xpT = 0;
  private mmScale = 4;
  private ac = new AbortController();

  constructor() {
    let root = document.getElementById('hud');
    if (!root) { root = document.createElement('div'); root.id = 'hud'; document.body.append(root); }
    this.root = root;
    root.innerHTML = MARKUP; root.setAttribute('dir', 'ltr');
    root.classList.remove('hidden'); root.classList.toggle('is-touch', TOUCH);
    if (TOUCH) this.$('touch').classList.remove('hidden');
    this.mm = (this.$('minimap') as HTMLCanvasElement).getContext('2d')!;
    for (let i = 0; i < 4; i++) { const d = document.createElement('div'); d.className = 'dmgdir'; d.innerHTML = '<i></i>'; this.$('dmgdirs').append(d); this.dmgEls.push(d); }
    const o = { signal: this.ac.signal };
    this.root.querySelectorAll<HTMLElement>('.slot').forEach((b) => {
      const go = (e: Event) => { e.preventDefault(); e.stopPropagation(); this.onSlot?.(Number(b.dataset.s)); };
      b.addEventListener('touchstart', go, { ...o, passive: false }); b.addEventListener('mousedown', go, o);
    });
    const tap = (id: string, fn: () => void) => {
      const el = this.$(id);
      let touched = 0;
      el.addEventListener('click', (e) => { e.stopPropagation(); if (performance.now() - touched > 600) fn(); }, o);
      el.addEventListener('touchend', (e) => { e.preventDefault(); e.stopPropagation(); touched = performance.now(); fn(); }, { ...o, passive: false });
      el.addEventListener('touchstart', (e) => e.stopPropagation(), { ...o, passive: true });
      el.addEventListener('mousedown', (e) => e.stopPropagation(), o);
    };
    tap('tpause', () => this.onPause?.(!this.paused));
    tap('presume', () => this.onPause?.(false));
    tap('pleave', () => this.onLeave?.());
    tap('pboard', () => { const bx = this.$('pboardbox'); bx.innerHTML = bx.innerHTML ? '' : this.onBoard?.() ?? ''; });
  }

  $(id: string) { let e = this.q.get(id); if (!e) { e = this.root.querySelector<HTMLElement>('#' + id)!; this.q.set(id, e); } return e; }

  /** pre-render the map once for the minimap */
  setMap(def: MapDef) {
    const half = def.half + 2, px = 4, S = Math.ceil(half * 2 * px);
    const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d')!;
    g.fillStyle = def.minimap.bg; g.fillRect(0, 0, S, S);
    g.translate(S / 2, S / 2); g.scale(px, px);
    const sorted = [...def.boxes].sort((a, b) => a.max[1] - b.max[1]);
    for (const b of sorted) {
      if (b.min[1] > 3) continue;
      g.fillStyle = b.max[1] > 2.2 ? def.minimap.solid : def.minimap.low;
      g.fillRect(b.min[0], b.min[2], b.max[0] - b.min[0], b.max[2] - b.min[2]);
    }
    g.fillStyle = 'rgba(47,125,225,.35)'; for (const [x, z] of def.spawns[0]) g.fillRect(x - 2, z - 2, 4, 4);
    g.fillStyle = 'rgba(225,71,58,.35)'; for (const [x, z] of def.spawns[1]) g.fillRect(x - 2, z - 2, 4, 4);
    this.mmBase = c; this.mmScale = px;
    this.$('pre').querySelector('.pm')!.textContent = def.nameAr;
  }

  top(sc: [number, number], left: number, phase: string, myTeam: number) {
    const k = sc.join() + left + phase + myTeam; if (k === this.last.top) return; this.last.top = k;
    this.$('sb').textContent = String(sc[0]); this.$('sr').textContent = String(sc[1]);
    this.root.querySelector('.tm.blue')!.classList.toggle('mine', myTeam === 0);
    this.root.querySelector('.tm.red')!.classList.toggle('mine', myTeam === 1);
    const t = this.$('timer');
    t.textContent = phase === 'play' ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : phase === 'pre' ? 'استعد' : 'انتهت';
    t.classList.toggle('low', phase === 'play' && left <= 30);
  }

  /** per-player alive/dead markers next to each team score */
  pips(list: PipInfo[]) {
    const k = list.map((p) => `${p.team}${+p.alive}${+p.me}`).join(''); if (k === this.last.pips) return; this.last.pips = k;
    const row = (t: number) => list.filter((p) => p.team === t).slice(0, 6)
      .map((p) => `<i class="${p.alive ? 'al' : 'dd'}${p.me ? ' me' : ''}">${svg(p.alive ? 'man' : 'skull')}</i>`).join('');
    this.$('pb').innerHTML = row(0); this.$('pr').innerHTML = row(1);
  }

  /** reloadFrac: -1 = not reloading, else 0..1 progress */
  vitals(hp: number, reloadFrac: number, slot: number, prim: number, pistol: number, mags: [number, number], res: [number, number]) {
    if (hp !== this.last.hp) {
      this.last.hp = hp; this.$('hpnum').textContent = String(Math.max(0, hp));
      const segs = this.$('hpseg').children;
      for (let i = 0; i < segs.length; i++) (segs[i].firstChild as HTMLElement).style.width = Math.max(0, Math.min(1, (hp - i * 10) / 10)) * 100 + '%';
      this.$('vit').className = hp > 50 ? '' : hp > 25 ? 'mid' : 'low';
      this.$('lowhp').style.opacity = hp > 0 && hp <= 35 ? String(0.9 - hp / 50) : '0';
    }
    const sk = `${slot}|${prim}|${pistol}|${mags}|${res}`;
    if (sk !== this.last.slots) {
      this.last.slots = sk; this.last.rel = -2;
      const cards = this.root.querySelectorAll<HTMLElement>('.slot');
      [prim, pistol].forEach((wi, i) => {
        const w = WEAPONS[wi], on = i === slot, low = mags[i] <= Math.ceil(w.mag * 0.25);
        cards[i].className = 'slot' + (on ? ' on' : '') + (low ? ' low' : '');
        cards[i].innerHTML = `<span class="key">${i + 1}</span>${icon(w.id)}<span class="am"><b>${mags[i]}</b>/${res[i]}</span><span class="wn">${w.name}</span><span class="rl"><i></i></span>`;
      });
    }
    const rf = reloadFrac < 0 ? -1 : Math.round(reloadFrac * 50) / 50;
    if (rf !== this.last.rel) {
      this.last.rel = rf;
      const bar = this.root.querySelector<HTMLElement>('.slot.on .rl i'); if (bar) bar.style.width = rf < 0 ? '0' : rf * 100 + '%';
    }
    const mag = mags[slot], reserve = res[slot];
    const rel = this.$('rel'), show = reloadFrac >= 0 || mag === 0;
    if (show) rel.textContent = reloadFrac >= 0 ? 'إعادة تعبئة…' : reserve > 0 ? (TOUCH ? 'اضغط ⟳ للتعبئة' : 'R  إعادة التعبئة') : 'لا ذخيرة — بدّل السلاح';
    rel.classList.toggle('hidden', !show);
  }

  stance(s: number) {
    if (s === this.last.stance) return; this.last.stance = s;
    this.$('tcrouch').classList.toggle('on', s > 0);
    this.$('stance').textContent = s === 2 ? 'انزلاق' : s === 1 ? 'انحناء' : '';
  }
  adsBtn(on: boolean) { this.$('tads').classList.toggle('on', on); }

  crosshair(spreadPx: number, visible: boolean) {
    const c = this.$('cross'); c.style.setProperty('--g', Math.round(4 + spreadPx) + 'px'); c.style.opacity = visible ? '1' : '0';
  }
  scope(on: boolean) { this.$('scope').classList.toggle('on', on); }
  hitMarker(head: boolean, kill: boolean) {
    const h = this.$('hitm'); h.className = ''; void h.offsetWidth;
    h.className = 'on' + (kill ? ' kill' : head ? ' head' : '');
    clearTimeout(this.hitT); this.hitT = window.setTimeout(() => (h.className = ''), kill ? 420 : 200);
  }
  /** +XP popup with optional medal banner */
  xp(amount: number, label: string, medal = '') {
    this.xpTotal = (performance.now() - this.xpT < 1800 ? this.xpTotal : 0) + amount; this.xpT = performance.now();
    const box = this.$('xpbox');
    const el = document.createElement('div'); el.className = 'xpline'; el.innerHTML = `<b dir="ltr">+${amount}</b> ${esc(label)}`;
    box.prepend(el); while (box.children.length > 4) box.lastChild!.remove();
    setTimeout(() => el.remove(), 1900);
    const t = this.$('xptotal'); t.textContent = `+${this.xpTotal}`; t.className = ''; void t.offsetWidth; t.className = 'pop';
    if (medal) { const m = this.$('medal'); m.innerHTML = medal; m.className = ''; void m.offsetWidth; m.className = 'show'; }
  }
  damageFrom(angleRad: number) {
    const d = this.dmgEls[this.dmgI++ % this.dmgEls.length];
    d.style.transform = `rotate(${angleRad}rad)`; d.className = 'dmgdir'; void d.offsetWidth; d.className = 'dmgdir on';
    const v = this.$('dmg'); v.style.transition = 'none'; v.style.opacity = '0.6'; void v.offsetWidth; v.style.transition = ''; v.style.opacity = '0';
  }
  feed(k: string, kt: number, v: string, vt: number, head: boolean, wid: string, mine: boolean) {
    const el = document.createElement('div'); if (mine) el.className = 'mine';
    el.innerHTML = `<span class="${kt ? 'tr' : 'tb'}">${esc(k)}</span>${icon(wid)}${head ? svg('skull', 'hs') : ''}<span class="${vt ? 'tr' : 'tb'}">${esc(v)}</span>`;
    const f = this.$('feed'); f.prepend(el); while (f.children.length > 5) f.lastChild!.remove();
    setTimeout(() => el.remove(), 6000);
  }
  /** join/leave & match messages (top-left log); html must be escaped by caller */
  event(html: string, cls = '') {
    const el = document.createElement('div'); el.className = cls; el.innerHTML = html;
    const f = this.$('evlog'); f.append(el); while (f.children.length > 4) f.firstChild!.remove();
    setTimeout(() => el.remove(), 5000);
  }
  dead(html: string | null) {
    const v = html ?? ''; if (v === this.last.dead) return; this.last.dead = v;
    this.$('dead').classList.toggle('hidden', !html); if (html) this.$('deadtxt').innerHTML = html;
  }
  pre(info: { left: number; blue: number; red: number } | null) {
    const k = info ? `${info.left}|${info.blue}|${info.red}` : ''; if (k === this.last.pre) return; this.last.pre = k;
    const el = this.$('pre'); el.classList.toggle('hidden', !info); if (!info) return;
    const c = el.querySelector<HTMLElement>('.pc')!;
    const n = String(Math.max(1, info.left));
    if (c.textContent !== n) { c.textContent = n; c.style.animation = 'none'; void c.offsetWidth; c.style.animation = ''; }
    el.querySelector('.ph')!.innerHTML = `<span class="tb">الأزرق ${info.blue}</span> ضد <span class="tr">الأحمر ${info.red}</span><br><small>الفريق صاحب أكثر إقصاءات يفوز</small>`;
  }
  pause(open: boolean) { this.paused = open; this.$('pause').classList.toggle('hidden', !open); this.$('pboardbox').innerHTML = ''; }
  loading(text: string | null) { const el = this.$('loadmap'); el.classList.toggle('hidden', !text); if (text) el.querySelector('span')!.textContent = text; }
  info(s: string) { this.$('info').textContent = s; }
  status(s: string) { if (s) this.event(esc(s), 'warn'); }
  clickTo(on: boolean) { this.$('clickto').classList.toggle('hidden', !on || this.ending || this.paused); }

  minimap(me: { x: number; z: number; yaw: number }, dots: { x: number; z: number; c: string }[]) {
    const g = this.mm, S = 140, scale = 2.4; // px per meter
    g.save(); g.clearRect(0, 0, S, S);
    g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 1, 0, 7); g.clip();
    g.translate(S / 2, S / 2); g.rotate(me.yaw);
    const sz = this.mmBase.width * scale / this.mmScale; g.drawImage(this.mmBase, -me.x * scale - sz / 2, -me.z * scale - sz / 2, sz, sz);
    for (const d of dots) { g.fillStyle = d.c; g.beginPath(); g.arc((d.x - me.x) * scale, (d.z - me.z) * scale, 3.2, 0, 7); g.fill(); }
    g.restore();
    g.fillStyle = '#fff'; g.beginPath(); g.moveTo(S / 2, S / 2 - 7); g.lineTo(S / 2 + 5, S / 2 + 5); g.lineTo(S / 2, S / 2 + 2); g.lineTo(S / 2 - 5, S / 2 + 5); g.fill();
    g.strokeStyle = 'rgba(255,255,255,.3)'; g.lineWidth = 2; g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 1, 0, 7); g.stroke();
  }

  table(r: RosterEntry[], me: number, team: number, mvp = -1) {
    const rows = r.filter((p) => p.team === team).sort((a, b) => b.s - a.s || b.k - a.k)
      .map((p) => `<tr class="${p.id === me ? 'me' : ''}"><td>${p.id === mvp ? '★ ' : ''}${p.bot ? '<span class="bot">BOT</span> ' : ''}${esc(p.name.replace(/^BOT /, ''))}</td><td>${p.s}</td><td>${p.k}</td><td>${p.a}</td><td>${p.d}</td></tr>`).join('');
    return `<table><tr><th class="${team ? 'tr' : 'tb'}">${team ? 'الأحمر' : 'الأزرق'}</th><th>نقاط</th><th>قتل</th><th>مساعدة</th><th>موت</th></tr>${rows}</table>`;
  }
  board(open: boolean, r: RosterEntry[], me: number) {
    this.boardOpen = open;
    if (this.ending) return;
    const b = this.$('board'); b.classList.toggle('hidden', !open);
    if (open) b.innerHTML = `<h2>لوحة النتائج</h2><div class="cols">${this.table(r, me, 0)}${this.table(r, me, 1)}</div>`;
  }
  /** results screen after a match; pass null to close */
  endScreen(sc: [number, number] | null, winner = -1, r: RosterEntry[] = [], me = 0, myTeam = 0, nextLabel = 'ابقَ للمباراة التالية') {
    const b = this.$('board'), banner = this.$('banner');
    if (!sc) { this.ending = false; b.classList.add('hidden'); b.classList.remove('end'); banner.className = 'hidden'; return; }
    this.ending = true;
    const win = winner === myTeam, draw = winner === -1;
    banner.className = draw ? 'draw' : win ? 'win' : 'lose';
    banner.innerHTML = `<div class="bt">${draw ? 'تعادل' : win ? 'انتصار' : 'هزيمة'}</div><div class="bs"><span class="tb">${sc[0]}</span> — <span class="tr">${sc[1]}</span></div>`;
    const mvp = [...r].sort((a, b) => b.s - a.s || b.k - a.k)[0];
    const mine = r.find((p) => p.id === me);
    setTimeout(() => {
      if (!this.ending) return;
      b.innerHTML = `${mvp && mvp.s > 0 ? `<div class="mvp"><div class="ml">أفضل لاعب</div><div class="mn ${mvp.team ? 'tr' : 'tb'}">${esc(mvp.name)}</div><div class="ms">${mvp.s} نقطة • ${mvp.k} قتل • ${mvp.a} مساعدة • ${mvp.d} موت</div></div>` : ''}
        ${mine ? `<div class="mine-sum"><span>نقاطك <b>${mine.s}</b></span><span>قتل <b>${mine.k}</b></span><span>مساعدة <b>${mine.a}</b></span><span>موت <b>${mine.d}</b></span></div>` : ''}
        <div class="cols">${this.table(r, me, 0, mvp?.id)}${this.table(r, me, 1, mvp?.id)}</div>
        <div class="endbtns"><button class="pri" id="enext">${esc(nextLabel)}</button><button id="emenu">القائمة الرئيسية</button></div>`;
      b.classList.remove('hidden'); b.classList.add('end');
      b.querySelector<HTMLElement>('#enext')!.onclick = (e) => { e.stopPropagation(); this.onNext?.(); };
      b.querySelector<HTMLElement>('#emenu')!.onclick = (e) => { e.stopPropagation(); this.onLeave?.(); };
    }, 1800);
  }

  dispose() {
    this.ac.abort(); clearTimeout(this.hitT); this.ending = false;
    this.root.innerHTML = ''; this.root.classList.add('hidden'); this.q.clear();
  }
}

/** Loadout picker (menu + death screen). Calls onPick with the primary weapon index. */
export function loadoutPicker(el: HTMLElement, selected: number, onPick: (w: number) => void) {
  const bar = (v: number) => `<span class="bar"><i style="width:${Math.round(Math.max(0.06, Math.min(1, v)) * 100)}%"></i></span>`;
  const render = (sel: number) => {
    el.innerHTML = PRIMARIES.map((i) => {
      const w = WEAPONS[i];
      return `<button class="wcard ${i === sel ? 'sel' : ''}" data-w="${i}">${icon(w.id)}<b>${w.name}</b>
        <div class="st"><span>ضرر</span>${bar((w.dmg * w.pellets) / 110)}<span>سرعة</span>${bar(1 - w.fireMs / 1300)}<span>مدى</span>${bar(w.falloff[0] / 60)}<span>حركة</span>${bar((w.speed - 0.85) / 0.25)}</div>
        <small>${w.mag} / ${w.reserve}${w.auto ? ' • آلي' : ''}</small></button>`;
    }).join('');
    el.querySelectorAll<HTMLElement>('.wcard').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const w = Number(b.dataset.w); render(w); onPick(w); }));
  };
  render(selected);
}
