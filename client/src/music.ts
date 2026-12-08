// Procedural music for the menus: intro sting, ambient menu loop and UI blips (WebAudio, no files).
// Shares the game's AudioContext (sfx.ctx) so only one context exists; must be attached after a user gesture.

const NOTE = (n: number) => 440 * Math.pow(2, (n - 69) / 12); // MIDI -> Hz

// Progression (D minor, dark and slow): Dm, Bb, Gm, A  (MIDI root notes + chord tones)
const CHORDS = [
  [50, 57, 62, 65], // Dm  : D3 A3 D4 F4
  [46, 53, 58, 62], // Bb  : Bb2 F3 Bb3 D4
  [43, 55, 58, 62], // Gm  : G2 G3 Bb3 D4
  [45, 52, 57, 61], // A   : A2 E3 A3 C#4
];
const ARP = [ // per chord: arpeggio pool (one octave up)
  [74, 77, 81, 86, 84],
  [70, 74, 77, 82, 81],
  [67, 70, 74, 79, 77],
  [69, 73, 76, 81, 79],
];
const BPM = 84, BEAT = 60 / BPM, STEP = BEAT / 2, STEPS_PER_CHORD = 16; // 2 bars of 8ths per chord

export class Music {
  ctx: AudioContext | null = null;
  private musicBus!: GainNode; private uiBus!: GainNode; private verbIn!: GainNode;
  private menuGain: GainNode | null = null;
  private timer = 0; private step = 0; private nextT = 0;
  private noise!: AudioBuffer; private ir!: AudioBuffer;
  private musicVol = 0.5; private uiVol = 0.8;
  private menuOn = false; private hiddenPause = false;
  private onVis = () => {
    if (document.hidden && this.menuOn) { this.hiddenPause = true; this.stopMenu(0.2); }
    else if (!document.hidden && this.hiddenPause) { this.hiddenPause = false; this.startMenu(); }
  };

