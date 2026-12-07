import type { RosterEntry } from '../../shared/protocol';
import type { MapDef } from '../../shared/maps/types';
import { WEAPONS, PRIMARIES } from '../../shared/weapons';

const $ = (id: string) => document.getElementById(id)!;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

// Simple original weapon silhouettes (side view), viewBox 0 0 120 40
export const ICONS: Record<string, string> = {
  ar: 'M4 16h18l4-3h46l2 2h26v2h14v4h-14v3H74l-3 3h-8l3 10h-9l-4-10h-9l-2 9h-9l1-9H26l-8 7H8l4-9H4z',
  smg: 'M14 14h50l2 3h24v5H66l-2 2h-4l2 12h-8l-3-12h-9l-2 8h-8l1-8H22l-6 6h-6l2-8h-2z',
  sniper: 'M2 18h10l6-2h34v-5h20v5h4l2 2h40v3H78v3H52l-2 6h-7l-3-6H30l-10 8H8l6-9H2z',
  shotgun: 'M4 17h14l6-3h34l2 2h52v3H60v3H90v4H58l-2-1H38l-2 8h-8l1-8H24l-9 7H6l5-9H4z',
  pistol: 'M30 12h52l3 3v6H52l-3 2h-4l-6 15h-9l5-16h-5z',
};
export const icon = (id: string, cls = '') => `<svg class="wicon ${cls}" viewBox="0 0 120 40"><path d="${ICONS[id]}"/></svg>`;

export class Hud {
  boardOpen = false;
  private last = { hp: -1, ammo: '', rel: false, top: '', dead: '\u0000', w: -1 };
  private hitT = 0; private ending = false;
  private mm: CanvasRenderingContext2D; private mmBase: HTMLCanvasElement;
  private dmgEls: HTMLElement[] = []; private dmgI = 0;
  private xpTotal = 0; private xpT = 0;

  constructor() {
    $('hud').classList.remove('hidden');
    if (matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window) $('touch').classList.remove('hidden');
    this.mm = ($('minimap') as HTMLCanvasElement).getContext('2d')!;
    this.mmBase = document.createElement('canvas');

    for (let i = 0; i < 4; i++) { const d = document.createElement('div'); d.className = 'dmgdir'; d.innerHTML = '<i></i>'; $('dmgdirs').append(d); this.dmgEls.push(d); }
  }

