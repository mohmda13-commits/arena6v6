// Dev/test harness: starts a match directly from URL params (no menus).
// play.html?mode=bots&map=desert&bots=11&diff=normal&dur=300&w=0&q=medium   |  mode=online&room=xyz
import { App } from './app';
import { DEFAULT_SETTINGS, type Quality } from './game-api';
const q = new URLSearchParams(location.search);
const app = new App(document.getElementById('c') as HTMLCanvasElement, {
  mode: (q.get('mode') as 'bots' | 'online') || 'bots', name: q.get('name') || 'Tester', weapon: Number(q.get('w') || 0), map: q.get('map') || 'industrial',
  room: q.get('room') || 'main', bots: Number(q.get('bots') || 11), difficulty: (q.get('diff') as any) || 'normal', duration: Number(q.get('dur') || 300),
  settings: { ...DEFAULT_SETTINGS, quality: (q.get('q') as Quality) || 'medium' },
});
app.onExit = () => { app.dispose(); document.body.insertAdjacentHTML('beforeend', '<p id="left" style="position:fixed;top:40%;width:100%;text-align:center">left match</p>'); };
(window as any).__app = app;
