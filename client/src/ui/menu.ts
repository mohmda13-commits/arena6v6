// Main menu DOM: home navigation + sub-screens (online, bots, loadout, maps, settings, profile).
import { profile, levelInfo } from '../profile';
import { music } from '../music';
import { MAPS, MAP_IDS } from '../../../shared/maps';
import { WEAPONS, PRIMARIES, PISTOL, type WeaponDef } from '../../../shared/weapons';
import { DEFAULT_SETTINGS, type Settings, type Difficulty } from '../game-api';
import { logoSvg, emblemSvg, mapArt, weaponIcon } from './art';
import { WeaponShowcase } from './showcase';

export type Screen = 'home' | 'online' | 'bots' | 'loadout' | 'maps' | 'settings' | 'profile';
export interface MenuHooks {
  startBots(): void;
  startOnline(room: string, map: string): void;
  weaponChanged(w: number): void;
  settingsChanged(prev: Settings, next: Settings): void;
  replayIntro(): void;
  screenChanged(s: Screen): void;
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const num = (v: string | number) => `<bdi class="num">${v}</bdi>`;
export const sanitizeRoom = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
export function randomRoomId() {
  const A = 'abcdefghjkmnpqrstuvwxyz23456789', b = new Uint8Array(6);
  try { crypto.getRandomValues(b); } catch { for (let i = 0; i < 6; i++) b[i] = Math.random() * 256; }
  return Array.from(b, (x) => A[x % A.length]).join('');
}
export const inviteUrl = (room: string, map: string) => `${location.origin}${location.pathname}?room=${encodeURIComponent(room)}&map=${encodeURIComponent(map)}`;

const W_AR: Record<string, [string, string]> = {
  ar: ['بندقية هجومية', 'متوازنة وموثوقة في كل المسافات'],
  smg: ['رشاش خفيف', 'معدل إطلاق عالٍ وحركة سريعة للقتال القريب'],
  sniper: ['بندقية قنص', 'طلقة واحدة قد تكفي من مسافات بعيدة'],
  shotgun: ['بندقية خرطوش', 'قوة تدميرية هائلة في الممرات الضيقة'],
  pistol: ['مسدس ثانوي', 'سريع التبديل للحظات الطوارئ'],
};
interface Stat { k: string; v: number; txt: string }
export function weaponStats(w: WeaponDef): Stat[] {
  const c = (x: number) => Math.max(0.05, Math.min(1, x));
  const dmg = w.dmg * w.pellets, rpm = Math.round(60000 / w.fireMs), rng = (w.falloff[0] + w.falloff[1]) / 2;
  return [
    { k: 'الضرر', v: c(Math.log(dmg) / Math.log(120)), txt: w.pellets > 1 ? `${w.dmg}×${w.pellets}` : String(w.dmg) },
    { k: 'معدل الإطلاق', v: c(rpm / 1000), txt: `${rpm} RPM` },
    { k: 'المدى', v: c(Math.sqrt(rng / 250)), txt: `${w.falloff[1]}m` },
    { k: 'خفة الحركة', v: c((w.speed - 0.8) / 0.32), txt: `${Math.round(w.speed * 100)}%` },
    { k: 'المخزن', v: c(w.mag / 40), txt: String(w.mag) },
  ];
}

const NAV: [Screen, string, string, string][] = [
  ['online', 'اللعب الجماعي', 'ONLINE', 'مباراة سريعة أو غرفة خاصة مع أصدقائك'],
  ['bots', 'اللعب ضد البوتات', 'VS BOTS', 'تدرّب بحرية: العدد والصعوبة والمدة'],
  ['loadout', 'الأسلحة', 'LOADOUT', 'اختر سلاحك الأساسي'],
  ['maps', 'الخرائط', 'MAPS', 'ثلاث ساحات بطابع مختلف'],
  ['settings', 'الإعدادات', 'SETTINGS', 'الرسوميات والتحكم والصوت'],
  ['profile', 'الملف الشخصي', 'PROFILE', 'اسمك ومستواك وإحصائياتك'],
];
const TITLES: Record<Screen, [string, string]> = {
  home: ['', ''], online: ['اللعب الجماعي', 'ONLINE'], bots: ['اللعب ضد البوتات', 'VS BOTS'], loadout: ['الأسلحة', 'LOADOUT'],
  maps: ['الخرائط', 'MAPS'], settings: ['الإعدادات', 'SETTINGS'], profile: ['الملف الشخصي', 'PROFILE'],
};
const DIFFS: [Difficulty, string][] = [['easy', 'سهل'], ['normal', 'عادي'], ['hard', 'صعب']];
const DURS: [number, string][] = [[180, '3'], [300, '5'], [600, '10']];
const QUALS: [Settings['quality'], string][] = [['auto', 'تلقائي'], ['low', 'منخفضة'], ['medium', 'متوسطة'], ['high', 'عالية']];

export class Menu {
  readonly el: HTMLElement;
  screen: Screen = 'home';
  private showcase: WeaponShowcase | null = null;
  private privMap: string;
  private privRoom = '';
  private invite: { room: string; map: string } | null = null;
  private lastHover: Element | null = null;
  private toastT = 0;
  private offline: boolean;
  visible = false;
  private unsub: () => void;
  private keyH = (e: KeyboardEvent) => {
    if (!this.visible) return;
    if (e.key === 'Escape' && this.screen !== 'home') { e.preventDefault(); music.back(); this.go('home'); }
  };

