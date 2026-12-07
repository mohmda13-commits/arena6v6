import { App } from './app';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
let room = (params.get('room') || 'main').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'main';
const nameEl = $<HTMLInputElement>('name');
nameEl.value = localStorage.getItem('name') || 'Player' + Math.floor(Math.random() * 900 + 100);
const qEl = $<HTMLSelectElement>('quality');
qEl.value = localStorage.getItem('quality') || 'auto';
const inviteUrl = () => `${location.origin}${location.pathname}?room=${room}`;
const showRoom = () => ($('roomlbl').textContent = 'الغرفة: ' + room);
showRoom();

let app: App | null = null;
function start() {
  const name = nameEl.value.trim().slice(0, 16) || 'Player';
  localStorage.setItem('name', name); localStorage.setItem('quality', qEl.value);
  history.replaceState(null, '', `?room=${room}`);
  const weak = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (navigator.hardwareConcurrency || 8) <= 4;
  const q = qEl.value === 'auto' ? (weak ? 'low' : 'medium') : (qEl.value as 'low' | 'medium');
  $('menu').classList.add('hidden');
  app?.dispose();
  app = new App($<HTMLCanvasElement>('c'), room, name, q, qEl.value === 'auto');
  (window as any).__app = app;
  if (!app.input.touch) $<HTMLCanvasElement>('c').requestPointerLock?.();
  else document.documentElement.requestFullscreen?.().catch(() => {});
}
$('play').onclick = start;
nameEl.onkeydown = (e) => { if (e.key === 'Enter') start(); };
$('newroom').onclick = () => { room = Math.random().toString(36).slice(2, 8); history.replaceState(null, '', `?room=${room}`); showRoom(); $('msg').textContent = 'تم إنشاء غرفة خاصة — انسخ الرابط وأرسله لأصدقائك'; };
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(inviteUrl()); $('msg').textContent = 'تم نسخ الرابط ✓'; }
  catch { $('msg').textContent = inviteUrl(); }
};
