// Dev/test harness: joins a room directly from URL params (no menus), used by the browser tests.
// play.html?room=test1&name=Tester&q=medium&lang=en&fps=1
import { App } from './app';
import { setLang } from './i18n';
import { DEFAULT_SETTINGS, type Quality } from './game-api';
const q = new URLSearchParams(location.search);
setLang(q.get('lang') === 'en' ? 'en' : 'ar');
const app = new App(document.getElementById('c') as HTMLCanvasElement, {
  room: (q.get('room') || 'dev').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'dev',
  name: q.get('name') || 'Tester',
  settings: { ...DEFAULT_SETTINGS, quality: (q.get('q') as Quality) || 'medium', showFps: q.get('fps') === '1', lang: q.get('lang') === 'en' ? 'en' : 'ar' },
});
const done = (why: string) => { app.dispose(); document.body.insertAdjacentHTML('beforeend', `<p id="left" style="position:fixed;top:40%;width:100%;text-align:center">${why}</p>`); };
app.onExit = () => done('left room');
app.onReject = (reason) => done('rejected: ' + reason);
(window as unknown as { __app: App }).__app = app;
