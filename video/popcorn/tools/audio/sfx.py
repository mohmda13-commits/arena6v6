"""
sfx.py - procedural sound effects for "ليش الفشار ينفجر؟" (FORS).

Every effect is synthesised from scratch with numpy/scipy (no samples).
Each public function has the signature

    fn(rng, dur=None, intensity=None, gain=1.0, ctx=None) -> (stereo ndarray, pre_roll_seconds)

`pre_roll_seconds` is how far BEFORE the cue time the returned audio starts
(whooshes that must *peak* on a cut start early).  Absolute level does not
matter much: build_audio.py calibrates every event to a loudness target.
"""
from __future__ import annotations

import numpy as np

import dsp
from dsp import SR, n_samples, tvec, stereo, pan, fade, db, lp, hp, bp

# ---------------------------------------------------------------------------
# shared impulse responses (built lazily, deterministic seeds)
# ---------------------------------------------------------------------------
_IR = {}


def ir(name):
    if name not in _IR:
        seeds = {"kitchen": 11, "pot": 12, "hall": 13, "cathedral": 14, "lobby": 15, "tiny": 16, "plate": 17}
        r = np.random.default_rng(seeds[name])
        if name == "kitchen":
            _IR[name] = dsp.make_ir(r, rt60=0.45, predelay=0.004, early=14, early_span=0.025, hf_damp=0.5)
        elif name == "pot":
            _IR[name] = dsp.make_ir(r, rt60=0.18, predelay=0.0008, early=8, early_span=0.006, hf_damp=0.2, width=0.6)
        elif name == "hall":
            _IR[name] = dsp.make_ir(r, rt60=2.2, predelay=0.02, early=16, early_span=0.07)
        elif name == "cathedral":
            _IR[name] = dsp.make_ir(r, rt60=5.5, predelay=0.035, early=18, early_span=0.1, hf_damp=0.55, width=1.2)
        elif name == "lobby":
            _IR[name] = dsp.make_ir(r, rt60=1.3, predelay=0.012, early=20, early_span=0.05, hf_damp=0.6)
        elif name == "tiny":
            _IR[name] = dsp.make_ir(r, rt60=0.22, predelay=0.002, early=10, early_span=0.012, hf_damp=0.4)
        elif name == "plate":
            _IR[name] = dsp.make_ir(r, rt60=1.6, predelay=0.006, early=4, early_span=0.01, hf_damp=0.2, width=1.3)
    return _IR[name]


def _verb(x, name, wet, dry=1.0):
    return dsp.reverb(x, ir(name), wet=wet, dry=dry)


def _place(dst, src, t, gain=1.0):
    dsp.add_at(dst, src, n_samples(t), gain)


# ---------------------------------------------------------------------------
# physical building blocks
# ---------------------------------------------------------------------------
PAN_RATIOS = np.array([1.0, 1.59, 2.14, 2.30, 2.65, 2.92, 3.47, 4.05, 4.61, 5.40, 6.21, 7.13])


def pan_modes(rng, f0=410.0, damp=1.0):
    """Mode set of a steel frying pan carrying oil (inharmonic plate modes)."""
    f = f0 * PAN_RATIOS * (1 + rng.uniform(-0.004, 0.004, len(PAN_RATIOS)))
    t60 = np.clip(0.75 / (1 + 0.35 * np.arange(len(f))), 0.06, 1.0) * damp
    return f, t60


def strike(rng, contact_ms=0.12, n=None, sr=SR):
    """Half-sine contact force pulse (shorter = harder/brighter)."""
    k = max(2, n_samples(contact_ms / 1000.0, sr))
    p = np.sin(np.linspace(0, np.pi, k))
    out = np.zeros(n if n else k + 8)
    out[:k] = p
    return out


def metal_tap(rng, hardness=1.0, amp=1.0, f0=410.0, ring=1.0, dur=0.9, kernel=True):
    """A small hard object hitting a steel pan. Mono."""
    n = n_samples(dur)
    contact = 0.06 + 0.5 * (1 - hardness)
    e = strike(rng, contact, n)
    f, t60 = pan_modes(rng, f0, ring)
    g = rng.uniform(0.25, 1.0, len(f)) * (1.0 / (1 + 0.15 * np.arange(len(f))))
    body = dsp.modes(e, f, t60, g)
    out = body * 0.3
    if kernel:  # the kernel's own very short, very high click
        kf = rng.uniform(4800, 9500, 3)
        out += dsp.modes(e, kf, rng.uniform(0.003, 0.009, 3), rng.uniform(0.3, 1.0, 3)) * 1.6
    tick = hp(e, 2500) * 2.5
    out += tick
    return out * amp


def popcorn_pop(rng, size=1.0, bright=1.0, dur=0.14, steam=1.0):
    """One kernel bursting: pressure pulse of escaping steam + hull fracture
    modes + short steam puff + tiny low 'puff' thump. Mono, peak ~1."""
    n = n_samples(dur)
    t = tvec(n)
    w = rng.uniform(0.16, 0.42) * 1e-3 * size
    p = (t / w) * np.exp(1 - t / w)
    p -= 0.5 * (t / (3.2 * w)) * np.exp(1 - t / (3.2 * w))
    p = hp(p, 150)
    # hull fracture: a few short inharmonic modes
    k = int(rng.integers(3, 7))
    fr = rng.uniform(650, 2900, k) / size ** 0.7 * bright
    t60 = rng.uniform(0.010, 0.040, k) * size ** 0.8
    gm = rng.uniform(0.25, 1.0, k)
    ex = np.zeros(n)
    m = n_samples(0.0006)
    ex[:m] = rng.standard_normal(m) * np.hanning(m)
    ex[0] += 1.5
    body = dsp.modes(ex, fr, t60, gm)
    body /= np.max(np.abs(body)) + 1e-9
    # steam puff (broad band hiss, very short)
    nz = rng.standard_normal(n) * np.exp(-t / rng.uniform(0.002, 0.007))
    nz = bp(nz, 1500, min(16000, 9000 * bright), order=2)
    # micro low thump
    th = np.sin(2 * np.pi * rng.uniform(140, 260) * t) * np.exp(-t / 0.007) * (1 - np.exp(-t / 0.0006))
    y = 1.0 * p / (np.max(np.abs(p)) + 1e-9) + 0.75 * body + 0.5 * steam * nz / (np.max(np.abs(nz)) + 1e-9) + 0.25 * th
    y = fade(y, 0, 0.02)
    return y / (np.max(np.abs(y)) + 1e-9)