  constructor(host: HTMLElement, private hooks: MenuHooks, private reduced: boolean, opts: { offline: boolean; invite: { room: string; map: string } | null }) {
    this.offline = opts.offline; this.invite = opts.invite;
    this.privMap = opts.invite?.map ?? profile.prefs.map;
    const el = this.el = document.createElement('div'); el.id = 'menu-shell'; el.className = 'shell'; el.setAttribute('dir', 'rtl');
    el.innerHTML = `
      <header class="topbar">
        <button class="brand" data-act="nav:home" aria-label="الرئيسية">${logoSvg('logo')}</button>
        <button class="chip" data-act="nav:profile" aria-label="الملف الشخصي">
          <span class="chip-lv">${emblemSvg('chip-em', false)}<b class="lvnum"></b></span>
          <span class="chip-t"><b class="pname"></b><span class="xpbar"><i></i></span></span>
        </button>
      </header>
      <main class="stage">
        <section class="scr scr-home" data-s="home"></section>
        ${(['online', 'bots', 'loadout', 'maps', 'settings', 'profile'] as Screen[]).map((s) => `
        <section class="scr scr-${s}" data-s="${s}" aria-label="${TITLES[s][0]}">
          <header class="ph"><button class="back" data-act="back"><span class="arr" aria-hidden="true">→</span><span>رجوع</span></button>
            <div class="ph-t"><h2>${TITLES[s][0]}</h2><small dir="ltr">${TITLES[s][1]}</small></div></header>
          <div class="pb" data-body="${s}"></div>
        </section>`).join('')}
      </main>
      <footer class="foot"><span dir="ltr" class="ver">ARENA 6v6 · BUILD ${new Date().getFullYear()}</span><span class="keys"><kbd>Esc</kbd> رجوع</span></footer>
      <div class="toast" role="status" aria-live="polite"></div>`;
    host.appendChild(el);
    el.addEventListener('click', this.onClick);
    el.addEventListener('input', this.onInput);
    el.addEventListener('change', this.onChange);
    el.addEventListener('pointerover', this.onHover);
    document.addEventListener('keydown', this.keyH);
    this.unsub = profile.onChange(() => this.refreshChip());
    this.renderHome(); this.refreshChip();
    this.go(opts.invite ? 'online' : 'home', true);
  }

