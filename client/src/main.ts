// App shell & flow controller: splash -> cinematic intro -> main menu -> match (App) -> back to menu.
import './ui.css';
import { App } from './app';
import { sfx } from './audio';
import { music } from './music';
import { profile } from './profile';
import { Menu, sanitizeRoom, type Screen } from './ui/menu';
import { MenuBackground } from './ui/menubg';
import { playIntro, type IntroHandle } from './ui/intro';
import { logoSvg, mapArt } from './ui/art';
import { MAPS, MAP_IDS } from '../../shared/maps';
import type { AppOptions, GameHandle, Settings } from './game-api';

declare global { interface Window { __app: GameHandle | null; __ui: unknown } }

const OFFLINE = !!(import.meta as unknown as { env?: Record<string, unknown> }).env?.VITE_OFFLINE;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const weak = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (navigator.hardwareConcurrency || 8) <= 4;
const params = new URLSearchParams(location.search);
const urlRoom = sanitizeRoom(params.get('room') || '');
const urlMap = params.get('map') || '';
const invite = !OFFLINE && urlRoom && urlRoom !== 'main' ? { room: urlRoom, map: MAP_IDS.includes(urlMap) ? urlMap : profile.prefs.map } : null;
const noIntro = params.get('intro') === '0';

const ui = document.getElementById('ui') as HTMLElement;
const bgHost = ui.querySelector('.bg') as HTMLElement;
const splash = document.getElementById('splash') as HTMLElement;
const gameCanvas = document.getElementById('c') as HTMLCanvasElement;

const menuQuality = () => { const q = profile.settings.quality; return q === 'auto' ? (weak ? 'low' : 'medium') : q; };

let bg: MenuBackground | null = null;
let app: (App & GameHandle) | null = null;
let intro: IntroHandle | null = null;
let introCleanup: (() => void) | null = null;

// ---------- audio ----------
let audioReady = false;
function unlockAudio() {
  sfx.volume = profile.settings.volume;
  sfx.unlock();
  music.attach(sfx.ctx);
  music.setVolumes(profile.settings.music, profile.settings.volume);
  audioReady = !!sfx.ctx;
}

// ---------- background ----------
function startBg() {
  if (bg) return;
  try { bg = new MenuBackground(bgHost, menuQuality(), reduced, profile.prefs.weapon); bg.dim = menu.screen !== 'home'; }
  catch (e) { console.warn('menu background unavailable', e); bg = null; }
}
function stopBg() { bg?.dispose(); bg = null; }

// ---------- menu ----------
const menu = new Menu(ui, {
  startBots: () => startMatch({ mode: 'bots', map: profile.prefs.map, bots: profile.prefs.bots, difficulty: profile.prefs.difficulty, duration: profile.prefs.duration }),
  startOnline: (room, map) => startMatch({ mode: 'online', room, map }),
  weaponChanged: (w) => bg?.setWeapon(w),
  settingsChanged: (prev: Settings, next: Settings) => {
    music.setVolumes(next.music, next.volume); sfx.volume = next.volume;
    app?.applySettings(next);
    if (prev.quality !== next.quality && bg) { stopBg(); startBg(); }
  },
  replayIntro: () => runIntro(false),
  screenChanged: (s: Screen) => { if (bg) bg.dim = s !== 'home'; },
}, reduced, { offline: OFFLINE, invite });
menu.hide();

function showMenu() {
  ui.classList.remove('ingame', 'intro-on');
  menu.show(); startBg();
  if (audioReady) music.startMenu();
}

// ---------- splash + intro ----------
(splash.querySelector('.sp-logo') as HTMLElement).innerHTML = logoSvg('logo');
function onSplash(e: Event) {
  if (e instanceof KeyboardEvent && (e.key === 'Tab' || e.altKey || e.ctrlKey || e.metaKey)) return;
  e.preventDefault();
  splash.removeEventListener('pointerdown', onSplash); document.removeEventListener('keydown', onSplash);
  unlockAudio();
  splash.classList.add('out');
  setTimeout(() => splash.remove(), 600);
  const short = profile.prefs.introSeen || reduced;
  runIntro(short);
}

function runIntro(short: boolean) {
  if (intro) return;
  menu.hide(); stopBg(); music.stopMenu(0.4);
  ui.classList.add('intro-on');
  try {
    intro = playIntro(ui, {
      short, quality: menuQuality(), reduced,
      onStart: (impactIn) => music.intro(impactIn, short),
    });
  } catch (e) { console.warn('intro unavailable', e); intro = null; finishIntro(false); return; }
  const it = intro;
  const skip = document.createElement('button');
  skip.className = 'skip'; skip.innerHTML = 'تخطي <span dir="ltr" aria-hidden="true">››</span>';
  it.el.appendChild(skip);
  const armedAt = performance.now() + 350;
  const doSkip = (e?: Event) => {
    if (performance.now() < armedAt) return;
    if (e instanceof KeyboardEvent && (e.key === 'Tab' || e.altKey || e.ctrlKey || e.metaKey)) return;
    e?.preventDefault(); music.stopIntro(0.35); it.skip();
  };
  it.el.addEventListener('pointerdown', doSkip); document.addEventListener('keydown', doSkip);
  introCleanup = () => { it.el.removeEventListener('pointerdown', doSkip); document.removeEventListener('keydown', doSkip); };
  it.done.then(() => finishIntro(true));
}