def soft_tap(rng, mass=1.0, dur=0.12):
    """A light puffed popcorn flake hitting something: papery, airy 'tuk'."""
    n = n_samples(dur)
    t = tvec(n)
    e = strike(rng, rng.uniform(0.8, 1.8) * mass, n)
    fr = rng.uniform(500, 2200, 4)
    body = dsp.modes(e, fr, rng.uniform(0.008, 0.025, 4), rng.uniform(0.3, 1, 4))
    crisp = bp(rng.standard_normal(n) * np.exp(-t / 0.004), 1800, 9000)
    y = body / (np.max(np.abs(body)) + 1e-9) + 0.35 * crisp / (np.max(np.abs(crisp)) + 1e-9)
    return y / (np.max(np.abs(y)) + 1e-9)


def click_train(rng, n, rate, amp_sigma=0.9):
    """Sparse Poisson impulses; rate may be an array (per sample)."""
    rate = np.broadcast_to(np.asarray(rate, dtype=np.float64), (n,))
    prob = rate / SR
    hits = rng.random(n) < prob
    amps = np.exp(rng.normal(0, amp_sigma, n)) * (rng.integers(0, 2, n) * 2 - 1)
    return np.where(hits, amps, 0.0)


def bubble(rng, f0, dur=0.05, rise=1.35):
    """Minnaert-style bubble 'plip': decaying sine with upward glide."""
    n = n_samples(dur * 2)
    t = tvec(n)
    f = f0 * (1 + (rise - 1) * (1 - np.exp(-t / (dur * 0.6))))
    ph = 2 * np.pi * np.cumsum(f) / SR
    a = np.exp(-t / (dur * 0.35)) * (1 - np.exp(-t / 0.0007))
    return np.sin(ph) * a


def whoosh(rng, dur, peak_at, f_start, f_peak, f_end, bw=0.9, sharp=2.0, tilt=-1.5):
    """Air-movement whoosh: STFT-shaped noise whose band follows a doppler-like
    path, with a bell envelope peaking at `peak_at` (s). Stereo w/ movement."""
    n = n_samples(dur)
    t = tvec(n)
    pk = peak_at
    u = np.where(t < pk, t / pk, 1 + (t - pk) / max(1e-3, dur - pk))
    fc = np.where(t < pk, f_start * (f_peak / f_start) ** (u ** 1.5), f_peak * (f_end / f_peak) ** np.clip(u - 1, 0, 1))
    amp = np.where(t < pk, (t / pk) ** sharp, np.exp(-(t - pk) / max(0.02, (dur - pk) * 0.3)))
    l = dsp.shaped_noise(rng, n, fc, bw, amp, tilt_db_oct=tilt)
    r = dsp.shaped_noise(rng, n, fc * 1.03, bw, amp, tilt_db_oct=tilt)
    # pass-by movement L->R
    pp = np.clip((t - pk) / (dur * 0.5), -1, 1) * 0.6
    gl = np.cos((pp + 1) * np.pi / 4) * np.sqrt(2)
    gr = np.sin((pp + 1) * np.pi / 4) * np.sqrt(2)
    return np.stack([l * gl, r * gr], axis=1)


def low_thump(rng, f0=70, f1=42, tau=0.18, dur=0.6, click=0.3):
    n = n_samples(dur)
    t = tvec(n)
    f = f1 + (f0 - f1) * np.exp(-t / (tau * 0.5))
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / tau) * (1 - np.exp(-t / 0.002))
    y += click * lp(rng.standard_normal(n) * np.exp(-t / 0.004), 1200)
    return y / (np.max(np.abs(y)) + 1e-9)


# ---------------------------------------------------------------------------
# EVENTS (one function per audioCues.events type)
# ---------------------------------------------------------------------------
def sizzle_bed(rng, dur=4.0, intensity=None, gain=1.0, ctx=None):
    """Hot oil crackle: dense micro-pops (bubble bursts) in several spectral
    groups + occasional bigger spits + bright filtered hiss, slowly breathing."""
    n = n_samples(dur + 0.3)
    t = tvec(n)
    out = np.zeros((n, 2))
    life = 0.75 + 0.25 * np.tanh(dsp.smooth_random(rng, n, 1.2))
    for ch in range(2):
        rate = 900 * life * (1 + 0.3 * dsp.smooth_random(rng, n, 4))
        acc = np.zeros(n)
        # micro pops: each group filtered by a different resonance
        for fc, q_t60, share in [(2600, 0.0012, 0.18), (3900, 0.0009, 0.22), (5400, 0.0007, 0.22),
                                 (7200, 0.0006, 0.2), (9500, 0.0005, 0.18)]:
            ct = click_train(rng, n, np.maximum(rate * share, 0), 0.8)
            acc += dsp.modes(ct, [fc * rng.uniform(0.9, 1.1)], [q_t60 * 6.9], [1.0])
        # sharp ticks (broadband)
        ct = click_train(rng, n, 120 * life, 1.0)
        acc += hp(ct, 3000) * 0.8
        # spits: bigger, lower, rarer
        sp = click_train(rng, n, 7 * life, 0.5)
        acc += dsp.modes(sp, [1500, 2300, 3300], [0.012, 0.009, 0.007], [0.6, 0.9, 0.6]) * 3
        # hiss
        hiss = hp(rng.standard_normal(n), 1800, order=2)
        hiss = dsp.peq(hiss, 5500, 4, 0.7)
        acc += hiss * 0.05 * life
        out[:, ch] = acc
    out = hp(out, 900, order=2)
    out = _verb(out, "kitchen", 0.18)[:n]
    out = fade(out, 0.25, 0.3)
    return out, 0.0