  // ---------- navigation ----------
  go(s: Screen, instant = false) {
    const prev = this.screen; this.screen = s;
    if (prev === 'loadout' && s !== 'loadout') { this.showcase?.dispose(); this.showcase = null; }
    for (const sec of this.el.querySelectorAll<HTMLElement>('.scr')) {
      const on = sec.dataset.s === s;
      sec.classList.toggle('on', on); sec.toggleAttribute('inert', !on); sec.setAttribute('aria-hidden', String(!on));
    }
    this.el.classList.toggle('in-panel', s !== 'home');
    this.el.dataset.screen = s;
    if (s === 'home') this.renderHome(); else this.renderScreen(s);
    if (!instant) {
      const sec = this.el.querySelector<HTMLElement>(`.scr[data-s="${s}"]`);
      const f = sec?.querySelector<HTMLElement>(s === 'home' ? '.nav-i' : '.back');
      try { f?.focus({ preventScroll: true }); } catch { /* */ }
    }
    this.hooks.screenChanged(s);
  }

  show() { this.visible = true; this.el.classList.remove('hidden'); this.go(this.screen === 'loadout' ? 'home' : this.screen, true); this.refreshChip(); }
  hide() { this.visible = false; this.el.classList.add('hidden'); this.showcase?.dispose(); this.showcase = null; }

  toast(msg: string, kind: 'ok' | 'err' | '' = '') {
    const t = this.el.querySelector<HTMLElement>('.toast')!;
    t.textContent = msg; t.className = 'toast on ' + kind;
    clearTimeout(this.toastT); this.toastT = window.setTimeout(() => (t.className = 'toast'), 2600);
  }

  refreshChip() {
    const li = levelInfo(profile.stats.xp);
    this.el.querySelector('.pname')!.textContent = profile.name;
    this.el.querySelector('.lvnum')!.textContent = String(li.level);
    (this.el.querySelector('.xpbar i') as HTMLElement).style.transform = `scaleX(${li.frac.toFixed(3)})`;
  }

  // ---------- renderers ----------
  private body(s: Screen) { return this.el.querySelector<HTMLElement>(`[data-body="${s}"]`)!; }

  private renderHome() {
    const w = WEAPONS[profile.prefs.weapon], m = MAPS[profile.prefs.map];
    const sec = this.el.querySelector<HTMLElement>('.scr-home')!;
    sec.innerHTML = `
      <nav class="mainnav" aria-label="القائمة الرئيسية">
        ${NAV.map(([s, t, en, d], i) => {
          const dis = s === 'online' && this.offline;
          return `<button class="nav-i${i === 0 ? ' feat' : ''}" data-act="nav:${s}" ${dis ? 'aria-disabled="true"' : ''} style="--i:${i}">
            <span class="ni-n" dir="ltr">0${i + 1}</span>
            <span class="ni-t"><b>${t}</b><small dir="ltr">${en}</small></span>
            <span class="ni-d">${dis ? 'غير متاح في النسخة التجريبية' : d}</span>
            <span class="ni-c" aria-hidden="true">‹</span></button>`;
        }).join('')}
      </nav>
      <aside class="home-side" aria-label="التجهيز الحالي">
        <button class="kit" data-act="nav:loadout"><span class="kit-l">السلاح الأساسي</span>${weaponIcon(w.id, 'wic big')}<b dir="ltr">${esc(w.name)}</b><small>${W_AR[w.id][0]} · <span dir="ltr">P9</span> ثانوي</small></button>
        <button class="kit map" data-act="nav:maps">${mapArt(m, 'kit-art')}<span class="kit-l">الخريطة المفضلة</span><b>${esc(m.nameAr)}</b><small dir="ltr">${esc(m.name)}</small></button>
      </aside>`;
  }

  private renderScreen(s: Screen) {
    const b = this.body(s);
    if (s === 'online') b.innerHTML = this.htmlOnline();
    else if (s === 'bots') b.innerHTML = this.htmlBots();
    else if (s === 'maps') b.innerHTML = this.htmlMaps();
    else if (s === 'settings') b.innerHTML = this.htmlSettings();
    else if (s === 'profile') b.innerHTML = this.htmlProfile();
    else if (s === 'loadout') {
      if (!this.showcase) {
        b.innerHTML = `<div class="lo"><div class="lo-view"><canvas class="lo-cv" aria-label="معاينة السلاح"></canvas><div class="lo-cap"></div><span class="lo-hint">اسحب للتدوير</span></div><div class="lo-side"></div></div>`;
        try { this.showcase = new WeaponShowcase(b.querySelector('.lo-cv')!, profile.settings.quality, this.reduced); this.showcase.show(profile.prefs.weapon); }
        catch (e) { console.warn('showcase unavailable', e); }
      }
      this.renderLoadoutSide();
    }
  }