  /** Hook into an existing (unlocked) AudioContext. Safe to call repeatedly. */
  attach(ctx: AudioContext | null) {
    if (!ctx || this.ctx === ctx) return;
    try {
      this.ctx = ctx;
      const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 4;
      comp.connect(ctx.destination);
      this.musicBus = ctx.createGain(); this.musicBus.gain.value = this.musicVol * 0.9; this.musicBus.connect(comp);
      this.uiBus = ctx.createGain(); this.uiBus.gain.value = this.uiVol * 0.5; this.uiBus.connect(comp);
      // generated stereo reverb impulse
      const len = Math.floor(ctx.sampleRate * 2.6), ir = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2); }
      this.ir = ir; const verb = ctx.createConvolver(); verb.buffer = ir;
      this.verbIn = ctx.createGain(); this.verbIn.gain.value = 0.55;
      this.verbIn.connect(verb).connect(this.musicBus);
      const n = ctx.sampleRate; this.noise = ctx.createBuffer(1, n, ctx.sampleRate);
      const d = this.noise.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      document.addEventListener('visibilitychange', this.onVis);
    } catch { this.ctx = null; }
  }

  setVolumes(music: number, ui: number) {
    this.musicVol = music; this.uiVol = ui;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.musicBus.gain.setTargetAtTime(music * 0.9, t, 0.05);
    this.uiBus.gain.setTargetAtTime(ui * 0.5, t, 0.05);
  }

  // ---------- building blocks ----------
  private env(g: GainNode, t: number, a: number, peak: number, hold: number, rel: number) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a);
    g.gain.setValueAtTime(Math.max(0.0002, peak), t + a + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + hold + rel);
  }
  private osc(type: OscillatorType, f: number, t: number, dur: number, out: AudioNode, detune = 0) {
    const o = this.ctx!.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); o.detune.value = detune;
    o.connect(out); o.start(t); o.stop(t + dur + 0.05); return o;
  }
  private noiseSrc(t: number, dur: number, out: AudioNode) {
    const s = this.ctx!.createBufferSource(); s.buffer = this.noise; s.loop = true; s.connect(out); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05); return s;
  }
  private send(node: AudioNode, dry: number, wet: number) {
    const c = this.ctx!, a = c.createGain(), b = c.createGain(); a.gain.value = dry; b.gain.value = wet;
    node.connect(a).connect(this.dryDest ?? this.musicBus); node.connect(b).connect(this.wetDest ?? this.verbIn);
  }
  private dryDest: AudioNode | null = null; private wetDest: AudioNode | null = null;
  private introGain: GainNode | null = null;
  /** Fade out a playing intro sting (e.g. when the intro is skipped). */
  stopIntro(fade = 0.35) {
    const c = this.ctx, g = this.introGain; if (!c || !g) return;
    this.introGain = null;
    g.gain.cancelScheduledValues(c.currentTime); g.gain.setValueAtTime(g.gain.value, c.currentTime);
    g.gain.linearRampToValueAtTime(0, c.currentTime + fade);
    setTimeout(() => { try { g.disconnect(); } catch { /* */ } }, fade * 1000 + 200);
  }

  // ---------- intro sting ----------
  /** Riser -> impact (at t+impact seconds) -> short motif. */
  intro(impact: number, short: boolean) {
    const c = this.ctx; if (!c) return;
    const t0 = c.currentTime + 0.03, T = t0 + impact;
    this.stopIntro(0.05);
    // the sting gets its own output + reverb so a skip can cut it cleanly
    const ig = this.introGain = c.createGain(); ig.connect(this.musicBus);
    const iv = c.createConvolver(); iv.buffer = this.ir; const ivIn = c.createGain(); ivIn.gain.value = 0.55; ivIn.connect(iv).connect(ig);
    this.dryDest = ig; this.wetDest = ivIn;
    try { this.introBody(c, t0, T, impact, short); } finally { this.dryDest = this.wetDest = null; }
    setTimeout(() => { if (this.introGain === ig) { this.introGain = null; try { ig.disconnect(); } catch { /* */ } } }, (impact + 7) * 1000);
  }
  private introBody(c: AudioContext, t0: number, T: number, impact: number, short: boolean) {
    // riser: filtered noise sweeping up + gliding saw
    {
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 2.5;
      bp.frequency.setValueAtTime(180, t0); bp.frequency.exponentialRampToValueAtTime(5200, T);
      const g = c.createGain(); g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.35, T - 0.02); g.gain.linearRampToValueAtTime(0.0001, T + 0.03);
      this.noiseSrc(t0, impact + 0.1, bp); bp.connect(g); this.send(g, 0.8, 0.5);
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 6;
      lp.frequency.setValueAtTime(120, t0); lp.frequency.exponentialRampToValueAtTime(2400, T);
      const g2 = c.createGain(); g2.gain.setValueAtTime(0.0001, t0); g2.gain.exponentialRampToValueAtTime(0.18, T - 0.02); g2.gain.linearRampToValueAtTime(0.0001, T + 0.03);
      for (const dt of [-12, 9]) { const o = this.osc('sawtooth', 36.7, t0, impact, lp, dt); o.frequency.exponentialRampToValueAtTime(146.8, T); }
      lp.connect(g2); this.send(g2, 0.9, 0.3);
      // ticking pulses accelerating into the hit
      let tt = t0 + impact * 0.25, gap = impact * 0.16;
      while (tt < T - 0.05) { this.tick(tt, 2600, 0.08); tt += gap; gap = Math.max(0.045, gap * 0.78); }
    }
    // impact: sub drop + noise crack + metallic ring
    {
      const g = c.createGain(); this.env(g, T, 0.005, 1.0, 0.05, 1.6); this.send(g, 1, 0.25);
      const o = this.osc('sine', 110, T, 1.8, g); o.frequency.exponentialRampToValueAtTime(26, T + 1.4);
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(5000, T); lp.frequency.exponentialRampToValueAtTime(300, T + 0.6);
      const gn = c.createGain(); this.env(gn, T, 0.002, 0.7, 0.02, 0.9); this.noiseSrc(T, 1, lp); lp.connect(gn); this.send(gn, 0.7, 0.8);
      const gm = c.createGain(); this.env(gm, T, 0.003, 0.16, 0.05, 2.2); this.send(gm, 0.35, 1);
      for (const m of [1, 2.76, 5.4, 8.93]) this.osc('sine', 196 * m, T, 2.4, gm);
    }
    // motif: brassy saw stack through a lowpass, D minor figure
    const seq: [number, number, number][] = short
      ? [[0.25, 65, 0.3], [0.55, 64, 1.6]]
      : [[0.3, 62, 0.22], [0.52, 57, 0.22], [0.74, 62, 0.22], [0.96, 65, 0.45], [1.45, 64, 1.9]];
    for (const [dt, n, dur] of seq) this.brass(T + dt, NOTE(n), dur, 0.16);
    // low drone under the motif
    const gd = c.createGain(); this.env(gd, T + 0.2, 0.6, 0.12, short ? 1 : 1.8, 1.4);
    const lpd = c.createBiquadFilter(); lpd.type = 'lowpass'; lpd.frequency.value = 400; lpd.connect(gd); this.send(gd, 0.8, 0.5);
    for (const f of [NOTE(38), NOTE(45)]) this.osc('sawtooth', f, T + 0.2, short ? 3.2 : 4, lpd, 5);
  }
  private brass(t: number, f: number, dur: number, vol: number) {
    const c = this.ctx!, lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 2;
    lp.frequency.setValueAtTime(400, t); lp.frequency.exponentialRampToValueAtTime(2600, t + 0.06); lp.frequency.exponentialRampToValueAtTime(900, t + dur);
    const g = c.createGain(); this.env(g, t, 0.03, vol, dur * 0.6, dur * 0.6 + 0.3);
    lp.connect(g); this.send(g, 0.7, 0.6);
    for (const [type, d] of [['sawtooth', -7], ['sawtooth', 7], ['square', 0]] as const) this.osc(type, f, t, dur + 0.5, lp, d);
  }
  private tick(t: number, f: number, vol: number, out?: AudioNode) {
    const c = this.ctx!, hp = c.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = f; hp.Q.value = 4;
    const g = c.createGain(); this.env(g, t, 0.001, vol, 0, 0.04); this.noiseSrc(t, 0.06, hp); hp.connect(g);
    if (out) g.connect(out); else this.send(g, 0.8, 0.3);
  }

  // ---------- ambient menu loop ----------
  startMenu() {
    const c = this.ctx; if (!c || this.menuOn) return;
    this.menuOn = true;
    this.menuGain = c.createGain(); this.menuGain.gain.setValueAtTime(0.0001, c.currentTime);
    this.menuGain.gain.exponentialRampToValueAtTime(1, c.currentTime + 2.5);
    this.menuGain.connect(this.musicBus);
    this.step = 0; this.nextT = c.currentTime + 0.1;
    const tick = () => {
      if (!this.ctx || !this.menuGain) return;
      while (this.nextT < this.ctx.currentTime + 0.35) { this.schedule(this.step, this.nextT); this.step++; this.nextT += STEP; }
    };
    tick(); this.timer = window.setInterval(tick, 90);
  }
  stopMenu(fade = 0.8) {
    if (!this.menuOn) return;
    this.menuOn = false; clearInterval(this.timer); this.timer = 0;
    const c = this.ctx, g = this.menuGain; this.menuGain = null;
    if (!c || !g) return;
    g.gain.cancelScheduledValues(c.currentTime); g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + fade);
    setTimeout(() => { try { g.disconnect(); } catch { /* */ } }, fade * 1000 + 3000);
  }
  get playing() { return this.menuOn; }

  private schedule(step: number, t: number) {
    const out = this.menuGain!, c = this.ctx!;
    const ci = Math.floor(step / STEPS_PER_CHORD) % CHORDS.length, s = step % STEPS_PER_CHORD;
    const chord = CHORDS[ci];
    if (s === 0) { // pad for the whole chord, overlapping the next one
      const dur = STEP * STEPS_PER_CHORD;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 1;
      lp.frequency.setValueAtTime(380, t); lp.frequency.linearRampToValueAtTime(900, t + dur * 0.5); lp.frequency.linearRampToValueAtTime(420, t + dur + 1.5);
      const g = c.createGain(); this.env(g, t, 1.6, 0.06, dur - 1.6, 2.2);
      lp.connect(g); g.connect(out); const w = c.createGain(); w.gain.value = 0.6; g.connect(w).connect(this.verbIn);
      for (const n of chord) for (const d of [-8, 8]) this.osc('sawtooth', NOTE(n), t, dur + 2.4, lp, d);
    }
    // sub pulse: beat 1 and the "and" of 3, like a slow heartbeat
    if (s % 8 === 0 || s % 8 === 5) {
      const g = c.createGain(); this.env(g, t, 0.004, s % 8 === 0 ? 0.35 : 0.2, 0.02, 0.45); g.connect(out);
      const o = this.osc('sine', NOTE(chord[0] - 12) * 1.6, t, 0.55, g); o.frequency.exponentialRampToValueAtTime(NOTE(chord[0] - 12), t + 0.12);
    }
    // quiet off-beat ticks
    if (s % 2 === 1) this.tick(t, 7000, s % 4 === 3 ? 0.035 : 0.018, out);
    // sparse pluck arpeggio (deterministic pattern so the loop is stable)
    const mask = [1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0];
    if (mask[s] && !(ci === 3 && s > 10)) {
      const pool = ARP[ci], n = pool[(s * 3 + ci) % pool.length];
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(3200, t); lp.frequency.exponentialRampToValueAtTime(500, t + 0.5);
      const g = c.createGain(); this.env(g, t, 0.004, 0.05, 0, 0.9); lp.connect(g); g.connect(out);
      const w = c.createGain(); w.gain.value = 0.9; g.connect(w).connect(this.verbIn);
      this.osc('triangle', NOTE(n), t, 1, lp); this.osc('square', NOTE(n) * 1.002, t, 0.3, lp);
    }
  }

  // ---------- UI blips (use the SFX volume) ----------
  private blip(f0: number, f1: number, dur: number, vol: number, type: OscillatorType = 'sine', delay = 0) {
    const c = this.ctx; if (!c) return;
    const t = c.currentTime + delay, g = c.createGain(); this.env(g, t, 0.003, vol, 0, dur); g.connect(this.uiBus);
    const o = this.osc(type, f0, t, dur + 0.02, g); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  }
  hover() { this.blip(2100, 2500, 0.035, 0.05, 'sine'); }
  click() { this.blip(880, 900, 0.05, 0.09, 'square'); this.blip(1320, 1500, 0.09, 0.08, 'triangle', 0.045); }
  back() { this.blip(990, 700, 0.09, 0.08, 'triangle'); }
  confirm() { this.blip(660, 660, 0.08, 0.1, 'triangle'); this.blip(990, 990, 0.08, 0.1, 'triangle', 0.07); this.blip(1320, 1320, 0.2, 0.1, 'triangle', 0.14); }
  tickUi() { this.blip(3200, 3000, 0.02, 0.04, 'square'); }

  dispose() {
    this.stopMenu(0.1);
    document.removeEventListener('visibilitychange', this.onVis);
  }
}

export const music = new Music();
