"""
dsp.py - small, dependency-light DSP toolkit used by the FORS popcorn audio pipeline.

Everything here is deterministic: every random generator is passed in explicitly
(numpy Generator seeded by the caller).  Sample rate is 48 kHz throughout.
"""
from __future__ import annotations

import numpy as np
from scipy import signal

SR = 48000


# ----------------------------------------------------------------------------
# basic helpers
# ----------------------------------------------------------------------------
def db(x):
    return 10.0 ** (np.asarray(x, dtype=np.float64) / 20.0)


def to_db(x, floor=1e-12):
    return 20.0 * np.log10(np.maximum(np.abs(x), floor))


def n_samples(sec, sr=SR):
    return int(round(sec * sr))


def tvec(n, sr=SR):
    return np.arange(n) / sr


def stereo(x):
    """mono (n,) -> (n,2); stereo passes through."""
    x = np.asarray(x, dtype=np.float64)
    if x.ndim == 1:
        return np.stack([x, x], axis=1)
    return x


def mono(x):
    x = np.asarray(x)
    return x.mean(axis=1) if x.ndim == 2 else x


def pan(x, p):
    """Constant-power pan of a mono signal. p in [-1 (L), +1 (R)]."""
    x = np.asarray(x, dtype=np.float64)
    if x.ndim == 2:
        x = x.mean(axis=1)
    a = (np.clip(p, -1, 1) + 1.0) * np.pi / 4.0
    return np.stack([x * np.cos(a), x * np.sin(a)], axis=1) * np.sqrt(2.0)


def pad_to(x, n):
    if len(x) >= n:
        return x[:n]
    pad = [(0, n - len(x))] + [(0, 0)] * (x.ndim - 1)
    return np.pad(x, pad)


def add_at(bus, x, start_sample, gain=1.0):
    """Add x into bus (in place) starting at start_sample (may be negative)."""
    x = stereo(x) if bus.ndim == 2 else x
    s = int(start_sample)
    a0 = max(0, s)
    b0 = max(0, -s)
    n = min(len(bus) - a0, len(x) - b0)
    if n > 0:
        bus[a0:a0 + n] += x[b0:b0 + n] * gain
    return bus


def fade(x, fin=0.0, fout=0.0, sr=SR, shape="cos"):
    x = np.array(x, dtype=np.float64, copy=True)
    n = len(x)
    ni = min(n, n_samples(fin, sr))
    no = min(n, n_samples(fout, sr))
    if ni > 0:
        r = np.linspace(0, 1, ni)
        w = np.sin(r * np.pi / 2) ** 2 if shape == "cos" else r
        x[:ni] *= w[:, None] if x.ndim == 2 else w
    if no > 0:
        r = np.linspace(1, 0, no)
        w = np.sin(r * np.pi / 2) ** 2 if shape == "cos" else r
        x[-no:] *= w[:, None] if x.ndim == 2 else w
    return x


def env_points(points, n, sr=SR, curve="lin"):
    """Piecewise envelope from [(t_sec, value), ...] -> array of n samples."""
    pts = sorted(points)
    t = np.array([p[0] for p in pts]) * sr
    v = np.array([p[1] for p in pts], dtype=np.float64)
    out = np.interp(np.arange(n), t, v)
    if curve == "db":  # values given in dB
        out = db(out)
    return out


def exp_env(n, tau_s, sr=SR):
    return np.exp(-np.arange(n) / (tau_s * sr))


def rms(x):
    return float(np.sqrt(np.mean(np.square(x)) + 1e-30))


def normalize_peak(x, peak=1.0):
    m = np.max(np.abs(x))
    return x * (peak / m) if m > 0 else x


# ----------------------------------------------------------------------------
# filters
# ----------------------------------------------------------------------------
def _sos(kind, f, order, sr):
    nyq = sr / 2.0
    if kind in ("lp", "hp"):
        f = min(max(f, 5.0), nyq * 0.98)
        return signal.butter(order, f / nyq, btype="low" if kind == "lp" else "high", output="sos")
    lo, hi = f
    lo = max(lo, 5.0)
    hi = min(hi, nyq * 0.98)
    return signal.butter(order, [lo / nyq, hi / nyq], btype="band", output="sos")