  private mapChips(act: string, sel: string, big = false) {
    return `<div class="mapchips${big ? ' big' : ''}" role="radiogroup">${MAP_IDS.map((id) => {
      const m = MAPS[id];
      return `<button class="mchip${id === sel ? ' sel' : ''}" role="radio" aria-checked="${id === sel}" data-act="${act}:${id}">${mapArt(m, 'mchip-art')}<span><b>${esc(m.nameAr)}</b><small dir="ltr">${esc(m.name)}</small></span></button>`;
    }).join('')}</div>`;
  }
  private seg<T extends string | number>(act: string, opts: [T, string][], sel: T, suffix = '') {
    return `<div class="seg" role="radiogroup">${opts.map(([v, l]) => `<button role="radio" aria-checked="${v === sel}" class="${v === sel ? 'sel' : ''}" data-act="${act}:${v}">${l}${suffix}</button>`).join('')}</div>`;
  }

  private htmlOnline() {
    if (this.offline) return `<div class="empty">${emblemSvg('em-big')}<h3>اللعب الجماعي غير متاح في هذه النسخة</h3><p>هذه نسخة تجريبية تعمل بدون خادم. جرّب اللعب ضد البوتات.</p><button class="btn cta" data-act="nav:bots">اللعب ضد البوتات</button></div>`;
    const inv = this.invite;
    const room = this.privRoom;
    return `
      ${inv ? `<div class="invite-banner"><span class="pulse" aria-hidden="true"></span><div><b>لقد تمت دعوتك إلى غرفة خاصة</b><small>الرمز: <bdi dir="ltr" class="code-s">${esc(inv.room)}</bdi> · ${esc(MAPS[inv.map]?.nameAr ?? '')}</small></div><button class="btn cta" data-act="join-invite">انضمام الآن</button></div>` : ''}
      <div class="cols3">
        <div class="pcard feat">
          <div class="pc-h"><span class="tag">سريع</span><h3>مباراة سريعة</h3></div>
          <p>انضم إلى الغرفة العامة مع لاعبين آخرين. تُكمل البوتات الفرق الناقصة، وتتناوب الخرائط تلقائياً بعد كل مباراة.</p>
          <div class="pc-meta"><span><bdi dir="ltr">6v6</bdi> فرق</span><span>تناوب الخرائط</span></div>
          <button class="btn cta wide" data-act="quick">ابدأ الآن</button>
        </div>
        <div class="pcard">
          <div class="pc-h"><span class="tag alt">خاص</span><h3>غرفة خاصة</h3></div>
          <div class="lbl">اختر الخريطة</div>
          ${this.mapChips('pmap', this.privMap)}
          ${room ? `
          <div class="roombox">
            <div class="lbl">رمز الغرفة</div>
            <div class="code" dir="ltr">${esc(room)}</div>
            <div class="linkrow"><input class="link" readonly dir="ltr" value="${esc(inviteUrl(room, this.privMap))}" aria-label="رابط الدعوة"/><button class="btn sm" data-act="copy">نسخ</button></div>
            <div class="row2"><button class="btn ghost" data-act="create-room">رمز جديد</button><button class="btn cta" data-act="enter-room">ادخل الغرفة</button></div>
          </div>` : `<button class="btn wide" data-act="create-room">إنشاء غرفة جديدة</button>`}
        </div>
        <div class="pcard">
          <div class="pc-h"><span class="tag alt">رمز</span><h3>الانضمام برمز</h3></div>
          <p>أدخل رمز الغرفة الذي أرسله لك صديقك.</p>
          <input class="codein" dir="ltr" maxlength="24" placeholder="abc123" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="رمز الغرفة" value="${esc(inv?.room ?? '')}"/>
          <button class="btn wide" data-act="join">انضمام</button>
        </div>
      </div>`;
  }