def tremble_rattle(rng, dur=3.4, intensity="rising", gain=1.0, ctx=None, hard=False):
    """A dry kernel chattering on a hot steel pan: micro-bounces whose rate and
    force grow; each bounce excites kernel click + pan plate modes."""
    n = n_samples(dur + 0.8)
    T = dur
    out = np.zeros(n)
    t = 0.02
    f0 = 412.0
    while t < T:
        u = t / T
        if hard:
            rate = 38 + 30 * rng.random()
            amp = 0.75 + 0.25 * rng.random()
        else:
            rate = 11 + 34 * u ** 1.6
            amp = (0.22 + 0.78 * u ** 1.4) * rng.uniform(0.55, 1.0)
        k = metal_tap(rng, hardness=0.9, amp=amp, f0=f0, ring=0.35, dur=0.5)
        _place_m(out, k, t)
        # chatter: sometimes 1-3 tiny re-bounces a few ms later
        for j in range(int(rng.integers(0, 3 if not hard else 4))):
            dt = rng.uniform(0.003, 0.012) * (j + 1)
            _place_m(out, metal_tap(rng, 1.0, amp * rng.uniform(0.15, 0.4), f0, 0.4, 0.3), t + dt)
        t += rng.exponential(1.0 / rate) * 0.6 + 0.4 / rate
    out = hp(out, 180)
    st = np.stack([out, dsp.lp(out, 9000)], axis=1)  # tiny L/R difference
    st = dsp.decorrelate(st.mean(axis=1), rng, 0.35)
    st = _verb(st, "kitchen", 0.22)[:n]
    st = fade(st, 0.0, 0.15)
    return st, 0.0


def _place_m(dst, src, t):
    s = n_samples(t)
    if s >= len(dst):
        return
    m = min(len(src), len(dst) - s)
    dst[s:s + m] += src[:m]


def tremble_rattle_hard(rng, dur=0.55, intensity=None, gain=1.0, ctx=None):
    x, pre = tremble_rattle(rng, dur, None, gain, ctx, hard=True)
    return x, pre


def pop_glimpse(rng, dur=None, intensity=None, gain=1.0, ctx=None):
    """Split-second glimpse of the burst: a crisp pop with a little low body and
    a short kitchen reflection (cut short by the rewind that follows)."""
    n = n_samples(0.6)
    y = np.zeros(n)
    p = popcorn_pop(rng, size=1.6, bright=0.9, dur=0.25)
    _place_m(y, p, 0.0)
    _place_m(y, low_thump(rng, 170, 90, 0.025, 0.15, 0.2) * 0.18, 0.0)
    y = hp(y, 220, order=2)
    st = dsp.decorrelate(y, rng, 0.25)
    st = _verb(st, "kitchen", 0.35)[:n]
    return fade(st, 0, 0.1), 0.0


def rewind(rng, dur=0.45, intensity=None, gain=1.0, ctx=None):
    """Tape-rewind: the preceding audio played backwards at a fast, varying speed
    (spin-up then tape-drag slow-down with falling pitch) + reverse whoosh.
    ctx['src'] = stereo audio that came before the cue (most recent last)."""
    n = n_samples(dur)
    t = tvec(n)
    u = t / dur
    # speed curve: quick spin-up to ~5x, then decelerates (pitch falls) at the end
    rate = 1.2 + 5.5 * np.sin(np.pi * np.clip(u * 1.15, 0, 1)) ** 0.8
    rate = np.maximum(rate, 0.35)
    out = np.zeros((n, 2))
    src = None if ctx is None else ctx.get("src")
    if src is not None and len(src) > 0:
        rev = src[::-1]
        y = dsp.varispeed(rev, rate)
        y = pad_to2(y, n)
        y = hp(y, 120)
        y *= (np.sin(np.pi * np.clip(u, 0, 1)) ** 0.35)[:, None]
        out += y / (np.max(np.abs(y)) + 1e-9) * 0.8
    # reverse whoosh (swells, then sucks back)
    w = whoosh(rng, dur, dur * 0.75, 600, 4500, 900, bw=0.8, sharp=1.6)
    out += w / (np.max(np.abs(w)) + 1e-9) * 0.5
    # tape 'wow' flutter tone falling at the end
    f = 900 * rate / rate.max()
    tone = np.sin(2 * np.pi * np.cumsum(f) / SR) * 0.06 * np.sin(np.pi * u) ** 2
    out += stereo(tone)
    return fade(out, 0.01, 0.015), 0.0


def pad_to2(x, n):
    return dsp.pad_to(x, n)


def freeze_hit(rng, dur=None, intensity=None, gain=1.0, ctx=None):
    """Soft 'freeze-frame' impact: low felt thud + crisp clock tick + short air."""
    n = n_samples(1.0)
    t = tvec(n)
    th = low_thump(rng, 95, 50, 0.09, 1.0, 0.15)
    tick_e = np.zeros(n)
    tick_e[0] = 1
    tick = dsp.modes(tick_e, [2900, 4400, 6300], [0.03, 0.02, 0.012], [1, 0.6, 0.35])
    air = dsp.shaped_noise(rng, n, 2500, 0.9, np.exp(-t / 0.05))
    y = th * 0.8 + tick / (np.max(np.abs(tick)) + 1e-9) * 0.35 + air * 0.04
    st = dsp.decorrelate(y, rng, 0.3)
    st = _verb(st, "plate", 0.22)[:n]
    return fade(st, 0, 0.3), 0.0


def dive_whoosh(rng, dur=0.6, intensity=None, gain=1.0, ctx=None):
    """Camera dives through the hull into the kernel: a descending macro whoosh
    that becomes wet/bubbly and muffled (as if submerging)."""
    D = dur + 0.5
    n = n_samples(D)
    t = tvec(n)
    pre = 0.12
    w = whoosh(rng, D, pre + 0.18, 3800, 2200, 260, bw=1.0, sharp=1.8, tilt=-2.0)
    # bubbles cloud
    b = np.zeros(n)
    for _ in range(46):
        tt = pre + rng.uniform(0.05, dur + 0.25)
        f0 = rng.uniform(380, 1700) * (1 - 0.3 * (tt - pre) / dur)
        _place_m(b, bubble(rng, max(250, f0), rng.uniform(0.02, 0.06), rng.uniform(1.2, 1.6)) * rng.uniform(0.2, 1), tt)
    bst = np.stack([dsp.pad_to(b, n), np.roll(dsp.pad_to(b, n), 97)], axis=1)
    plunge = low_thump(rng, 85, 40, 0.22, D, 0.4)
    y = w / (np.max(np.abs(w)) + 1e-9) * 0.9 + bst / (np.max(np.abs(bst)) + 1e-9) * 0.45
    y += stereo(np.roll(plunge, n_samples(pre + 0.12))) * 0.45
    # progressive 'underwater' low-pass after the entry
    wet = lp(y, 900, order=2)
    mix = np.clip((t - pre - 0.2) / 0.3, 0, 1)[:, None]
    y = y * (1 - mix * 0.75) + wet * mix * 1.3
    y = _verb(y, "tiny", 0.3)[:n]
    return fade(y, 0.01, 0.25), pre


