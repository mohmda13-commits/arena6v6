// App shell & flow controller: splash -> cinematic intro -> main menu -> room (App: lobby -> match -> results) -> menu.
import './ui.css';
import type { App } from './app';
import { sfx } from './audio';
import { music } from './music';
import { profile } from './profile';
import { tr, setLang } from './i18n';
import { findRoom, clearToken } from './net';
import { Menu, sanitizeRoom, type Screen } from './ui/menu';
import { MenuBackground } from './ui/menubg';
import { playIntro, type IntroHandle } from './ui/intro';
import { logoSvg, mapArt } from './ui/art';
import { getMap } from '../../shared/maps';
import type { GameHandle, Settings } from './game-api';

declare global { interface Window { __app: (App & GameHandle) | null; __ui: unknown } }

setLang(profile.settings.lang);

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const TOUCH = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
const weak = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (navigator.hardwareConcurrency || 8) <= 4;
const params = new URLSearchParams(location.search);
const urlRoom = sanitizeRoom(params.get('room') || '');
const noIntro = params.get('intro') === '0';

const ui = document.getElementById('ui') as HTMLElement;
const bgHost = ui.querySelector('.bg') as HTMLElement;
const splash = document.getElementById('splash') as HTMLElement;
const gameCanvas = document.getElementById('c') as HTMLCanvasElement;

const menuQuality = () => { const q = profile.settings.quality; return q === 'auto' ? (weak ? 'low' : 'medium') : q; };

let bg: MenuBackground | null = null;
let app: (App & GameHandle) | null = null;
let entering = false;
// the match client (game, HUD, map builder) is a separate chunk: the menu shows first, the game loads in the background
let appMod: Promise<typeof import('./app')> | null = null;
const loadApp = () => (appMod ??= import('./app'));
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
  try { bg = new MenuBackground(bgHost, menuQuality(), reduced, Math.floor(Math.random() * 4)); bg.dim = menu.screen !== 'home'; }
  catch (e) { console.warn('menu background unavailable', e); bg = null; }
}
function stopBg() { bg?.dispose(); bg = null; }

// ---------- menu ----------
const menu = new Menu(ui, {
  play: () => quickPlay(0),
  createRoom: (code) => joinPrivate(code),
  joinRoom: (code) => joinPrivate(code),
  settingsChanged: (prev: Settings, next: Settings) => {
    music.setVolumes(next.music, next.volume); sfx.volume = next.volume;
    app?.applySettings(next);
    if (prev.quality !== next.quality && bg) { stopBg(); startBg(); }
  },
  replayIntro: () => runIntro(false),
  screenChanged: (s: Screen) => { if (bg) bg.dim = s !== 'home'; },
}, reduced, { invite: urlRoom || null });
menu.hide();

function showMenu() {
  ui.classList.remove('ingame', 'intro-on');
  menu.show(); startBg();
  if (audioReady) music.startMenu();
  setTimeout(() => { loadApp().catch(() => { appMod = null; }); }, 1200); // prefetch, so entering a room is instant
}

// ---------- splash + intro ----------
(splash.querySelector('.sp-logo') as HTMLElement).innerHTML = logoSvg('logo');
function onSplash(e: Event) {
  if (e instanceof KeyboardEvent && (e.key === 'Tab' || e.altKey || e.ctrlKey || e.metaKey)) return;
  e.preventDefault();
  splash.removeEventListener('click', onSplash); document.removeEventListener('keydown', onSplash);
  unlockAudio();
  splash.classList.add('out');
  setTimeout(() => splash.remove(), 600);
  runIntro(profile.prefs.introSeen || reduced);
}