  private htmlBots() {
    const p = profile.prefs, m = MAPS[p.map];
    const blue = Math.floor(p.bots / 2), red = p.bots - blue;
    return `
      <div class="bots">
        <div class="bots-form">
          <div class="field"><div class="fl"><label for="bots-n">عدد البوتات</label><output class="bots-out">${num(p.bots)}</output></div>
            <input id="bots-n" type="range" min="1" max="11" step="1" value="${p.bots}" data-in="bots" style="--p:${(((p.bots - 1) / 10) * 100).toFixed(1)}%"/>
            <div class="teams"><span class="tb">فريقك: أنت + <bdi class="bt-b">${blue}</bdi></span><span class="tr">الخصم: <bdi class="bt-r">${red}</bdi></span></div></div>
          <div class="field"><div class="fl"><span>الصعوبة</span></div>${this.seg('diff', DIFFS, p.difficulty)}</div>
          <div class="field"><div class="fl"><span>مدة المباراة</span><small>بالدقائق</small></div>${this.seg('dur', DURS, p.duration)}</div>
          <div class="field"><div class="fl"><span>الخريطة</span></div>${this.mapChips('bmap', p.map, true)}</div>
        </div>
        <div class="bots-sum">
          ${mapArt(m, 'sum-art')}
          <div class="sum-b">
            <small class="kick" dir="ltr">MATCH BRIEFING</small>
            <h3>${esc(m.nameAr)}</h3><p>${esc(m.descAr)}</p>
            <ul class="sum-l">
              <li><span>البوتات</span><b>${num(p.bots)}</b></li>
              <li><span>الصعوبة</span><b>${DIFFS.find((d) => d[0] === p.difficulty)![1]}</b></li>
              <li><span>المدة</span><b>${num(p.duration / 60)} دقائق</b></li>
              <li><span>السلاح</span><b dir="ltr">${esc(WEAPONS[p.weapon].name)}</b></li>
            </ul>
            <button class="btn cta wide big" data-act="bots-start">ابدأ المباراة</button>
          </div>
        </div>
      </div>`;
  }

  private renderLoadoutSide() {
    const b = this.body('loadout'), sel = profile.prefs.weapon, w = WEAPONS[sel];
    const cap = b.querySelector<HTMLElement>('.lo-cap');
    if (cap) cap.innerHTML = `<small>${W_AR[w.id][0]}</small><b dir="ltr">${esc(w.name)}</b>`;
    const side = b.querySelector<HTMLElement>('.lo-side')!;
    const p = WEAPONS[PISTOL];
    side.innerHTML = `
      <div class="lbl">السلاح الأساسي</div>
      <div class="wlist" role="radiogroup">${PRIMARIES.map((i) => { const x = WEAPONS[i]; return `<button class="wbtn${i === sel ? ' sel' : ''}" role="radio" aria-checked="${i === sel}" data-act="weapon:${i}">${weaponIcon(x.id)}<span><b dir="ltr">${esc(x.name)}</b><small>${W_AR[x.id][0]}</small></span></button>`; }).join('')}</div>
      <p class="wdesc">${W_AR[w.id][1]}</p>
      <div class="stats">${weaponStats(w).map((s) => `<div class="st"><span>${s.k}</span><span class="sbar"><i style="transform:scaleX(${s.v.toFixed(3)})"></i></span><bdi class="num">${s.txt}</bdi></div>`).join('')}</div>
      <div class="lbl">السلاح الثانوي</div>
      <div class="wbtn fixed">${weaponIcon(p.id)}<span><b dir="ltr">${esc(p.name)}</b><small>${W_AR.pistol[0]} · ${num(p.mag)} طلقة</small></span><span class="lock">مُجهّز</span></div>`;
  }

