// Touch, keyboard and everything drawn over the world: gauges, place names, the round map and the full map.
import { TIMES } from './sky.js';
import { HALF, clamp } from './core.js';

const $ = id => document.getElementById(id), KIND = { mosque: 'مسجد', village: 'قرية', view: 'إطلالة', site: 'موقع', well: 'بير', farm: 'مزرعة', park: 'منتزه' };
export class UI {
  constructor() {
    this.on = {}; this.keys = new Set(); this.st = { x: 0, y: 0, id: null }; this.hold = {}; this.dragging = false; this.m = 'car'; this.show = true; this.tips = {};
    const v = $('view'), stick = $('stick'), nub = stick.firstElementChild, ptr = new Map();
    const setNub = () => { nub.style.transform = `translate(${this.st.x * 42}px,${this.st.y * 42}px)`; };
    v.addEventListener('pointerdown', e => {
      if ($('gate') && !$('gate').classList.contains('out')) return; $('times').hidden = true; try { v.setPointerCapture(e.pointerId); } catch (_) { }
      const b = stick.getBoundingClientRect(), cx = b.left + b.width / 2, cy = b.top + b.height / 2, touch = e.pointerType !== 'mouse';
      if (touch && this.st.id === null && Math.hypot(e.clientX - cx, e.clientY - cy) < b.width * 1.25) { this.st.id = e.pointerId; this.st.cx = Math.hypot(e.clientX - cx, e.clientY - cy) < b.width * .5 ? cx : e.clientX; this.st.cy = this.st.cx === cx ? cy : e.clientY; ptr.set(e.pointerId, 's'); move(e); } else { ptr.set(e.pointerId, { x: e.clientX, y: e.clientY }); this.dragging = true; }
    });
    const move = e => { const p = ptr.get(e.pointerId); if (!p) return; if (p === 's') { const R = 58, x = (e.clientX - this.st.cx) / R, y = (e.clientY - this.st.cy) / R, l = Math.max(1, Math.hypot(x, y)); this.st.x = x / l; this.st.y = y / l; setNub(); } else { this.on.drag && this.on.drag(e.clientX - p.x, e.clientY - p.y); p.x = e.clientX; p.y = e.clientY; } };
    const up = e => { const p = ptr.get(e.pointerId); if (!p) return; ptr.delete(e.pointerId); if (p === 's') { this.st.id = null; this.st.x = this.st.y = 0; setNub(); } this.dragging = [...ptr.values()].some(q => q !== 's'); };
    v.addEventListener('pointermove', move); v.addEventListener('pointerup', up); v.addEventListener('pointercancel', up); v.addEventListener('lostpointercapture', up);
    for (const [id, k] of [['p-gas', 'gas'], ['p-brake', 'brake'], ['p-hand', 'hand'], ['p-flap', 'gas'], ['p-land', 'brake']]) { const b = $(id), s = d => { this.hold[k] = d; b.classList.toggle('down', d); }; b.addEventListener('pointerdown', e => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch (_) { } s(true); }); for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(n, () => s(false)); this['rel_' + id] = () => s(false); }
    for (const n of ['contextmenu', 'gesturestart', 'dblclick', 'selectstart']) document.addEventListener(n, e => e.preventDefault()); document.addEventListener('touchmove', e => { if (!e.target.closest('.sheet')) e.preventDefault(); }, { passive: false });
    const click = (id, f) => $(id).addEventListener('click', f);
    click('ride-car', () => this.on.mode('car')); click('ride-bird', () => this.on.mode('bird')); click('t-map', () => this.atlas(true)); click('a-close', () => this.atlas(false)); click('t-time', () => { $('times').hidden = !$('times').hidden; }); click('t-view', () => this.toast('الكاميرا: ' + this.on.view()));
    click('t-names', () => { this.show = !this.show; $('t-names').setAttribute('aria-pressed', this.show); $('names').hidden = !this.show; }); click('t-sound', () => $('t-sound').setAttribute('aria-pressed', this.on.sound())); click('p-flip', () => this.on.reset()); click('p-chirp', () => this.on.chirp()); click('again', () => location.reload()); click('g-car', () => this.go('car')); click('g-bird', () => this.go('bird'));
    $('times').append(...Object.entries(TIMES).map(([k, t]) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = t.n; b.dataset.k = k; b.addEventListener('click', () => { this.on.time(k); $('times').hidden = true; }); return b; }));
    addEventListener('keydown', e => { if (e.metaKey || e.ctrlKey || e.altKey) return; const k = e.code; if (/^(Arrow|Space)/.test(k)) e.preventDefault(); if (e.repeat) return; if (k === 'Escape') this.atlas(false); if ($('hud').hidden) return; this.keys.add(k); if (k === 'KeyM') this.atlas($('atlas').hidden); if (k === 'KeyC') this.toast('الكاميرا: ' + this.on.view()); if (k === 'KeyF') this.on.mode(this.m === 'car' ? 'bird' : 'car'); if (k === 'KeyR') this.on.reset(); if (k === 'KeyE') this.on.chirp(); });
    addEventListener('keyup', e => this.keys.delete(e.code)); addEventListener('blur', () => { this.keys.clear(); this.hold = {}; });
  }
  input(m) {
    const K = (...a) => a.some(k => this.keys.has(k)) ? 1 : 0, kx = K('ArrowRight', 'KeyD') - K('ArrowLeft', 'KeyA'), ky = K('ArrowUp', 'KeyW') - K('ArrowDown', 'KeyS'), dz = v => { const a = Math.abs(v); return a < .1 ? 0 : Math.sign(v) * ((a - .1) / .9) ** 1.35; }; const sx = clamp(dz(this.st.x) + kx, -1, 1), sy = -dz(this.st.y), g = this.hold.gas ? 1 : 0, b = this.hold.brake ? 1 : 0;
    return m === 'car' ? { steer: sx, gas: Math.max(g, ky > 0 ? 1 : 0), brake: Math.max(b, ky < 0 ? 1 : 0), hand: this.hold.hand || K('Space') } : { steer: sx, climb: clamp(sy + ky, -1, 1), boost: Math.max(g, K('Space', 'ShiftLeft', 'ShiftRight')), slow: Math.max(b, K('KeyQ')) };
  }
  progress(p, t) { $('bar').style.transform = `scaleX(${p})`; if (t) $('msg').textContent = `${t}، ${Math.round(p * 100)}٪`; }
  ready() { $('wait').hidden = true; $('go').hidden = false; $('gate').classList.add('see'); }
  fail(t, again) { const g = $('gate'); g.classList.remove('out'); g.hidden = false; $('hud').hidden = true; $('go').hidden = true; $('wait').hidden = false; $('wait').style.height = 'auto'; $('msg').textContent = t; $('bar').hidden = true; $('again').hidden = !again; }
  go(m) { $('gate').classList.add('out'); setTimeout(() => { $('gate').hidden = true; }, 520); $('hud').hidden = false; this.on.start(m); this.tip(m); }
  tip(m) { if (this.tips[m]) return; this.tips[m] = 1; const t = matchMedia('(pointer: fine)').matches && matchMedia('(hover: hover)').matches ? { car: 'الأسهم للسواقة، المسافة للجلنط، والماوس يلف الكاميرا', bird: 'الأسهم للتوجيه والارتفاع، المسافة للرفرفة، و Q للنزول' } : { car: 'العصا للتوجيه والبنزين باليمين. اسحب الشاشة تلف الكاميرا', bird: 'العصا فوق تطلع وتحت تنزل. رفرف عشان تسرع' }, e = $('tip'); e.textContent = t[m]; e.hidden = false; clearTimeout(this.tt); this.tt = setTimeout(() => { e.hidden = true; }, 6500); }
  toast(t) { const e = $('toast'); e.textContent = t; e.hidden = false; clearTimeout(this.to); this.to = setTimeout(() => { e.hidden = true; }, 2200); }
  mode(m) { this.m = m; $('ride-car').setAttribute('aria-pressed', m === 'car'); $('ride-bird').setAttribute('aria-pressed', m === 'bird'); $('pads-car').hidden = m !== 'car'; $('pads-bird').hidden = m === 'car'; for (const k of ['p-gas', 'p-brake', 'p-hand', 'p-flap', 'p-land']) this['rel_' + k](); if (!$('hud').hidden) this.tip(m); }
  time(k) { for (const b of $('times').children) b.setAttribute('aria-pressed', b.dataset.k === k); }
  world(W, place, vil) {
    this.W = W; const n = W.map.width, c = document.createElement('canvas'); c.width = c.height = n; const x = c.getContext('2d'); x.drawImage(W.map, 0, 0); const P = W.meta.places; this.P = P; const s = n / 16384;
    x.lineCap = 'round'; x.lineJoin = 'round'; for (const r of W.meta.roads) { x.beginPath(); r.pts.forEach(([a, b], i) => i ? x.lineTo(a * s, b * s) : x.moveTo(a * s, b * s)); x.strokeStyle = r.p ? '#fff' : '#ffffff99'; x.lineWidth = r.p ? 2.2 : 1; x.stroke(); } x.fillStyle = '#fff'; for (const b of vil.blds) x.fillRect((b.x + HALF) * s - 1, (b.z + HALF) * s - 1, 2, 2); this.base = c;
    c.toBlob(b => { if (b) $('chart').style.backgroundImage = `url(${URL.createObjectURL(b)})`; }, 'image/jpeg', .9); const poly = W.meta.border.map(p => p.join()).join(' '); $('edge').setAttribute('points', poly);
    $('pins').append(...P.map(p => { const b = document.createElement('b'); b.style.left = p.p[0] / 163.84 + '%'; b.style.top = p.p[1] / 163.84 + '%'; return b; }));
    $('list').append(...P.map(p => { const b = document.createElement('button'), a = document.createElement('span'), k = document.createElement('small'); b.type = 'button'; a.textContent = p.n; p.k = k; b.append(a, k); b.addEventListener('click', () => { this.atlas(false); const q = place(p); this.on.goto(q.x, q.z); this.toast(p.n); }); return b; }));
    $('names').append(...P.map(p => { const e = document.createElement('span'), k = document.createElement('small'); e.textContent = p.n; e.append(k); e.style.opacity = 0; p.e = e; p.d = k; const q = place(p); p.x = q.x; p.z = q.z; p.mx = vil && p.t === 'mosque' ? vil.mosque : null; if (p.mx) { p.x = p.mx.x; p.z = p.mx.z; } return e; }));
    const ch = $('chart'), sp = $('spot'); ch.addEventListener('click', e => { if (e.target === sp) return; const r = ch.getBoundingClientRect(), u = (e.clientX - r.left) / r.width, v = (e.clientY - r.top) / r.height; this.pick = [u * 16384 - HALF, v * 16384 - HALF]; sp.style.left = clamp(u * 100, 13, 87) + '%'; sp.style.top = Math.max(16, v * 100) + '%'; sp.hidden = false; }); sp.addEventListener('click', () => { this.atlas(false); this.on.goto(...this.pick); });
  }
  atlas(v) { if ($('atlas').hidden === !v || !this.W) return; $('atlas').hidden = !v; $('spot').hidden = true; this.on.pause(v); if (v && this.h) { const h = this.h, me = $('me'); me.style.left = (h.x + HALF) / 163.84 + '%'; me.style.top = (h.z + HALF) / 163.84 + '%'; me.style.transform = `rotate(${180 - h.yaw * 57.2958}deg)`; for (const p of this.P) p.k.textContent = this.far(Math.hypot(p.x - h.x, p.z - h.z)); } }
  far(d) { return d < 950 ? `${Math.max(10, Math.round(d / 10) * 10)} م` : `${(d / 1000).toFixed(1)} كم`; }
  hud(h, dt) {
    this.h = h; const s = Math.round(h.speed), a = h.mode === 'car' ? `ارتفاع ${Math.round(h.alt)} م عن البحر` : h.landed ? 'واقف. رفرف عشان تطير' : `${Math.round(h.agl)} م عن الأرض`; if (s !== this.s) $('num').textContent = this.s = s; if (a !== this.a) $('alt').textContent = this.a = a; if ($('p-flip').hidden === h.stuck) $('p-flip').hidden = !h.stuck;
    this.mt = (this.mt || 0) + dt; if (this.mt < .066) return; this.mt = 0; const c = this.ctx || (this.ctx = $('mini').getContext('2d')), n = 240, S = this.base.width / 16384, z = h.mode === 'car' ? .16 : .085, k = z / S, X = (h.x + HALF), Y = (h.z + HALF);
    c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#8d7763'; c.fillRect(0, 0, n, n); c.setTransform(k, 0, 0, k, n / 2 - X * z, n / 2 - Y * z); c.imageSmoothingEnabled = true; c.drawImage(this.base, 0, 0); c.setTransform(z, 0, 0, z, n / 2 - X * z, n / 2 - Y * z);
    c.strokeStyle = '#d2352a'; c.lineWidth = 4 / z; c.setLineDash([12 / z, 8 / z]); c.beginPath(); this.W.meta.border.forEach(([a, b], i) => i ? c.lineTo(a, b) : c.moveTo(a, b)); c.closePath(); c.stroke(); c.setLineDash([]); for (const p of this.P) { c.beginPath(); c.arc(p.x + HALF, p.z + HALF, 8 / z, 0, 7); c.fillStyle = '#0b4ea2'; c.fill(); c.lineWidth = 3 / z; c.strokeStyle = '#fff'; c.stroke(); }
    c.setTransform(1, 0, 0, 1, n / 2, n / 2); c.rotate(Math.PI - h.yaw); c.beginPath(); c.moveTo(0, -20); c.lineTo(14, 15); c.lineTo(0, 7); c.lineTo(-14, 15); c.closePath(); c.fillStyle = '#fff'; c.strokeStyle = '#0b4ea2'; c.lineWidth = 5; c.lineJoin = 'round'; c.stroke(); c.fill();
  }
  labels(cam, P, blocked) {
    if (!this.show || !this.W) return; const w = innerWidth, h = innerHeight, v = this.v || (this.v = cam.position.clone()), used = []; for (const p of P) { if (p.y === undefined) p.y = p.mx ? p.mx.y + 27 : this.W.H(p.x, p.z) + 14; p.r = Math.hypot(p.x - cam.position.x, p.y - cam.position.y, p.z - cam.position.z); }
    for (const p of [...P].sort((a, b) => a.r - b.r)) {
      const d = p.r; v.set(p.x, p.y, p.z); if (blocked) p.b = blocked(cam.position, v); v.project(cam); const X = (v.x * .5 + .5) * w, Y = (-v.y * .5 + .5) * h - 28; let on = v.z < 1 && !p.b && d < 7000 && d > 25 && X > -60 && X < w + 60 && Y > 0 && Y < h; const bw = p.w || (p.w = p.e.offsetWidth) || 90; if (on) for (const [a, b, c] of used) if (Math.abs(a - X) < (bw + c) / 2 + 4 && Math.abs(b - Y) < 34) { on = false; break; }
      if (on) { used.push([X, Y, bw]); p.e.style.transform = `translate(${(X - bw / 2).toFixed(1)}px,${(Y - 30).toFixed(1)}px)`; const t = this.far(d); if (t !== p.dt) { p.d.textContent = p.dt = t; p.w = 0; } } const o = on ? 1 : 0; if (o !== p.o) p.e.style.opacity = p.o = o;
    }
  }
}