def micro_ambience(rng, dur=2.15, intensity=None, gain=1.0, ctx=None):
    """Microscopic world room tone: soft breathing low hum + airy band noise +
    faint high glassy shimmer."""
    n = n_samples(dur + 0.4)
    t = tvec(n)
    hum = (np.sin(2 * np.pi * 55 * t) + 0.6 * np.sin(2 * np.pi * 82.6 * t + 1) +
           0.35 * np.sin(2 * np.pi * 110.4 * t + 2)) * (0.8 + 0.2 * np.sin(2 * np.pi * 0.7 * t))
    hum = stereo(hum) * np.array([1.0, 0.92])
    air = np.stack([dsp.shaped_noise(rng, n, 700, 1.2), dsp.shaped_noise(rng, n, 760, 1.2)], axis=1)
    air *= (0.7 + 0.3 * np.tanh(dsp.smooth_random(rng, n, 0.8)))[:, None]
    shim = np.stack([dsp.shaped_noise(rng, n, 7500, 0.35), dsp.shaped_noise(rng, n, 7900, 0.35)], axis=1)
    shim *= (0.5 + 0.5 * np.sin(2 * np.pi * 0.45 * t))[:, None]
    y = hum * 0.25 + air * 0.08 + shim * 0.012
    y = _verb(y, "hall", 0.4)[:n]
    return fade(y, 0.35, 0.4), 0.0


def droplet_sparkles(rng, dur=1.8, intensity=None, gain=1.0, ctx=None):
    """Magnified water droplets: tiny glassy twinkles + droplet 'plinks'."""
    n = n_samples(dur + 1.5)
    out = np.zeros((n, 2))
    k = 22
    times = np.sort(rng.uniform(0, dur, k))
    for i, tt in enumerate(times):
        m = n_samples(0.5)
        t = tvec(m)
        if i % 3 != 2:  # glass twinkle (inharmonic partials of a tiny glass bead)
            f = rng.uniform(3000, 7600)
            y = sum(a * np.sin(2 * np.pi * f * r * t + rng.uniform(0, 6)) * np.exp(-t / (dec / r ** 0.5))
                    for r, a, dec in [(1, 1, 0.12), (2.76, 0.35, 0.12), (5.40, 0.12, 0.12)])
            y *= 1 - np.exp(-t / 0.0008)
        else:  # droplet plink (rising bubble)
            y = dsp.pad_to(bubble(rng, rng.uniform(1300, 2600), 0.035, 1.5), m)
        y *= rng.uniform(0.3, 1.0)
        dsp.add_at(out, pan(y, rng.uniform(-0.8, 0.8)), n_samples(tt))
    out = _verb(out, "hall", 0.4)[:n]
    return fade(out, 0, 0.6), 0.0


def whoosh_cut(rng, dur=None, intensity=None, gain=1.0, ctx=None):
    """Quick transitional whoosh that peaks exactly on the cut."""
    pre = 0.32
    D = pre + 0.3
    w = whoosh(rng, D, pre, 500, 3200, 1500, bw=0.85, sharp=2.2)
    w = _verb(w, "tiny", 0.2)[:n_samples(D)]
    return fade(w, 0.01, 0.08), pre


def flame_roar(rng, dur=1.1, intensity=None, gain=1.0, ctx=None):
    """Gas burner: piezo igniter clicks, ignition 'whoomp', turbulent roar."""
    D = dur + 0.4
    n = n_samples(D)
    t = tvec(n)
    out = np.zeros(n)
    # piezo clicks
    for tc, a in [(0.0, 0.8), (0.07, 1.0)]:
        e = np.zeros(n_samples(0.05))
        e[0] = 1
        c = dsp.modes(e, [3800, 6100, 8800], [0.01, 0.008, 0.006], [1, 0.8, 0.6]) + hp(e, 4000) * 2
        _place_m(out, c / (np.max(np.abs(c)) + 1e-9) * a * 0.5, tc)
    ig = 0.1
    # whoomp (fast attack low air burst)
    env_w = np.clip((t - ig) / 0.03, 0, 1) ** 2 * np.exp(-np.maximum(t - ig, 0) / 0.18)
    whoomp = dsp.shaped_noise(rng, n, 160, 1.1, env_w, tilt_db_oct=-3)
    # roar: low turbulent combustion noise with flicker
    flick = 1 + 0.35 * dsp.smooth_random(rng, n, 14) + 0.2 * dsp.smooth_random(rng, n, 30)
    env_r = np.clip((t - ig) / 0.12, 0, 1) * np.clip((D - 0.3 - t) / 0.3, 0, 1)
    roar = dsp.shaped_noise(rng, n, 280, 1.4, env_r * np.maximum(flick, 0.2), tilt_db_oct=-2)
    gas = dsp.shaped_noise(rng, n, 3200, 0.7, env_r * 0.12)
    out += whoomp * 0.9 + roar * 0.55 + gas
    st = dsp.decorrelate(out, rng, 0.6)
    st = _verb(st, "kitchen", 0.25)[:n]
    return fade(st, 0, 0.2), 0.0