def lp(x, f, order=2, sr=SR, zero_phase=False):
    sos = _sos("lp", f, order, sr)
    return (signal.sosfiltfilt if zero_phase else signal.sosfilt)(sos, x, axis=0)


def hp(x, f, order=2, sr=SR, zero_phase=False):
    sos = _sos("hp", f, order, sr)
    return (signal.sosfiltfilt if zero_phase else signal.sosfilt)(sos, x, axis=0)


def bp(x, lo, hi, order=2, sr=SR, zero_phase=False):
    sos = _sos("bp", (lo, hi), order, sr)
    return (signal.sosfiltfilt if zero_phase else signal.sosfilt)(sos, x, axis=0)


def peq(x, f0, gain_db, q=1.0, sr=SR):
    """RBJ peaking EQ."""
    A = 10 ** (gain_db / 40.0)
    w0 = 2 * np.pi * f0 / sr
    alpha = np.sin(w0) / (2 * q)
    b = np.array([1 + alpha * A, -2 * np.cos(w0), 1 - alpha * A])
    a = np.array([1 + alpha / A, -2 * np.cos(w0), 1 - alpha / A])
    return signal.lfilter(b / a[0], a / a[0], x, axis=0)


def shelf(x, f0, gain_db, high=True, sr=SR, s=0.8):
    """RBJ shelving EQ."""
    A = 10 ** (gain_db / 40.0)
    w0 = 2 * np.pi * f0 / sr
    alpha = np.sin(w0) / 2 * np.sqrt((A + 1 / A) * (1 / s - 1) + 2)
    cw = np.cos(w0)
    sq = 2 * np.sqrt(A) * alpha
    if high:
        b = [A * ((A + 1) + (A - 1) * cw + sq), -2 * A * ((A - 1) + (A + 1) * cw), A * ((A + 1) + (A - 1) * cw - sq)]
        a = [(A + 1) - (A - 1) * cw + sq, 2 * ((A - 1) - (A + 1) * cw), (A + 1) - (A - 1) * cw - sq]
    else:
        b = [A * ((A + 1) - (A - 1) * cw + sq), 2 * A * ((A - 1) - (A + 1) * cw), A * ((A + 1) - (A - 1) * cw - sq)]
        a = [(A + 1) + (A - 1) * cw + sq, -2 * ((A - 1) + (A + 1) * cw), (A + 1) + (A - 1) * cw - sq]
    b = np.array(b) / a[0]
    a = np.array(a) / a[0]
    return signal.lfilter(b, a, x, axis=0)


def resonator(x, f, t60, sr=SR):
    """Two-pole resonator (modal filter) with given frequency and T60 decay (s).
    Unity-ish peak gain normalisation so banks can be mixed sensibly."""
    r = 10 ** (-3.0 / (t60 * sr))
    w = 2 * np.pi * f / sr
    a = [1.0, -2 * r * np.cos(w), r * r]
    b = [(1 - r * r) * 0.5 * 1.0, 0.0, -(1 - r * r) * 0.5]
    return signal.lfilter(b, a, x, axis=0)


def modes(x, freqs, t60s, gains, sr=SR):
    """Sum of impulse-invariant modal resonators driven by x. An impulse in gives
    r^n*sin(w(n+1)) per mode (unit amplitude), so `gains` are true mode amplitudes."""
    out = np.zeros(len(x), dtype=np.float64)
    for f, t, g in zip(freqs, t60s, gains):
        if 20 < f < sr * 0.46:
            r = 10 ** (-3.0 / (max(t, 1e-4) * sr))
            w = 2 * np.pi * f / sr
            out += g * signal.lfilter([np.sin(w)], [1.0, -2 * r * np.cos(w), r * r], x)
    return out


def modal_bank(x, freqs, t60s, gains, sr=SR):
    out = np.zeros_like(x, dtype=np.float64)
    for f, t, g in zip(freqs, t60s, gains):
        if f < sr * 0.47:
            out += g * resonator(x, f, t, sr)
    return out


# ----------------------------------------------------------------------------
# noise sources
# ----------------------------------------------------------------------------
def white(rng, n):
    return rng.standard_normal(n)


def pink(rng, n):
    """Pink noise via FFT 1/f shaping."""
    X = np.fft.rfft(rng.standard_normal(n))
    f = np.arange(len(X), dtype=np.float64)
    f[0] = 1.0
    X /= np.sqrt(f)
    y = np.fft.irfft(X, n)
    return y / (rms(y) + 1e-12)


