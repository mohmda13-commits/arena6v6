import type { RosterEntry } from '../../shared/protocol';
import { MAG_SIZE } from '../../shared/constants';

const $ = (id: string) => document.getElementById(id)!;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export class Hud {
  boardOpen = false;
  private last = { hp: -1, ammo: -1, rel: false, top: '', dead: '\u0000' };
  private hitT = 0; private dmgT = 0; private ending = false;
  constructor() { $('hud').classList.remove('hidden'); if (matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window) $('touch').classList.remove('hidden'); }

  top(sc: [number, number], left: number, phase: string) {
    const k = sc.join() + left + phase; if (k === this.last.top) return; this.last.top = k;
    $('sb').textContent = String(sc[0]); $('sr').textContent = String(sc[1]);
    $('timer').textContent = phase === 'end' ? `⟳ ${left}` : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  }
  vitals(hp: number, ammo: number, rel: boolean) {
    if (hp !== this.last.hp) { this.last.hp = hp; $('hpnum').textContent = String(hp); ($('hpfill') as HTMLElement).style.width = hp + '%'; ($('hpfill') as HTMLElement).style.background = hp > 50 ? '' : hp > 25 ? '#ffc23d' : '#ff4b3d'; }
    if (ammo !== this.last.ammo) { this.last.ammo = ammo; $('ammo').innerHTML = `${ammo}<span>/${MAG_SIZE}</span>`; }
    if (rel !== this.last.rel) { this.last.rel = rel; $('rel').classList.toggle('hidden', !rel); }
  }
  hitMarker(head: boolean, kill: boolean) {
    const h = $('hitm'); h.classList.add('on'); h.classList.toggle('head', head || kill);
    clearTimeout(this.hitT); this.hitT = window.setTimeout(() => h.classList.remove('on'), kill ? 250 : 90);
  }
  damage() { const d = $('dmg'); d.style.transition = 'none'; d.style.opacity = '0.7'; clearTimeout(this.dmgT); this.dmgT = window.setTimeout(() => { d.style.transition = ''; d.style.opacity = '0'; }, 60); }
  feed(k: string, kt: number, v: string, vt: number, head: boolean) {
    const el = document.createElement('div');
    el.innerHTML = `<span class="${kt ? 'tr' : 'tb'}">${esc(k)}</span> ${head ? '🎯' : '✖'} <span class="${vt ? 'tr' : 'tb'}">${esc(v)}</span>`;
    const f = $('feed'); f.prepend(el); while (f.children.length > 5) f.lastChild!.remove();
    setTimeout(() => el.remove(), 5000);
  }
  dead(html: string | null) {
    const v = html ?? ''; if (v === this.last.dead) return; this.last.dead = v;
    $('dead').classList.toggle('hidden', !html); if (html) $('deadtxt').innerHTML = html;
  }
  info(s: string) { $('info').textContent = s; }
  status(s: string) { $('info').textContent = s; if (s) $('deadtxt').textContent = s; }
  clickTo(on: boolean) { $('clickto').classList.toggle('hidden', !on || this.ending); }
  setRoom(_room: string) {}

  private table(r: RosterEntry[], me: number, team: number) {
    const rows = r.filter((p) => p.team === team).sort((a, b) => b.k - a.k || a.d - b.d)
      .map((p) => `<tr class="${p.id === me ? 'me' : ''}"><td>${p.bot ? '🤖 ' : ''}${esc(p.name)}</td><td>${p.k}</td><td>${p.d}</td></tr>`).join('');
    return `<table><tr><th class="${team ? 'tr' : 'tb'}">${team ? 'الأحمر' : 'الأزرق'}</th><th>قتل</th><th>موت</th></tr>${rows}</table>`;
  }
  board(open: boolean, r: RosterEntry[], me: number) {
    this.boardOpen = open;
    if (this.ending) return;
    const b = $('board'); b.classList.toggle('hidden', !open);
    if (open) b.innerHTML = `<h2>لوحة النتائج</h2><div class="cols">${this.table(r, me, 0)}${this.table(r, me, 1)}</div>`;
  }
  endScreen(sc: [number, number] | null, winner = -1, r: RosterEntry[] = [], me = 0, myTeam = 0) {
    const b = $('board');
    if (!sc) { this.ending = false; b.classList.add('hidden'); return; }
    this.ending = true;
    const title = winner === -1 ? 'تعادل!' : winner === myTeam ? '🏆 فاز فريقك!' : 'خسر فريقك';
    b.innerHTML = `<h2>${title}</h2><h2><span class="tb">${sc[0]}</span> : <span class="tr">${sc[1]}</span></h2><div class="cols">${this.table(r, me, 0)}${this.table(r, me, 1)}</div><p style="text-align:center;opacity:.7;margin-top:8px">مباراة جديدة تبدأ تلقائيًا…</p>`;
    b.classList.remove('hidden');
  }
}
