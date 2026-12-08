// Main menu DOM: home (play battle royale, private rooms, invites), play, arsenal, how to play, settings, profile.
// Every string goes through tr(); the whole menu re-renders when the language changes (Arabic RTL / English LTR).
import { profile, levelInfo } from '../profile';
import { music } from '../music';
import { tr, isAr, setLang, onLang } from '../i18n';
import { getMap } from '../../../shared/maps';
import { WEAPONS, type WeaponDef } from '../../../shared/weapons';
import { RARITY, AMMO, HEALS, ARMOR, BR, ZONE_PHASES, ZONE_FINAL_DPS } from '../../../shared/br';
import { DEFAULT_SETTINGS, FPS_CAPS, type Settings, type Lang } from '../game-api';
import { logoSvg, emblemSvg, mapArt, weaponIcon, icon } from './art';
import { WeaponShowcase } from './showcase';

export type Screen = 'home' | 'play' | 'arsenal' | 'howto' | 'settings' | 'profile';
export interface MenuHooks {
  /** PLAY BATTLE ROYALE: public matchmaking */
  play(): void;
  /** host a new private room with this code */
  createRoom(code: string): void;
  /** join a private room by code / invite link */
  joinRoom(code: string): void;
  /** after every settings change (incl. language) */
  settingsChanged(prev: Settings, next: Settings): void;
  replayIntro(): void;
  screenChanged(s: Screen): void;
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const num = (v: string | number) => `<bdi class="num">${v}</bdi>`;
/** room codes: [a-zA-Z0-9_-], max 24 chars */
export const sanitizeRoom = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
/** 6 chars from an alphabet without look-alikes (no i, l, o, 0, 1) */
export function randomRoomId() {
  const A = 'abcdefghjkmnpqrstuvwxyz23456789', b = new Uint8Array(6);
  try { crypto.getRandomValues(b); } catch { for (let i = 0; i < 6; i++) b[i] = Math.random() * 256; }
  return Array.from(b, (x) => A[x % A.length]).join('');
}
export const inviteUrl = (room: string) => `${location.origin}${location.pathname}?room=${encodeURIComponent(room)}`;
/** Room code from what the player typed or pasted: a plain code, an invite link, or any text containing "room=CODE". */
export function parseRoomInput(input: string) {
  let s = input.trim();
  const m = s.match(/[?&#]room=([^&#\s]*)/i);
  if (m) { try { s = decodeURIComponent(m[1]); } catch { s = m[1]; } }
  else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = ''; // a link without a room
  return sanitizeRoom(s);
}

// ------------------------------------------------------------------ static content
type Sub = Exclude<Screen, 'home'>;
const SUBS: Sub[] = ['play', 'arsenal', 'howto', 'settings', 'profile'];
const TITLE: Record<Sub, [string, string, string]> = {
  play: ['اللعب', 'Play', 'BATTLE ROYALE'],
  arsenal: ['الأسلحة', 'Arsenal', 'WEAPONS · RARITY · GEAR'],
  howto: ['طريقة اللعب', 'How to play', 'RULES · CONTROLS'],
  settings: ['الإعدادات', 'Settings', 'GRAPHICS · CONTROLS · AUDIO'],
  profile: ['الملف الشخصي', 'Profile', 'LEVEL · STATS'],
};
const NAV: { s: Sub; ic: string; t: [string, string]; d: [string, string] }[] = [
  { s: 'arsenal', ic: 'rifle', t: ['الأسلحة', 'Arsenal'], d: ['الأسلحة ودرجات الندرة', 'Weapons & rarity tiers'] },
  { s: 'howto', ic: 'book', t: ['طريقة اللعب', 'How to play'], d: ['القواعد والتحكم', 'Rules & controls'] },
  { s: 'settings', ic: 'gear', t: ['الإعدادات', 'Settings'], d: ['الرسوميات والتحكم والصوت', 'Graphics, controls, audio'] },
  { s: 'profile', ic: 'user', t: ['الملف الشخصي', 'Profile'], d: ['المستوى والإحصائيات', 'Level & stats'] },
];
const W_INFO: Record<string, { cls: [string, string]; desc: [string, string] }> = {
  ar: { cls: ['بندقية هجومية', 'Assault rifle'], desc: ['متوازنة وموثوقة في كل المسافات، خيار آمن لأي موقف.', 'Balanced and reliable at every range: a safe pick for any fight.'] },
  smg: { cls: ['رشاش خفيف', 'SMG'], desc: ['معدل إطلاق عالٍ وحركة سريعة، مثالي داخل المباني.', 'High fire rate and fast movement: made for fights indoors.'] },
  sniper: { cls: ['بندقية قنص', 'Sniper rifle'], desc: ['طلقة في الرأس قد تكفي من مسافة بعيدة. بطيئة بين الطلقات.', 'A headshot can end it from far away. Slow between shots.'] },
  shotgun: { cls: ['بندقية خرطوش', 'Shotgun'], desc: ['ثماني كريات في كل طلقة: مدمّرة في الممرات الضيقة.', 'Eight pellets per shot: devastating in tight corridors.'] },
  pistol: { cls: ['مسدس', 'Pistol'], desc: ['خفيف وسريع التبديل، مفيد في أول المباراة وعند الطوارئ.', 'Light and quick to swap: handy early on and in emergencies.'] },
};
const SARAB_EN = 'An abandoned desert town: a town hall, gas station, shops, a motel, warehouses, a farm and a dry riverbed under a bridge.';
const QUALS: [Settings['quality'], string, string][] = [['auto', 'تلقائي', 'Auto'], ['low', 'منخفضة', 'Low'], ['medium', 'متوسطة', 'Medium'], ['high', 'عالية', 'High'], ['ultra', 'فائقة', 'Ultra']];
type NumKey = 'fov' | 'sens' | 'touchSens' | 'adsSens' | 'volume' | 'music';
type BoolKey = 'dynRes' | 'showFps' | 'invertY';
const fmtSet = (k: NumKey, v: number) => (k === 'fov' ? `${Math.round(v)}°` : k === 'volume' || k === 'music' ? `${Math.round(v * 100)}%` : `×${v.toFixed(2)}`);
const round1 = (v: number) => Math.round(v * 10) / 10;
/** duration as HTML: isolated numbers with smaller unit letters ("19m 32s" / "19 د 32 ث") */
function fmtDur(ms: number) {
  const s = Math.floor(ms / 1000), m = Math.floor(s / 60), h = Math.floor(m / 60);
  const u = (n: number, ar: string, en: string) => `${num(n)}<small class="u">${tr(' ' + ar, en)}</small>`;
  if (h) return `${u(h, 'س', 'h')} ${u(m % 60, 'د', 'm')}`;
  if (m) return `${u(m, 'د', 'm')} ${u(s % 60, 'ث', 's')}`;
  return u(s, 'ث', 's');
}
interface Stat { k: string; v: number; txt: string }
function weaponStats(w: WeaponDef, mul: number): Stat[] {
  const c = (x: number) => Math.max(0.04, Math.min(1, x));
  const d = round1(w.dmg * mul), rpm = Math.round(60000 / w.fireMs), rng = (w.falloff[0] + w.falloff[1]) / 2;
  return [
    { k: tr('الضرر', 'Damage'), v: c(Math.log(d * w.pellets) / Math.log(150)), txt: w.pellets > 1 ? `${d}×${w.pellets}` : String(d) },
    { k: tr('معدل الإطلاق', 'Fire rate'), v: c(rpm / 1000), txt: `${rpm} RPM` },
    { k: tr('المدى', 'Range'), v: c(Math.sqrt(rng / 250)), txt: `${w.falloff[1]} m` },
    { k: tr('خفة الحركة', 'Mobility'), v: c((w.speed - 0.8) / 0.32), txt: `${Math.round(w.speed * 100)}%` },
    { k: tr('المخزن', 'Magazine'), v: c(w.mag / 40), txt: String(w.mag) },
  ];
}
const coarse = () => { try { return matchMedia('(pointer: coarse)').matches; } catch { return false; } };

export class Menu {
  readonly el: HTMLElement;
  visible = true;
  screen: Screen = 'home';
  private busyEl: HTMLElement;
  private toastEl: HTMLElement;
  private showcase: WeaponShowcase | null = null;
  private invite: string | null;
  private privRoom = '';
  private wsel = 0;
  private rsel = 0;
  private lastHover: Element | null = null;
  private toastT = 0;
  private busyT = 0;
  private busyAt = 0;
  private busyText: string | null = null;
  private busyCancel: (() => void) | null = null;
  private busyFocus: HTMLElement | null = null;
  private unsubs: (() => void)[] = [];

  constructor(host: HTMLElement, private hooks: MenuHooks, private reduced: boolean, opts: { invite: string | null }) {
    this.invite = (opts.invite && sanitizeRoom(opts.invite)) || null;
    const el = this.el = document.createElement('div'); el.id = 'menu-shell'; el.className = 'shell';
    const busy = this.busyEl = document.createElement('div'); busy.className = 'm-busy hidden';
    const toast = this.toastEl = document.createElement('div'); toast.className = 'm-toast'; toast.setAttribute('role', 'status'); toast.setAttribute('aria-live', 'polite');
    host.append(el, busy, toast);
    el.addEventListener('click', this.onClick);
    el.addEventListener('input', this.onInput);
    el.addEventListener('change', this.onChange);
    el.addEventListener('keydown', this.onFieldKey);
    el.addEventListener('pointerover', this.onHover);
    busy.addEventListener('click', this.onBusyClick);
    document.addEventListener('keydown', this.keyH);
    this.unsubs.push(profile.onChange(() => this.refreshChip()), onLang(() => this.renderAll()));
    this.buildShell();
    this.nav('home', true, false); // hooks are not called from the constructor
  }

  // ------------------------------------------------------------------ public API
  go(s: Screen, instant = false) { this.nav(s, instant, true); }

  show() { this.visible = true; this.el.classList.remove('hidden'); this.nav(this.screen, true, true); this.refreshChip(); }
  hide() { this.visible = false; this.el.classList.add('hidden'); this.disposeShowcase(); }

  toast(msg: string, kind: 'ok' | 'err' | '' = '') {
    const t = this.toastEl;
    t.textContent = msg; t.className = 'm-toast on ' + kind;
    clearTimeout(this.toastT); this.toastT = window.setTimeout(() => (t.className = 'm-toast ' + kind), 2800);
  }

  /** Full-screen busy overlay (e.g. "searching for a match…") with an optional cancel button; null hides it. */
  setBusy(text: string | null, onCancel?: () => void) {
    const b = this.busyEl, hidden = b.classList.contains('hidden');
    if (text === null) {
      this.busyText = null; this.busyCancel = null;
      if (hidden) return;
      b.classList.add('hidden'); clearInterval(this.busyT); this.el.removeAttribute('inert');
      const f = this.busyFocus; this.busyFocus = null;
      if (f && this.visible && f.isConnected) { try { f.focus({ preventScroll: true }); } catch { /* */ } }
      return;
    }
    this.busyText = text; this.busyCancel = onCancel ?? null;
    b.querySelector('.mb-t')!.textContent = text;
    b.querySelector('.mb-x')!.classList.toggle('hidden', !onCancel);
    if (hidden) {
      this.busyFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      b.classList.remove('hidden'); this.el.setAttribute('inert', '');
      this.busyAt = performance.now(); this.tickBusy();
      clearInterval(this.busyT); this.busyT = window.setInterval(() => this.tickBusy(), 500);
      if (onCancel) { try { b.querySelector<HTMLElement>('.mb-x')!.focus({ preventScroll: true }); } catch { /* */ } }
    }
  }

  dispose() {
    this.disposeShowcase();
    this.el.removeEventListener('click', this.onClick); this.el.removeEventListener('input', this.onInput);
    this.el.removeEventListener('change', this.onChange); this.el.removeEventListener('keydown', this.onFieldKey);
    this.el.removeEventListener('pointerover', this.onHover); this.busyEl.removeEventListener('click', this.onBusyClick);
    document.removeEventListener('keydown', this.keyH);
    for (const u of this.unsubs) u();
    clearTimeout(this.toastT); clearInterval(this.busyT);
    this.el.remove(); this.busyEl.remove(); this.toastEl.remove();
  }

  // ------------------------------------------------------------------ shell
  private buildShell() {
    const el = this.el, ar = isAr();
    el.dir = this.busyEl.dir = this.toastEl.dir = ar ? 'rtl' : 'ltr';
    el.lang = this.busyEl.lang = this.toastEl.lang = ar ? 'ar' : 'en';
    el.innerHTML = `
      <header class="topbar">
        <button class="brand" data-act="nav:home" aria-label="${tr('الرئيسية', 'Home')}">${logoSvg('logo')}</button>
        <div class="tb-end">
          <button class="langbtn" data-act="lang:${ar ? 'en' : 'ar'}" lang="${ar ? 'en' : 'ar'}" aria-label="${ar ? 'English' : 'العربية'}" title="${ar ? 'English' : 'العربية'}">${icon('globe')}<span>${ar ? 'EN' : 'ع'}</span></button>
          <button class="chip" data-act="nav:profile" aria-label="${tr('الملف الشخصي', 'Profile')}">
            <span class="chip-lv">${emblemSvg('chip-em', false)}<b class="lvnum"></b></span>
            <span class="chip-t"><b class="pname"></b><span class="xpbar"><i></i></span></span>
          </button>
        </div>
      </header>
      <main class="stage">
        <section class="scr scr-home" data-s="home" aria-label="${tr('القائمة الرئيسية', 'Main menu')}"><div class="home" data-body="home"></div></section>
        ${SUBS.map((s) => `
        <section class="scr scr-${s}" data-s="${s}" aria-label="${tr(TITLE[s][0], TITLE[s][1])}">
          <header class="ph"><button class="back" data-act="back">${icon('back', 'ic dirn')}<span>${tr('رجوع', 'Back')}</span></button>
            <div class="ph-t"><h2>${tr(TITLE[s][0], TITLE[s][1])}</h2><small dir="ltr">${TITLE[s][2]}</small></div></header>
          <div class="pb" data-body="${s}"></div>
        </section>`).join('')}
      </main>
      <footer class="foot"><span dir="ltr" class="ver">ARENA — LAST SURVIVOR · ${new Date().getFullYear()}</span><span class="keys"><kbd>Esc</kbd> ${tr('رجوع', 'Back')}</span></footer>`;
    this.busyEl.innerHTML = `
      <div class="mb-box" role="alertdialog" aria-modal="true" aria-labelledby="mb-t">
        <div class="mb-radar" aria-hidden="true"><i></i><i></i><i></i><span class="mb-sweep"></span><b></b></div>
        <p class="mb-t" id="mb-t">${esc(this.busyText ?? '')}</p>
        <span class="mb-time num" aria-hidden="true">00:00</span>
        <button class="btn ghost mb-x${this.busyCancel ? '' : ' hidden'}" data-busy="cancel">${icon('close')}<span>${tr('إلغاء', 'Cancel')}</span></button>
      </div>`;
    this.refreshChip();
  }

  /** language switch: rebuild everything in the new language/direction, keep the screen and scroll position */
  private renderAll() {
    const pb = this.body(this.screen), top = pb?.scrollTop ?? 0;
    const act = (document.activeElement as HTMLElement | null)?.closest?.('[data-act]')?.getAttribute('data-act');
    this.disposeShowcase();
    this.buildShell();
    this.nav(this.screen, true, false);
    const nb = this.body(this.screen); if (nb) nb.scrollTop = top;
    if (act) { const b = this.el.querySelector<HTMLElement>(`[data-act="${act}"]`); try { b?.focus({ preventScroll: true }); } catch { /* */ } }
    if (this.busyText !== null) this.tickBusy();
  }

  private nav(s: Screen, instant: boolean, notify: boolean) {
    const prev = this.screen; this.screen = s;
    if (prev === 'arsenal' && s !== 'arsenal') this.disposeShowcase();
    for (const sec of this.el.querySelectorAll<HTMLElement>('.scr')) {
      const on = sec.dataset.s === s;
      sec.classList.toggle('on', on); sec.toggleAttribute('inert', !on); sec.setAttribute('aria-hidden', String(!on));
    }
    this.el.classList.toggle('in-panel', s !== 'home');
    this.el.dataset.screen = s;
    this.render(s);
    if (!instant) {
      const f = this.el.querySelector<HTMLElement>(s === 'home' ? '.play-cta' : `.scr-${s} .back`);
      try { f?.focus({ preventScroll: true }); } catch { /* */ }
    }
    if (notify) this.hooks.screenChanged(s);
  }

  private body(s: Screen) { return this.el.querySelector<HTMLElement>(`[data-body="${s}"]`)!; }

  private render(s: Screen) {
    const b = this.body(s);
    if (s === 'home') b.innerHTML = this.htmlHome();
    else if (s === 'play') b.innerHTML = this.htmlPlay();
    else if (s === 'arsenal') this.renderArsenal(b);
    else if (s === 'howto') b.innerHTML = this.htmlHowto();
    else if (s === 'settings') b.innerHTML = this.htmlSettings();
    else b.innerHTML = this.htmlProfile();
  }

  private refreshChip() {
    const li = levelInfo(profile.stats.xp);
    const n = this.el.querySelector('.pname'); if (!n) return;
    n.textContent = profile.name;
    this.el.querySelector('.lvnum')!.textContent = String(li.level);
    (this.el.querySelector('.chip .xpbar i') as HTMLElement).style.transform = `scaleX(${li.frac.toFixed(3)})`;
  }

  // ------------------------------------------------------------------ shared pieces
  private inviteHtml() {
    const c = this.invite; if (!c) return '';
    return `<div class="invite" role="region" aria-label="${tr('دعوة', 'Invite')}"><span class="pulse" aria-hidden="true"></span>
      <div class="inv-t"><b>${tr('تمت دعوتك إلى غرفة خاصة', 'You’ve been invited to a private room')}</b><small>${tr('رمز الغرفة', 'Room code')}: <bdi dir="ltr" class="code-s">${esc(c)}</bdi></small></div>
      <button class="btn cta sm" data-act="join-invite">${icon('enter', 'ic dirn')}<span>${tr('انضم الآن', 'Join now')}</span></button>
      <button class="inv-x" data-act="dismiss-invite" aria-label="${tr('إخفاء الدعوة', 'Dismiss invite')}">${icon('close')}</button></div>`;
  }

  private mapCard(cls: string) {
    const m = getMap('sarab'), size = m.half * 2;
    return `<div class="mapcard ${cls}">
      ${mapArt(m, 'mc-art')}
      <div class="mc-b"><small class="kick">${tr('الخريطة', 'THE MAP')}</small><h3>${esc(tr(m.nameAr, m.name))}</h3>
        <p>${esc(tr(m.descAr, SARAB_EN))}</p>
        <span class="mc-meta"><span>${icon('map')}${num(`${size}×${size} m`)}</span><span>${icon('users')}<span>${tr(`حتى ${num(BR.MAX_PLAYERS)} لاعباً`, `Up to ${num(BR.MAX_PLAYERS)} players`)}</span></span></span></div></div>`;
  }

  // ------------------------------------------------------------------ home
  private htmlHome() {
    return `
      <div class="home-main">
        ${this.inviteHtml()}
        <div class="hero">
          <small class="kick">${tr(`باتل رويال فردي · حتى ${BR.MAX_PLAYERS} لاعباً حقيقياً`, `SOLO BATTLE ROYALE · UP TO ${BR.MAX_PLAYERS} REAL PLAYERS`)}</small>
          <h1 class="hero-t">${tr('آخر من يبقى ينتصر', 'Last one standing wins')}</h1>
          <p class="hero-d">${tr('بلا بوتات وبلا فرق: حياة واحدة، غنائم بدرجات ندرة، ومنطقة آمنة تضيق حتى يبقى ناجٍ واحد.', 'No bots, no teams: one life, loot in rarity tiers and a safe zone that closes in until one survivor is left.')}</p>
        </div>
        <div class="cta-wrap"><button class="play-cta" data-act="play">
          <span class="pc-ic" aria-hidden="true">${icon('target')}</span>
          <span class="pc-t"><b>${tr('العب باتل رويال', 'PLAY BATTLE ROYALE')}</b><small>${tr(`مطابقة عامة · من ${num(BR.MIN_PLAYERS)} إلى ${num(BR.MAX_PLAYERS)} لاعباً`, `Public matchmaking · ${num(`${BR.MIN_PLAYERS}–${BR.MAX_PLAYERS}`)} players`)}</small></span>
          <span class="pc-go" aria-hidden="true">${icon('chev', 'ic dirn')}</span>
        </button></div>
        <div class="home-sec">
          <button class="sec-b" data-act="private">${icon('users')}<span><b>${tr('غرفة خاصة', 'Private room')}</b><small>${tr('العب مع أصدقائك برابط', 'Play with friends via a link')}</small></span></button>
          <button class="sec-b" data-act="joinform">${icon('enter', 'ic dirn')}<span><b>${tr('انضم برمز', 'Join with code')}</b><small>${tr('رمز أو رابط دعوة', 'Code or invite link')}</small></span></button>
        </div>
        <nav class="home-nav" aria-label="${tr('القائمة', 'Menu')}">
          ${NAV.map((n, i) => `<button class="hn" data-act="nav:${n.s}" style="--i:${i}">${icon(n.ic)}<span class="hn-t"><b>${tr(...n.t)}</b><small>${tr(...n.d)}</small></span>${icon('chev', 'ic hn-c dirn')}</button>`).join('')}
        </nav>
      </div>
      <aside class="home-side" aria-label="${tr('الخريطة', 'The map')}">${this.mapCard('mc-home')}</aside>`;
  }

  // ------------------------------------------------------------------ play
  private htmlPlay() {
    const inv = this.invite;
    return `
      ${this.inviteHtml()}
      <div class="play-grid">
        <article class="pcard feat pc-pub">
          <div class="pc-h"><span class="tag">${tr('عام', 'PUBLIC')}</span><h3>${tr('باتل رويال', 'Battle Royale')}</h3></div>
          <p>${tr(`ادخل المطابقة العامة مع لاعبين حقيقيين. تبدأ المباراة تلقائياً عند وجود ${BR.MIN_PLAYERS} لاعبَين على الأقل، ويقصر الانتظار كلما امتلأت الغرفة.`, `Join public matchmaking with real players. The match starts automatically once at least ${BR.MIN_PLAYERS} players are in, and the wait gets shorter as the lobby fills up.`)}</p>
          <ul class="facts">
            <li>${icon('users')}<span>${tr(`${num(`${BR.MIN_PLAYERS}–${BR.MAX_PLAYERS}`)} لاعباً`, `${num(`${BR.MIN_PLAYERS}–${BR.MAX_PLAYERS}`)} players`)}</span></li>
            <li>${icon('heart')}<span>${tr('حياة واحدة', 'One life')}</span></li>
            <li>${icon('zone')}<span>${tr('منطقة تضيق', 'Shrinking zone')}</span></li>
            <li>${icon('gem')}<span>${tr('غنائم نادرة', 'Rare loot')}</span></li>
          </ul>
          ${this.mapCard('mc-play')}
          <button class="btn cta wide big" data-act="play">${icon('target')}<span>${tr('العب باتل رويال', 'PLAY BATTLE ROYALE')}</span></button>
        </article>
        <article class="pcard pc-priv">
          <div class="pc-h"><span class="tag alt">${tr('خاص', 'PRIVATE')}</span><h3>${tr('غرفة خاصة', 'Private room')}</h3></div>
          <p>${tr('أنشئ غرفة وشارك الرابط مع أصدقائك. أنت المضيف وتبدأ المباراة عندما يكتمل العدد.', 'Create a room and share the link with your friends. You’re the host and start the match when everyone’s in.')}</p>
          <ol class="steps">
            <li><span class="st-n">${num(1)}</span>${icon('users')}<span>${tr('أنشئ غرفة واحصل على رمز', 'Create a room and get a code')}</span></li>
            <li><span class="st-n">${num(2)}</span>${icon('share')}<span>${tr('أرسل الرابط لأصدقائك', 'Send the link to your friends')}</span></li>
            <li><span class="st-n">${num(3)}</span>${icon('crown')}<span>${tr(`ابدأ عند وجود ${num(BR.MIN_PLAYERS)} لاعبَين أو أكثر`, `Start once ${num(BR.MIN_PLAYERS)} or more are in`)}</span></li>
          </ol>
          <div class="priv-body">${this.htmlPrivate()}</div>
        </article>
        <article class="pcard pc-join">
          <div class="pc-h"><span class="tag alt">${tr('رمز', 'CODE')}</span><h3>${tr('انضم إلى غرفة', 'Join a room')}</h3></div>
          <p>${tr('الصق رابط الدعوة أو اكتب رمز الغرفة الذي أرسله لك صديقك.', 'Paste the invite link or type the room code your friend sent you.')}</p>
          <label class="lbl" for="join-in">${tr('الرمز أو الرابط', 'Code or link')}</label>
          <input id="join-in" class="codein" dir="ltr" maxlength="300" placeholder="abc123" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go" value="${esc(inv ?? '')}"/>
          <button class="btn wide" data-act="join">${icon('enter', 'ic dirn')}<span>${tr('انضمام', 'Join')}</span></button>
          <p class="note">${icon('lock')}<span>${tr('لا يمكن الانضمام إلى مباراة بعد بدئها.', 'You can’t join a match after it has started.')}</span></p>
        </article>
      </div>`;
  }

  private htmlPrivate() {
    const room = this.privRoom;
    if (!room) return `<button class="btn wide" data-act="create-room">${icon('users')}<span>${tr('إنشاء غرفة', 'Create room')}</span></button>`;
    const canShare = typeof navigator.share === 'function';
    return `<div class="roombox">
      <span class="lbl">${tr('رمز الغرفة', 'Room code')}</span>
      <button class="code" data-act="copy-code" dir="ltr" title="${tr('نسخ الرمز', 'Copy code')}" aria-label="${tr('نسخ رمز الغرفة', 'Copy room code')} ${esc(room)}">${esc(room)}</button>
      <label class="lbl" for="room-link">${tr('رابط الدعوة', 'Invite link')}</label>
      <div class="linkrow"><input id="room-link" class="link" readonly dir="ltr" value="${esc(inviteUrl(room))}"/><button class="btn sm" data-act="copy">${icon('copy')}<span>${tr('نسخ', 'Copy')}</span></button></div>
      ${canShare ? `<button class="btn wide" data-act="share">${icon('share')}<span>${tr('مشاركة الرابط', 'Share link')}</span></button>` : ''}
      <div class="row2"><button class="btn ghost" data-act="create-room">${tr('رمز جديد', 'New code')}</button><button class="btn cta" data-act="enter-room">${icon('enter', 'ic dirn')}<span>${tr('ادخل الغرفة', 'Enter room')}</span></button></div>
    </div>`;
  }

  // ------------------------------------------------------------------ arsenal
  private renderArsenal(b: HTMLElement) {
    this.disposeShowcase();
    b.innerHTML = `
      <div class="ars">
        <div class="ars-view"><canvas class="ars-cv" aria-label="${tr('معاينة السلاح ثلاثية الأبعاد', '3D weapon preview')}"></canvas>
          <div class="ars-cap"></div><span class="ars-hint">${icon('hand')}<span>${tr('اسحب للتدوير', 'Drag to rotate')}</span></span></div>
        <div class="ars-side"></div>
      </div>
      <section class="blk">
        <h3 class="blk-h">${icon('gem')}<span>${tr('درجات الندرة', 'Rarity tiers')}</span><small dir="ltr">RARITY</small></h3>
        <p class="blk-p">${tr('لون الغنيمة على الأرض يكشف ندرتها. كلما كان السلاح أندر زاد ضرره. اختر درجة لترى أثرها على الضرر.', 'The colour of loot on the ground shows its rarity, and rarer weapons deal more damage. Pick a tier to see its effect on damage.')}</p>
        <div class="rars" role="radiogroup" aria-label="${tr('درجات الندرة', 'Rarity tiers')}"></div>
      </section>
      <section class="blk">
        <h3 class="blk-h">${icon('shield')}<span>${tr('العتاد', 'Gear')}</span><small dir="ltr">ARMOR · HEALS</small></h3>
        <div class="gear">
          ${ARMOR.slice(1).map((a) => `<div class="gi" style="--rc:${RARITY[a.rarity].color}">${icon('shield')}<span><b>${tr(a.ar, a.en)}</b><small>${tr(`يمتص حتى ${num(a.cap)} ضرر`, `Absorbs up to ${num(a.cap)} damage`)}</small></span></div>`).join('')}
          ${HEALS.map((h) => `<div class="gi" style="--rc:${RARITY[h.rarity].color}">${icon(h.ap ? 'shield' : 'medkit')}<span><b>${tr(h.ar, h.en)}</b><small>${h.ap ? tr(`+${num(h.ap)} درع`, `+${num(h.ap)} armour`) : h.cap >= 100 && h.hp >= 100 ? tr('صحة كاملة', 'Full health') : tr(`+${num(h.hp)} صحة حتى ${num(h.cap)}`, `+${num(h.hp)} health up to ${num(h.cap)}`)} · ${tr(`${num((h.ms / 1000).toFixed(1))} ث`, `${num((h.ms / 1000).toFixed(1))} s`)}</small></span></div>`).join('')}
        </div>
        <p class="blk-p">${tr('الدرع يمتص الضرر قبل الصحة، والعلاج يستغرق ثوانيَ تكون فيها مكشوفاً.', 'Armour soaks up damage before health, and healing takes a few seconds in which you are exposed.')}</p>
      </section>`;
    // no WebGL context while the menu is hidden (e.g. a language change in-game); show() re-renders the screen
    if (this.visible) try {
      this.showcase = new WeaponShowcase(b.querySelector('.ars-cv')!, profile.settings.quality, this.reduced);
      this.showcase.show(this.wsel); this.showcase.setAccent(RARITY[this.rsel].hex);
    } catch (e) { console.warn('weapon showcase unavailable', e); this.showcase = null; b.querySelector('.ars-view')?.classList.add('nogl'); }
    this.updateArsenal();
  }

  private updateArsenal() {
    const b = this.body('arsenal'), w = WEAPONS[this.wsel], r = RARITY[this.rsel], info = W_INFO[w.id] ?? W_INFO.ar;
    const ammo = AMMO[w.ammo];
    const cap = b.querySelector<HTMLElement>('.ars-cap');
    if (cap) cap.innerHTML = `<small>${tr(...info.cls)}</small><b dir="ltr">${esc(w.name)}</b><span class="rtag" style="--rc:${r.color}">${tr(r.ar, r.en)}</span>`;
    const view = b.querySelector<HTMLElement>('.ars-view'); view?.style.setProperty('--rc', r.color);
    const side = b.querySelector<HTMLElement>('.ars-side');
    if (side) side.innerHTML = `
      <div class="wlist" role="radiogroup" aria-label="${tr('الأسلحة', 'Weapons')}">${WEAPONS.map((x, i) => `<button class="wbtn${i === this.wsel ? ' sel' : ''}" role="radio" aria-checked="${i === this.wsel}" data-act="weapon:${i}">${weaponIcon(x.id)}<span><b dir="ltr">${esc(x.name)}</b><small>${tr(...(W_INFO[x.id] ?? W_INFO.ar).cls)}</small></span></button>`).join('')}</div>
      <p class="wdesc">${tr(...info.desc)}</p>
      <div class="stats">${weaponStats(w, r.mul).map((s, i) => `<div class="st"><span>${s.k}</span><span class="sbar"><i style="transform:scaleX(${s.v.toFixed(3)})${i === 0 ? `;background:${r.color}` : ''}"></i></span><bdi class="num">${s.txt}</bdi></div>`).join('')}</div>
      <div class="wchips">
        <span style="--ac:${ammo.color}"><i class="dot" aria-hidden="true"></i>${tr(ammo.ar, ammo.en)}</span>
        <span>${icon('reload')}<span>${tr(`تعبئة ${num((w.reloadMs / 1000).toFixed(1))} ث`, `Reload ${num((w.reloadMs / 1000).toFixed(1))} s`)}</span></span>
        <span>${icon('target')}<span>${tr(`الرأس ${num('×' + w.headMul)}`, `Headshot ${num('×' + w.headMul)}`)}</span></span>
      </div>`;
    const rars = b.querySelector<HTMLElement>('.rars');
    if (rars) rars.innerHTML = RARITY.map((x, i) => `<button class="rbtn${i === this.rsel ? ' sel' : ''}" role="radio" aria-checked="${i === this.rsel}" data-act="rarity:${i}" style="--rc:${x.color}"><i class="gem" aria-hidden="true"></i><b>${tr(x.ar, x.en)}</b><small>${x.mul > 1 ? tr(`ضرر ${num('+' + Math.round((x.mul - 1) * 100) + '%')}`, `${num('+' + Math.round((x.mul - 1) * 100) + '%')} damage`) : tr('الضرر الأساسي', 'Base damage')}</small></button>`).join('');
  }

  private disposeShowcase() { this.showcase?.dispose(); this.showcase = null; }

  // ------------------------------------------------------------------ how to play
  private htmlHowto() {
    const flow: [string, string, string, string, string][] = [
      ['users', 'الانتظار', 'Lobby', `من ${BR.MIN_PLAYERS} إلى ${BR.MAX_PLAYERS} لاعباً. العامة تبدأ تلقائياً، والخاصة يبدؤها المضيف.`, `${BR.MIN_PLAYERS}–${BR.MAX_PLAYERS} players. Public matches start on their own; in a private room the host starts.`],
      ['pin', 'الانطلاق', 'Drop in', 'يبدأ كل لاعب من نقطة مختلفة في البلدة.', 'Everyone starts at a different spot in town.'],
      ['gem', 'اجمع واصمد', 'Loot & survive', 'اجمع الأسلحة والدروع والعلاج وابقَ داخل المنطقة.', 'Grab weapons, armour and heals, and stay inside the zone.'],
      ['crown', 'كن الأخير', 'Be the last', 'آخر لاعب على قيد الحياة يفوز بالمباراة.', 'The last player alive wins the match.'],
    ];
    const rarityDots = `<span class="rdots">${RARITY.map((r) => `<i style="--rc:${r.color}" title="${tr(r.ar, r.en)}"></i>`).join('')}</span>`;
    const rules: [string, string, string, string, string, string?][] = [
      ['heart', 'حياة واحدة', 'One life', 'لا يوجد إحياء. إذا أُقصيت تنتهي مباراتك.', 'There is no respawn. Once you’re eliminated, your match is over.'],
      ['crown', 'آخر من يبقى ينتصر', 'Last one standing wins', `حتى ${BR.MAX_PLAYERS} لاعباً حقيقياً، بلا فرق وبلا بوتات: الكل ضد الكل.`, `Up to ${BR.MAX_PLAYERS} real players, no teams and no bots: everyone for themselves.`],
      ['zone', 'المنطقة الآمنة تضيق', 'The safe zone shrinks', `تضيق على ${ZONE_PHASES.length} مراحل. خارجها تخسر صحتك باستمرار، من ${ZONE_PHASES[0][3]} إلى ${ZONE_FINAL_DPS} نقطة في الثانية.`, `It closes in ${ZONE_PHASES.length} phases. Outside it you keep losing health, from ${ZONE_PHASES[0][3]} up to ${ZONE_FINAL_DPS} points per second.`],
      ['gem', 'ألوان الندرة', 'Rarity colours', 'لون الغنيمة يدل على ندرتها، من العادي إلى الأسطوري. السلاح الأندر أقوى.', 'Loot colour shows its rarity, from Common to Legendary. Rarer weapons hit harder.', rarityDots],
      ['shield', 'الدرع يحميك', 'Armour protects you', 'الدرع يمتص الضرر قبل الصحة، وصفائح الدرع تعيد ملأه.', 'Armour soaks up damage before your health does; armour plates refill it.'],
      ['clock', 'العلاج يستغرق وقتاً', 'Healing takes time', 'الضمادة والإسعاف والصفيحة تحتاج ثوانيَ. احتمِ قبل أن تعالج نفسك.', 'Bandages, med kits and plates take seconds to use. Get to cover first.'],
      ['lock', 'لا انضمام بعد البدء', 'No joining mid-match', 'عند انطلاق المباراة تُغلق الغرفة. انضم أثناء الانتظار.', 'Once the match starts the room is locked. Join while it’s in the lobby.'],
      ['wifi', 'انقطاع الاتصال', 'Lost connection', `لديك ${Math.round(BR.RECONNECT_MS / 1000)} ثانية لتعود إلى المباراة، وإلا تُقصى.`, `You have ${Math.round(BR.RECONNECT_MS / 1000)} seconds to reconnect, or you’re eliminated.`],
    ];
    const k = (s: string) => `<kbd>${s}</kbd>`, kw = (s: string) => `<kbd class="kw">${s}</kbd>`;
    const keys: [string, string, string][] = [
      [k('W') + k('A') + k('S') + k('D'), 'الحركة', 'Move'],
      [kw(tr('الفأرة', 'Mouse')), 'النظر والتصويب', 'Look & aim'],
      [kw(tr('زر أيسر', 'Left click')), 'إطلاق', 'Fire'],
      [kw(tr('زر أيمن', 'Right click')), 'التصويب بالمنظار', 'Aim down sights'],
      [k('Shift'), 'ركض', 'Sprint'],
      [k('Space'), 'قفز', 'Jump'],
      [k('C'), 'انحناء / انزلاق أثناء الركض', 'Crouch / slide while sprinting'],
      [k('R'), 'إعادة التعبئة', 'Reload'],
      [k('1') + k('2') + k('Q'), 'تبديل السلاح', 'Switch weapon'],
      [k('E'), 'التقاط', 'Pick up'],
      [k('H'), 'علاج', 'Heal'],
      [k('4') + k('5') + k('6'), 'ضمادة · إسعاف · صفيحة', 'Bandage · med kit · plate'],
      [k('Tab'), 'الحقيبة', 'Bag'],
      [k('M'), 'الخريطة', 'Map'],
      [k('Esc'), 'إيقاف مؤقت', 'Pause'],
    ];
    const touchBtns: [string, string, string][] = [
      ['target', 'إطلاق', 'Fire'], ['search', 'تصويب', 'Aim'], ['jump', 'قفز', 'Jump'], ['crouch', 'انحناء', 'Crouch'], ['reload', 'تعبئة', 'Reload'],
      ['hand', 'التقاط', 'Pick up'], ['medkit', 'علاج', 'Heal'], ['bag', 'الحقيبة', 'Bag'], ['map', 'الخريطة', 'Map'],
    ];
    const kb = `<div class="ctrl">
      <h4>${icon('keyboard')}<span>${tr('لوحة المفاتيح والفأرة', 'Keyboard & mouse')}</span></h4>
      <ul class="keys">${keys.map(([kk, a, e]) => `<li><span class="kk" dir="ltr">${kk}</span><span>${tr(a, e)}</span></li>`).join('')}</ul></div>`;
    const touch = `<div class="ctrl">
      <h4>${icon('touch')}<span>${tr('شاشات اللمس', 'Touch screens')}</span></h4>
      <div class="tdia" dir="ltr" aria-hidden="true">
        <svg viewBox="0 0 240 112"><rect x="1" y="1" width="238" height="110" rx="14" class="ph-frame"/>
          <path d="M120 10 V102" class="ph-split"/>
          <circle cx="50" cy="70" r="24" class="stk"/><circle cx="58" cy="64" r="10" class="knob"/>
          <path d="M138 44 q20 -14 40 0 M171 38 l7 6 -9 2" class="drag"/>
          <circle cx="214" cy="80" r="11" class="tb fire"/><circle cx="192" cy="94" r="6" class="tb"/><circle cx="188" cy="74" r="6" class="tb"/><circle cx="208" cy="58" r="6" class="tb"/><circle cx="226" cy="56" r="5" class="tb"/><circle cx="170" cy="92" r="5" class="tb"/>
          <circle cx="152" cy="20" r="5" class="tb"/><circle cx="168" cy="20" r="5" class="tb"/><circle cx="222" cy="20" r="5" class="tb"/></svg>
        <span class="tl l">${tr('العصا اليسرى: الحركة', 'Left stick: move')}</span><span class="tl r">${tr('اسحب يميناً: النظر', 'Drag right side: look')}</span>
      </div>
      <ul class="tbtns">${touchBtns.map(([ic, a, e]) => `<li>${icon(ic)}<span>${tr(a, e)}</span></li>`).join('')}</ul></div>`;
    return `<div class="howto">
      <ol class="flow">${flow.map(([ic, a, e, da, de], i) => `<li style="--i:${i}"><span class="fl-n">${num(i + 1)}</span>${icon(ic)}<span class="fl-t"><b>${tr(a, e)}</b><small>${tr(da, de)}</small></span></li>`).join('')}</ol>
      <h3 class="blk-h">${icon('book')}<span>${tr('القواعد', 'Rules')}</span><small dir="ltr">RULES</small></h3>
      <div class="rules">${rules.map(([ic, a, e, da, de, extra], i) => `<div class="rule" style="--i:${i}">${icon(ic)}<div><b>${tr(a, e)}</b><p>${tr(da, de)}</p>${extra ?? ''}</div></div>`).join('')}</div>
      <h3 class="blk-h">${icon('gear')}<span>${tr('التحكم', 'Controls')}</span><small dir="ltr">CONTROLS</small></h3>
      <div class="ctrls">${coarse() ? touch + kb : kb + touch}</div>
    </div>`;
  }

  // ------------------------------------------------------------------ settings
  private seg<T extends string | number>(act: string, opts: [T, string][], sel: T) {
    return `<div class="seg" role="radiogroup">${opts.map(([v, l]) => `<button role="radio" aria-checked="${v === sel}" class="${v === sel ? 'sel' : ''}" data-act="${act}:${v}">${l}</button>`).join('')}</div>`;
  }
  private slider(key: NumKey, label: string, min: number, max: number, step: number) {
    const v = profile.settings[key];
    return `<div class="field"><div class="fl"><label for="set-${key}">${label}</label><output data-out="${key}">${num(fmtSet(key, v))}</output></div>
      <input id="set-${key}" type="range" min="${min}" max="${max}" step="${step}" value="${v}" data-in="set:${key}" style="--p:${(((v - min) / (max - min)) * 100).toFixed(1)}%"/></div>`;
  }
  private toggle(key: BoolKey, label: string, hint = '') {
    const v = profile.settings[key];
    return `<div class="field frow"><span class="fr-t"><span>${label}</span>${hint ? `<small>${hint}</small>` : ''}</span><button class="sw${v ? ' on' : ''}" role="switch" aria-checked="${v}" data-act="toggle:${key}" aria-label="${esc(label)}"><i></i></button></div>`;
  }
  private htmlSettings() {
    const s = profile.settings;
    return `<div class="sets">
      <div class="sgrp"><h3>${icon('gear')}<span>${tr('الرسوميات', 'Graphics')}</span></h3>
        <div class="field"><div class="fl"><span>${tr('جودة الرسوميات', 'Graphics quality')}</span></div>${this.seg('q', QUALS.map(([v, a, e]) => [v, tr(a, e)] as [Settings['quality'], string]), s.quality)}</div>
        <div class="field"><div class="fl"><span>${tr('حد معدل الإطارات', 'Frame rate cap')}</span><small>FPS</small></div>${this.seg('fps', FPS_CAPS.map((f) => [f, f ? String(f) : tr('أقصى', 'Max')] as [number, string]), s.fpsCap)}</div>
        ${this.toggle('dynRes', tr('دقة ديناميكية', 'Dynamic resolution'), tr('تخفض الدقة تلقائياً للحفاظ على سلاسة اللعب', 'Lowers resolution automatically to keep the game smooth'))}
        ${this.toggle('showFps', tr('إظهار عدّاد الإطارات', 'Show FPS counter'))}
        ${this.slider('fov', tr('مجال الرؤية (FOV)', 'Field of view (FOV)'), 65, 100, 1)}
      </div>
      <div class="sgrp"><h3>${icon('mouse')}<span>${tr('التحكم', 'Controls')}</span></h3>
        ${this.slider('sens', tr('حساسية الفأرة', 'Mouse sensitivity'), 0.2, 3, 0.05)}
        ${this.slider('touchSens', tr('حساسية اللمس', 'Touch sensitivity'), 0.2, 3, 0.05)}
        ${this.slider('adsSens', tr('حساسية التصويب بالمنظار', 'Aim (ADS) sensitivity'), 0.3, 1.5, 0.05)}
        ${this.toggle('invertY', tr('عكس المحور العمودي', 'Invert Y axis'))}
      </div>
      <div class="sgrp"><h3>${icon('volume')}<span>${tr('الصوت', 'Audio')}</span></h3>
        ${this.slider('volume', tr('المؤثرات الصوتية', 'Sound effects'), 0, 1, 0.01)}
        ${this.slider('music', tr('الموسيقى', 'Music'), 0, 1, 0.01)}
      </div>
      <div class="sgrp"><h3>${icon('globe')}<span>${tr('اللغة والمزيد', 'Language & more')}</span></h3>
        <div class="field"><div class="fl"><span>${tr('اللغة', 'Language')}</span><small>LANGUAGE</small></div>
          <div class="seg" role="radiogroup">${(['ar', 'en'] as Lang[]).map((l) => `<button role="radio" lang="${l}" aria-checked="${s.lang === l}" class="${s.lang === l ? 'sel' : ''}" data-act="lang:${l}">${l === 'ar' ? 'العربية' : 'English'}</button>`).join('')}</div></div>
        <div class="row2"><button class="btn ghost" data-act="replay-intro">${icon('reload')}<span>${tr('إعادة عرض المقدمة', 'Replay intro')}</span></button><button class="btn ghost" data-act="reset-settings">${tr('استعادة الافتراضي', 'Reset to defaults')}</button></div>
      </div></div>`;
  }

  // ------------------------------------------------------------------ profile
  private htmlProfile() {
    const st = profile.stats, li = levelInfo(st.xp), has = st.matches > 0;
    const tiles: [string, string, string, string?][] = [
      [tr('المباريات', 'Matches'), num(st.matches), ''],
      [tr('الانتصارات', 'Wins'), num(st.wins), '', 'g'],
      [tr('نسبة الفوز', 'Win rate'), has ? num(Math.round(profile.winRate * 100) + '%') : '—', ''],
      [tr('ضمن أفضل 3', 'Top 3'), num(st.top3), '', 'a'],
      [tr('الإقصاءات', 'Kills'), num(st.kills), ''],
      [tr('متوسط الإقصاءات', 'Avg kills'), has ? num(profile.avgKills.toFixed(1)) : '—', ''],
      [tr('الضرر الكلي', 'Total damage'), num(st.damage.toLocaleString('en-US')), ''],
      [tr('أفضل مركز', 'Best placement'), st.bestPlace ? num('#' + st.bestPlace) : '—', '', st.bestPlace === 1 ? 'a' : ''],
      [tr('أكثر إقصاءات في مباراة', 'Most kills in a match'), num(st.mostKills), ''],
      [tr('وقت البقاء الكلي', 'Time survived'), has ? fmtDur(st.survivedMs) : '—', ''],
    ];
    return `<div class="prof">
      <div class="prof-card">
        <div class="lvbadge">${emblemSvg('lv-em', false)}<b>${num(li.level)}</b><small>${tr('المستوى', 'Level')}</small></div>
        <div class="prof-id">
          <label class="lbl" for="pname-in">${tr('اسم اللاعب', 'Player name')}</label>
          <div class="namerow"><input id="pname-in" class="namein" maxlength="16" value="${esc(profile.name)}" autocomplete="off" spellcheck="false" enterkeyhint="done"/><button class="btn sm" data-act="save-name">${tr('حفظ', 'Save')}</button></div>
          <div class="xpline"><span class="xpbar big"><i style="transform:scaleX(${li.frac.toFixed(3)})"></i></span>
            <small>${tr(`${num(li.into.toLocaleString('en-US'))} / ${num(li.need.toLocaleString('en-US'))} XP للمستوى ${num(li.level + 1)}`, `${num(li.into.toLocaleString('en-US'))} / ${num(li.need.toLocaleString('en-US'))} XP to level ${num(li.level + 1)}`)} · ${tr(`المجموع ${num(st.xp.toLocaleString('en-US'))} XP`, `${num(st.xp.toLocaleString('en-US'))} XP total`)}</small></div>
        </div>
      </div>
      <div class="tiles">${tiles.map(([k, v, cls, c], i) => `<div class="tile${c ? ' ' + c : ''}" style="--i:${i}"><small>${k}</small><b class="${cls}">${v}</b></div>`).join('')}</div>
      ${has ? '' : `<p class="note">${icon('target')}<span>${tr('العب مباراتك الأولى لتبدأ إحصائياتك بالظهور.', 'Play your first match to start building your stats.')}</span></p>`}
    </div>`;
  }

  // ------------------------------------------------------------------ events
  private keyH = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    if (!this.busyEl.classList.contains('hidden')) { if (this.busyCancel) { e.preventDefault(); this.cancelBusy(); } return; }
    if (!this.visible || this.screen === 'home') return;
    e.preventDefault(); music.back(); this.go('home');
  };

  private onBusyClick = (e: MouseEvent) => {
    if ((e.target as Element).closest('[data-busy="cancel"]')) this.cancelBusy();
  };
  private cancelBusy() {
    const f = this.busyCancel; if (!f) return;
    music.back(); this.setBusy(null); f();
  }
  private tickBusy() {
    const s = Math.floor((performance.now() - this.busyAt) / 1000);
    const t = this.busyEl.querySelector('.mb-time'); if (t) t.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  private onHover = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    const b = (e.target as Element).closest('button:not([disabled])');
    if (b && b !== this.lastHover) music.hover();
    this.lastHover = b;
  };

  private setSettings(p: Partial<Settings>) {
    const prev = { ...profile.settings }; profile.setSettings(p); this.hooks.settingsChanged(prev, { ...profile.settings });
  }
  private setLanguage(l: Lang) {
    if (l !== 'ar' && l !== 'en') return;
    const prev = { ...profile.settings };
    if (prev.lang !== l) profile.setSettings({ lang: l });
    setLang(l); // re-renders the menu through onLang when the language actually changes
    if (prev.lang !== l) this.hooks.settingsChanged(prev, { ...profile.settings });
  }

  private onInput = (e: Event) => {
    const t = e.target as HTMLInputElement, k = t.dataset.in; if (!k?.startsWith('set:')) return;
    const mn = Number(t.min), mx = Number(t.max), v = Number(t.value), key = k.slice(4) as NumKey;
    t.style.setProperty('--p', (((v - mn) / (mx - mn)) * 100).toFixed(1) + '%');
    this.setSettings({ [key]: v } as Partial<Settings>);
    const out = this.el.querySelector(`[data-out="${key}"]`); if (out) out.innerHTML = num(fmtSet(key, v));
  };
  private onChange = (e: Event) => {
    const t = e.target as HTMLInputElement;
    if (t.classList.contains('namein')) this.saveName(t, true);
    else if (t.dataset.in === 'set:volume') music.click();
  };
  private onFieldKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    const t = e.target as HTMLElement;
    if (t.classList.contains('codein')) { e.preventDefault(); this.join(); }
    else if (t.classList.contains('namein')) { e.preventDefault(); (t as HTMLInputElement).blur(); }
  };
  private saveName(inp: HTMLInputElement, quiet = false) {
    const v = inp.value.trim();
    if (!v) { inp.value = profile.name; this.toast(tr('الاسم لا يمكن أن يكون فارغاً', 'Your name can’t be empty'), 'err'); return; }
    if (v === profile.name && quiet) return;
    profile.setName(v); inp.value = profile.name; this.toast(tr('تم حفظ الاسم ✓', 'Name saved ✓'), 'ok');
  }

  /** highlight a card on the current screen (and scroll it into view inside the panel) */
  private spot(sel: string, focusSel?: string) {
    const card = this.body(this.screen).querySelector<HTMLElement>(sel); if (!card) return;
    card.classList.remove('flash'); void card.offsetWidth; card.classList.add('flash');
    const pb = card.closest<HTMLElement>('.pb');
    if (pb) requestAnimationFrame(() => {
      const r = card.getBoundingClientRect(), pr = pb.getBoundingClientRect();
      if (r.top < pr.top || r.bottom > pr.bottom) pb.scrollTo({ top: pb.scrollTop + r.top - pr.top - 8, behavior: this.reduced ? 'auto' : 'smooth' });
    });
    if (focusSel && !coarse()) { try { card.querySelector<HTMLElement>(focusSel)?.focus({ preventScroll: true }); } catch { /* */ } }
  }

  private join() {
    const inp = this.el.querySelector<HTMLInputElement>('.codein'); if (!inp) return;
    const code = parseRoomInput(inp.value);
    if (!code) {
      music.back(); inp.classList.remove('shake'); void inp.offsetWidth; inp.classList.add('shake');
      this.toast(tr('اكتب رمز الغرفة أو الصق رابط الدعوة أولاً', 'Type a room code or paste an invite link first'), 'err'); inp.focus(); return;
    }
    inp.value = code; music.confirm(); this.hooks.joinRoom(code);
  }

  private async copy(text: string, okMsg: string) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch { /* fallback below */ }
    if (!ok) {
      const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none'; document.body.appendChild(ta);
      try { ta.select(); ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
    }
    if (ok) { music.confirm(); this.toast(okMsg, 'ok'); }
    else {
      const inp = this.el.querySelector<HTMLInputElement>('.link'); try { inp?.focus(); inp?.select(); } catch { /* */ }
      this.toast(tr('تعذّر النسخ تلقائياً — انسخ الرابط الظاهر يدوياً', 'Couldn’t copy automatically — copy the link manually'), 'err');
    }
  }
  private async share() {
    const room = this.privRoom, url = inviteUrl(room);
    if (typeof navigator.share !== 'function') { void this.copy(url, tr('تم نسخ رابط الدعوة ✓', 'Invite link copied ✓')); return; }
    try {
      await navigator.share({ title: 'ARENA — LAST SURVIVOR', text: tr(`انضم إلى غرفتي الخاصة في ARENA — LAST SURVIVOR · الرمز ${room}`, `Join my private ARENA — LAST SURVIVOR room · code ${room}`), url });
    } catch (e) { if ((e as { name?: string })?.name !== 'AbortError') void this.copy(url, tr('تم نسخ رابط الدعوة ✓', 'Invite link copied ✓')); }
  }

  private selectIn(btn: HTMLElement) {
    for (const x of btn.parentElement?.querySelectorAll<HTMLElement>('[role="radio"]') ?? []) { const on = x === btn; x.classList.toggle('sel', on); x.setAttribute('aria-checked', String(on)); }
  }

  private onClick = (e: MouseEvent) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-act]'); if (!b || !this.el.contains(b)) return;
    const act = b.dataset.act!, i = act.indexOf(':'), a = i < 0 ? act : act.slice(0, i), arg = i < 0 ? '' : act.slice(i + 1);
    switch (a) {
      case 'nav': music.click(); this.go(arg as Screen); break;
      case 'back': music.back(); this.go('home'); break;
      case 'play': music.confirm(); this.hooks.play(); break;
      case 'private': music.click(); if (!this.privRoom) this.privRoom = randomRoomId(); this.go('play'); this.spot('.pc-priv', '.code'); break;
      case 'joinform': music.click(); this.go('play'); this.spot('.pc-join', '.codein'); break;
      case 'create-room': {
        music.click(); this.privRoom = randomRoomId();
        const pb = this.el.querySelector<HTMLElement>('.priv-body'); if (pb) pb.innerHTML = this.htmlPrivate();
        this.el.querySelector<HTMLElement>('.roombox')?.classList.add('flash');
        try { this.el.querySelector<HTMLElement>('.roombox .code')?.focus({ preventScroll: true }); } catch { /* */ }
        break;
      }
      case 'enter-room': if (this.privRoom) { music.confirm(); this.hooks.createRoom(this.privRoom); } break;
      case 'copy': void this.copy(inviteUrl(this.privRoom), tr('تم نسخ رابط الدعوة ✓', 'Invite link copied ✓')); break;
      case 'copy-code': void this.copy(this.privRoom, tr('تم نسخ رمز الغرفة ✓', 'Room code copied ✓')); break;
      case 'share': void this.share(); break;
      case 'join': this.join(); break;
      case 'join-invite': if (this.invite) { music.confirm(); this.hooks.joinRoom(this.invite); } break;
      case 'dismiss-invite': music.back(); this.invite = null; for (const n of this.el.querySelectorAll('.invite')) n.remove(); break;
      case 'weapon': {
        const w = Number(arg); if (w === this.wsel || !WEAPONS[w]) break;
        music.click(); this.wsel = w; this.showcase?.show(w); this.updateArsenal(); break;
      }
      case 'rarity': {
        const r = Number(arg); if (r === this.rsel || !RARITY[r]) break;
        music.tickUi(); this.rsel = r; this.showcase?.setAccent(RARITY[r].hex); this.updateArsenal(); break;
      }
      case 'q': music.click(); this.selectIn(b); this.setSettings({ quality: arg as Settings['quality'] }); break;
      case 'fps': music.click(); this.selectIn(b); this.setSettings({ fpsCap: Number(arg) }); break;
      case 'toggle': {
        music.click(); const k = arg as BoolKey; this.setSettings({ [k]: !profile.settings[k] } as Partial<Settings>);
        b.classList.toggle('on', profile.settings[k]); b.setAttribute('aria-checked', String(profile.settings[k])); break;
      }
      case 'lang': music.click(); this.setLanguage(arg as Lang); break;
      case 'reset-settings': {
        music.back(); const l = profile.settings.lang;
        this.setSettings({ ...DEFAULT_SETTINGS, lang: l });
        const pb = this.body('settings'), top = pb.scrollTop; pb.innerHTML = this.htmlSettings(); pb.scrollTop = top;
        this.toast(tr('تمت استعادة الإعدادات الافتراضية', 'Settings reset to defaults'), 'ok'); break;
      }
      case 'replay-intro': music.click(); this.hooks.replayIntro(); break;
      case 'save-name': music.click(); this.saveName(this.el.querySelector<HTMLInputElement>('.namein')!); break;
    }
  };
}