function runIntro(short: boolean) {
  if (intro) return;
  menu.hide(); stopBg(); music.stopMenu(0.4);
  ui.classList.add('intro-on');
  try {
    intro = playIntro(ui, { short, quality: menuQuality(), reduced, onStart: (impactIn) => music.intro(impactIn, short) });
  } catch (e) { console.warn('intro unavailable', e); intro = null; finishIntro(false); return; }
  const it = intro;
  const skip = document.createElement('button');
  skip.className = 'skip'; skip.innerHTML = `${tr('تخطي', 'Skip')} <span dir="ltr" aria-hidden="true">››</span>`;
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

// ---------- touch: fullscreen + landscape (must run inside the tap that starts the match) ----------
function goFullscreen() {
  if (!TOUCH) return;
  const d = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
  try {
    if (!document.fullscreenElement) {
      const p = d.requestFullscreen ? d.requestFullscreen({ navigationUI: 'hide' }) : (d.webkitRequestFullscreen?.(), undefined);
      Promise.resolve(p).then(() => {
        const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
        o?.lock?.('landscape').catch(() => { /* not supported (iOS) */ });
      }).catch(() => { /* not supported (iPhone Safari): the HUD shows a rotate hint in portrait */ });
    }
  } catch { /* */ }
}

// ---------- matchmaking ----------
let mm: AbortController | null = null;
let quickRetries = 0;

/** PLAY BATTLE ROYALE: ask the server for an open public room (lobby or countdown, not full) and enter it. */
function quickPlay(attempt: number) {
  if (app || mm || entering) return;
  unlockAudio(); goFullscreen();
  quickRetries = attempt;
  const ctl = mm = new AbortController();
  const started = performance.now();
  const cancel = () => { ctl.abort(); if (mm === ctl) mm = null; menu.setBusy(null); };
  menu.setBusy(tr('جارٍ البحث عن ساحة…', 'Finding an arena…'), cancel);
  const tryOnce = async () => {
    if (ctl.signal.aborted) return;
    try {
      const r = await findRoom(ctl.signal);
      if (ctl.signal.aborted) return;
      if (r.room) { mm = null; menu.setBusy(null); enterRoom(r.room, true); return; }
      // every public arena is mid-match: wait for one to return to its lobby (no bots, ever)
      if (performance.now() - started > 120_000) { cancel(); menu.toast(tr('كل الساحات العامة مشغولة الآن. جرّب بعد قليل أو أنشئ غرفة خاصة.', 'All public arenas are busy. Try again shortly or create a private room.'), 'err'); return; }
      menu.setBusy(tr('كل الساحات في مباريات الآن… ننتظر ساحة متاحة', 'All arenas are mid-match… waiting for an open one'), cancel);
      setTimeout(tryOnce, 3000);
    } catch (e) {
      if (ctl.signal.aborted) return;
      console.warn('matchmaking failed', e);
      cancel();
      menu.toast(tr('تعذّر الاتصال بالسيرفر. تحقق من الإنترنت وحاول مجدداً.', 'Could not reach the server. Check your connection and try again.'), 'err');
    }
  };
  void tryOnce();
}

function joinPrivate(code: string) {
  const room = sanitizeRoom(code);
  if (!room) { menu.toast(tr('رمز الغرفة غير صالح', 'Invalid room code'), 'err'); return; }
  if (app || entering) return;
  unlockAudio(); goFullscreen();
  quickRetries = 0;
  enterRoom(room, false);
}

// ---------- room / match ----------
function setUrl(room: string | null) {
  try { history.replaceState(null, '', room ? `?room=${encodeURIComponent(room)}` : location.pathname); } catch { /* sandboxed */ }
}

function enterRoom(room: string, quick: boolean) {
  if (app || entering) return;
  entering = true;
  menu.hide(); stopBg(); music.stopMenu(0.6);
  const dep = showDeploy(room, quick);
  ui.classList.add('ingame');
  // the URL keeps the room so a page reload (e.g. iOS dropping the tab) rejoins with the saved reconnect token
  setUrl(room);
  loadApp().then(({ App }) => { entering = false; startApp(App, room, quick, dep); }, (e) => {
    entering = false; appMod = null; // a later attempt retries the download
    console.error('failed to load the game', e);
    dep.remove(); setUrl(null); backToMenu();
    menu.toast(tr('تعذّر تحميل اللعبة. تحقق من الاتصال وحاول مجدداً.', 'Could not load the game. Check your connection and try again.'), 'err');
  });
}

function startApp(App: typeof import('./app').App, room: string, quick: boolean, dep: HTMLElement) {
  try {
    const a = new App(gameCanvas, { room, name: profile.name, settings: { ...profile.settings } }) as App & GameHandle;
    app = a; window.__app = a;
    a.onExit = () => { clearToken(room); exitRoom(a); };
    a.onMatchEnd = (r) => profile.record(r);
    a.onReject = (reason, left) => {
      clearToken(room);
      exitRoom(a);
      if (quick && quickRetries < 2) { quickPlay(quickRetries + 1); return; } // the room started between /mm and our join
      menu.toast(reason === 'full'
        ? tr('الغرفة ممتلئة (12 لاعباً).', 'This room is full (12 players).')
        : left > 0
          ? tr(`المباراة في هذه الغرفة جارية. ستعود الغرفة للانتظار خلال ${left} ث تقريباً.`, `A match is running in this room. It reopens in about ${left}s.`)
          : tr('المباراة في هذه الغرفة بدأت بالفعل. لا يمكن الانضمام أثناء اللعب.', 'The match in this room has already started. You can’t join mid-match.'), 'err');
    };
  } catch (e) {
    console.error('failed to start', e);
    app = null; window.__app = null;
    dep.remove(); setUrl(null);
    backToMenu();
    menu.toast(tr('تعذّر تشغيل اللعبة على هذا الجهاز (WebGL).', 'Could not start the game on this device (WebGL).'), 'err');
    return;
  }
  // fade the deploy card once the game has had a couple of frames to render
  requestAnimationFrame(() => requestAnimationFrame(() => {
    setTimeout(() => dep.classList.add('out'), 450);
    setTimeout(() => dep.remove(), 1100);
  }));
}

function exitRoom(a: App & GameHandle) {
  if (app === a) { app = null; window.__app = null; }
  try { a.dispose(); } catch (e) { console.warn(e); }
  setUrl(null);
  backToMenu();
}

function backToMenu() {
  try { if (document.pointerLockElement) document.exitPointerLock(); } catch { /* */ }
  document.getElementById('hud')?.classList.add('hidden');
  showMenu();
}

function showDeploy(room: string, quick: boolean) {
  const d = document.createElement('div'); d.className = 'deploy';
  const title = quick ? tr('جارٍ دخول الساحة', 'Entering the arena') : tr('غرفة خاصة', 'Private room');
  const sub = quick ? tr('باتل رويال · حتى 12 لاعباً', 'Battle royale · up to 12 players') : `${tr('رمز الغرفة', 'Room code')} · <bdi dir="ltr">${room}</bdi>`;
  d.innerHTML = `${mapArt(getMap('sarab'), 'dep-art')}<div class="dep-b"><small dir="ltr">DEPLOYING</small><h2>${title}</h2><p>${sub}</p><span class="dep-bar"><i></i></span></div>`;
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
  // 'click' (not pointerdown): iOS Safari only lets audio start from touchend/click
  splash.addEventListener('click', onSplash); document.addEventListener('keydown', onSplash);
  splash.classList.add('ready');
}
// iOS suspends the audio context (app switch, lock screen, a pointerdown-only first gesture): resume on the next tap
const resumeAudio = () => { if (sfx.ctx && sfx.ctx.state !== 'running') sfx.ctx.resume().catch(() => { /* */ }); };
document.addEventListener('touchend', resumeAudio, { passive: true });
document.addEventListener('click', resumeAudio);

window.__app = null;
window.__ui = { menu, profile, music, quick: () => quickPlay(0), join: joinPrivate, get bg() { return bg; }, get intro() { return intro; } };