def steam_hiss(rng, dur=3.9, intensity="rising", gain=1.0, ctx=None):
    """Water flashing to steam: rising, turbulent, sputtering hiss."""
    n = n_samples(dur + 0.2)
    t = tvec(n)
    u = np.clip(t / dur, 0, 1)
    amp = (0.15 + 0.85 * u ** 1.7) * (1 + 0.3 * dsp.smooth_random(rng, n, 12))
    fc = 2600 * (2.6 ** u)
    l = dsp.shaped_noise(rng, n, fc, 0.75, np.maximum(amp, 0))
    r = dsp.shaped_noise(rng, n, fc * 1.05, 0.75, np.maximum(amp, 0))
    st = np.stack([l, r], axis=1)
    # sputter: droplets flashing
    sp = click_train(rng, n, 25 + 120 * u, 0.6)
    sp = hp(dsp.modes(sp, [2400, 3600, 5200], [0.01, 0.008, 0.006], [1, 0.7, 0.5]), 1500, order=3)
    st += dsp.decorrelate(sp, rng, 0.8) * 0.3
    st = _verb(st, "kitchen", 0.15)[:n]
    return fade(st, 0.3, 0.12), 0.0


def pressure_rumble(rng, dur=4.8, intensity="rising", gain=1.0, ctx=None):
    """Steam trapped inside the hull: low rumble that swells, creaking hull
    (stick-slip friction), and a whistle that starts to sing near the end."""
    n = n_samples(dur + 0.1)
    t = tvec(n)
    u = np.clip(t / dur, 0, 1)
    rum = dsp.lp(dsp.brown(rng, n), 140, order=3)
    rum /= dsp.rms(rum) + 1e-9
    wob = np.sin(2 * np.pi * np.cumsum(44 + 6 * dsp.smooth_random(rng, n, 2)) / SR)
    low = (rum * 0.7 + wob * 0.5) * (0.25 + 0.75 * u ** 1.5)
    # creaks
    cr = np.zeros(n)
    for _ in range(int(7 + 5 * 1)):
        tc = rng.uniform(0.2, dur - 0.4) * (0.4 + 0.6 * rng.random()) ** 0.6 * 1.0
        tc = min(dur - 0.4, tc + 0.3 * dur * rng.random())
        L = rng.uniform(0.12, 0.35)
        m = n_samples(L)
        tt = tvec(m)
        rate = rng.uniform(35, 70) * (1 + rng.uniform(0.5, 1.5) * tt / L)
        ph = np.cumsum(rate / SR)
        imp = np.diff(np.floor(ph), prepend=0) * np.exp(rng.normal(0, 0.35, m))
        c = dsp.modes(imp, rng.uniform(380, 1500, 4), rng.uniform(0.015, 0.05, 4), rng.uniform(0.4, 1, 4))
        c *= np.sin(np.pi * tt / L) ** 0.7
        uu = tc / dur
        _place_m(cr, c / (np.max(np.abs(c)) + 1e-9) * (0.3 + 0.7 * uu), tc)
    # whistle (narrow band + tone), rising in pitch and level near the end
    wu = np.clip((u - 0.45) / 0.55, 0, 1)
    fw = 900 * (2.9 ** wu)
    tone = np.sin(2 * np.pi * np.cumsum(fw * (1 + 0.004 * dsp.smooth_random(rng, n, 9))) / SR)
    breath = dsp.shaped_noise(rng, n, fw, 0.12)
    whistle = (tone * 0.6 + breath * 0.4) * wu ** 2.2
    y = stereo(low) * 0.9 + dsp.decorrelate(cr, rng, 0.5) * 0.45 + pan(whistle, 0.1) * 0.12
    y = _verb(y, "kitchen", 0.2)[:n]
    return fade(y, 0.4, 0.03), 0.0


def gauge_creak(rng, dur=1.0, intensity=None, gain=1.0, ctx=None):
    """Pressure-gauge needle climbing: ratchet ticks speeding up, spring creak."""
    n = n_samples(dur + 0.3)
    t = tvec(n)
    out = np.zeros(n)
    tt = 0.0
    while tt < dur * 0.92:
        u = tt / dur
        e = np.zeros(n_samples(0.04))
        e[0] = 1
        c = dsp.modes(e, [3100 * rng.uniform(0.97, 1.03), 4700, 6900], [0.012, 0.009, 0.006], [1, 0.6, 0.4])
        _place_m(out, c * (0.5 + 0.5 * u) * rng.uniform(0.7, 1.0), tt)
        tt += 1.0 / (14 + 46 * u ** 1.3)
    # creak (stick-slip)
    m = n_samples(dur * 0.8)
    tc = tvec(m)
    rate = 90 + 160 * tc / tc[-1]
    imp = np.diff(np.floor(np.cumsum(rate / SR)), prepend=0) * np.exp(rng.normal(0, 0.3, m))
    cr = dsp.modes(imp, [1650, 2480, 3900], [0.02, 0.015, 0.01], [1, 0.6, 0.3])
    cr *= np.sin(np.pi * tc / tc[-1]) ** 0.8
    _place_m(out, cr / (np.max(np.abs(cr)) + 1e-9) * 0.35, 0.08)
    out = hp(out, 900, order=3)
    out /= np.max(np.abs(out)) + 1e-9
    st = dsp.decorrelate(out, rng, 0.3)
    st = _verb(st, "tiny", 0.25)[:n]
    return fade(st, 0, 0.2), 0.0


def stab_whoosh(rng, dur=None, intensity=None, gain=1.0, ctx=None):
    """Punchy whoosh into an impact for each 'ويزيد' (peaks on the cue)."""
    pre = 0.22
    D = pre + 0.55
    n = n_samples(D)
    w = whoosh(rng, D, pre, 400, 2600, 700, bw=0.8, sharp=2.6)
    w /= np.max(np.abs(w)) + 1e-9
    th = low_thump(rng, 80, 45, 0.12, D - pre, 0.5)
    y = w * 0.65
    dsp.add_at(y, stereo(th) * 0.7, n_samples(pre))
    y = _verb(y, "tiny", 0.2)[:n]
    return fade(y, 0.005, 0.1), pre