function finishIntro(crossfade: boolean) {
  introCleanup?.(); introCleanup = null;
  profile.setPrefs({ introSeen: true });
  const it = intro; intro = null;
  showMenu();
  if (it) {
    if (crossfade) { it.el.classList.add('out'); setTimeout(() => it.el.classList.add('gone'), 450); setTimeout(() => it.dispose(), 950); }
    else it.dispose();
  }
}

// ---------- match flow ----------
type StartParams = Pick<AppOptions, 'mode' | 'map' | 'room' | 'bots' | 'difficulty' | 'duration'>;
let starting = false;

function startMatch(p: StartParams) {
  if (starting) return;
  starting = true;
  unlockAudio(); // inside the click handler (user gesture)
  if (app) { const old = app; app = null; window.__app = null; try { old.dispose(); } catch (e) { console.warn(e); } }
  const opts: AppOptions = { ...p, name: profile.name, weapon: profile.prefs.weapon, settings: { ...profile.settings } };
  if (opts.mode === 'online') {
    const q = opts.room && opts.room !== 'main' ? `?room=${encodeURIComponent(opts.room)}&map=${encodeURIComponent(opts.map)}` : location.pathname;
    try { history.replaceState(null, '', q); } catch { /* sandboxed */ }
  }
  menu.hide(); stopBg(); music.stopMenu(0.6);
  const dep = showDeploy(opts);
  ui.classList.add('ingame');
  // App requests pointer lock (desktop) / fullscreen (touch) in its constructor, so it must be
  // constructed synchronously inside this click handler while the user gesture is still active.
  try {
    const a = new App(gameCanvas, opts) as App & GameHandle;
    app = a; window.__app = a;
    a.onExit = () => exitMatch(a);
    a.onMatchEnd = (r) => profile.record(r);
    a.onLoadout = (w) => { if (w >= 0 && w <= 3) profile.setPrefs({ weapon: w }); };
  } catch (e) {
    console.error('failed to start match', e);
    app = null; window.__app = null;
    dep.remove();
    backToMenu();
    menu.toast('تعذّر بدء المباراة', 'err');
  } finally {
    starting = false;
  }
  // fade the deploy card once the game has had a couple of frames to render
  requestAnimationFrame(() => requestAnimationFrame(() => {
    setTimeout(() => dep.classList.add('out'), 450);
    setTimeout(() => dep.remove(), 1100);
  }));
}

function exitMatch(a: App & GameHandle) {
  if (app === a) { app = null; window.__app = null; }
  try { a.dispose(); } catch (e) { console.warn(e); }
  backToMenu();
}

function backToMenu() {
  try { if (document.pointerLockElement) document.exitPointerLock(); } catch { /* */ }
  document.getElementById('hud')?.classList.add('hidden');
  showMenu();
}

function showDeploy(o: AppOptions) {
  const m = MAPS[o.map] ?? MAPS[MAP_IDS[0]];
  const quick = o.mode === 'online' && (!o.room || o.room === 'main');
  const mode = o.mode === 'bots' ? 'ضد البوتات' : quick ? 'مباراة سريعة' : 'غرفة خاصة';
  const d = document.createElement('div'); d.className = 'deploy'; d.setAttribute('dir', 'rtl');
  d.innerHTML = `${mapArt(m, 'dep-art')}<div class="dep-b"><small dir="ltr">DEPLOYING</small><h2>${quick ? 'جارٍ الاتصال بالساحة' : m.nameAr}</h2><p>${mode}${o.room && !quick ? ` · <bdi dir="ltr">${o.room}</bdi>` : ''}</p><span class="dep-bar"><i></i></span></div>`;
  ui.appendChild(d);
  return d;
}

// ---------- boot ----------
if (noIntro) {
  splash.remove();
  profile.setPrefs({ introSeen: true });
  showMenu();
  const first = () => { document.removeEventListener('pointerdown', first, true); document.removeEventListener('keydown', first, true); unlockAudio(); if (menu.visible && !app) music.startMenu(); };
  document.addEventListener('pointerdown', first, true); document.addEventListener('keydown', first, true);
} else {
  splash.addEventListener('pointerdown', onSplash); document.addEventListener('keydown', onSplash);
  splash.classList.add('ready');
}

window.__app = null;
window.__ui = { menu, profile, music, start: startMatch, get bg() { return bg; }, get intro() { return intro; } };