def brown(rng, n):
    X = np.fft.rfft(rng.standard_normal(n))
    f = np.arange(len(X), dtype=np.float64)
    f[0] = 1.0
    X /= f
    y = np.fft.irfft(X, n)
    y = hp(y, 15.0)
    return y / (rms(y) + 1e-12)


def smooth_random(rng, n, rate_hz, sr=SR):
    """Smooth random control signal (~N(0,1)) varying at roughly rate_hz."""
    k = max(4, int(n / sr * rate_hz) + 4)
    pts = rng.standard_normal(k)
    xs = np.linspace(0, n, k)
    from scipy.interpolate import CubicSpline
    cs = CubicSpline(xs, pts)
    return cs(np.arange(n))


def shaped_noise(rng, n, fc, bw_oct, amp=None, sr=SR, nfft=1024, hop=256, tilt_db_oct=0.0):
    """Noise with a time-varying spectral band, synthesised in the STFT domain.
    fc, bw_oct, amp: scalars or arrays (len n) giving centre frequency (Hz),
    gaussian bandwidth (octaves, std-dev) and linear amplitude over time."""
    nfr = n // hop + 3
    tf = np.arange(nfr) * hop
    def at(v):
        v = np.asarray(v, dtype=np.float64)
        if v.ndim == 0:
            return np.full(nfr, float(v))
        return np.interp(tf, np.arange(len(v)), v)
    fcf, bwf = at(fc), at(bw_oct)
    freqs = np.fft.rfftfreq(nfft, 1.0 / sr)
    lf = np.log2(np.maximum(freqs, 10.0))
    mag = np.exp(-0.5 * ((lf[:, None] - np.log2(fcf)[None, :]) / np.maximum(bwf, 0.05)[None, :]) ** 2)
    if tilt_db_oct:
        mag *= db(tilt_db_oct * (lf - np.log2(1000.0)))[:, None]
    ph = rng.uniform(0, 2 * np.pi, mag.shape)
    Z = mag * np.exp(1j * ph)
    _, y = signal.istft(Z, fs=sr, nperseg=nfft, noverlap=nfft - hop, boundary=True)
    y = pad_to(y, n)
    y /= rms(y) + 1e-12
    if amp is not None:
        a = np.asarray(amp, dtype=np.float64)
        y *= a if a.ndim == 0 else pad_to(a, n)
    return y


# ----------------------------------------------------------------------------
# time / pitch
# ----------------------------------------------------------------------------
def resample_ratio(x, ratio):
    """Change playback speed by `ratio` (>1 = faster/higher). Uses polyphase."""
    from fractions import Fraction
    fr = Fraction(1.0 / ratio).limit_denominator(200)
    return signal.resample_poly(x, fr.numerator, fr.denominator, axis=0)


def varispeed(x, rate, sr=SR, os=4):
    """Play x with a time-varying rate (array, samples of OUTPUT), like tape.
    Returns output with len(rate) samples. x can be mono or stereo."""
    xo = signal.resample_poly(x, os, 1, axis=0)
    pos = np.concatenate([[0.0], np.cumsum(rate[:-1])]) * os
    pos = np.clip(pos, 0, len(xo) - 1)
    idx = np.arange(len(xo))
    if xo.ndim == 1:
        y = np.interp(pos, idx, xo)
    else:
        y = np.stack([np.interp(pos, idx, xo[:, c]) for c in range(xo.shape[1])], axis=1)
    # anti-alias for fast playback
    return lp(y, min(18000, 18000 / max(1.0, float(np.median(rate)))), order=4, sr=sr)