  private htmlMaps() {
    const sel = profile.prefs.map;
    return `<div class="maps">${MAP_IDS.map((id, i) => {
      const m = MAPS[id], on = id === sel;
      return `<button class="mapcard${on ? ' sel' : ''}" data-act="map:${id}" aria-pressed="${on}" style="--i:${i}">
        <div class="mc-art">${mapArt(m, 'mc-svg')}<span class="mc-n" dir="ltr">0${i + 1}</span>${on ? '<span class="mc-sel">✓ محددة</span>' : ''}</div>
        <div class="mc-b"><h3>${esc(m.nameAr)}</h3><small dir="ltr">${esc(m.name)}</small><p>${esc(m.descAr)}</p>
        <span class="mc-act">${on ? 'الخريطة الافتراضية' : 'اختيار'}</span></div></button>`;
    }).join('')}</div><p class="note">الخريطة المختارة هي الافتراضية لمباريات البوتات والغرف الخاصة. المباراة السريعة تتناوب على الخرائط تلقائياً.</p>`;
  }

  private slider(key: keyof Settings, label: string, min: number, max: number, step: number, v: number, fmt: (v: number) => string) {
    return `<div class="field"><div class="fl"><label for="set-${key}">${label}</label><output data-out="${key}">${num(fmt(v))}</output></div>
      <input id="set-${key}" type="range" min="${min}" max="${max}" step="${step}" value="${v}" data-in="set:${key}" style="--p:${(((v - min) / (max - min)) * 100).toFixed(1)}%"/></div>`;
  }
  private toggle(key: keyof Settings, label: string, v: boolean) {
    return `<div class="field frow"><span>${label}</span><button class="sw${v ? ' on' : ''}" role="switch" aria-checked="${v}" data-act="toggle:${key}" aria-label="${label}"><i></i></button></div>`;
  }
  private htmlSettings() {
    const s = profile.settings;
    return `<div class="sets">
      <div class="sgrp"><h3>الرسوميات</h3>
        <div class="field"><div class="fl"><span>الجودة</span></div>${this.seg('q', QUALS, s.quality)}</div>
        ${this.toggle('showFps', 'إظهار عدّاد الإطارات (FPS)', s.showFps)}
        ${this.slider('fov', 'مجال الرؤية (FOV)', 65, 100, 1, s.fov, (v) => String(Math.round(v)))}
      </div>
      <div class="sgrp"><h3>التحكم</h3>
        ${this.slider('sens', 'حساسية التصويب', 0.2, 3, 0.05, s.sens, (v) => v.toFixed(2))}
        ${this.toggle('invertY', 'عكس المحور العمودي', s.invertY)}
        <div class="keys-help"><span><kbd>W A S D</kbd> حركة</span><span><kbd>Shift</kbd> ركض</span><span><kbd>Space</kbd> قفز</span><span><kbd>R</kbd> تعبئة</span><span><kbd>1/2/Q</kbd> تبديل</span><span><kbd>Tab</kbd> النتائج</span></div>
      </div>
      <div class="sgrp"><h3>الصوت</h3>
        ${this.slider('volume', 'المؤثرات الصوتية', 0, 1, 0.01, s.volume, (v) => Math.round(v * 100) + '%')}
        ${this.slider('music', 'الموسيقى', 0, 1, 0.01, s.music, (v) => Math.round(v * 100) + '%')}
      </div>
      <div class="sgrp"><h3>أخرى</h3>
        <div class="row2"><button class="btn ghost" data-act="replay-intro">إعادة عرض المقدمة</button><button class="btn ghost" data-act="reset-settings">استعادة الافتراضي</button></div>
      </div></div>`;
  }

