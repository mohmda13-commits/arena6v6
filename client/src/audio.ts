// Tiny WebAudio synth: every sound is generated at runtime (no audio files).
type Kind = 'ar' | 'smg' | 'sniper' | 'shotgun' | 'pistol';

export class Sfx {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  volume = 0.55;

  /** Must be called from a user gesture. */
  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || (window as any).webkitAudioContext;
        this.ctx = new AC();
        this.master = this.ctx.createGain(); this.master.gain.value = this.volume * 0.7;
        const comp = this.ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 6;
        this.master.connect(comp).connect(this.ctx.destination);
        const n = this.ctx.sampleRate * 0.6; this.noise = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
        const d = this.noise.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      }
      this.ctx.resume().catch(() => {});
    } catch { this.ctx = null; }
  }

  private env(g: GainNode, t: number, a: number, peak: number, dec: number) {
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + dec);
  }
  private noiseHit(t: number, dur: number, f: number, q: number, vol: number, type: BiquadFilterType = 'bandpass', out: AudioNode = this.master, pan = 0) {
    const c = this.ctx!, s = c.createBufferSource(); s.buffer = this.noise;
    const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    const g = c.createGain(); this.env(g, t, 0.002, vol, dur);
    let node: AudioNode = g;
    if (pan && c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = pan; g.connect(p); node = p; }
    s.connect(fl).connect(g); node.connect(out);
    s.start(t, Math.random() * 0.3, dur + 0.05);
  }
  private tone(t: number, f0: number, f1: number, dur: number, vol: number, type: OscillatorType = 'sine', out: AudioNode = this.master) {
    const c = this.ctx!, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    this.env(g, t, 0.003, vol, dur); o.connect(g).connect(out); o.start(t); o.stop(t + dur + 0.05);
  }

  /** Gunshot. dist in meters (0 = own weapon); pan -1..1. */
  shot(kind: Kind, dist = 0, pan = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, far = Math.min(1, dist / 60);
    const v = dist ? Math.max(0.05, 0.6 * (1 - far)) : 1;
    const out = this.master;
    const P: Record<Kind, [number, number, number, number]> = { // body freq, crack dur, thump freq, vol
      ar: [1400, 0.12, 110, 0.7], smg: [2000, 0.08, 140, 0.5], sniper: [900, 0.35, 70, 1], shotgun: [700, 0.3, 80, 1], pistol: [1800, 0.09, 160, 0.55],
    };
    const [bf, cd, tf, vol] = P[kind];
    this.noiseHit(t, cd * (1 + far), bf * (1 - far * 0.6), 0.8, vol * v, 'bandpass', out, pan);
    this.noiseHit(t, 0.03, 4000, 0.5, 0.4 * v * (1 - far), 'highpass', out, pan);
    this.tone(t, tf * 1.6, tf * 0.5, 0.12 + cd * 0.5, 0.5 * v * vol, 'sine', out);
    if (kind === 'sniper' && !dist) { this.noiseHit(t + 0.08, 0.6, 500, 0.5, 0.25, 'lowpass'); }
  }
  /** Crisp tick confirming damage. */
  hit(head: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.tone(t, head ? 3200 : 2400, head ? 2800 : 2000, 0.05, 0.35, 'square');
    this.noiseHit(t, 0.025, 6000, 1, 0.25, 'highpass');
    if (head) this.tone(t + 0.02, 4200, 4000, 0.12, 0.18, 'triangle');
  }
  /** Rising two-note confirm on elimination. */
  kill(multi: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, base = 660 * Math.pow(1.12, Math.min(multi - 1, 4));
    this.tone(t, base, base, 0.09, 0.3, 'triangle');
    this.tone(t + 0.08, base * 1.5, base * 1.5, 0.2, 0.3, 'triangle');
    this.noiseHit(t, 0.05, 1200, 1, 0.3);
  }
  assist() { if (!this.ctx) return; const t = this.ctx.currentTime; this.tone(t, 880, 880, 0.08, 0.18, 'triangle'); }
  hurt() { if (!this.ctx) return; const t = this.ctx.currentTime; this.tone(t, 180, 60, 0.18, 0.5); this.noiseHit(t, 0.12, 400, 1, 0.4, 'lowpass'); }
  click(f = 1800, vol = 0.25, delay = 0) { if (!this.ctx) return; const t = this.ctx.currentTime + delay; this.noiseHit(t, 0.02, f, 3, vol); this.tone(t, f / 2, f / 3, 0.03, vol * 0.5, 'square'); }
  reload(ms: number) { this.click(1200, 0.3, 0.05); this.click(900, 0.3, ms * 0.0004); this.click(2200, 0.35, ms * 0.00085); }
  swap() { this.click(1500, 0.2); this.click(2500, 0.2, 0.12); }
  dry() { this.click(3000, 0.15); }
  medal() { if (!this.ctx) return; const t = this.ctx.currentTime; [523, 659, 784].forEach((f, i) => this.tone(t + i * 0.06, f, f, 0.18, 0.18, 'triangle')); }
  setVolume(v: number) { this.volume = v; if (this.ctx) this.master.gain.value = v * 0.7; }
  /** Footstep tuned per surface. */
  step(surface: string = 'concrete', vol = 0.06) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, j = 0.85 + Math.random() * 0.3;
    switch (surface) {
      case 'sand': this.noiseHit(t, 0.09, 900 * j, 0.6, vol * 1.1, 'bandpass'); this.noiseHit(t + 0.02, 0.06, 2500 * j, 0.8, vol * 0.5, 'highpass'); break;
      case 'grass': this.noiseHit(t, 0.08, 1800 * j, 0.5, vol * 0.9, 'bandpass'); this.noiseHit(t, 0.05, 300, 1, vol * 0.5, 'lowpass'); break;
      case 'dirt': this.noiseHit(t, 0.07, 500 * j, 0.8, vol * 1.2, 'bandpass'); break;
      case 'metal': this.noiseHit(t, 0.04, 2200 * j, 4, vol * 1.1, 'bandpass'); this.tone(t, 340 * j, 300 * j, 0.12, vol * 0.5, 'triangle'); break;
      case 'wood': this.noiseHit(t, 0.05, 700 * j, 2, vol * 1.2, 'bandpass'); this.tone(t, 160 * j, 120, 0.07, vol * 0.8); break;
      case 'tile': this.noiseHit(t, 0.03, 3000 * j, 2, vol * 0.9, 'bandpass'); this.tone(t, 900 * j, 700, 0.03, vol * 0.3, 'square'); break;
      default: this.noiseHit(t, 0.05, (300 + Math.random() * 200), 1, vol * 1.2, 'lowpass'); this.noiseHit(t, 0.02, 2600 * j, 1, vol * 0.35, 'highpass');
    }
  }
  land(surface: string, k: number) { if (!this.ctx) return; this.step(surface, 0.12 + k * 0.2); this.tone(this.ctx.currentTime, 110, 50, 0.15, 0.25 * k); }
  slide(surface: string) { if (!this.ctx) return; const t = this.ctx.currentTime; this.noiseHit(t, 0.5, surface === 'metal' ? 2500 : 900, 0.4, 0.18, 'bandpass'); }
  stanceTick() { this.click(600, 0.08); }

  // ---------------------------------------------------------------- spatial (world-positioned) sounds
  private hq = true;
  /** HRTF panning costs more CPU: equal-power on low-end devices */
  setSpatialQuality(hq: boolean) { this.hq = hq; }
  /** listener = camera (position + forward), called once per frame */
  listener(x: number, y: number, z: number, fx: number, fy: number, fz: number) {
    const c = this.ctx; if (!c) return;
    const L = c.listener, t = c.currentTime;
    if (L.positionX) {
      L.positionX.setTargetAtTime(x, t, 0.02); L.positionY.setTargetAtTime(y, t, 0.02); L.positionZ.setTargetAtTime(z, t, 0.02);
      L.forwardX.setTargetAtTime(fx, t, 0.02); L.forwardY.setTargetAtTime(fy, t, 0.02); L.forwardZ.setTargetAtTime(fz, t, 0.02);
      L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
    } else { (L as any).setPosition?.(x, y, z); (L as any).setOrientation?.(fx, fy, fz, 0, 1, 0); }
  }
  /** a short-lived panner at a world position; sounds routed into it are positioned and attenuated */
  private at(x: number, y: number, z: number, ref = 2, max = 60, roll = 1.2): AudioNode {
    const c = this.ctx!, p = c.createPanner();
    p.panningModel = this.hq ? 'HRTF' : 'equalpower'; p.distanceModel = 'inverse';
    p.refDistance = ref; p.maxDistance = max; p.rolloffFactor = roll;
    if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; } else (p as any).setPosition(x, y, z);
    p.connect(this.master);
    setTimeout(() => { try { p.disconnect(); } catch { /* */ } }, 1500);
    return p;
  }
  /** footstep of another player, positioned in the world (audible up to ~40 m) */
  stepAt(surface: string, vol: number, x: number, y: number, z: number) {
    if (!this.ctx) return;
    const out = this.at(x, y + 0.1, z, 2.5, 40, 1.6), t = this.ctx.currentTime, j = 0.85 + Math.random() * 0.3, v = vol * 2.2;
    switch (surface) {
      case 'sand': this.noiseHit(t, 0.09, 900 * j, 0.6, v, 'bandpass', out); break;
      case 'dirt': case 'grass': this.noiseHit(t, 0.07, 550 * j, 0.8, v * 1.1, 'bandpass', out); break;
      case 'metal': this.noiseHit(t, 0.04, 2200 * j, 4, v, 'bandpass', out); this.tone(t, 340 * j, 300 * j, 0.1, v * 0.45, 'triangle', out); break;
      case 'wood': this.noiseHit(t, 0.05, 700 * j, 2, v * 1.1, 'bandpass', out); this.tone(t, 160 * j, 120, 0.06, v * 0.7, 'sine', out); break;
      case 'tile': this.noiseHit(t, 0.03, 3000 * j, 2, v * 0.8, 'bandpass', out); break;
      default: this.noiseHit(t, 0.05, 380 * j, 1, v * 1.1, 'lowpass', out); this.noiseHit(t, 0.02, 2600 * j, 1, v * 0.3, 'highpass', out);
    }
  }
  /** another player's gunshot at a world position (distance muffles the crack) */
  shotAt(kind: Kind, x: number, y: number, z: number, dist: number) {
    if (!this.ctx) return;
    const out = this.at(x, y, z, 6, 300, 0.7), t = this.ctx.currentTime, far = Math.min(1, dist / 90);
    const P: Record<Kind, [number, number, number, number]> = { ar: [1400, 0.12, 110, 0.8], smg: [2000, 0.08, 140, 0.6], sniper: [900, 0.35, 70, 1.2], shotgun: [700, 0.3, 80, 1.1], pistol: [1800, 0.09, 160, 0.65] };
    const [bf, cd, tf, vol] = P[kind];
    this.noiseHit(t, cd * (1 + far * 1.5), bf * (1 - far * 0.65), 0.8, vol * 1.4, 'bandpass', out);
    if (far < 0.6) this.noiseHit(t, 0.03, 4000, 0.5, 0.5 * (1 - far), 'highpass', out);
    this.tone(t, tf * 1.6, tf * 0.5, 0.12 + cd * 0.5, 0.7 * vol, 'sine', out);
    if (dist > 25) this.noiseHit(t + 0.05 + dist / 900, 0.4 + far * 0.5, 300, 0.4, 0.18 * vol, 'lowpass', out); // echo tail
  }
  /** bullet impacts / cracks passing near the listener */
  impactAt(x: number, y: number, z: number, flesh: boolean) {
    if (!this.ctx) return;
    const out = this.at(x, y, z, 1.5, 30, 1.6), t = this.ctx.currentTime;
    if (flesh) this.noiseHit(t, 0.05, 500, 1, 0.5, 'lowpass', out); else this.noiseHit(t, 0.03, 2600 + Math.random() * 1500, 2, 0.35, 'bandpass', out);
  }

  // ---------------------------------------------------------------- battle royale cues
  pickup(kind: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (kind === 0) { this.click(900, 0.3); this.click(1900, 0.3, 0.07); this.tone(t + 0.05, 220, 180, 0.08, 0.2, 'triangle'); }
    else if (kind === 1) { for (let i = 0; i < 3; i++) this.click(2600 + i * 300, 0.18, i * 0.035); }
    else if (kind === 2) { this.noiseHit(t, 0.12, 3200, 1.2, 0.2, 'bandpass'); this.tone(t + 0.04, 880, 1100, 0.08, 0.12, 'triangle'); }
    else { this.noiseHit(t, 0.22, 1800, 0.6, 0.28, 'bandpass'); this.click(700, 0.3, 0.12); }
  }
  healStart(plate: boolean) { if (!this.ctx) return; const t = this.ctx.currentTime; for (let i = 0; i < 4; i++) this.noiseHit(t + i * 0.18, 0.12, plate ? 1500 : 3000, 1, 0.14, 'bandpass'); }
  healDone() { if (!this.ctx) return; const t = this.ctx.currentTime; this.tone(t, 660, 880, 0.12, 0.18, 'triangle'); this.tone(t + 0.1, 990, 990, 0.16, 0.14, 'triangle'); }
  armorBreak() { if (!this.ctx) return; const t = this.ctx.currentTime; this.noiseHit(t, 0.18, 5200, 3, 0.4, 'bandpass'); this.tone(t, 1800, 600, 0.2, 0.2, 'square'); }
  armorHit() { if (!this.ctx) return; const t = this.ctx.currentTime; this.noiseHit(t, 0.04, 3400, 4, 0.22, 'bandpass'); this.tone(t, 1400, 1300, 0.05, 0.12, 'triangle'); }
  zoneTick() { if (!this.ctx) return; const t = this.ctx.currentTime; this.tone(t, 95, 70, 0.25, 0.32, 'sawtooth'); this.noiseHit(t, 0.2, 300, 0.7, 0.18, 'lowpass'); }
  zoneAlarm() { if (!this.ctx) return; const t = this.ctx.currentTime; for (let i = 0; i < 3; i++) this.tone(t + i * 0.32, 520, 760, 0.26, 0.16, 'triangle'); }
  beep(go = false) { if (!this.ctx) return; const t = this.ctx.currentTime; this.tone(t, go ? 1320 : 880, go ? 1320 : 880, go ? 0.45 : 0.12, go ? 0.3 : 0.22, 'triangle'); if (go) this.noiseHit(t, 0.4, 600, 0.5, 0.2, 'lowpass'); }
  eliminated() { if (!this.ctx) return; const t = this.ctx.currentTime; this.tone(t, 220, 55, 1.2, 0.35, 'sawtooth'); this.noiseHit(t, 0.8, 200, 0.5, 0.3, 'lowpass'); }
  victory() { if (!this.ctx) return; const t = this.ctx.currentTime; [392, 523, 659, 784, 1046].forEach((f, i) => this.tone(t + i * 0.11, f, f, 0.5 - i * 0.05, 0.2, 'triangle')); }
  enemyDown() { if (!this.ctx) return; const t = this.ctx.currentTime; this.tone(t, 300, 260, 0.1, 0.18, 'triangle'); }
}
export const sfx = new Sfx();
