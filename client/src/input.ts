// Keyboard/mouse + touch controls unified into one state object. One-shot actions are latched until the
// game reads them (take*). Touch: dynamic stick on the left 40 %, drag anywhere else to look, buttons on the right.
export class Input {
  keys = new Set<string>();
  fire = false; ads = false; adsToggle = false; enabled = true; crouchHeld = false;
  lookX = 0; lookY = 0; // accumulated deltas (radians)
  moveX = 0; moveY = 0; // touch stick
  touch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  sens = 0.0022; touchSens = 1; invertY = false;
  // latched one-shot actions
  jump = false; reload = false; crouch = false; pick = false; heal = -2; /* -2 none, -1 smart, 0..2 heal type */
  swap = -1; /* -1 none, 0/1 slot, 2 toggle */ bag = false; map = false; spec = 0; /* -1 / +1 */ pause = false;
  bagHeld = false;
  private joyId = -1; private looks = new Map<number, { x: number; y: number }>(); private fireIds = new Set<number>(); private jx = 0; private jy = 0;
  private ac = new AbortController();

  constructor(private canvas: HTMLCanvasElement, private root: HTMLElement) {
    const o = { signal: this.ac.signal };
    addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      const c = e.code;
      if (c === 'Tab') { e.preventDefault(); if (!e.repeat) this.bag = true; }
      if (c === 'Space') { e.preventDefault(); this.jump = true; }
      if (!e.repeat) {
        if (c === 'KeyR') this.reload = true;
        if (c === 'KeyC' || c === 'ControlLeft') { this.crouch = true; this.crouchHeld = true; }
        if (c === 'Digit1') this.swap = 0; if (c === 'Digit2') this.swap = 1; if (c === 'KeyQ') this.swap = 2;
        if (c === 'KeyE' || c === 'KeyF') this.pick = true;
        if (c === 'KeyH') this.heal = -1;
        if (c === 'Digit4') this.heal = 0; if (c === 'Digit5') this.heal = 1; if (c === 'Digit6') this.heal = 2;
        if (c === 'KeyM') this.map = true;
        if (c === 'ArrowLeft') this.spec = -1; if (c === 'ArrowRight') this.spec = 1;
        if (c === 'KeyP') this.pause = true;
      }
      this.keys.add(c);
    }, o);
    addEventListener('keyup', (e) => { this.keys.delete(e.code); if (e.code === 'KeyC' || e.code === 'ControlLeft') this.crouchHeld = false; }, o);
    addEventListener('blur', () => this.release(), o);
    addEventListener('mousemove', (e) => {
      if (document.pointerLockElement !== canvas) return;
      // ignore the huge spurious jumps some browsers report right after locking
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.lookX += e.movementX * this.sens; this.lookY += e.movementY * this.sens * (this.invertY ? -1 : 1);
    }, o);
    canvas.addEventListener('mousedown', (e) => {
      if (this.touch || !this.enabled) return;
      if (document.pointerLockElement !== canvas) { try { (canvas.requestPointerLock() as unknown as Promise<void>)?.catch?.(() => {}); } catch { /* sandboxed */ } return; }
      if (e.button === 0) this.fire = true; if (e.button === 2) this.ads = true;
    }, o);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault(), o);
    addEventListener('wheel', (e) => { if (document.pointerLockElement === canvas && Math.abs(e.deltaY) > 20) this.swap = 2; }, o);
    addEventListener('mouseup', (e) => { if (e.button === 0) this.fire = false; if (e.button === 2) this.ads = false; }, o);
    if (this.touch) this.setupTouch(o);
  }

  private el(id: string) { return this.root.querySelector<HTMLElement>('#' + id); }

  private setupTouch(o: AddEventListenerOptions) {
    const knob = this.el('knob')!, joy = this.el('joy')!;
    const btn = (id: string, down: () => void, up?: () => void) => {
      const el = this.el(id); if (!el) return;
      el.addEventListener('touchstart', (e) => { e.preventDefault(); e.stopPropagation(); el.classList.add('down'); down(); }, { ...o, passive: false });
      el.addEventListener('touchend', (e) => { e.preventDefault(); el.classList.remove('down'); up?.(); }, { ...o, passive: false });
      el.addEventListener('touchcancel', () => { el.classList.remove('down'); up?.(); }, o);
    };
    // fire buttons: hold to shoot AND drag the same finger to aim
    for (const id of ['tfire', 'tfire2']) {
      const fireEl = this.el(id); if (!fireEl) continue;
      fireEl.addEventListener('touchstart', (e) => {
        e.preventDefault(); e.stopPropagation();
        const t = e.changedTouches[0];
        this.fire = true; this.fireIds.add(t.identifier); this.looks.set(t.identifier, { x: t.clientX, y: t.clientY });
        fireEl.classList.add('on'); fireEl.dataset.tid = String(t.identifier);
      }, { ...o, passive: false });
    }
    btn('tjump', () => (this.jump = true));
    btn('tswap', () => (this.swap = 2));
    btn('tads', () => { this.adsToggle = !this.adsToggle; });
    btn('tcrouch', () => (this.crouch = true));
    btn('treload', () => (this.reload = true));
    btn('tpick', () => (this.pick = true));
    btn('theal', () => (this.heal = -1));
    btn('tbag', () => (this.bag = true));
    btn('tmap', () => (this.map = true));
    addEventListener('touchstart', (e) => {
      for (const t of Array.from(e.changedTouches)) {
        if ((t.target as Element).closest?.('button,.ovl,.panel,a,input')) continue;
        if (t.clientX < innerWidth * 0.4 && this.joyId < 0 && this.enabled) {
          this.joyId = t.identifier; this.jx = t.clientX; this.jy = t.clientY;
          const hw = joy.offsetWidth / 2; joy.style.left = t.clientX - hw + 'px'; joy.style.top = t.clientY - hw + 'px'; joy.style.bottom = 'auto';
          joy.classList.add('on');
        } else this.looks.set(t.identifier, { x: t.clientX, y: t.clientY });
      }
    }, { ...o, passive: false });
    addEventListener('touchmove', (e) => {
      if (!(e.target as Element).closest?.('.ovl,.panel,.scroll')) e.preventDefault();
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this.joyId) {
          let dx = t.clientX - this.jx, dy = t.clientY - this.jy; const l = Math.hypot(dx, dy), m = 56;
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
        if (t.identifier === this.joyId) { this.joyId = -1; this.moveX = this.moveY = 0; knob.style.transform = ''; joy.style.left = joy.style.top = joy.style.bottom = ''; joy.classList.remove('on'); }
        this.looks.delete(t.identifier);
        if (this.fireIds.delete(t.identifier)) {
          for (const id of ['tfire', 'tfire2']) { const el = this.el(id); if (el?.dataset.tid === String(t.identifier)) el.classList.remove('on'); }
          this.fire = this.fireIds.size > 0;
        }
      }
    };
    addEventListener('touchend', end, o); addEventListener('touchcancel', end, o);
  }

  /** Returns [strafe, forward, running] */
  axes(): [number, number, boolean] {
    if (!this.enabled) return [0, 0, false];
    if (this.touch && (this.moveX || this.moveY)) {
      const l = Math.hypot(this.moveX, this.moveY);
      return [this.moveX, -this.moveY, l > 0.94];
    }
    const k = this.keys;
    const x = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    const y = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    return [x, y, k.has('ShiftLeft') || k.has('ShiftRight')];
  }
  aiming() { return this.ads || this.adsToggle; }
  /** clear latched one-shot actions (e.g. after a phase change) */
  clearActions() { this.jump = this.reload = this.crouch = this.pick = this.bag = this.map = this.pause = false; this.heal = -2; this.swap = -1; this.spec = 0; }
  /** drop all held inputs (pause, death, blur) */
  release() {
    this.fire = false; this.ads = false; this.fireIds.clear(); this.keys.clear(); this.crouchHeld = false; this.moveX = this.moveY = 0; this.joyId = -1;
    this.root.querySelectorAll('#tfire.on,#tfire2.on').forEach((e) => e.classList.remove('on'));
  }
  dispose() { this.ac.abort(); }
}