  private htmlProfile() {
    const st = profile.stats, li = levelInfo(st.xp), fav = profile.favoriteMap;
    const wr = st.matches ? Math.round((st.wins / st.matches) * 100) + '%' : '—';
    const tiles: [string, string, string?][] = [
      ['المباريات', String(st.matches)], ['الانتصارات', String(st.wins), 'g'], ['الخسائر', String(st.losses), 'r'], ['نسبة الفوز', wr],
      ['القتلات', String(st.kills)], ['الوفيات', String(st.deaths)], ['K/D', profile.kd.toFixed(2), 'a'], ['المساعدات', String(st.assists)],
      ['مجموع الخبرة', st.xp.toLocaleString('en-US') + ' XP'], ['أفضل نتيجة', String(st.best)], ['أفضل لاعب MVP', String(st.mvp), 'a'],
      ['الخريطة المفضلة', fav && MAPS[fav] ? MAPS[fav].nameAr : '—'],
    ];
    return `<div class="prof">
      <div class="prof-card">
        <div class="lvbadge">${emblemSvg('lv-em', false)}<b>${num(li.level)}</b><small>المستوى</small></div>
        <div class="prof-id">
          <label class="lbl" for="pname-in">اسم اللاعب</label>
          <div class="namerow"><input id="pname-in" class="namein" maxlength="16" value="${esc(profile.name)}" autocomplete="off" spellcheck="false"/><button class="btn sm" data-act="save-name">حفظ</button></div>
          <div class="xpline"><span class="xpbar big"><i style="transform:scaleX(${li.frac.toFixed(3)})"></i></span>
            <small>${num(li.into.toLocaleString('en-US'))} / ${num(li.need.toLocaleString('en-US') + ' XP')} للمستوى ${num(li.level + 1)}</small></div>
        </div>
      </div>
      <div class="tiles">${tiles.map(([k, v, c]) => `<div class="tile${c ? ' ' + c : ''}"><small>${k}</small>${/^[\d.,%—\sXPK/]+$/.test(v) ? `<b>${num(esc(v))}</b>` : `<b class="txt">${esc(v)}</b>`}</div>`).join('')}</div>
      ${st.matches ? '' : '<p class="note">العب مباراتك الأولى لتبدأ إحصائياتك بالظهور.</p>'}
    </div>`;
  }

  // ---------- events ----------
  private onHover = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    const b = (e.target as Element).closest('button:not([disabled]), .mchip');
    if (b && b !== this.lastHover) music.hover();
    this.lastHover = b;
  };

  private setSettings(p: Partial<Settings>) {
    const prev = { ...profile.settings }; profile.setSettings(p); this.hooks.settingsChanged(prev, profile.settings);
  }

  private onInput = (e: Event) => {
    const t = e.target as HTMLInputElement, k = t.dataset.in; if (!k) return;
    if (t.type === 'range') { const mn = Number(t.min), mx = Number(t.max); t.style.setProperty('--p', (((Number(t.value) - mn) / (mx - mn)) * 100).toFixed(1) + '%'); }
    if (k === 'bots') {
      const n = Math.round(Number(t.value)); profile.setPrefs({ bots: n });
      const blue = Math.floor(n / 2);
      this.el.querySelector('.bots-out')!.innerHTML = num(n);
      this.el.querySelector('.bt-b')!.textContent = String(blue); this.el.querySelector('.bt-r')!.textContent = String(n - blue);
      const li = this.el.querySelector('.sum-l li b'); if (li) li.innerHTML = num(n);
      music.tickUi();
    } else if (k.startsWith('set:')) {
      const key = k.slice(4) as keyof Settings, v = Number(t.value);
      this.setSettings({ [key]: v } as Partial<Settings>);
      const out = this.el.querySelector(`[data-out="${key}"]`);
      const fmt = key === 'sens' ? v.toFixed(2) : key === 'fov' ? String(Math.round(v)) : Math.round(v * 100) + '%';
      if (out) out.innerHTML = num(fmt);
    }
  };
  private onChange = (e: Event) => {
    const t = e.target as HTMLInputElement;
    if (t.classList.contains('namein')) this.saveName(t);
    if (t.dataset.in?.startsWith('set:')) { if (t.dataset.in === 'set:volume') music.click(); }
  };
  private saveName(inp: HTMLInputElement) {
    const v = inp.value.trim();
    if (!v) { inp.value = profile.name; this.toast('الاسم لا يمكن أن يكون فارغاً', 'err'); return; }
    profile.setName(v); inp.value = profile.name; this.toast('تم حفظ الاسم ✓', 'ok');
  }