# ----------------------------------------------------------------------------
# reverb / spatial
# ----------------------------------------------------------------------------
def make_ir(rng, rt60=2.0, predelay=0.012, sr=SR, length=None, hf_damp=0.45, lf_ratio=1.15,
            early=12, early_span=0.06, width=1.0, diffusion_ms=25.0):
    """Synthetic stereo impulse response: band-wise exponentially decaying noise
    (high bands decay faster) + sparse early reflections. Unit energy-ish."""
    if length is None:
        length = rt60 * 1.15 + predelay + 0.05
    n = n_samples(length, sr)
    bands = [(20, 250, lf_ratio), (250, 1000, 1.0), (1000, 4000, 0.85), (4000, 9000, 1 - hf_damp * 0.8),
             (9000, 23000, 1 - hf_damp)]
    t = tvec(n, sr)
    out = np.zeros((n, 2))
    for ch in range(2):
        acc = np.zeros(n)
        nz = rng.standard_normal(n)
        for lo, hi, ratio in bands:
            band = bp(nz, lo, min(hi, sr * 0.49), order=2, sr=sr)
            r = max(0.05, rt60 * ratio)
            acc += band * np.exp(-6.9078 * t / r)
        # build-up (diffusion) so the tail doesn't start like a click
        acc *= 1 - np.exp(-t / (diffusion_ms / 1000.0))
        # early reflections
        for k in range(early):
            d = predelay + rng.uniform(0.002, early_span)
            i = n_samples(d, sr)
            if i < n:
                acc[i] += rng.uniform(0.3, 1.0) * (1 if rng.random() > 0.5 else -1) * np.exp(-d * 6.9 / rt60) * 2.5
        out[:, ch] = acc
    pd = n_samples(predelay, sr)
    out = np.roll(out, pd, axis=0)
    out[:pd] = 0
    # width control (mid/side)
    m = (out[:, 0] + out[:, 1]) / 2
    s = (out[:, 0] - out[:, 1]) / 2 * width
    out = np.stack([m + s, m - s], axis=1)
    out /= np.sqrt(np.sum(out ** 2) / 2) + 1e-12
    return out


def convolve_stereo(x, ir):
    """x mono or stereo, ir stereo -> stereo of len(x)+len(ir)-1 (true stereo for stereo in:
    L->L uses ir L, R->R uses ir R)."""
    x = stereo(x)
    yl = signal.oaconvolve(x[:, 0], ir[:, 0])
    yr = signal.oaconvolve(x[:, 1], ir[:, 1])
    return np.stack([yl, yr], axis=1)


def reverb(x, ir, wet=0.3, dry=1.0, keep_len=False, tail=True):
    x = stereo(x)
    w = convolve_stereo(x, ir)
    if not tail or keep_len:
        w = w[:len(x)]
    out = w * wet
    out[:len(x)] += x * dry
    return out


def decorrelate(x, rng, amount=1.0, sr=SR, ms=12.0):
    """Mono -> stereo with decorrelated channels via short random-phase FIRs."""
    x = mono(x) if np.asarray(x).ndim == 2 else x
    n = n_samples(ms / 1000.0, sr)
    out = []
    for ch in range(2):
        h = rng.standard_normal(n) * np.exp(-np.arange(n) / (n / 4))
        h[0] += 3.0
        h /= np.sqrt(np.sum(h ** 2))
        out.append(signal.oaconvolve(x, h)[:len(x)])
    y = np.stack(out, axis=1)
    m = x[:, None]
    return m * (1 - amount) + y * amount


def widen(x, amount=1.3):
    x = stereo(x)
    m = (x[:, 0] + x[:, 1]) / 2
    s = (x[:, 0] - x[:, 1]) / 2 * amount
    return np.stack([m + s, m - s], axis=1)