  private mmScale = 4; private mmHalf = 30;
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
    this.mmBase = c; this.mmScale = px; this.mmHalf = half;
  }

  top(sc: [number, number], left: number, phase: string, myTeam: number) {
    const k = sc.join() + left + phase + myTeam; if (k === this.last.top) return; this.last.top = k;
    $('sb').textContent = String(sc[0]); $('sr').textContent = String(sc[1]);
    $('sb').classList.toggle('mine', myTeam === 0); $('sr').classList.toggle('mine', myTeam === 1);
    $('timer').textContent = phase === 'end' ? `${left}` : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    $('timer').classList.toggle('low', phase === 'play' && left <= 30);
  }
  vitals(hp: number, mag: number, reserve: number, rel: boolean, widx: number, otherIdx: number) {
    if (hp !== this.last.hp) {
      this.last.hp = hp; $('hpnum').textContent = String(hp);
      const f = $('hpfill') as HTMLElement; f.style.width = hp + '%'; f.className = hp > 50 ? '' : hp > 25 ? 'mid' : 'low';
      $('lowhp').style.opacity = hp > 0 && hp <= 35 ? String(0.9 - hp / 50) : '0';
    }
    const a = `${mag}|${reserve}`;
    if (a !== this.last.ammo) {
      this.last.ammo = a;
      const w = WEAPONS[widx];
      $('mag').textContent = String(mag); $('mag').classList.toggle('low', mag <= Math.ceil(w.mag * 0.25));
      $('res').textContent = String(reserve);
      $('pips').innerHTML = w.mag <= 32 ? Array.from({ length: w.mag }, (_, i) => `<i class="${i < mag ? '' : 'e'}"></i>`).join('') : '';
    }
    if (widx !== this.last.w) {
      this.last.w = widx;
      $('wname').textContent = WEAPONS[widx].name;
      $('wslots').innerHTML = `${icon(WEAPONS[widx].id, 'on')}${icon(WEAPONS[otherIdx].id)}`;
    }
    if (rel !== this.last.rel) { this.last.rel = rel; $('rel').classList.toggle('hidden', !rel); }
    $('rel').textContent = mag === 0 && !rel ? 'R  إعادة التعبئة' : 'إعادة تعبئة…';
    $('rel').classList.toggle('hidden', !(rel || (mag === 0 && reserve > 0)));
  }
  crosshair(spreadPx: number, visible: boolean) {
    const c = $('cross') as HTMLElement; c.style.setProperty('--g', Math.round(4 + spreadPx) + 'px'); c.style.opacity = visible ? '1' : '0';
  }
  scope(on: boolean) { $('scope').classList.toggle('on', on); }
  hitMarker(head: boolean, kill: boolean) {
    const h = $('hitm'); h.className = ''; void h.offsetWidth;
    h.className = 'on' + (kill ? ' kill' : head ? ' head' : '');
    clearTimeout(this.hitT); this.hitT = window.setTimeout(() => (h.className = ''), kill ? 420 : 200);
  }
  /** +XP popup with optional medal banner */
  xp(amount: number, label: string, medal = '') {
    this.xpTotal = (performance.now() - this.xpT < 1800 ? this.xpTotal : 0) + amount; this.xpT = performance.now();
    const box = $('xpbox');
    const el = document.createElement('div'); el.className = 'xpline'; el.innerHTML = `<b dir="ltr">+${amount}</b> ${esc(label)}`;
    box.prepend(el); while (box.children.length > 4) box.lastChild!.remove();
    setTimeout(() => el.remove(), 1900);
    const t = $('xptotal'); t.textContent = `+${this.xpTotal}`; t.className = ''; void t.offsetWidth; t.className = 'pop';
    if (medal) {
      const m = $('medal'); m.innerHTML = medal; m.className = ''; void m.offsetWidth; m.className = 'show';
    }
  }
  damageFrom(angleRad: number) {
    const d = this.dmgEls[this.dmgI++ % this.dmgEls.length];
    d.style.transform = `rotate(${angleRad}rad)`; d.className = 'dmgdir'; void d.offsetWidth; d.className = 'dmgdir on';
    const v = $('dmg'); v.style.transition = 'none'; v.style.opacity = '0.6'; void v.offsetWidth; v.style.transition = ''; v.style.opacity = '0';
  }
  feed(k: string, kt: number, v: string, vt: number, head: boolean, wid: string, mine: boolean) {
    const el = document.createElement('div'); if (mine) el.className = 'mine';
    el.innerHTML = `<span class="${kt ? 'tr' : 'tb'}">${esc(k)}</span>${icon(wid)}${head ? '<span class="hs">◎</span>' : ''}<span class="${vt ? 'tr' : 'tb'}">${esc(v)}</span>`;
    const f = $('feed'); f.prepend(el); while (f.children.length > 6) f.lastChild!.remove();
    setTimeout(() => el.remove(), 6000);
  }
  dead(html: string | null) {
    const v = html ?? ''; if (v === this.last.dead) return; this.last.dead = v;
    $('dead').classList.toggle('hidden', !html); if (html) $('deadtxt').innerHTML = html;
  }
  info(s: string) { $('info').textContent = s; }
  status(s: string) { $('info').textContent = s; }
  clickTo(on: boolean) { $('clickto').classList.toggle('hidden', !on || this.ending); }

  minimap(me: { x: number; z: number; yaw: number }, dots: { x: number; z: number; c: string }[]) {
    const g = this.mm, S = 140, scale = 2.4; // px per meter
    g.save(); g.clearRect(0, 0, S, S);
    g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 1, 0, 7); g.clip();
    g.translate(S / 2, S / 2); g.rotate(me.yaw);
    const sz = this.mmBase.width * scale / this.mmScale; g.drawImage(this.mmBase, -me.x * scale - sz / 2, -me.z * scale - sz / 2, sz, sz);
    for (const d of dots) { g.fillStyle = d.c; g.beginPath(); g.arc((d.x - me.x) * scale, (d.z - me.z) * scale, 3.2, 0, 7); g.fill(); }
    g.restore();
    g.fillStyle = '#fff'; g.beginPath(); g.moveTo(S / 2, S / 2 - 7); g.lineTo(S / 2 + 5, S / 2 + 5); g.lineTo(S / 2, S / 2 + 2); g.lineTo(S / 2 - 5, S / 2 + 5); g.fill();
    g.strokeStyle = 'rgba(255,255,255,.25)'; g.lineWidth = 2; g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 1, 0, 7); g.stroke();
  }

  private table(r: RosterEntry[], me: number, team: number, mvp = -1) {
    const rows = r.filter((p) => p.team === team).sort((a, b) => b.s - a.s || b.k - a.k)
      .map((p) => `<tr class="${p.id === me ? 'me' : ''}"><td>${p.id === mvp ? '★ ' : ''}${p.bot ? '<span class="bot">BOT</span> ' : ''}${esc(p.name.replace(/^BOT /, ''))}</td><td>${p.s}</td><td>${p.k}</td><td>${p.a}</td><td>${p.d}</td></tr>`).join('');
    return `<table><tr><th class="${team ? 'tr' : 'tb'}">${team ? 'الأحمر' : 'الأزرق'}</th><th>نقاط</th><th>قتل</th><th>مساعدة</th><th>موت</th></tr>${rows}</table>`;
  }
  board(open: boolean, r: RosterEntry[], me: number) {
    this.boardOpen = open;
    if (this.ending) return;
    const b = $('board'); b.classList.toggle('hidden', !open);
    if (open) b.innerHTML = `<h2>لوحة النتائج</h2><div class="cols">${this.table(r, me, 0)}${this.table(r, me, 1)}</div>`;
  }
  endScreen(sc: [number, number] | null, winner = -1, r: RosterEntry[] = [], me = 0, myTeam = 0) {
    const b = $('board'), banner = $('banner');
    if (!sc) { this.ending = false; b.classList.add('hidden'); banner.className = 'hidden'; return; }
    this.ending = true;
    const win = winner === myTeam, draw = winner === -1;
    banner.className = draw ? 'draw' : win ? 'win' : 'lose';
    banner.innerHTML = `<div class="bt">${draw ? 'تعادل' : win ? 'انتصار' : 'هزيمة'}</div><div class="bs"><span class="tb">${sc[0]}</span> — <span class="tr">${sc[1]}</span></div>`;
    const mvp = [...r].sort((a, b) => b.s - a.s || b.k - a.k)[0];
    setTimeout(() => {
      if (!this.ending) return;
      b.innerHTML = `${mvp && mvp.s > 0 ? `<div class="mvp"><div class="ml">أفضل لاعب</div><div class="mn ${mvp.team ? 'tr' : 'tb'}">${esc(mvp.name)}</div><div class="ms">${mvp.s} نقطة • ${mvp.k} قتل • ${mvp.a} مساعدة • ${mvp.d} موت</div></div>` : ''}<div class="cols">${this.table(r, me, 0, mvp?.id)}${this.table(r, me, 1, mvp?.id)}</div><p class="next">مباراة جديدة تبدأ تلقائيًا…</p>`;
      b.classList.remove('hidden');
    }, 1800);
  }
}

