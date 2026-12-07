import { App } from './app';
import { loadoutPicker } from './hud';
import { sfx } from './audio';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ls = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* */ } } };
const OFFLINE = !!(import.meta as any).env?.VITE_OFFLINE;
if (OFFLINE) { document.querySelector('.row')?.classList.add('hidden'); $('roomlbl').textContent = 'وضع تجريبي: أنت + 11 بوت'; }
const params = new URLSearchParams(location.search);
let room = (params.get('room') || 'main').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'main';
const nameEl = $<HTMLInputElement>('name');
nameEl.value = ls.get('name') || 'Player' + Math.floor(Math.random() * 900 + 100);
const qEl = $<HTMLSelectElement>('quality');
qEl.value = ls.get('quality') || 'auto';
const inviteUrl = () => `${location.origin}${location.pathname}?room=${room}`;
const showRoom = () => ($('roomlbl').textContent = 'الغرفة: ' + room);
if (!OFFLINE) showRoom();

let app: App | null = null;
let pick = Math.max(0, Math.min(3, Number(ls.get('weapon')) || 0));
const setPick = (w: number) => { pick = w; ls.set('weapon', String(w)); };
loadoutPicker($('loadout'), pick, setPick);
function start() {
  const name = nameEl.value.trim().slice(0, 16) || 'Player';
  ls.set('name', name); ls.set('quality', qEl.value);
  if (!OFFLINE) try { history.replaceState(null, '', `?room=${room}`); } catch { /* */ }
  const weak = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (navigator.hardwareConcurrency || 8) <= 4;
  const q = qEl.value === 'auto' ? (weak ? 'low' : 'medium') : (qEl.value as 'low' | 'medium');
  sfx.unlock();
  $('menu').classList.add('hidden');
  app?.dispose();
  app = new App($<HTMLCanvasElement>('c'), room, name, q, qEl.value === 'auto', pick, setPick);
  (window as any).__app = app;
  if (!app.input.touch) try { ($<HTMLCanvasElement>('c').requestPointerLock() as any)?.catch?.(() => {}); } catch { /* */ }
  else document.documentElement.requestFullscreen?.().catch(() => {});
}
$('play').onclick = start;
nameEl.onkeydown = (e) => { if (e.key === 'Enter') start(); };
$('newroom').onclick = () => { room = Math.random().toString(36).slice(2, 8); history.replaceState(null, '', `?room=${room}`); showRoom(); $('msg').textContent = 'تم إنشاء غرفة خاصة — انسخ الرابط وأرسله لأصدقائك'; };
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(inviteUrl()); $('msg').textContent = 'تم نسخ الرابط ✓'; }
  catch { $('msg').textContent = inviteUrl(); }
};
