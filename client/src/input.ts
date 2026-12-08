// Keyboard/mouse + touch controls unified into one state object.
export class Input {
  keys = new Set<string>();
  fire = false; jumpPressed = false; reloadPressed = false; board = false; crouchPressed = false; crouchHeld = false; enabled = true;
  ads = false; adsToggle = false; swapTo = -1; // -1 none, 0/1 slot, 2 = toggle
  lookX = 0; lookY = 0; // accumulated deltas (radians)
  moveX = 0; moveY = 0; // touch joystick
  touch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  sens = 0.0022; touchSens = 1; invertY = false;
  private joyId = -1; private looks = new Map<number, { x: number; y: number }>(); private fireIds = new Set<number>(); private jx = 0; private jy = 0;
  private ac = new AbortController();

  constructor(private canvas: HTMLCanvasElement) {
    const o = { signal: this.ac.signal };
    addEventListener('keydown', (e) => {
      if (e.code === 'Tab') { e.preventDefault(); this.board = true; }
      if (e.code === 'Space') { this.jumpPressed = true; e.preventDefault(); }
      if (e.code === 'KeyR') this.reloadPressed = true;
      if ((e.code === 'KeyC' || e.code === 'ControlLeft') && !e.repeat) { this.crouchPressed = true; this.crouchHeld = true; }
      if (e.code === 'Digit1') this.swapTo = 0; if (e.code === 'Digit2') this.swapTo = 1; if (e.code === 'KeyQ') this.swapTo = 2;
      this.keys.add(e.code);
    }, o);
    addEventListener('keyup', (e) => { this.keys.delete(e.code); if (e.code === 'Tab') this.board = false; if (e.code === 'KeyC' || e.code === 'ControlLeft') this.crouchHeld = false; }, o);
    addEventListener('blur', () => { this.keys.clear(); this.fire = false; this.ads = false; }, o);
    addEventListener('mousemove', (e) => { if (document.pointerLockElement === canvas) { this.lookX += e.movementX * this.sens; this.lookY += e.movementY * this.sens * (this.invertY ? -1 : 1); } }, o);
    canvas.addEventListener('mousedown', (e) => { if (this.touch || !this.enabled) return; if (document.pointerLockElement !== canvas) { try { (canvas.requestPointerLock() as any)?.catch?.(() => {}); } catch { /* sandboxed */ } return; } if (e.button === 0) this.fire = true; if (e.button === 2) this.ads = true; }, o);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault(), o);
    addEventListener('wheel', (e) => { if (document.pointerLockElement === canvas && Math.abs(e.deltaY) > 20) this.swapTo = 2; }, o);
    addEventListener('mouseup', (e) => { if (e.button === 0) this.fire = false; if (e.button === 2) this.ads = false; }, o);
    if (this.touch) this.setupTouch(o);
  }

  private setupTouch(o: AddEventListenerOptions) {
    const knob = document.getElementById('knob')!, joy = document.getElementById('joy')!;
    const btn = (id: string, down: () => void, up?: () => void) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('touchstart', (e) => { e.preventDefault(); e.stopPropagation(); down(); }, { ...o, passive: false });
      el.addEventListener('touchend', (e) => { e.preventDefault(); up?.(); }, { ...o, passive: false });
    };
    // fire buttons (right big + left small): hold to shoot AND drag the same finger to aim
    for (const id of ['tfire', 'tfire2']) {
      const fireEl = document.getElementById(id); if (!fireEl) continue;
      fireEl.addEventListener('touchstart', (e) => {
        e.preventDefault(); e.stopPropagation();
        const t = e.changedTouches[0];
        this.fire = true; this.fireIds.add(t.identifier); this.looks.set(t.identifier, { x: t.clientX, y: t.clientY });
        fireEl.classList.add('on'); fireEl.dataset.tid = String(t.identifier);
      }, { ...o, passive: false });
    }
    btn('tjump', () => (this.jumpPressed = true));
    btn('tswap', () => (this.swapTo = 2));
    btn('tads', () => { this.adsToggle = !this.adsToggle; });
    btn('tcrouch', () => (this.crouchPressed = true));
    btn('treload', () => (this.reloadPressed = true));
    addEventListener('touchstart', (e) => {
      for (const t of Array.from(e.changedTouches)) {
        if ((t.target as Element).closest?.('button,#pause,#board,#dead')) continue;
        if (t.clientX < innerWidth * 0.4 && this.joyId < 0) {
          this.joyId = t.identifier; this.jx = t.clientX; this.jy = t.clientY;
          const hw = joy.offsetWidth / 2; joy.style.left = t.clientX - hw + 'px'; joy.style.top = t.clientY - hw + 'px'; joy.style.bottom = 'auto';
        } else this.looks.set(t.identifier, { x: t.clientX, y: t.clientY });
      }
    }, { ...o, passive: false });
    addEventListener('touchmove', (e) => {
      if (!(e.target as Element).closest?.('#pause,#board,#dead')) e.preventDefault();
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this.joyId) {
          let dx = t.clientX - this.jx, dy = t.clientY - this.jy; const l = Math.hypot(dx, dy), m = 55;
          if (l > m) { dx *= m / l; dy *= m / l; }
          this.moveX = dx / m; this.moveY = dy / m;
          knob.style.transform = `translate(${dx}px,${dy}px)`;
        } else {
          const l = this.looks.get(t.identifier); if (!l) continue;
          this.lookX += (t.clientX - l.x) * 0.0055 * this.touchSens; this.lookY += (t.clientY - l.y) * 0.0055 * this.touchSens * (this.invertY ? -1 : 1);
          l.x = t.clientX; l.y = t.clientY;
        }
      }
    }, { ...o, passive: false });
    const end = (e: TouchEvent) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this.joyId) { this.joyId = -1; this.moveX = this.moveY = 0; knob.style.transform = ''; joy.style.left = joy.style.top = joy.style.bottom = ''; }
        this.looks.delete(t.identifier);
        if (this.fireIds.delete(t.identifier)) {
          for (const id of ['tfire', 'tfire2']) { const el = document.getElementById(id); if (el?.dataset.tid === String(t.identifier)) el.classList.remove('on'); }
          this.fire = this.fireIds.size > 0;
        }
      }
    };
    addEventListener('touchend', end, o); addEventListener('touchcancel', end, o);
  }

  /** Returns [strafe, forward, running] */
  axes(): [number, number, boolean] {
    if (this.touch && (this.moveX || this.moveY)) {
      const l = Math.hypot(this.moveX, this.moveY);
      return [this.moveX, -this.moveY, l > 0.95];
    }
    const k = this.keys;
    const x = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    const y = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    return [x, y, k.has('ShiftLeft') || k.has('ShiftRight')];
  }
  aiming() { return this.ads || this.adsToggle; }
  /** drop all held inputs (pause, death, blur) */
  release() { this.fire = false; this.ads = false; this.fireIds.clear(); this.keys.clear(); this.crouchHeld = false; document.querySelectorAll('#tfire.on,#tfire2.on').forEach((e) => e.classList.remove('on')); }
  dispose() { this.ac.abort(); }
}