def crack_ticks(rng, dur=0.5, intensity=None, gain=1.0, ctx=None):
    """Tiny hull micro-cracks: crisp brittle ticks with growing density."""
    n = n_samples(dur + 0.2)
    out = np.zeros((n, 2))
    tt = 0.0
    while tt < dur:
        u = tt / dur
        k = int(rng.integers(1, 4))
        for j in range(k):
            e = np.zeros(n_samples(0.02))
            e[0] = 1
            c = dsp.modes(e, rng.uniform(4200, 10500, 3), rng.uniform(0.002, 0.006, 3), rng.uniform(0.4, 1, 3))
            c += hp(e, 5000) * 1.5
            c *= rng.uniform(0.4, 1.0) * (0.5 + 0.5 * u)
            dsp.add_at(out, pan(c, rng.uniform(-0.5, 0.5)), n_samples(tt + j * rng.uniform(0.002, 0.008)))
        tt += rng.exponential(1.0 / (12 + 50 * u))
    out = hp(out, 1800, order=3)
    out = _verb(out, "tiny", 0.25)[:n]
    return fade(out, 0, 0.1), 0.0


def suck_out(rng, dur=0.30, intensity=None, gain=1.0, ctx=None):
    """Reverse air inhale: a breath that swells out of silence and is cut dead
    right on the burst (pre-verb style)."""
    n = n_samples(dur)
    t = tvec(n)
    u = t / dur
    amp = (u ** 2.6) * (1 - np.exp(-(1 - u) / 0.01))
    fc = 900 * (3.5 ** u)
    l = dsp.shaped_noise(rng, n, fc, 0.9, amp)
    r = dsp.shaped_noise(rng, n, fc * 1.04, 0.9, amp)
    y = np.stack([l, r], axis=1)
    return fade(y, 0.0, 0.004), 0.0


def boom_pop(rng, dur=None, intensity=None, gain=1.0, ctx=None):
    """THE pop: a real popcorn-pop transient blown up to cinematic scale.
    Layers: sharp crack (the pop itself + fracture noise), pitched-down pop
    body, sub thump, air blast, slowed-down (8x) pop tail in a huge space."""
    D = 4.2
    n = n_samples(D)
    t = tvec(n)
    out = np.zeros((n, 2))
    base = popcorn_pop(rng, size=1.3, bright=1.0, dur=0.3)
    # 1) crack: the original pop + a 5 ms fracture-noise burst, bright & wide
    crack = dsp.pad_to(base, n)
    burst = rng.standard_normal(n) * np.exp(-t / 0.0045) * (1 - np.exp(-t / 0.0002))
    crack = hp(crack, 500) + 0.6 * bp(burst, 1200, 12000)
    crack /= np.max(np.abs(crack)) + 1e-9
    out += dsp.decorrelate(crack, rng, 0.35) * 1.0
    # 2) body: same pop slowed 2x and 4x (pitch -12/-24 st): weight without mud
    b2 = dsp.pad_to(lp(dsp.resample_ratio(base, 0.5), 7000), n)
    b4 = dsp.pad_to(lp(dsp.resample_ratio(base, 0.25), 3500), n)
    body = b2 / (np.max(np.abs(b2)) + 1e-9) * 0.8 + b4 / (np.max(np.abs(b4)) + 1e-9) * 0.6
    out += dsp.decorrelate(body, rng, 0.5) * 0.8
    # 3) sub thump / drop
    f = 36 + 60 * np.exp(-t / 0.12)
    sub = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.42) * (1 - np.exp(-t / 0.003))
    sub = np.tanh(sub * 2.0) / np.tanh(2.0)
    out += stereo(sub) * 0.25
    punch = low_thump(rng, 130, 62, 0.07, D, 0.25)
    out += stereo(punch) * 0.45
    # 4) air blast (expanding starch/steam), mid-heavy so phones hear it
    blast = dsp.shaped_noise(rng, n, 650, 1.2, np.exp(-t / 0.16) * (1 - np.exp(-t / 0.003)), tilt_db_oct=-2.0)
    out += dsp.decorrelate(blast, rng, 0.9) * 0.3
    # 5) slowed tail: pop slowed 8x, in a cathedral-sized space, kept dark
    slow = dsp.resample_ratio(popcorn_pop(rng, size=1.0, bright=1.1, dur=0.25), 1 / 8.0)
    slow = dsp.pad_to(lp(slow, 2000), n)
    tail = dsp.reverb(dsp.decorrelate(slow, rng, 0.5), ir("cathedral"), wet=1.0, dry=0.3)[:n]
    out += tail / (np.max(np.abs(tail)) + 1e-9) * 0.35
    out = dsp.reverb(out, ir("hall"), wet=0.25, dry=1.0)[:n]
    out = fade(out, 0.0, 1.2)
    return out, 0.0


def slowmo_debris(rng, dur=3.3, intensity=None, gain=1.0, ctx=None):
    """Slow-motion: tiny hull fragments heard 6x slowed (deep soft 'tocks'),
    low airy whoosh drifting around, everything huge and far."""
    n = n_samples(dur + 2.0)
    t = tvec(n)
    out = np.zeros((n, 2))
    for i in range(16):
        tt = rng.uniform(0.0, dur * 0.9)
        e = np.zeros(n_samples(0.03))
        e[0] = 1
        c = dsp.modes(e, rng.uniform(3500, 9000, 3), rng.uniform(0.003, 0.008, 3), rng.uniform(0.4, 1, 3))
        c = dsp.resample_ratio(c, 1 / 6.0)
        dsp.add_at(out, pan(c * rng.uniform(0.3, 1.0), rng.uniform(-0.9, 0.9)), n_samples(tt))
    amp = (0.6 + 0.4 * np.sin(2 * np.pi * t / 2.3 - 1.2)) * np.clip(t / 0.4, 0, 1) * np.clip((dur + 0.3 - t) / 0.8, 0, 1)
    air = np.stack([dsp.shaped_noise(rng, n, 260, 1.0, amp), dsp.shaped_noise(rng, n, 300, 1.0, amp[::-1] * 0 + amp)], axis=1)
    out = out / (np.max(np.abs(out)) + 1e-9) * 0.6 + air * 0.12
    out = dsp.reverb(out, ir("cathedral"), wet=0.6, dry=0.7)[:n]
    return fade(out, 0.2, 1.0), 0.0