/** Loadout picker (menu + death screen). Calls onPick with the primary weapon index. */
export function loadoutPicker(el: HTMLElement, selected: number, onPick: (w: number) => void) {
  const bar = (v: number) => `<span class="bar"><i style="width:${Math.round(Math.max(0.06, Math.min(1, v)) * 100)}%"></i></span>`;
  const render = (sel: number) => {
    el.innerHTML = PRIMARIES.map((i) => {
      const w = WEAPONS[i], dps = (w.dmg * w.pellets * 1000) / w.fireMs;
      return `<button class="wcard ${i === sel ? 'sel' : ''}" data-w="${i}">${icon(w.id)}<b>${w.name}</b>
        <div class="st"><span>ضرر</span>${bar((w.dmg * w.pellets) / 110)}<span>سرعة</span>${bar(1 - w.fireMs / 1300)}<span>مدى</span>${bar(w.falloff[0] / 60)}<span>حركة</span>${bar((w.speed - 0.85) / 0.25)}</div>
        <small>${w.mag} / ${w.reserve}${w.auto ? ' • آلي' : ''}${Math.round(dps) ? '' : ''}</small></button>`;
    }).join('');
    el.querySelectorAll<HTMLElement>('.wcard').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const w = Number(b.dataset.w); render(w); onPick(w); }));
  };
  render(selected);
}