# ----------------------------------------------------------------------------
# dynamics
# ----------------------------------------------------------------------------
def env_follow(x, sr=SR, attack=0.005, release=0.08, ctrl_rate=2000):
    """Peak envelope follower (mono) at a control rate, interpolated back."""
    a = np.abs(mono(x) if np.asarray(x).ndim == 2 else x)
    hop = max(1, sr // ctrl_rate)
    nb = len(a) // hop + 1
    blk = np.zeros(nb)
    m = np.maximum.reduceat(a, np.arange(0, len(a), hop))
    blk[:len(m)] = m
    ca = np.exp(-1.0 / (attack * ctrl_rate))
    cr = np.exp(-1.0 / (release * ctrl_rate))
    e = np.zeros(nb)
    v = 0.0
    for i in range(nb):
        c = ca if blk[i] > v else cr
        v = c * v + (1 - c) * blk[i]
        e[i] = v
    return np.interp(np.arange(len(a)), np.arange(nb) * hop, e)


def compressor(x, thresh_db=-20, ratio=2.0, attack=0.005, release=0.08, knee_db=6.0, sr=SR):
    """Feed-forward soft-knee compressor; returns (y, gain_db_array). No time shift."""
    e = env_follow(x, sr, attack, release)
    lvl = to_db(e)
    over = lvl - thresh_db
    gr = np.where(over <= -knee_db / 2, 0.0,
                  np.where(over >= knee_db / 2, over * (1 - 1 / ratio),
                           (1 - 1 / ratio) * (over + knee_db / 2) ** 2 / (2 * knee_db)))
    g = db(-gr)
    y = x * (g[:, None] if np.asarray(x).ndim == 2 else g)
    return y, -gr


def true_peak_per_sample(x, os=4):
    """|x| upsampled by `os` (polyphase), max over phases & channels per input sample."""
    x = stereo(x)
    up = signal.resample_poly(x, os, 1, axis=0)
    up = np.abs(up).max(axis=1)
    n = len(x)
    up = pad_to(up, n * os).reshape(n, os).max(axis=1)
    return np.maximum(up, np.abs(x).max(axis=1))


def lookahead_limiter(x, ceiling_db=-1.2, lookahead=0.005, release=0.12, sr=SR):
    """Brick-wall true-peak limiter with lookahead (implemented without delaying
    the signal: gain reduction is computed from the future window instead)."""
    from scipy.ndimage import minimum_filter1d, uniform_filter1d
    x = stereo(x)
    ceil = db(ceiling_db)
    pk = true_peak_per_sample(x)
    req = np.minimum(1.0, ceil / np.maximum(pk, 1e-12))
    L = max(2, n_samples(lookahead, sr))
    g = minimum_filter1d(req, size=2 * L + 1, mode="nearest")
    g = uniform_filter1d(g, size=L + 1, mode="nearest")
    g = np.minimum(g, minimum_filter1d(req, size=3, mode="nearest"))
    # release smoothing (only lets gain rise slowly), run at control rate
    hop = 16
    gb = np.minimum.reduceat(g, np.arange(0, len(g), hop))
    cr = np.exp(-1.0 / (release * sr / hop))
    out = np.empty_like(gb)
    v = 1.0
    for i in range(len(gb)):
        t = gb[i]
        v = t if t < v else cr * v + (1 - cr) * t
        out[i] = v
    gs = np.repeat(out, hop)[:len(g)]
    gs = np.minimum(gs, g)
    y = x * gs[:, None]
    # final safety: anything still over (should be ~nothing) gets clipped softly
    return y, gs


# ----------------------------------------------------------------------------
# loudness (ITU-R BS.1770-4, 48 kHz K-weighting)
# ----------------------------------------------------------------------------
_KB1 = np.array([1.53512485958697, -2.69169618940638, 1.19839281085285])
_KA1 = np.array([1.0, -1.69065929318241, 0.73248077421585])
_KB2 = np.array([1.0, -2.0, 1.0])
_KA2 = np.array([1.0, -1.99004745483398, 0.99007225036621])


def k_weight(x):
    x = stereo(x)
    y = signal.lfilter(_KB1, _KA1, x, axis=0)
    return signal.lfilter(_KB2, _KA2, y, axis=0)


def momentary_loudness(x, sr=SR, win=0.4, hop=0.05):
    """Returns (times, LUFS) for sliding windows (BS.1770, stereo sum)."""
    y = k_weight(x)
    p = np.sum(y ** 2, axis=1)
    c = np.concatenate([[0.0], np.cumsum(p)])
    W = n_samples(win, sr)
    H = n_samples(hop, sr)
    starts = np.arange(0, max(1, len(p) - W + 1), H)
    ms = (c[starts + W] - c[starts]) / W
    return (starts + W / 2) / sr, -0.691 + 10 * np.log10(ms + 1e-20)


def integrated_loudness(x, sr=SR):
    t, l = momentary_loudness(x, sr, 0.4, 0.1)
    p = 10 ** ((l + 0.691) / 10)
    sel = l > -70
    if not np.any(sel):
        return -70.0
    rel = -0.691 + 10 * np.log10(np.mean(p[sel])) - 10
    sel2 = sel & (l > rel)
    return float(-0.691 + 10 * np.log10(np.mean(p[sel2])))


def max_momentary(x, sr=SR):
    if len(x) < n_samples(0.4, sr):
        x = pad_to(stereo(x), n_samples(0.4, sr))
    return float(np.max(momentary_loudness(x, sr)[1]))