def speed_ramp_whoosh(rng, dur=None, intensity=None, gain=1.0, ctx=None):
    """Time snapping back to real speed: tape/turntable spin-up (rising tone)
    with a rising whoosh."""
    pre = 0.05
    D = 0.6
    n = n_samples(D)
    t = tvec(n)
    u = np.clip(t / 0.38, 0, 1)
    f = 45 * (14 ** (u ** 1.4))
    saw = np.zeros(n)
    ph = np.cumsum(f) / SR
    for k in range(1, 9):
        saw += np.sin(2 * np.pi * k * ph) / k * (f * k < 9000)
    env = np.clip(t / 0.05, 0, 1) * np.exp(-np.maximum(t - 0.38, 0) / 0.05)
    tone = lp(saw * env, 2500) * 0.25
    w = whoosh(rng, D, 0.36, 250, 4200, 2500, bw=0.8, sharp=1.8)
    y = w / (np.max(np.abs(w)) + 1e-9) * 0.7 + stereo(tone)
    y = _verb(y, "tiny", 0.2)[:n]
    return fade(y, 0.005, 0.08), pre


def bounce_tap(rng, dur=None, intensity=None, gain=1.0, ctx=None):
    """A light popped kernel landing on the pan: soft papery tap + faint ring."""
    n = n_samples(1.0)
    y = np.zeros(n)
    tap = soft_tap(rng, 0.8)
    _place_m(y, tap, 0.0)
    ring = metal_tap(rng, hardness=0.25, amp=0.07, f0=412.0, ring=0.35, dur=0.6, kernel=False)
    _place_m(y, ring, 0.0)
    y = hp(y, 160, order=2)
    st = dsp.decorrelate(y, rng, 0.25)
    st = _verb(st, "kitchen", 0.25)[:n]
    return fade(st, 0, 0.3) * gain, 0.0


def many_pops(rng, dur=2.2, intensity=None, gain=1.0, ctx=None):
    """Hundreds of kernels popping in a covered pot: Poisson process whose rate
    rises to a dense crackle; flakes hitting the lid; steam hiss underneath."""
    D = dur + 0.6
    n = n_samples(D)
    out = np.zeros((n, 2))
    tt = 0.0
    count = 0
    while tt < dur:
        u = tt / dur
        rate = 12 + 200 * min(1.0, u / 0.22) ** 1.5 if u < 0.8 else 212 * (1 - (u - 0.8) / 0.25)
        rate = max(rate, 6)
        p = popcorn_pop(rng, size=rng.uniform(0.75, 1.35), bright=rng.uniform(0.85, 1.15), dur=0.12)
        a = np.exp(rng.normal(0, 0.45)) * (0.55 + 0.45 * min(1, u * 5))
        dsp.add_at(out, pan(p * a, rng.uniform(-0.75, 0.75)), n_samples(tt))
        # some flakes hit the lid / walls a moment later
        if rng.random() < 0.35:
            tap = soft_tap(rng, rng.uniform(0.6, 1.2), 0.1)
            dsp.add_at(out, pan(tap * a * 0.35, rng.uniform(-0.8, 0.8)), n_samples(tt + rng.uniform(0.04, 0.18)))
        tt += rng.exponential(1.0 / rate)
        count += 1
    t = tvec(n)
    hiss = np.stack([dsp.shaped_noise(rng, n, 4200, 0.8), dsp.shaped_noise(rng, n, 4500, 0.8)], axis=1)
    hiss *= (np.clip(t / dur, 0, 1) * np.clip((dur + 0.3 - t) / 0.4, 0, 1))[:, None] * 0.05
    out = out / (np.max(np.abs(out)) + 1e-9) + hiss
    out = _verb(out, "pot", 0.35)[:n]
    out = _verb(out, "kitchen", 0.15)[:n]
    many_pops.count = count
    return fade(out, 0, 0.4), 0.0


def popcorn_pour(rng, dur=1.5, intensity=None, gain=1.0, ctx=None):
    """Popcorn poured into a paper/card bucket: first hollow card thuds, then
    crunchy rustle as the pile builds (body resonance gets damped)."""
    D = dur + 0.4
    n = n_samples(D)
    t = tvec(n)
    out = np.zeros((n, 2))
    tt = 0.0
    while tt < dur:
        u = tt / dur
        rate = 90 + 200 * np.sin(np.pi * min(1, u * 1.1)) ** 0.5
        m = n_samples(0.08)
        e = strike(rng, rng.uniform(0.6, 1.6), m)
        # bucket body (card cylinder): low-mid modes, damped as it fills
        damp = 1 - 0.75 * u
        bf = np.array([210, 330, 470, 640, 900]) * rng.uniform(0.97, 1.03)
        body = dsp.modes(e, bf, np.array([0.05, 0.04, 0.03, 0.022, 0.015]) * (0.3 + damp),
                         np.array([1, 0.8, 0.6, 0.45, 0.3]) * damp)
        crunch = bp(rng.standard_normal(m) * np.exp(-tvec(m) / rng.uniform(0.002, 0.006)), 1500, 8500)
        y = body * 1.4 + crunch * (0.35 + 0.65 * u)
        dsp.add_at(out, pan(y * np.exp(rng.normal(0, 0.4)), rng.uniform(-0.4, 0.4)), n_samples(tt))
        tt += rng.exponential(1.0 / rate)
    rustle = np.stack([dsp.shaped_noise(rng, n, 3500, 1.0), dsp.shaped_noise(rng, n, 3800, 1.0)], axis=1)
    renv = np.clip(t / 0.15, 0, 1) * np.clip((dur - t) / 0.3, 0, 1) * (0.5 + 0.5 * np.clip(t / dur, 0, 1))
    rustle *= (renv * (1 + 0.5 * dsp.smooth_random(rng, n, 25)))[:, None]
    out = out / (np.max(np.abs(out)) + 1e-9) + rustle * 0.05
    out = _verb(out, "kitchen", 0.2)[:n]
    return fade(out, 0.02, 0.35), 0.0


