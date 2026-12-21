#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
FORS — «وش يصير لو بكيت بالفضاء؟» — sound design, music and final mix.

Deterministic (fixed seeds). Every sound is synthesised here with numpy/scipy, except the piano notes, which
are Salamander Grand Piano samples (Alexander Holm, CC-BY 3.0) pitch-shifted by resampling.

    python audio/build_audio.py            # writes audio/stems/*.wav and audio/mix_final.wav

Cue times come from audio/cues.json (the contract with the picture) and audio/timing.json (word timings).
"""
import json
import os
import subprocess
import sys

import numpy as np
import soundfile as sf
from scipy import ndimage, signal

SR = 48000
HERE = os.path.dirname(os.path.abspath(__file__))
CUES = json.load(open(os.path.join(HERE, 'cues.json'), encoding='utf-8'))
TIMING = json.load(open(os.path.join(HERE, 'timing.json'), encoding='utf-8'))
DUR = CUES['duration']                      # 23.249 s
N = int(round(DUR * SR))                    # 1,115,952 samples
T = np.arange(N) / SR
EV = CUES['events']
SHOT = CUES['shots']

T_MATCH = EV['match_cut']                   # 4.08  station -> Earth
T_S3 = SHOT['s3'][0]                        # 6.45  back in the station
T_SAD = EV['sad_music'][0]                  # 17.65
T_STOP = EV['music_hard_stop']              # 20.78 everything musical dies
T_GLASSES = EV['glasses_snap_on']           # 21.70
WIPER_T0 = EV['wiper']['t0']                # 21.86
WIPER_SWEEP = EV['wiper']['sweep']          # 0.40 s per sweep

TARGET_LUFS = -14.0
TP_CEILING_DB = -1.5                        # leaves margin for AAC overshoot (requirement: <= -1.0 dBTP)
FAINT_AIR_DBFS = -55.0                      # RMS of the "dead air" after the hard stop (requirement: <= -50 dBFS)

# ------------------------------------------------------------------------------------------------ helpers

def ns(t):
    return int(round(t * SR))

def dbamp(d):
    return 10.0 ** (d / 20.0)

def rms(x):
    return float(np.sqrt(np.mean(np.square(x)) + 1e-30))

def rms_db(x):
    return 20.0 * np.log10(rms(x) + 1e-15)

def rng(seed):
    return np.random.default_rng(seed)

def stereo(n=N):
    return np.zeros((n, 2))

def pan_gains(p):
    """Constant-power pan, p in [-1, 1]; unity per channel at centre."""
    a = (np.clip(p, -1, 1) + 1.0) * np.pi / 4.0
    return np.cos(a) * np.sqrt(2.0), np.sin(a) * np.sqrt(2.0)

def place(buf, sig, t, gain=1.0, pan=0.0):
    """Mix a mono (panned) or stereo signal into `buf` starting at time t (s); clipped at the buffer ends."""
    i = ns(t)
    if sig.ndim == 1:
        l, r = pan_gains(pan)
        sig = np.stack([sig * l, sig * r], axis=1)
    j0 = max(0, -i)
    n = min(len(sig) - j0, len(buf) - max(i, 0))
    if n > 0:
        buf[max(i, 0):max(i, 0) + n] += gain * sig[j0:j0 + n]

def sos_filt(sos, x):
    return signal.sosfilt(sos, x, axis=0)

def lp(x, fc, order=2):
    return sos_filt(signal.butter(order, fc, 'lowpass', fs=SR, output='sos'), x)

def hp(x, fc, order=2):
    return sos_filt(signal.butter(order, fc, 'highpass', fs=SR, output='sos'), x)

def bp(x, f1, f2, order=2):
    return sos_filt(signal.butter(order, [f1, f2], 'bandpass', fs=SR, output='sos'), x)

def rbj_peak(f0, gain_db, q):
    a_ = 10 ** (gain_db / 40.0); w = 2 * np.pi * f0 / SR; al = np.sin(w) / (2 * q)
    b = np.array([1 + al * a_, -2 * np.cos(w), 1 - al * a_]); a = np.array([1 + al / a_, -2 * np.cos(w), 1 - al / a_])
    return np.array([[b[0] / a[0], b[1] / a[0], b[2] / a[0], 1.0, a[1] / a[0], a[2] / a[0]]])

def rbj_shelf(f0, gain_db, high=True, s=0.8):
    a_ = 10 ** (gain_db / 40.0); w = 2 * np.pi * f0 / SR
    al = np.sin(w) / 2 * np.sqrt((a_ + 1 / a_) * (1 / s - 1) + 2); c = np.cos(w); k = 2 * np.sqrt(a_) * al
    if high:
        b = [a_ * ((a_ + 1) + (a_ - 1) * c + k), -2 * a_ * ((a_ - 1) + (a_ + 1) * c), a_ * ((a_ + 1) + (a_ - 1) * c - k)]
        a = [(a_ + 1) - (a_ - 1) * c + k, 2 * ((a_ - 1) - (a_ + 1) * c), (a_ + 1) - (a_ - 1) * c - k]
    else:
        b = [a_ * ((a_ + 1) - (a_ - 1) * c + k), 2 * a_ * ((a_ - 1) - (a_ + 1) * c), a_ * ((a_ + 1) - (a_ - 1) * c - k)]
        a = [(a_ + 1) + (a_ - 1) * c + k, -2 * ((a_ - 1) + (a_ + 1) * c), (a_ + 1) + (a_ - 1) * c - k]
    return np.array([[b[0] / a[0], b[1] / a[0], b[2] / a[0], 1.0, a[1] / a[0], a[2] / a[0]]])

def peq(x, f0, gain_db, q=1.0):
    return sos_filt(rbj_peak(f0, gain_db, q), x)

def shaped_noise(n, r, shape):
    """Gaussian noise with magnitude spectrum shape(f), unit RMS."""
    spec = np.fft.rfft(r.standard_normal(n))
    f = np.fft.rfftfreq(n, 1.0 / SR)
    spec *= shape(np.maximum(f, 1.0)); spec[0] = 0.0
    x = np.fft.irfft(spec, n)
    return x / rms(x)

def pink(n, r, lo=25.0):
    return shaped_noise(n, r, lambda f: 1.0 / np.sqrt(np.maximum(f, lo)))

def brown(n, r, lo=25.0):
    return shaped_noise(n, r, lambda f: 1.0 / np.maximum(f, lo))

def white(n, r):
    return r.standard_normal(n)

def smoothstep(a, b, x):
    u = np.clip((np.asarray(x, dtype=float) - a) / (b - a), 0.0, 1.0)
    return u * u * (3 - 2 * u)

def gate(t_on, t_off, fin=0.004, fout=0.004, t=T):
    """Raised-cosine window on the global time axis: 0 before t_on, 1 inside, 0 after t_off.
    The fade-out ENDS exactly at t_off (so nothing leaks past a hard cut); the fade-in STARTS at t_on."""
    return smoothstep(t_on, t_on + fin, t) * (1.0 - smoothstep(t_off - fout, t_off, t))

def interp_env(points, t):
    """Piecewise-linear envelope through (time, value) points."""
    pts = np.asarray(points, dtype=float)
    return np.interp(t, pts[:, 0], pts[:, 1])

def tv_bandpass(x, fc_of_t, bw_oct, nper=1024, hop=128):
    """Time-varying log-Gaussian band-pass, applied in the STFT domain (zero phase, click free).
    fc_of_t(t) -> centre frequency in Hz for frame times t (s); bw_oct = sigma in octaves (scalar or fn(t))."""
    f, tt, z = signal.stft(x, SR, nperseg=nper, noverlap=nper - hop, window='hann', boundary='zeros', padded=True)
    fc = np.maximum(np.asarray(fc_of_t(tt), dtype=float), 20.0)[None, :]
    bw = np.asarray(bw_oct(tt) if callable(bw_oct) else bw_oct, dtype=float)
    ff = np.maximum(f, 1.0)[:, None]
    m = np.exp(-0.5 * (np.log2(ff / fc) / bw) ** 2)
    _, y = signal.istft(z * m, SR, nperseg=nper, noverlap=nper - hop, window='hann', boundary=True)
    y = y[:len(x)]
    if len(y) < len(x):
        y = np.pad(y, (0, len(x) - len(y)))
    return y

def make_ir(rt60, seed, pre=0.012, bright=7000.0, hf_ratio=0.45, lf_ratio=1.15, length=None):
    """Synthetic stereo reverb impulse response: exponentially decaying noise with frequency-dependent decay,
    a short diffuse build-up, decorrelated channels; energy-normalised per channel."""
    r = rng(seed)
    n = int((length or rt60 * 1.2) * SR)
    t = np.arange(n) / SR
    ir = np.zeros((n, 2))
    lo_sos = signal.butter(2, 600, 'lowpass', fs=SR, output='sos')
    hi_sos = signal.butter(2, 3000, 'highpass', fs=SR, output='sos')
    for ch in range(2):
        z = r.standard_normal(n)
        lo = signal.sosfilt(lo_sos, z); hi = signal.sosfilt(hi_sos, z); mid = z - lo - hi
        tail = (lo * np.exp(-6.908 * t / (rt60 * lf_ratio)) + mid * np.exp(-6.908 * t / rt60)
                + hi * np.exp(-6.908 * t / (rt60 * hf_ratio)))
        tail *= np.sqrt(smoothstep(0.0, 0.02, t))          # diffuse onset instead of a click
        ir[:, ch] = tail
    ir = lp(ir, bright, 2)
    ir = hp(ir, 120.0, 2)
    ir = np.concatenate([np.zeros((int(pre * SR), 2)), ir])
    ir /= np.sqrt((ir ** 2).sum(axis=0, keepdims=True))
    return ir

def reverb(x, ir):
    """Convolve a mono or stereo signal with a stereo IR; returns the WET signal only (same length as x)."""
    if x.ndim == 1:
        x = np.stack([x, x], axis=1)
    out = np.empty_like(x)
    for ch in range(2):
        out[:, ch] = signal.fftconvolve(x[:, ch], ir[:, ch])[:len(x)]
    return out

def width(x, amount):
    """Mid/side width control (amount 1 = unchanged, 0 = mono)."""
    m = 0.5 * (x[:, 0] + x[:, 1]); s = 0.5 * (x[:, 0] - x[:, 1]) * amount
    return np.stack([m + s, m - s], axis=1)

def soft_clip(x, drive=1.0):
    return np.tanh(x * drive) / np.tanh(drive)

# ------------------------------------------------------------------------------------------------ dynamics

def compressor_gain(x, thresh_db, ratio, attack, release, knee_db=6.0, ctrl=2000):
    """Feed-forward RMS compressor gain curve (control-rate detector, soft knee)."""
    hop = SR // ctrl
    p = np.maximum(signal.fftconvolve(x * x, np.ones(480) / 480.0, 'same'), 1e-14)
    lev = 10 * np.log10(p[::hop])
    over = lev - thresh_db
    slope = 1.0 - 1.0 / ratio
    gr = np.where(over <= -knee_db / 2, 0.0,
                  np.where(over >= knee_db / 2, slope * over, slope * (over + knee_db / 2) ** 2 / (2 * knee_db)))
    ca = np.exp(-1.0 / (attack * ctrl)); cr = np.exp(-1.0 / (release * ctrl))
    out = np.empty_like(gr); s = 0.0
    for i, g in enumerate(gr):
        c = ca if g > s else cr
        s = c * s + (1 - c) * g
        out[i] = s
    g_db = -np.interp(np.arange(len(x)), np.arange(len(out)) * hop, out)
    return 10 ** (g_db / 20.0)

def limiter_gain(peak, ceiling, hold=0.024, smooth=0.006):
    """Look-ahead brick-wall limiter gain for a peak envelope (|x| or max of channels). Guarantees
    gain * peak <= ceiling: sliding minimum (hold) followed by a shorter moving average."""
    req = np.minimum(1.0, ceiling / np.maximum(peak, 1e-12))
    h = max(3, int(hold * SR) | 1); s = max(3, int(smooth * SR) | 1)
    g = ndimage.minimum_filter1d(req, size=h, mode='nearest')
    g = ndimage.uniform_filter1d(g, size=min(s, h), mode='nearest')
    return np.minimum(g, req)

def true_peak_db(x):
    y = signal.resample_poly(x, 4, 1, axis=0)
    return 20 * np.log10(np.max(np.abs(y)) + 1e-12)

def k_weight(x):
    """ITU-R BS.1770 K-weighting at 48 kHz."""
    b1 = [1.53512485958697, -2.69169618940638, 1.19839281085285]; a1 = [1.0, -1.69065929318241, 0.73248077421585]
    b2 = [1.0, -2.0, 1.0]; a2 = [1.0, -1.99004745483398, 0.99007225036621]
    return signal.lfilter(b2, a2, signal.lfilter(b1, a1, x, axis=0), axis=0)

def lufs_integrated(x):
    """Integrated loudness (BS.1770-4, 400 ms blocks, 75 % overlap, absolute + relative gating)."""
    if x.ndim == 1:
        x = x[:, None]
    y = k_weight(x)
    blk = int(0.4 * SR); hop = int(0.1 * SR)
    z = []
    for i in range(0, len(y) - blk + 1, hop):
        z.append(np.sum(np.mean(y[i:i + blk] ** 2, axis=0)))
    z = np.array(z); l = -0.691 + 10 * np.log10(z + 1e-20)
    keep = l > -70.0
    if not keep.any():
        return -100.0
    rel = -0.691 + 10 * np.log10(np.mean(z[keep])) - 10.0
    keep &= l > rel
    return float(-0.691 + 10 * np.log10(np.mean(z[keep])))

# ------------------------------------------------------------------------------------------------ voice

def load_voice():
    x, sr = sf.read(os.path.join(HERE, 'vo_48k.wav'), dtype='float64')
    assert sr == SR
    if x.ndim > 1:
        x = x.mean(axis=1)
    x = x[:N] if len(x) >= N else np.pad(x, (0, N - len(x)))
    return x

def process_voice(x):
    """Gentle chain: HP 70 Hz, +2.5 dB presence, mild 2.2:1 compression, transparent look-ahead limiter."""
    y = signal.sosfiltfilt(signal.butter(2, 70.0, 'highpass', fs=SR, output='sos'), x)
    y = peq(y, 3400.0, 2.5, 0.8)
    y = y * compressor_gain(y, thresh_db=-25.0, ratio=2.2, attack=0.008, release=0.14, knee_db=8.0)
    y = y / np.max(np.abs(y)) * dbamp(-1.0)
    # a handful of plosive peaks stand ~4 dB above the rest of the speech; a transparent look-ahead limiter
    # trims just those (active < 2 % of the time, max 3.5 dB) so the voice can sit at about -14.5 LUFS
    y = y * limiter_gain(np.abs(y), dbamp(-4.5), hold=0.020, smooth=0.005)
    return y

def speech_mask(pad=0.0):
    """1 while a word is being spoken (from timing.json), else 0."""
    m = np.zeros(N, dtype=bool)
    for ph in TIMING['phrases']:
        for w in ph['words']:
            m[max(0, ns(w['t0'] - pad)):min(N, ns(w['t1'] + pad))] = True
    return m

def duck_envelope(vo, ctrl=1000, lookahead=0.02, attack=0.015, release=0.25):
    """0..1 side-chain envelope following the voice (fast attack, ~250 ms release, slightly early)."""
    hop = SR // ctrl
    p = np.maximum(signal.fftconvolve(vo * vo, np.ones(960) / 960.0, 'same'), 1e-14)
    lev = 10 * np.log10(p[::hop])
    ref = np.percentile(lev[lev > -60], 80)
    act = np.clip((lev - (ref - 26.0)) / 16.0, 0.0, 1.0)
    words = speech_mask()[::hop][:len(act)].astype(float)       # hold the duck through quiet word tails
    act[:len(words)] = np.maximum(act[:len(words)], words)
    ca = np.exp(-1.0 / (attack * ctrl)); cr = np.exp(-1.0 / (release * ctrl))
    out = np.empty_like(act); s = 0.0
    for i, a in enumerate(act):
        c = ca if a > s else cr
        s = c * s + (1 - c) * a
        out[i] = s
    t_ctrl = np.arange(len(out)) * hop / SR - lookahead
    return np.interp(T, t_ctrl, out)

# ------------------------------------------------------------------------------------------------ ambience / hum

def station_noise(seed, corr=0.55):
    """Air-handling noise of a pressurised module: pink noise through duct-like resonances + faint hiss."""
    r = rng(seed)
    common = pink(N, r); a = np.stack([pink(N, r), pink(N, r)], axis=1)
    a = corr * common[:, None] + np.sqrt(1 - corr * corr) * a
    a = hp(a, 95.0, 2); a = lp(a, 5200.0, 2)
    for f0, g, q in [(190.0, 3.0, 2.0), (430.0, 2.5, 2.5), (1150.0, 2.0, 2.0), (2600.0, -3.0, 1.0)]:
        a = peq(a, f0, g, q)
    lfo = 1.0 + 0.10 * np.sin(2 * np.pi * 0.13 * T + 0.7) + 0.06 * np.sin(2 * np.pi * 0.31 * T + 2.1)
    a *= lfo[:, None]
    hiss = np.stack([white(N, r), white(N, r)], axis=1)
    hiss = lp(hp(hiss, 3500.0, 2), 9000.0, 2)
    return a / rms(a) + hiss / rms(hiss) * dbamp(-16.0)

def build_ambience():
    st = station_noise(101)
    st /= rms(st)
    out = stereo()
    # S1: station from the very first sample (20 ms fade), hard switch at the match cut
    out += st * dbamp(-41.0) * gate(0.0, T_MATCH, fin=0.008, fout=0.003)[:, None]
    # S3..S6a: returns under the liquid transition, a little louder and wider, dies at the hard stop
    out += width(st, 1.6) * dbamp(-39.5) * gate(T_S3 - 0.05, T_STOP, fin=0.15, fout=0.004)[:, None]
    # S2: neutral, warm, quiet room tone on Earth
    r = rng(102)
    room = np.stack([brown(N, r, 40.0), brown(N, r, 40.0)], axis=1) * 0.8 + brown(N, r, 40.0)[:, None] * 0.6
    room = lp(hp(room, 55.0, 2), 850.0, 2)
    room = room / rms(room) * dbamp(-47.0)
    out += room * gate(T_MATCH, T_S3 + 0.10, fin=0.003, fout=0.15)[:, None]
    return out

def build_faint_air():
    """Dead-air bed after the hard stop (absolute level, added after the master gain)."""
    st = station_noise(103, corr=0.4)
    st = st / rms(st) * dbamp(FAINT_AIR_DBFS)
    return st * gate(T_STOP - 0.003, DUR + 1.0, fin=0.003, fout=0.004)[:, None]

def build_hum():
    """Soft mechanical hum: pump/fan harmonics with slow beating + a faint inverter whine."""
    r = rng(202)
    out = stereo()
    partials = [(58.0, 1.0), (58.37, 0.8), (116.2, 0.55), (116.9, 0.40), (174.4, 0.36), (175.1, 0.2), (232.3, 0.20),
                (290.9, 0.11), (348.6, 0.07), (411.0, 0.030), (413.2, 0.026)]
    for f0, a in partials:
        ph = r.uniform(0, 2 * np.pi); dph = r.uniform(-0.6, 0.6)
        out[:, 0] += a * np.sin(2 * np.pi * f0 * T + ph)
        out[:, 1] += a * np.sin(2 * np.pi * f0 * T + ph + dph)
    out *= (1.0 + 0.15 * np.sin(2 * np.pi * 0.21 * T + 1.0))[:, None]
    out = out / rms(out) * dbamp(-45.0)
    g = gate(0.0, T_MATCH, fin=0.008, fout=0.003) + gate(T_S3 - 0.05, T_STOP, fin=0.15, fout=0.004)
    return out * g[:, None]

# ------------------------------------------------------------------------------------------------ bass

def build_bass():
    out = stereo()
    # 1) sub swell under the pull-back (D1 + D2 so it also reads on small speakers)
    t0, t1 = 1.75, 3.25
    n = ns(t1 - t0); t = np.arange(n) / SR
    env = np.sin(np.pi * smoothstep(0.0, t1 - t0, t) ** 0.85) ** 2
    f = 36.71 * (1.0 - 0.04 * t / (t1 - t0))
    ph = 2 * np.pi * np.cumsum(f) / SR
    sw = env * (np.sin(ph) + 0.55 * np.sin(2 * ph + 0.4) + 0.10 * np.sin(3 * ph))
    place(out, sw, t0, gain=dbamp(-30.0))
    # 2) soft low hit on the station reveal (pitch settles on Bb1)
    def thump(f_end, f_start, tau, amp_noise=0.25, seed=7):
        n = ns(1.6); t = np.arange(n) / SR
        f = f_end + (f_start - f_end) * np.exp(-t / 0.045)
        ph = 2 * np.pi * np.cumsum(f) / SR
        env = np.exp(-t / tau) * (1 - np.exp(-t / 0.004))
        y = env * (np.sin(ph) + 0.30 * np.sin(2 * ph))
        nz = lp(white(n, rng(seed)), 140.0, 2) * np.exp(-t / 0.20) * (1 - np.exp(-t / 0.006))
        y += amp_noise * nz / (np.max(np.abs(nz)) + 1e-9)
        return y * smoothstep(1.6, 1.3, t)
    place(out, thump(58.27, 112.0, 0.26), EV['station_reveal'], gain=dbamp(-21.0))
    # 3) low sine swell under the microscopic shot (C2 + G2), ends cleanly at 11.55
    m0, m1 = EV['micro_shot']
    n = ns(m1 - m0); t = np.arange(n) / SR
    env = smoothstep(0.0, 1.0, t) ** 1.5 * (1.0 - smoothstep(m1 - m0 - 0.55, m1 - m0, t))
    sw = env * (np.sin(2 * np.pi * 65.41 * t) + 0.5 * np.sin(2 * np.pi * 98.0 * t + 0.3) + 0.2 * np.sin(2 * np.pi * 130.81 * t))
    place(out, sw, m0, gain=dbamp(-29.0))
    # 4) very soft hit on the hero cut (D2)
    place(out, thump(73.42, 116.0, 0.24, amp_noise=0.15, seed=8), EV['hero_cut'], gain=dbamp(-25.0))
    return out

# ------------------------------------------------------------------------------------------------ water

def bubble(f0, xi=0.1, amp=1.0, rise=None, attack=0.0007, damp=1.0):
    """Minnaert bubble (van den Doel 2005): damped sine with a rising pitch."""
    d = damp * (0.043 * f0 + 0.0014 * f0 ** 1.5)
    dur = min(0.45, 9.0 / d)
    t = np.arange(int(dur * SR)) / SR
    sigma = xi * d if rise is None else rise
    ph = 2 * np.pi * f0 * (t + 0.5 * sigma * t * t)
    return amp * np.sin(ph) * np.exp(-d * t) * smoothstep(0.0, attack, t)

def plink(r, f_lo, f_hi, n_bub=2, spread=0.03, tick=0.25, damp=0.55):
    """A tiny wet droplet event: a few small bubbles + a soft wet tick."""
    n = int(0.3 * SR); y = np.zeros(n)
    for k in range(n_bub):
        f0 = f_lo * (f_hi / f_lo) ** r.random()
        dt = 0.0 if k == 0 else (0.006 + r.random() * spread)
        b = bubble(f0, xi=0.08 + 0.22 * r.random(), amp=1.0 if k == 0 else 0.35 + 0.35 * r.random(), damp=damp)
        i = int(dt * SR); m = min(len(b), n - i); y[i:i + m] += b[:m]
    if tick > 0:
        m = int(0.004 * SR)
        nz = bp(white(m * 4, r), 2500.0, 7000.0, 2)[:m] * np.hanning(m)
        y[:m] += tick * nz / (np.max(np.abs(nz)) + 1e-9)
    return y

def micro_bubbles(r, dur, rate_fn, f_lo, f_hi, amp=1.0):
    """Sparse cloud of very small bubbles (Poisson process with a time-varying rate) — 'wet' texture."""
    n = ns(dur); y = stereo(n)
    t = 0.0
    while True:
        rate = max(rate_fn(t), 0.5)
        t += r.exponential(1.0 / rate)
        if t >= dur - 0.05:
            break
        f0 = f_lo * (f_hi / f_lo) ** r.random()
        place(y, bubble(f0, xi=0.1 + 0.3 * r.random(), amp=amp * (0.3 + 0.7 * r.random() ** 2)), t, pan=r.uniform(-0.5, 0.5))
    return y

def build_water(ir_room):
    r = rng(303)
    dry = stereo(); wet_send = stereo()

    # --- S1: three delicate tear-bead sounds
    for k, tb in enumerate(EV['tear_bead_forms']):
        p = plink(r, 1900.0, 3400.0, n_bub=2, spread=0.035, tick=0.2)
        place(dry, p, tb, gain=dbamp(-25.0), pan=(-0.2, 0.15, -0.05)[k % 3])
        place(wet_send, p, tb, gain=dbamp(-33.0))

    # --- S2: soft wet slide of the tear down the cheek + one small drip
    r0, r1 = EV['tear_roll']
    dur = r1 - r0 + 0.10
    n = ns(dur); t = np.arange(n) / SR
    speed = smoothstep(0.0, 0.25, t) * (0.35 + 0.65 * smoothstep(0.3, 1.0, t)) * (1.0 - smoothstep(r1 - r0 - 0.12, r1 - r0 + 0.05, t))
    fr = bp(white(n, r), 1800.0, 6000.0, 2)
    fr = fr / rms(fr) * speed * (1.0 + 0.25 * np.sin(2 * np.pi * 7.3 * t) * smoothstep(0.2, 0.6, t))
    place(dry, fr, r0, gain=dbamp(-47.0), pan=0.1)
    mb = micro_bubbles(r, dur, lambda tt: 10.0 + 28.0 * min(1.0, tt / 1.0), 2600.0, 6200.0)
    mb *= speed[:, None]
    place(dry, mb, r0, gain=dbamp(-37.0))
    drip_t = r1 - 0.12                                         # 5.93 s
    drip = plink(r, 1350.0, 1650.0, n_bub=2, spread=0.02, tick=0.5)
    place(dry, drip, drip_t, gain=dbamp(-26.0), pan=0.1)

    # --- 6.05–6.55: dive through the droplet (suction glide + plunge noise + rising bubbles)
    d0, d1 = EV['through_tear_transition']
    dur = d1 - d0
    n = ns(dur + 0.25); t = np.arange(n) / SR
    env = np.sin(np.pi * np.clip(t / (dur + 0.12), 0, 1)) ** 1.5
    nz = np.stack([white(n, r), white(n, r)], axis=1)
    fc = lambda tt: 2600.0 * (300.0 / 2600.0) ** np.clip(tt / dur, 0, 1)
    plunge = np.stack([tv_bandpass(nz[:, c], fc, 0.55) for c in range(2)], axis=1)
    plunge = plunge / rms(plunge) * env[:, None]
    place(dry, plunge, d0, gain=dbamp(-31.5))
    fg = 540.0 * (170.0 / 540.0) ** smoothstep(0.0, dur, t)
    suction = np.sin(2 * np.pi * np.cumsum(fg) / SR) * env ** 2
    suction *= 1.0 + 0.3 * np.sin(2 * np.pi * 19.0 * t)
    place(dry, suction, d0, gain=dbamp(-29.0))
    for k in range(14):
        tb = d0 + 0.08 + (dur - 0.10) * r.random() ** 0.8
        f0 = 500.0 * (1900.0 / 500.0) ** r.random()
        b = bubble(f0, rise=3.0 + 10.0 * r.random(), amp=0.4 + 0.6 * r.random(), attack=0.002)
        place(dry, b, tb, gain=dbamp(-31.0), pan=r.uniform(-0.6, 0.6))
        place(wet_send, b, tb, gain=dbamp(-35.0))

    # --- S3: tears gather — gentle beads
    for k, tb in enumerate(EV['tears_gather_beads']):
        p = plink(r, 1700.0, 3100.0, n_bub=2 + (k % 2), spread=0.04, tick=0.18)
        place(dry, p, tb, gain=dbamp(-26.0), pan=(-0.25, 0.2, -0.1, 0.25)[k % 4])
        place(wet_send, p, tb, gain=dbamp(-32.0))

    # --- S4: slow, slightly viscous liquid surface (wobble + lazy glugs) and merge plinks
    g0, g1 = EV['ball_grow']
    dur = g1 - g0
    n = ns(dur); t = np.arange(n) / SR
    wob = np.stack([brown(n, r, 60.0), brown(n, r, 60.0)], axis=1)
    lfo = 0.55 + 0.25 * np.sin(2 * np.pi * 1.7 * t + 0.3) + 0.15 * np.sin(2 * np.pi * 2.9 * t + 1.9) + 0.10 * np.sin(2 * np.pi * 4.3 * t)
    fcw = lambda tt: 380.0 + 170.0 * np.sin(2 * np.pi * 2.3 * tt + 0.8) + 60.0 * np.sin(2 * np.pi * 3.7 * tt)
    wob = np.stack([tv_bandpass(wob[:, c], fcw, 0.45, nper=2048, hop=256) for c in range(2)], axis=1)
    wob = wob / rms(wob) * (np.clip(lfo, 0, None) * smoothstep(0.0, 0.5, t) * (1 - smoothstep(dur - 0.4, dur, t)))[:, None]
    place(dry, wob, g0, gain=dbamp(-45.0))
    tg = 0.25
    while tg < dur - 0.3:                                       # lazy low glugs
        f0 = 240.0 * (520.0 / 240.0) ** r.random()
        b = bubble(f0, rise=2.5 + 4.0 * r.random(), amp=0.5 + 0.5 * r.random(), attack=0.004)
        place(dry, b, g0 + tg, gain=dbamp(-36.0), pan=r.uniform(-0.35, 0.35))
        place(wet_send, b, g0 + tg, gain=dbamp(-38.0))
        tg += 0.28 + 0.45 * r.random()
    for k, tb in enumerate(EV['ball_merge_beads']):
        p = plink(r, 1000.0, 1800.0, n_bub=2, spread=0.03, tick=0.12)
        bl = bubble(470.0 + 60.0 * k, rise=6.0, amp=0.8, attack=0.003)
        place(dry, p, tb, gain=dbamp(-27.0), pan=(-0.15, 0.2, -0.2, 0.1, 0.0)[k % 5])
        place(dry, bl, tb + 0.012, gain=dbamp(-29.0))
        place(wet_send, p, tb, gain=dbamp(-32.0))

    # --- S5: quiet wet creep over the nose bridge, pitch rising slightly; bloop when it reaches the other eye
    c0, c1 = EV['bridge_cross']
    dur = c1 - c0 + 0.25
    n = ns(dur); t = np.arange(n) / SR
    nz = np.stack([pink(n, r), pink(n, r)], axis=1)
    fcc = lambda tt: 620.0 * (1250.0 / 620.0) ** np.clip(tt / (c1 - c0), 0, 1) * (1.0 + 0.06 * np.sin(2 * np.pi * 5.1 * tt))
    creep = np.stack([tv_bandpass(nz[:, c], fcc, 0.38, nper=2048, hop=256) for c in range(2)], axis=1)
    cenv = smoothstep(0.0, 0.35, t) * (0.55 + 0.45 * t / dur) * (1 - smoothstep(c1 - c0 - 0.05, dur, t))
    cenv *= 1.0 + 0.2 * np.sin(2 * np.pi * 3.1 * t + 0.5)
    creep = creep / rms(creep) * cenv[:, None]
    place(dry, creep, c0, gain=dbamp(-42.0))
    mb = micro_bubbles(r, dur, lambda tt: 18.0 + 40.0 * tt / dur, 1300.0, 4200.0)
    mb *= cenv[:, None]
    place(dry, mb, c0, gain=dbamp(-38.0))
    tb = EV['bridge_touch_second_eye']
    bloop = bubble(430.0, rise=8.5, amp=1.0, attack=0.005)
    place(dry, bloop, tb, gain=dbamp(-22.5), pan=-0.15)
    place(dry, plink(r, 1500.0, 2300.0, n_bub=2, spread=0.03, tick=0.15), tb + 0.07, gain=dbamp(-30.0), pan=-0.2)
    place(wet_send, bloop, tb, gain=dbamp(-27.0))

    out = dry + reverb(wet_send, ir_room) * dbamp(4.0)
    return out * gate(0.0, T_STOP, fin=0.0005, fout=0.004)[:, None]

# ------------------------------------------------------------------------------------------------ whoosh & tonal spot fx

def karplus(f0, dur, r, damp=0.992, soften=2):
    """Karplus-Strong plucked string (pizzicato)."""
    n = int(dur * SR); p = int(round(SR / f0))
    buf = r.uniform(-1, 1, p)
    for _ in range(soften):
        buf = 0.5 * (buf + np.roll(buf, 1))
    buf -= buf.mean()
    y = np.empty(n)
    for i in range(n):
        j = i % p
        y[i] = buf[j]
        buf[j] = damp * 0.5 * (buf[j] + buf[(j + 1) % p])
    return y

def build_whoosh(ir_room):
    r = rng(404)
    out = stereo(); send = stereo()

    # 1) soft airy whoosh on the pull-back (cue 1.95–2.75)
    p0, p1 = EV['pullback_whoosh']
    t0 = p0 - 0.12; dur = (p1 - p0) + 0.30
    n = ns(dur); t = np.arange(n) / SR
    u = t / dur
    fc = lambda tt: 380.0 * np.exp(np.log(1700.0 / 380.0) * np.sin(np.pi * np.clip(tt / dur, 0, 1)) ** 1.2)
    env = np.sin(np.pi * np.clip(u, 0, 1)) ** 2.2
    w = np.stack([tv_bandpass(white(n, r), fc, 0.75) for _ in range(2)], axis=1)
    air = np.stack([tv_bandpass(white(n, r), lambda tt: 4500.0 + 0 * tt, 0.6) for _ in range(2)], axis=1)
    w = w / rms(w) + air / rms(air) * dbamp(-9.0)
    pan = -0.45 + 0.9 * u                                       # drifts left -> right
    l, rr = pan_gains(pan)
    w = np.stack([w[:, 0] * l, w[:, 1] * rr], axis=1) * env[:, None]
    place(out, w, t0, gain=dbamp(-33.0))

    # 2) faster rising whoosh on the crash-zoom, cut dead by the match cut
    c0, c1 = EV['crash_in_whoosh']
    t0 = c0 - 0.04; dur = T_MATCH - t0
    n = ns(dur); t = np.arange(n) / SR
    u = t / dur
    fc = lambda tt: 320.0 * (3000.0 / 320.0) ** np.clip(tt / dur, 0, 1)
    w = np.stack([tv_bandpass(white(n, r), fc, 0.6) for _ in range(2)], axis=1)
    w = w / rms(w) * (u ** 2.2 * (1.0 - smoothstep(dur - 0.004, dur, t)))[:, None]
    place(out, w, t0, gain=dbamp(-29.0))

    # 3) gravity arrow: tiny up-sweep + soft glassy ping (D6/A6)
    ta = EV['gravity_arrow_in']
    n = ns(0.10); t = np.arange(n) / SR
    up = tv_bandpass(white(n, r), lambda tt: 900.0 * (4200.0 / 900.0) ** np.clip(tt / 0.10, 0, 1), 0.4, nper=512, hop=64)
    up = up / rms(up) * (t / 0.10) ** 2 * (1 - smoothstep(0.094, 0.10, t))
    place(out, up, ta - 0.10, gain=dbamp(-40.0), pan=0.2)
    n = ns(0.9); t = np.arange(n) / SR
    ping = np.zeros(n)
    for f0, a, tau in [(1174.66, 1.0, 0.20), (1760.0, 0.50, 0.15), (2349.32, 0.22, 0.11), (3520.0, 0.10, 0.07), (4698.6, 0.04, 0.05)]:
        ping += a * np.sin(2 * np.pi * f0 * t) * np.exp(-t / tau)
    ping *= np.minimum(1.0, t / 0.003)
    place(out, ping, ta, gain=dbamp(-30.0), pan=0.2)
    place(send, ping, ta, gain=dbamp(-34.0))

    # 4) microscopic shot: quiet crystalline grain cloud (pentatonic partials, ends cleanly at 11.55)
    m0, m1 = EV['micro_shot']
    dur = m1 - m0
    cloud = stereo(ns(dur))
    scale = [1174.66, 1318.51, 1567.98, 1760.0, 2093.0, 2349.32, 2637.02, 3135.96, 3520.0, 4186.01, 4698.64, 5274.04]
    tg = 0.02
    while tg < dur - 0.06:
        f0 = scale[int(r.integers(0, len(scale)))] * 2 ** (r.normal(0, 4.0) / 1200.0)
        gl = int((0.012 + 0.03 * r.random()) * SR)
        g = np.sin(2 * np.pi * f0 * np.arange(gl) / SR + r.uniform(0, 6.28)) * np.hanning(gl) * (0.25 + 0.75 * r.random() ** 2)
        place(cloud, g, tg, pan=r.uniform(-0.8, 0.8))
        tg += r.exponential(1.0 / 46.0)
    tt = np.arange(len(cloud)) / SR
    cenv = smoothstep(0.0, 0.30, tt) * (1.0 - smoothstep(dur - 0.22, dur - 0.01, tt))
    cl_wet = reverb(cloud, ir_room) * dbamp(6.0)
    cloud = (cloud + cl_wet) * cenv[:, None]
    place(out, cloud, m0, gain=dbamp(-41.0))

    # 5) crash-zoom reaction: one soft pizzicato-like pluck (D3 + A3), no cartoon boing
    tz = EV['crash_zoom_reaction']
    pz = karplus(146.83, 0.55, r, damp=0.9875) + 0.7 * karplus(220.0, 0.55, r, damp=0.985)
    pz = lp(pz, 2200.0, 2) * np.minimum(1.0, np.arange(len(pz)) / (0.002 * SR))
    pz *= 1.0 - smoothstep(0.40, 0.55, np.arange(len(pz)) / SR)
    pz /= np.max(np.abs(pz))
    place(out, pz, tz, gain=dbamp(-26.0), pan=0.1)
    place(send, pz, tz, gain=dbamp(-32.0))

    out += reverb(send, ir_room) * dbamp(4.0)
    return out * gate(0.0, T_STOP, fin=0.0005, fout=0.004)[:, None]

# ------------------------------------------------------------------------------------------------ additive tone generators

def midi_hz(m):
    return 440.0 * 2.0 ** ((m - 69) / 12.0)

def saw_voice(f0, t, r, cutoff=1200.0, slope=1.6, drift_cents=4.0, drift_hz=0.23, vib_cents=0.0, vib_hz=5.6, kmax=40):
    """Band-limited sawtooth by additive synthesis; harmonics are weighted by a low-pass response (no aliasing).
    Slow random pitch drift (+ optional vibrato) gives the ensemble its slow beating."""
    ph = 2 * np.pi * f0 * t + r.uniform(0, 2 * np.pi)
    dev = (f0 * (2 ** (drift_cents / 1200.0) - 1)) / drift_hz * np.sin(2 * np.pi * drift_hz * t * r.uniform(0.7, 1.3) + r.uniform(0, 6.28))
    if vib_cents > 0:
        vr = vib_hz * r.uniform(0.92, 1.08)
        dev = dev + (f0 * (2 ** (vib_cents / 1200.0) - 1)) / vr * np.sin(2 * np.pi * vr * t + r.uniform(0, 6.28))
    ph = ph + dev
    k_top = int(min(kmax, max(1, (cutoff * 5.0) // f0)))
    y = np.zeros_like(t)
    for k in range(1, k_top + 1):
        a = (1.0 / k) / np.sqrt(1.0 + (k * f0 / cutoff) ** (2 * slope))
        y += a * np.sin(k * ph + r.uniform(0, 2 * np.pi))
    return y

def chord_pad(notes, t, r, cutoff, detunes, vib_cents=0.0, sub=None):
    """Stereo ensemble pad: every note gets several detuned saw voices spread over the stereo field."""
    out = np.zeros((len(t), 2))
    for m in notes:
        f0 = midi_hz(m)
        for d in detunes:
            v = saw_voice(f0 * 2 ** (d / 1200.0), t, r, cutoff=cutoff, vib_cents=vib_cents)
            l, rr = pan_gains(r.uniform(-0.8, 0.8))
            out[:, 0] += v * l; out[:, 1] += v * rr
    if sub is not None:
        s = np.sin(2 * np.pi * midi_hz(sub) * t + r.uniform(0, 6.28))
        out += 0.9 * s[:, None]
    return out

# ------------------------------------------------------------------------------------------------ music bed (0 → 17.65)

# (start, end, midi notes, sub note) — chord changes sit on the picture cuts
BED_CHORDS = [
    (0.00, 4.08, [50, 57, 65, 69, 76], 38),        # Dm9             S1  station, curious
    (4.08, 6.45, [53, 60, 64, 69], 41),            # Fmaj7           S2  Earth, warmer
    (6.45, 9.95, [58, 65, 69, 74], 46),            # Bbmaj7          S3  station reveal, wonder
    (9.95, 11.60, [52, 60, 62, 67], 48),           # C(add9)/E       S3  microscopic
    (11.60, 15.15, [50, 57, 65, 69, 76], 38),      # Dm9             S4  hero water ball
    (15.15, 16.55, [50, 58, 60, 65], 46),          # Bb(add9)/D      S5
    (16.55, 17.80, [45, 52, 55, 62], 45),          # A7sus4          S5  → resolves into the sad cue
]

def build_music_bed(ir_hall):
    r = rng(505)
    pre = 3.5                                                  # pre-roll: pad and hall are already sounding at t = 0
    dry = stereo(N + ns(pre))
    xf = 0.45                                                  # chord cross-fade
    for i, (c0, c1, notes, sub) in enumerate(BED_CHORDS):
        a = -pre if i == 0 else c0 - xf / 2
        b = min(DUR, c1 + xf / 2)
        n = ns(b - a); t = np.arange(n) / SR
        pad = chord_pad(notes, t, r, cutoff=950.0, detunes=(-8.0, 0.0, 7.0), sub=sub)
        fin = 0.8 if i == 0 else xf
        env = smoothstep(0.0, fin, t) * (1.0 - smoothstep(b - a - (0.30 if i == len(BED_CHORDS) - 1 else xf), b - a, t))
        pad *= env[:, None] / np.sqrt(len(notes))
        place(dry, pad, a + pre)
    wet = reverb(dry, ir_hall)
    out = (0.55 * dry + 0.85 * wet)[ns(pre):ns(pre) + N]
    out *= (1.0 + 0.06 * np.sin(2 * np.pi * 0.17 * T + 0.4))[:, None]
    out = hp(np.concatenate([out[:ns(0.5)][::-1], out]), 110.0, 2)[ns(0.5):]     # mirrored lead-in: no filter transient at t = 0
    out = out / rms(out[:ns(T_SAD)]) * dbamp(-33.0)
    return out * gate(0.0, T_SAD + 0.15, fin=0.010, fout=0.25)[:, None]

# ------------------------------------------------------------------------------------------------ piano (Salamander samples)

SAL_NOTES = {'A1': 33, 'C2': 36, 'Ds2': 39, 'Fs2': 42, 'A2': 45, 'C3': 48, 'Ds3': 51, 'Fs3': 54, 'A3': 57, 'C4': 60,
             'Ds4': 63, 'Fs4': 66, 'A4': 69, 'C5': 72, 'Ds5': 75, 'Fs5': 78, 'A5': 81, 'C6': 84}
_sal_cache = {}

def _load_sample(name):
    if name not in _sal_cache:
        path = os.path.join(HERE, 'samples', 'salamander', name + '.mp3')
        raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ac', '2', '-ar', str(SR), '-'],
                             capture_output=True, check=True).stdout
        x = np.frombuffer(raw, np.float32).reshape(-1, 2).astype(np.float64)
        m = np.abs(x).max(axis=1)
        on = int(np.argmax(m > 0.02 * m.max()))
        x = x[max(0, on - 48):]                                 # trim encoder delay; keep 1 ms pre-attack
        _sal_cache[name] = x / np.max(np.abs(x))
    return _sal_cache[name]

def have_salamander():
    return all(os.path.exists(os.path.join(HERE, 'samples', 'salamander', k + '.mp3')) for k in SAL_NOTES)

def synth_piano_note(midi, dur):
    """Fallback only (if the Salamander samples are missing): inharmonic additive partials + hammer noise."""
    f0 = midi_hz(midi); n = int(dur * SR); t = np.arange(n) / SR
    b = 0.0004 * (midi / 60.0) ** 2
    y = np.zeros(n)
    for k in range(1, int(min(24, 9000 // f0)) + 1):
        fk = k * f0 * np.sqrt(1 + b * k * k)
        y += (1.0 / k ** 1.4) * np.sin(2 * np.pi * fk * t) * np.exp(-t * (0.9 + 0.35 * k))
    y *= np.minimum(1.0, t / 0.004)
    y = np.stack([y, y], axis=1)
    return y / np.max(np.abs(y))

def piano_note(midi, dur, vel=0.6, felt=True, release=0.25):
    """One piano note (stereo). Nearest Salamander sample (minor-third grid) pitch-shifted by resampling."""
    if have_salamander():
        name = min(SAL_NOTES, key=lambda k: abs(SAL_NOTES[k] - midi))
        x = _load_sample(name)
        ratio = 2.0 ** ((midi - SAL_NOTES[name]) / 12.0)
        n_src = int(min(len(x), (dur + release + 0.05) * SR * ratio + 64))
        src = x[:n_src]
        if abs(ratio - 1.0) > 1e-9:
            n_out = int(n_src / ratio)
            idx = np.arange(n_out) * ratio
            i0 = np.floor(idx).astype(int); fr = (idx - i0)[:, None]
            i1 = np.minimum(i0 + 1, n_src - 1)
            src = lp(src, min(20000.0, 0.45 * SR / max(ratio, 1.0)), 4) if ratio > 1.0 else src
            y = src[i0] * (1 - fr) + src[i1] * fr
        else:
            y = src.copy()
    else:
        y = synth_piano_note(midi, dur + release)
    n = min(len(y), int((dur + release) * SR))
    y = y[:n]
    t = np.arange(n) / SR
    y = y * (1.0 - smoothstep(dur, dur + release, t))[:, None]
    if felt:                                                    # felt-piano: softer hammer, darker tone
        y = lp(y, 2400.0, 1)
        y = y * (0.35 + 0.65 * smoothstep(0.0, 0.010, t))[:, None]
    return y * vel

# (time, midi, velocity) — onsets sit at the START of the pauses between phrases, never on a word onset
BED_PIANO = [
    (1.86, 69, 0.55), (2.00, 76, 0.50),            # after «بالفضاء»            A4  E5   (Dm9: 5th, 9th)
    (3.70, 77, 0.50), (3.88, 72, 0.44),            # after «على الأرض»          F5  C5   (→ Fmaj7 after the cut)
    (8.06, 74, 0.50), (8.19, 77, 0.50),            # after «محطة الفضاء»        D5  F5   (Bbmaj7: 3rd, 5th)
    (11.36, 76, 0.48), (11.59, 81, 0.52),          # after «السطحي» / hero cut  E5  A5   (C/E → Dm9)
    (12.88, 77, 0.48), (13.02, 74, 0.42),          # after «أكثر»               F5  D5
    (14.98, 77, 0.48), (15.11, 81, 0.44),          # after «على عينك»           F5  A5
    (16.12, 67, 0.42),                             # after «توصل»               G4       (6th of Bb → 7th of A7sus)
]

def build_piano(ir_hall):
    dry = stereo()
    for k, (t0, midi, vel) in enumerate(BED_PIANO):
        y = piano_note(midi, 2.6, vel=vel, felt=True, release=0.6)
        pan = ((midi - 72) / 24.0) * 0.5
        l, r_ = pan_gains(pan)
        y = np.stack([y[:, 0] * l, y[:, 1] * r_], axis=1) / np.sqrt(2)
        place(dry, y, t0)
    wet = reverb(dry, ir_hall)
    out = dry + 0.9 * wet
    out = hp(out, 120.0, 2)
    return out * dbamp(-19.0) * gate(0.0, T_SAD + 0.10, fin=0.001, fout=0.30)[:, None]

# ------------------------------------------------------------------------------------------------ the exaggerated sad cue (17.65 → 20.78)

def violin_body(seed=11):
    """Magnitude response of a violin-like body: Helmholtz + wood modes, broad 'bridge hill', many narrow peaks."""
    r = rng(seed)
    f = np.geomspace(100.0, 16000.0, 2400)
    d = np.zeros_like(f)
    def peak(f0, g, bw):
        return g / (1.0 + ((f - f0) / (bw / 2.0)) ** 2)
    for f0, g, bw in [(275.0, 6.0, 26.0), (460.0, 6.5, 40.0), (550.0, 5.5, 46.0), (700.0, 3.5, 90.0), (1000.0, 5.0, 170.0),
                      (1500.0, 4.0, 240.0), (2400.0, 9.5, 750.0), (3100.0, 7.0, 800.0)]:
        d += peak(f0, g, bw)
    for _ in range(46):
        f0 = 600.0 * (5200.0 / 600.0) ** r.random()
        d += peak(f0, r.uniform(-4.0, 4.5), r.uniform(40.0, 130.0))
    d += -14.0 * np.log2(np.maximum(f / 4300.0, 1.0))          # roll-off above the bridge hill
    d += -6.0 * np.log2(np.maximum(240.0 / f, 1.0))            # little radiation below the air mode
    return f, 10 ** (d / 20.0)

def build_violin(t_start, t_end, notes, r):
    """Weeping solo-violin-like lead: portamento, delayed widening vibrato, body-formant-shaped harmonics,
    bow noise. notes = [(onset_time, midi, portamento_seconds), ...] (legato; the slide straddles the onset)."""
    n = ns(t_end - t_start); t = np.arange(n) / SR + t_start
    midi = np.full(n, float(notes[0][1]))
    for (tn, mn, glide), (tp, mp_, _) in zip(notes[1:], notes[:-1]):
        midi += (mn - mp_) * smoothstep(tn - glide * 0.65, tn + glide * 0.35, t)
    # vibrato: restarts (narrow) on every new note, widens as the note is held
    depth = np.zeros(n)
    onsets = [x[0] for x in notes] + [t_end + 1.0]
    for i, (tn, mn, _) in enumerate(notes):
        seg = (t >= tn) & (t < onsets[i + 1])
        held = t[seg] - tn
        depth[seg] = 9.0 + 30.0 * smoothstep(0.10, 0.55, held)
    depth = signal.sosfiltfilt(signal.butter(1, 12.0, 'lowpass', fs=SR, output='sos'), depth)
    rate = 5.7 + 0.35 * np.sin(2 * np.pi * 0.4 * (t - t_start) + 1.0)
    vib = depth * np.sin(2 * np.pi * np.cumsum(rate) / SR)
    jit = signal.sosfiltfilt(signal.butter(2, 9.0, 'lowpass', fs=SR, output='sos'), r.standard_normal(n)) * 9.0   # cents
    f0 = 440.0 * 2.0 ** ((midi - 69.0) / 12.0 + (vib + jit) / 1200.0)
    ph = 2 * np.pi * np.cumsum(f0) / SR
    fgrid, body = violin_body()
    y = np.zeros(n)
    for k in range(1, 26):
        fk = k * f0
        a = np.interp(fk, fgrid, body) / k ** 0.95
        a = np.where(fk < 15000.0, a, 0.0)
        y += a * np.sin(k * ph + r.uniform(0, 2 * np.pi))
    # bow: legato re-articulation dip on each note change, slow attack on the first note
    amp = np.ones(n)
    for tn, _, _ in notes[1:]:
        amp *= 1.0 - 0.30 * np.exp(-0.5 * ((t - tn) / 0.035) ** 2)
    amp *= smoothstep(notes[0][0], notes[0][0] + 0.12, t)
    amp *= 1.0 + 0.05 * np.sin(2 * np.pi * np.cumsum(rate) / SR + 0.8)          # vibrato-linked shimmer
    noise = bp(r.standard_normal(n), 1500.0, 7000.0, 2)
    y = (y / (np.max(np.abs(y)) + 1e-9) + 0.035 * noise / rms(noise)) * amp
    return y

SAD_BEAT = 1.0
SAD_CHORDS = [                               # i – iiø7/Bb – V7 : the lament bass D–Bb–A, never allowed to resolve
    (0.0, 1.0, [50, 57, 62, 65, 69], 38),    # Dm
    (1.0, 2.0, [46, 55, 58, 62, 67], 34),    # Gm6/Bb  (with the E of the melody: E half-diminished)
    (2.0, 2.42, [45, 52, 57, 62, 64, 67], 33),   # A7sus4 (the violin's D is suspended …)
    (2.42, 3.4, [45, 52, 57, 61, 64, 67], 33),   # A7     (… and resolves to the leading tone C#)
]
SAD_TRIPLETS = [                             # (beat offset, midi, vel)  right-hand broken chords, "Moonlight" style
    (0.000, 57, 0.62), (0.333, 62, 0.58), (0.667, 65, 0.60),      # A3  D4  F4
    (1.000, 58, 0.66), (1.333, 62, 0.62), (1.667, 67, 0.66),      # Bb3 D4  G4
    (2.000, 57, 0.72), (2.333, 62, 0.70), (2.667, 61, 0.76),      # A3  D4  C#4  (4–3 with the violin)
    (3.000, 67, 0.86),                                            # G4 (the 7th) … cut
]
SAD_BASS = [(0.0, 38, 0.72), (0.0, 50, 0.50), (1.0, 34, 0.76), (1.0, 46, 0.52), (2.0, 33, 0.84), (2.0, 45, 0.58), (3.0, 33, 0.90)]
# (beat, midi, portamento seconds): A4 ⟶ F5 (the "sob": minor 6th up) – held as a 7th over Gm – E5 – D5 (4–3 suspension
# over A7) – C#5 (leading tone, widening vibrato, crescendo) – starts to slide up … and is cut mid-slide
SAD_MELODY = [(0.0, 69, 0.13), (0.50, 77, 0.17), (1.50, 76, 0.11), (2.00, 74, 0.11), (2.42, 73, 0.11), (3.12, 76, 0.34)]

def build_sad_cue(ir_hall):
    r = rng(606)
    t0 = T_SAD
    span = T_STOP - t0 + 0.6
    n = ns(span); t = np.arange(n) / SR
    swell = 0.50 + 0.50 * smoothstep(0.0, T_STOP - t0, t) ** 1.3 + 0.35 * smoothstep(T_STOP - t0 - 0.45, T_STOP - t0, t)

    # --- swelling string pad
    strings = stereo(n)
    for c0, c1, notes, sub in SAD_CHORDS:
        a = max(0.0, c0 - 0.12); b = min(span, c1 + 0.12)
        m = ns(b - a); tt = np.arange(m) / SR
        pad = chord_pad(notes, tt, r, cutoff=2300.0, detunes=(-11.0, -4.0, 5.0, 12.0), vib_cents=7.0, sub=sub)
        env = smoothstep(0.0, 0.24 if c0 > 0 else 0.10, tt) * (1.0 - smoothstep(b - a - 0.24, b - a, tt))
        place(strings, pad * env[:, None] / np.sqrt(len(notes)), a)
    strings = strings / rms(strings) * swell[:, None]

    # --- melodramatic piano: pick-up note, octave basses, broken-chord triplets
    piano = stereo(n + ns(0.4))
    off = 0.30                                                 # buffer starts 0.30 s before the cue (pick-up)
    def held(b_):                                              # sustain pedal: changed with the harmony (beats 1 and 2),
        nxt = 4.0 if b_ >= 2.0 - 1e-6 else np.floor(b_ + 1e-6) + 1.0   # then held through the dominant until the cut
        return (nxt - b_) * SAD_BEAT + 0.04
    pk = piano_note(69, 0.21 + SAD_BEAT, vel=0.50, felt=False, release=0.35)
    place(piano, pk, off - 0.21)                               # 17.44: A4 pick-up into the downbeat
    for b_, midi, vel in SAD_BASS:
        place(piano, piano_note(midi, held(b_), vel=vel, felt=False, release=0.35), off + b_ * SAD_BEAT)
    for b_, midi, vel in SAD_TRIPLETS:
        y = piano_note(midi, held(b_), vel=vel, felt=False, release=0.35)
        l, r_ = pan_gains((midi - 60) / 24.0 * 0.4)
        place(piano, np.stack([y[:, 0] * l, y[:, 1] * r_], axis=1) / np.sqrt(2), off + b_ * SAD_BEAT)
    piano = peq(piano, 2600.0, 4.0, 0.8)                        # the samples are soft; give the drama some hammer

    # --- weeping solo violin
    mel = [(t0 + b_ * SAD_BEAT, m, g_) for b_, m, g_ in SAD_MELODY]
    vio = build_violin(t0, t0 + span, mel, r)
    vio *= (0.55 + 0.45 * smoothstep(0.0, 0.5, t)) * swell
    for tn, _, _ in mel[1:3]:                                  # messa di voce on the long notes
        vio *= 1.0 + 0.12 * np.exp(-0.5 * ((t + t0 - (tn + 0.45)) / 0.22) ** 2)
    vio_st = np.stack([vio * pan_gains(-0.12)[0], vio * pan_gains(-0.12)[1]], axis=1) / np.sqrt(2)

    out = stereo()
    s_bus = stereo(n); p_bus = stereo(n + ns(0.4)); v_bus = stereo(n)
    s_bus += strings * dbamp(-31.0)
    p_bus += piano * dbamp(-10.0)
    v_bus += vio_st / rms(vio_st) * dbamp(-22.5)
    dry = stereo()
    place(dry, s_bus, t0); place(dry, p_bus, t0 - off); place(dry, v_bus, t0)
    wet = reverb(dry, ir_hall)
    out = dry + 0.75 * wet
    out = hp(out, 70.0, 2)
    # HARD STOP: music and its reverb tail die together, 3 ms fade ending exactly on the cue
    return out * gate(0.0, T_STOP, fin=0.0005, fout=0.003)[:, None]

# ------------------------------------------------------------------------------------------------ glasses + wipers (the punchline)

def modal_click(r, freqs, taus, amps, dur=0.12, noise=0.5):
    """Small hard-object impact: a few damped inharmonic modes + a ~1 ms contact transient."""
    n = int(dur * SR); t = np.arange(n) / SR
    y = np.zeros(n)
    for f0, tau, a in zip(freqs, taus, amps):
        y += a * np.sin(2 * np.pi * f0 * t + r.uniform(0, 6.28)) * np.exp(-t / tau)
    m = int(0.0012 * SR)
    y[:m] += noise * r.standard_normal(m) * np.hanning(2 * m)[m:]
    y *= np.minimum(1.0, t / 0.0003)
    return y / np.max(np.abs(y))

def build_glasses(ir_tiny):
    r = rng(707)
    out = stereo()
    c1 = modal_click(r, [1850.0, 2930.0, 4310.0, 6120.0, 7900.0], [0.012, 0.010, 0.007, 0.005, 0.003], [1.0, 0.8, 0.6, 0.4, 0.25])
    c2 = modal_click(r, [1420.0, 2310.0, 3720.0, 5230.0], [0.016, 0.012, 0.008, 0.005], [1.0, 0.7, 0.5, 0.3], noise=0.4)
    place(out, c1, T_GLASSES, gain=dbamp(-13.5), pan=-0.25)                 # click
    place(out, c2, T_GLASSES + 0.046, gain=dbamp(-15.0), pan=0.25)          # clack (second temple arm)
    # tiny servo chirp: geared micro-motor spinning up (rising buzzy tone with gear-mesh AM)
    d = 0.085; n = ns(d); t = np.arange(n) / SR
    f = 820.0 * (1650.0 / 820.0) ** smoothstep(0.0, d, t)
    ph = 2 * np.pi * np.cumsum(f) / SR
    sv = sum((1.0 / k) * np.sin(k * ph) for k in range(1, 7))
    sv *= (0.7 + 0.3 * np.sin(2 * np.pi * 128.0 * t)) * np.sin(np.pi * np.clip(t / d, 0, 1)) ** 0.8
    sv = bp(sv, 600.0, 5000.0, 2)
    place(out, sv / np.max(np.abs(sv)), T_GLASSES + 0.062, gain=dbamp(-29.0))
    out += reverb(out, ir_tiny) * dbamp(-9.0)
    return out

def squeak(r, dur, f_a, f_b, f_end, f2_a=950.0, f2_b=2500.0, f2_end=2250.0, chatter=47.0):
    """Wiper rubber on glass — «ويك»: a stick-slip (sawtooth-like) oscillation whose pitch rises as the blade
    speeds up, coloured by glass/blade resonances whose main formant glides up like /w/ → /i/, then stops dead."""
    n = int(dur * SR); t = np.arange(n) / SR; u = t / dur
    f0 = f_a + (f_b - f_a) * (0.35 * u + 0.65 * smoothstep(0.0, 0.85, u)) + (f_end - f_b) * smoothstep(0.86, 1.0, u)
    jit = signal.sosfiltfilt(signal.butter(2, 35.0, 'lowpass', fs=SR, output='sos'), r.standard_normal(n))
    f0 = f0 * (1.0 + 0.012 * jit / (np.std(jit) + 1e-9) + 0.008 * np.sin(2 * np.pi * chatter * t))
    ph = 2 * np.pi * np.cumsum(f0) / SR
    f2 = f2_a + (f2_b - f2_a) * smoothstep(0.0, 0.32, u) + (f2_end - f2_b) * smoothstep(0.7, 1.0, u)
    def res(f, fc, bw, g):
        return g / np.sqrt(1.0 + ((f - fc) / (bw / 2.0)) ** 2)
    y = np.zeros(n)
    for k in range(1, 13):
        fk = k * f0
        h = res(fk, 720.0, 420.0, 1.0) + res(fk, f2, 320.0, 0.62) + res(fk, 3350.0, 420.0, 0.20) + res(fk, 4400.0, 650.0, 0.08) + 0.03
        h = np.where(fk < 9000.0, h, 0.0)
        y += h / k * np.sin(k * ph + r.uniform(0, 6.28))
    # stick-slip roughness + friction hiss
    rough = 1.0 - 0.22 * (0.5 + 0.5 * np.sin(2 * np.pi * chatter * t + 1.3 * jit / (np.std(jit) + 1e-9)))
    env = smoothstep(0.0, 0.030, t) * (1.0 - smoothstep(dur - 0.014, dur, t)) * (0.75 + 0.25 * np.sin(np.pi * u) ** 0.7)
    hiss = bp(r.standard_normal(n), 1600.0, 5200.0, 2)
    y = y / (np.max(np.abs(y)) + 1e-9) * rough + 0.10 * hiss / rms(hiss)
    y = soft_clip(y * env, 1.6)
    return lp(y, 6500.0, 2)

def reversal_thunk(r, low=118.0):
    n = ns(0.16); t = np.arange(n) / SR
    f = low * (1.0 + 0.5 * np.exp(-t / 0.012))
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.034) * (1 - np.exp(-t / 0.0015))
    m = ns(0.007)
    ck = bp(r.standard_normal(m * 4), 900.0, 3200.0, 2)[:m] * np.hanning(2 * m)[m:]
    y[:m] += 0.30 * ck / (np.max(np.abs(ck)) + 1e-9)
    for f0, tau, a in [(3150.0, 0.008, 0.10), (4120.0, 0.006, 0.07)]:      # tiny linkage rattle
        y += a * np.sin(2 * np.pi * f0 * t) * np.exp(-t / tau)
    y *= 1.0 - smoothstep(0.11, 0.16, t)
    return y / np.max(np.abs(y))

def build_wipers(ir_tiny):
    r = rng(808)
    out = stereo()
    t_on = WIPER_T0 - 0.02
    n = N - ns(t_on); t = np.arange(n) / SR
    tw = t - 0.02                                               # time since the first sweep started
    u = np.mod(np.maximum(tw, 0.0) / WIPER_SWEEP, 1.0)          # phase inside the current sweep
    speed = np.sin(np.pi * u) * (tw >= 0)                       # blade speed profile (angle = -cos)
    # motor whirr: buzzy low tone + gear whine, slightly loaded at the reversals
    fm = 92.0 * (0.94 + 0.06 * speed) * smoothstep(0.0, 0.03, t) ** 0.3
    ph = 2 * np.pi * np.cumsum(fm) / SR
    mot = sum((1.0 / k) * np.sin(k * ph + 0.7 * k) for k in range(1, 15))
    mot = bp(mot, 150.0, 1800.0, 2)
    gear = np.sin(6.63 * ph) + 0.5 * np.sin(13.26 * ph + 0.5)
    mech = bp(r.standard_normal(n), 250.0, 2200.0, 2)
    motor = mot / rms(mot) + 0.45 * gear / rms(gear) + 0.5 * mech / rms(mech)
    motor *= smoothstep(0.0, 0.03, t) * (0.8 + 0.2 * speed)
    place(out, motor / rms(motor), t_on, gain=dbamp(-41.0))
    # wet rubber swish following the blade speed
    sw = np.stack([bp(r.standard_normal(n), 2500.0, 8000.0, 2) for _ in range(2)], axis=1)
    sw = sw / rms(sw) * (speed ** 2)[:, None]
    pan_lfo = 0.35 * np.cos(np.pi * np.maximum(tw, 0.0) / WIPER_SWEEP)      # blades travel left <-> right
    l, rr = pan_gains(pan_lfo)
    place(out, np.stack([sw[:, 0] * l, sw[:, 1] * rr], axis=1), t_on, gain=dbamp(-43.0))
    # squeaks + reversal thunks
    k = 0
    info = []
    while WIPER_T0 + k * WIPER_SWEEP < DUR:
        s0 = WIPER_T0 + k * WIPER_SWEEP
        place(out, reversal_thunk(r, 118.0 if k % 2 == 0 else 104.0), s0, gain=dbamp(-22.0 if k else -24.0), pan=-0.3 if k % 2 == 0 else 0.3)
        if k % 2 == 0:      # right-going sweep: brighter, higher «ويك»
            sq = squeak(r, 0.245, 600.0, 880.0, 840.0, f2_a=950.0, f2_b=2550.0, f2_end=2350.0, chatter=47.0)
        else:               # return sweep: a little lower and shorter
            sq = squeak(r, 0.225, 530.0, 770.0, 720.0, f2_a=880.0, f2_b=2300.0, f2_end=2080.0, chatter=41.0)
        t_sq = s0 + 0.045
        n_sq = len(sq); tt = np.arange(n_sq) / SR
        p = (-0.3 + 0.6 * tt / tt[-1]) * (1 if k % 2 == 0 else -1)
        l, rr = pan_gains(p)
        place(out, np.stack([sq * l, sq * rr], axis=1) / np.sqrt(2) / rms(sq), t_sq, gain=dbamp(-22.0))
        info.append((round(s0, 3), round(t_sq, 3), round(min(DUR, t_sq + n_sq / SR), 3)))
        k += 1
    out += reverb(out, ir_tiny) * dbamp(-17.0)
    return out, info

# ------------------------------------------------------------------------------------------------ mix

def write(path, x, subtype='PCM_24'):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    assert x.shape == (N, 2), x.shape
    sf.write(path, x, SR, subtype=subtype)

def main():
    print(f'[audio] {DUR} s  {N} samples @ {SR} Hz; salamander samples: {have_salamander()}')
    ir_hall = make_ir(3.0, seed=1, pre=0.022, bright=6500.0, hf_ratio=0.42)
    ir_room = make_ir(0.55, seed=2, pre=0.006, bright=8000.0, hf_ratio=0.6, lf_ratio=1.0)
    ir_tiny = make_ir(0.22, seed=3, pre=0.003, bright=9000.0, hf_ratio=0.7, lf_ratio=1.0)

    vo_raw = load_voice()
    vo = process_voice(vo_raw)
    duck = duck_envelope(vo)
    stems = {}
    stems['vo'] = np.stack([vo, vo], axis=1)
    stems['ambience'] = build_ambience()
    stems['hum'] = build_hum()
    stems['bass'] = build_bass()
    stems['water'] = build_water(ir_room)
    stems['whoosh'] = build_whoosh(ir_room)
    stems['music_bed'] = build_music_bed(ir_hall)
    stems['piano'] = build_piano(ir_hall)
    stems['sad_cue'] = build_sad_cue(ir_hall)
    stems['glasses'] = build_glasses(ir_tiny)
    stems['wipers'], wiper_info = build_wipers(ir_tiny)

    # music bus: carve the speech band a little
    for k in ('music_bed', 'piano', 'sad_cue'):
        stems[k] = peq(stems[k], 2200.0, -3.0, 0.7)

    # side-chain ducking under the voice (dB of gain reduction at full speech level)
    DUCK_DB = {'music_bed': 4.5, 'piano': 3.5, 'sad_cue': 4.0, 'ambience': 3.0, 'hum': 3.0, 'water': 1.5, 'whoosh': 2.0, 'wipers': 5.0}
    for k, d in DUCK_DB.items():
        stems[k] = stems[k] * (10 ** (-d * duck / 20.0))[:, None]

    # bus trims relative to the voice (set from the measurements printed by analyze_audio.py)
    TRIM_DB = {'vo': 0.0, 'ambience': 0.0, 'hum': 0.0, 'bass': 0.0, 'water': 0.0, 'whoosh': 0.0, 'music_bed': 0.0,
               'piano': 0.0, 'sad_cue': -6.5, 'glasses': 0.0, 'wipers': -0.5}
    for k, d in TRIM_DB.items():
        stems[k] = stems[k] * dbamp(d)

    # music_hard_stop: applied LAST (after EQ and ducking) so no filter can ring past the cue. 3 ms raised-cosine
    # fade that ends exactly on the cue sample; after it these stems are identically zero.
    stop_gate = (1.0 - smoothstep(T_STOP - 0.003, T_STOP, T))[:, None]
    stop_gate[ns(T_STOP):] = 0.0
    for k in ('ambience', 'hum', 'bass', 'water', 'whoosh', 'music_bed', 'piano', 'sad_cue'):
        stems[k] = stems[k] * stop_gate

    faint = build_faint_air()
    order = ['vo', 'ambience', 'hum', 'bass', 'water', 'whoosh', 'music_bed', 'piano', 'sad_cue', 'glasses', 'wipers']
    pre = sum(stems[k] for k in order)

    # master: gain to the loudness target, then a look-ahead true-peak safety limiter; iterate (the limiter
    # removes a little loudness)
    gain = dbamp(TARGET_LUFS - lufs_integrated(pre))
    for it in range(6):
        mix = pre * gain + faint
        ceil = dbamp(TP_CEILING_DB - 0.25)
        for _ in range(4):
            g = limiter_gain(np.max(np.abs(mix), axis=1), ceil, hold=0.012, smooth=0.004)
            lim = mix * g[:, None]
            tp = true_peak_db(lim)
            if tp <= TP_CEILING_DB:
                break
            ceil *= dbamp(TP_CEILING_DB - tp - 0.05)
        l = lufs_integrated(lim)
        if abs(l - TARGET_LUFS) < 0.03:
            break
        gain *= dbamp(TARGET_LUFS - l)
    mix = lim
    lim_gr = 20 * np.log10(np.min(g))
    print(f'[audio] master gain {20*np.log10(gain):+.2f} dB, limiter max GR {lim_gr:.2f} dB, integrated {l:.2f} LUFS, true peak {tp:.2f} dBTP')

    # hard end: nothing may ring past the last sample (it cannot), no fade-out
    out_dir = os.path.join(HERE, 'stems')
    for k in order:
        s = stems[k] * gain
        if k == 'ambience':
            s = s + faint
        write(os.path.join(out_dir, k + '.wav'), s, subtype='FLOAT')
    write(os.path.join(HERE, 'mix_final.wav'), np.clip(mix, -1.0, 1.0), subtype='PCM_24')

    # ---------------------------------------------------------------- report
    sm = speech_mask()
    others = sum(stems[k] for k in order if k != 'vo') * gain + faint
    v = stems['vo'] * gain
    def seg_db(x, a, b, mask=None):
        i0, i1 = ns(a), ns(b)
        xs = x[i0:i1]
        if mask is not None:
            xs = xs[mask[i0:i1]]
        return rms_db(xs) if len(xs) else float('nan')
    report = {'integrated_lufs': round(l, 2), 'true_peak_dbtp': round(tp, 2), 'master_gain_db': round(20 * np.log10(gain), 2),
              'limiter_max_gr_db': round(float(lim_gr), 2), 'voice_stem_lufs': round(lufs_integrated(v), 2), 'sections': {}}
    for name, (a, b) in list(SHOT.items()) + [('wipers', (WIPER_T0, DUR))]:
        report['sections'][name] = {
            'voice_db': round(seg_db(v, a, b, sm), 1), 'others_during_speech_db': round(seg_db(others, a, b, sm), 1),
            'margin_db': round(seg_db(v, a, b, sm) - seg_db(others, a, b, sm), 1),
            'others_in_pauses_db': round(seg_db(others, a, b, ~sm), 1)}
    report['stem_rms_dbfs'] = {k: round(rms_db(stems[k] * gain), 1) for k in order}
    dead = others[ns(T_STOP + 0.001):ns(T_GLASSES - 0.005)]
    report['dead_air_rms_dbfs_excl_voice'] = round(rms_db(dead), 1)
    report['dead_air_peak_dbfs_excl_voice'] = round(20 * np.log10(np.max(np.abs(dead)) + 1e-12), 1)
    report['wiper_sweeps'] = [{'sweep_start': a, 'squeak_start': b, 'squeak_end': c} for a, b, c in wiper_info]
    report['samples'] = int(len(mix)); report['sample_rate'] = SR
    json.dump(report, open(os.path.join(HERE, 'mix_report.json'), 'w'), indent=1)
    print(json.dumps(report, indent=1))

if __name__ == '__main__':
    main()
