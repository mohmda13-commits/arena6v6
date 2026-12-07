// Keyboard/mouse + touch controls unified into one state object.
export class Input {
  keys = new Set<string>();
  fire = false; jumpPressed = false; reloadPressed = false; board = false;
  lookX = 0; lookY = 0; // accumulated deltas (radians)
  moveX = 0; moveY = 0; // touch joystick
  touch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  sens = 0.0022;
  private joyId = -1; private lookId = -1; private lx = 0; private ly = 0; private jx = 0; private jy = 0;
  private ac = new AbortController();

  constructor(private canvas: HTMLCanvasElement) {
    const o = { signal: this.ac.signal };
    addEventListener('keydown', (e) => {
      if (e.code === 'Tab') { e.preventDefault(); this.board = true; }
      if (e.code === 'Space') { this.jumpPressed = true; e.preventDefault(); }
      if (e.code === 'KeyR') this.reloadPressed = true;
      this.keys.add(e.code);
    }, o);
    addEventListener('keyup', (e) => { this.keys.delete(e.code); if (e.code === 'Tab') this.board = false; }, o);
    addEventListener('blur', () => { this.keys.clear(); this.fire = false; }, o);
    addEventListener('mousemove', (e) => { if (document.pointerLockElement === canvas) { this.lookX += e.movementX * this.sens; this.lookY += e.movementY * this.sens; } }, o);
    canvas.addEventListener('mousedown', (e) => { if (this.touch) return; if (document.pointerLockElement !== canvas) { try { (canvas.requestPointerLock() as any)?.catch?.(() => {}); } catch { /* sandboxed */ } return; } if (e.button === 0) this.fire = true; }, o);
    addEventListener('mouseup', (e) => { if (e.button === 0) this.fire = false; }, o);
    if (this.touch) this.setupTouch(o);
  }

  private setupTouch(o: AddEventListenerOptions) {
    const knob = document.getElementById('knob')!, joy = document.getElementById('joy')!;
    const btn = (id: string, down: () => void, up?: () => void) => {
      const el = document.getElementById(id)!;
      el.addEventListener('touchstart', (e) => { e.preventDefault(); e.stopPropagation(); down(); }, { ...o, passive: false });
      el.addEventListener('touchend', (e) => { e.preventDefault(); up?.(); }, { ...o, passive: false });
    };
    btn('tfire', () => (this.fire = true), () => (this.fire = false));
    btn('tjump', () => (this.jumpPressed = true));
    btn('treload', () => (this.reloadPressed = true));
    addEventListener('touchstart', (e) => {
      for (const t of Array.from(e.changedTouches)) {
        if ((t.target as HTMLElement).tagName === 'BUTTON') continue;
        if (t.clientX < innerWidth * 0.4 && this.joyId < 0) {
          this.joyId = t.identifier; this.jx = t.clientX; this.jy = t.clientY;
          joy.style.left = t.clientX - 65 + 'px'; joy.style.top = t.clientY - 65 + 'px'; joy.style.bottom = 'auto';
        } else if (this.lookId < 0) { this.lookId = t.identifier; this.lx = t.clientX; this.ly = t.clientY; }
      }
    }, { ...o, passive: false });
    addEventListener('touchmove', (e) => {
      e.preventDefault();
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this.joyId) {
          let dx = t.clientX - this.jx, dy = t.clientY - this.jy; const l = Math.hypot(dx, dy), m = 55;
          if (l > m) { dx *= m / l; dy *= m / l; }
          this.moveX = dx / m; this.moveY = dy / m;
          knob.style.transform = `translate(${dx}px,${dy}px)`;
        } else if (t.identifier === this.lookId) {
          this.lookX += (t.clientX - this.lx) * 0.0055; this.lookY += (t.clientY - this.ly) * 0.0055;
          this.lx = t.clientX; this.ly = t.clientY;
        }
      }
    }, { ...o, passive: false });
    const end = (e: TouchEvent) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this.joyId) { this.joyId = -1; this.moveX = this.moveY = 0; knob.style.transform = ''; }
        if (t.identifier === this.lookId) this.lookId = -1;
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
  dispose() { this.ac.abort(); }
}