def _babble(rng, n, voices=14):
    """Distant crowd murmur: formant-filtered glottal trains with syllabic
    rhythm, then heavily low-passed. Unintelligible by construction."""
    vowels = [(730, 1090, 2440), (270, 2290, 3010), (300, 870, 2240), (530, 1840, 2480), (570, 840, 2410)]
    out = np.zeros((n, 2))
    t = tvec(n)
    for v in range(voices):
        f0 = rng.uniform(95, 235)
        f0t = f0 * (1 + 0.08 * dsp.smooth_random(rng, n, 3))
        ph = np.cumsum(f0t / SR)
        src = np.diff(np.floor(ph), prepend=0.0)
        src = lp(src, 900, 1) + 0.02 * rng.standard_normal(n)
        syl = 1.0 / rng.uniform(0.14, 0.24)
        sidx = np.floor(t * syl + rng.random()).astype(int)
        vow = rng.integers(0, len(vowels), sidx.max() + 2)[sidx]
        y = np.zeros(n)
        for k, F in enumerate(vowels):
            mask = (vow == k).astype(float)
            mask = lp(mask, 25, 1)
            y += mask * dsp.modes(src, F, [0.012, 0.009, 0.007], [1, 0.5, 0.25])
        am = np.abs(np.sin(np.pi * (t * syl + rng.random()))) ** 1.5
        talk = (dsp.smooth_random(rng, n, 0.7) > -0.4).astype(float)
        talk = lp(talk, 6, 1)
        y *= am * talk
        dsp.add_at(out, pan(y / (dsp.rms(y) + 1e-9), rng.uniform(-0.9, 0.9)) * rng.uniform(0.4, 1.0), 0)
    return out


def cinema_ambience(rng, dur=2.65, intensity=None, gain=1.0, ctx=None):
    """Premium cinema lobby room tone: distant murmur, soft HVAC air, the odd
    distant popcorn-machine pop. Very subtle by design."""
    D = dur + 1.2
    n = n_samples(D)
    t = tvec(n)
    bab = _babble(rng, n)
    bab = lp(bab, 1300, order=3)
    bab = hp(bab, 160)
    bab = dsp.reverb(bab, ir("lobby"), wet=0.9, dry=0.25)[:n]
    bab /= dsp.rms(bab) + 1e-9
    hvac = np.stack([dsp.shaped_noise(rng, n, 220, 1.4, tilt_db_oct=-1), dsp.shaped_noise(rng, n, 240, 1.4, tilt_db_oct=-1)], axis=1)
    air = np.stack([dsp.shaped_noise(rng, n, 1800, 1.0), dsp.shaped_noise(rng, n, 1900, 1.0)], axis=1)
    pops = np.zeros((n, 2))
    for tt in rng.uniform(0.2, dur - 0.2, 5):
        dsp.add_at(pops, pan(popcorn_pop(rng, 0.9, 1.0, 0.1), 0.65) * rng.uniform(0.3, 1), n_samples(tt))
    pops = dsp.reverb(lp(pops, 3000), ir("lobby"), wet=1.0, dry=0.1)[:n]
    y = bab * 0.5 + hvac * 0.35 + air * 0.06 + pops / (np.max(np.abs(pops)) + 1e-9) * 0.08
    y = fade(y, 0.3, 0.0)
    # tail: room tone keeps going (very low) after the cue end so the cut is not digital silence
    env = np.where(t < dur, 1.0, 0.12)
    env = lp(env, 30, 1)
    return y * env[:, None], 0.0


def crash_zoom_whoosh(rng, dur=None, intensity=None, gain=1.0, ctx=None):
    """Comedic crash zoom: fast rising zip that lands with a short low punch."""
    pre = 0.1
    D = 0.75
    n = n_samples(D)
    w = whoosh(rng, D, pre + 0.13, 700, 6000, 3000, bw=0.7, sharp=2.4)
    w /= np.max(np.abs(w)) + 1e-9
    th = low_thump(rng, 95, 48, 0.09, 0.5, 0.35)
    y = w * 0.7
    dsp.add_at(y, stereo(th) * 0.55, n_samples(pre + 0.13))
    y = _verb(y, "tiny", 0.15)[:n]
    return fade(y, 0.005, 0.12), pre


def pos_beep(rng, dur=None, intensity=None, gain=1.0, ctx=None):
    """Card-terminal approval: two clean electronic tones from a small piezo
    speaker (square-ish, band-limited), heard in the lobby."""
    n = n_samples(0.8)
    t = tvec(n)
    y = np.zeros(n)
    for t0, f, L in [(0.0, 2730.0, 0.085), (0.125, 3640.0, 0.16)]:
        m = n_samples(L)
        tt = tvec(m)
        s = np.sin(2 * np.pi * f * tt) + 0.22 * np.sin(2 * np.pi * 3 * f * tt) + 0.08 * np.sin(2 * np.pi * 5 * f * tt)
        e = np.clip(tt / 0.003, 0, 1) * np.clip((L - tt) / 0.006, 0, 1)
        _place_m(y, s * e, t0)
    y = bp(y, 900, 12000, order=2)
    st = pan(y, 0.12)
    st = _verb(st, "lobby", 0.12)[:n]
    return fade(st, 0, 0.2), 0.0


REGISTRY = {
    "sizzle_bed": sizzle_bed,
    "tremble_rattle": tremble_rattle,
    "tremble_rattle_hard": tremble_rattle_hard,
    "pop_glimpse": pop_glimpse,
    "rewind": rewind,
    "freeze_hit": freeze_hit,
    "dive_whoosh": dive_whoosh,
    "micro_ambience": micro_ambience,
    "droplet_sparkles": droplet_sparkles,
    "whoosh_cut": whoosh_cut,
    "flame_roar": flame_roar,
    "steam_hiss": steam_hiss,
    "pressure_rumble": pressure_rumble,
    "gauge_creak": gauge_creak,
    "stab_whoosh": stab_whoosh,
    "crack_ticks": crack_ticks,
    "suck_out": suck_out,
    "boom_pop": boom_pop,
    "slowmo_debris": slowmo_debris,
    "speed_ramp_whoosh": speed_ramp_whoosh,
    "bounce_tap": bounce_tap,
    "many_pops": many_pops,
    "popcorn_pour": popcorn_pour,
    "cinema_ambience": cinema_ambience,
    "crash_zoom_whoosh": crash_zoom_whoosh,
    "pos_beep": pos_beep,
}