  private onClick = (e: MouseEvent) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-act]'); if (!b || !this.el.contains(b)) return;
    const act = b.dataset.act!, [a, arg] = act.split(/:(.*)/s) as [string, string | undefined];
    if (b.getAttribute('aria-disabled') === 'true') { music.back(); this.toast('غير متاح في هذه النسخة', 'err'); return; }
    switch (a) {
      case 'nav': music.click(); this.go(arg as Screen); break;
      case 'back': music.back(); this.go('home'); break;
      case 'quick': music.confirm(); this.hooks.startOnline('main', profile.prefs.map); break;
      case 'pmap': music.click(); this.privMap = arg!; this.renderScreen('online'); break;
      case 'create-room': music.click(); this.privRoom = randomRoomId(); this.renderScreen('online'); this.el.querySelector<HTMLElement>('.roombox')?.classList.add('flash'); break;
      case 'copy': this.copyLink(); break;
      case 'enter-room': music.confirm(); this.hooks.startOnline(this.privRoom, this.privMap); break;
      case 'join-invite': music.confirm(); this.hooks.startOnline(this.invite!.room, this.invite!.map); break;
      case 'join': {
        const inp = this.el.querySelector<HTMLInputElement>('.codein')!;
        let code = inp.value.trim();
        try { const u = new URL(code); code = u.searchParams.get('room') || code; } catch { /* plain code */ }
        code = sanitizeRoom(code);
        if (!code) { music.back(); inp.classList.remove('shake'); void inp.offsetWidth; inp.classList.add('shake'); this.toast('أدخل رمز الغرفة أولاً', 'err'); inp.focus(); break; }
        music.confirm();
        const map = this.invite && this.invite.room === code ? this.invite.map : profile.prefs.map;
        this.hooks.startOnline(code, map); break;
      }
      case 'diff': music.click(); profile.setPrefs({ difficulty: arg as Difficulty }); this.renderScreen('bots'); break;
      case 'dur': music.click(); profile.setPrefs({ duration: Number(arg) }); this.renderScreen('bots'); break;
      case 'bmap': music.click(); profile.setPrefs({ map: arg! }); this.renderScreen('bots'); break;
      case 'bots-start': music.confirm(); this.hooks.startBots(); break;
      case 'weapon': {
        const w = Number(arg); if (w === profile.prefs.weapon) break;
        music.click(); profile.setPrefs({ weapon: w }); this.showcase?.show(w); this.renderLoadoutSide(); this.hooks.weaponChanged(w); break;
      }
      case 'map': music.click(); profile.setPrefs({ map: arg! }); this.privMap = arg!; this.renderScreen('maps'); this.toast('تم اختيار ' + MAPS[arg!].nameAr, 'ok'); break;
      case 'q': music.click(); this.setSettings({ quality: arg as Settings['quality'] }); this.renderScreen('settings'); break;
      case 'toggle': { music.click(); const k = arg as 'invertY' | 'showFps'; this.setSettings({ [k]: !profile.settings[k] }); b.classList.toggle('on', profile.settings[k]); b.setAttribute('aria-checked', String(profile.settings[k])); break; }
      case 'reset-settings': music.back(); this.setSettings({ ...DEFAULT_SETTINGS }); this.renderScreen('settings'); this.toast('تمت استعادة الإعدادات الافتراضية', 'ok'); break;
      case 'replay-intro': music.click(); this.hooks.replayIntro(); break;
      case 'save-name': music.click(); this.saveName(this.el.querySelector<HTMLInputElement>('.namein')!); break;
    }
  };

  private async copyLink() {
    const inp = this.el.querySelector<HTMLInputElement>('.link'); if (!inp) return;
    const text = inp.value;
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch { /* fallback below */ }
    if (!ok) { try { inp.focus(); inp.select(); ok = document.execCommand('copy'); } catch { ok = false; } }
    if (ok) { music.confirm(); this.toast('تم نسخ رابط الدعوة ✓', 'ok'); }
    else { inp.focus(); inp.select(); this.toast('تعذّر النسخ تلقائياً — انسخ الرابط الظاهر يدوياً', 'err'); }
  }

  dispose() {
    this.showcase?.dispose(); this.showcase = null;
    this.el.removeEventListener('click', this.onClick); this.el.removeEventListener('input', this.onInput);
    this.el.removeEventListener('change', this.onChange); this.el.removeEventListener('pointerover', this.onHover);
    document.removeEventListener('keydown', this.keyH);
    this.unsub(); clearTimeout(this.toastT); this.el.remove();
  }
}
