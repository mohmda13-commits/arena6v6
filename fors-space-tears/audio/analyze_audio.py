#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
QC for the FORS audio build: prints the numbers and writes verification plots to out/pdfimg/audio_*.png.

    python audio/analyze_audio.py            # numbers + all plots
    python audio/analyze_audio.py --no-plots # numbers only
"""
import json
import os
import re
import subprocess
import sys

import numpy as np
import soundfile as sf
from scipy import signal

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(ROOT, 'out', 'pdfimg')
SR = 48000
CUES = json.load(open(os.path.join(HERE, 'cues.json'), encoding='utf-8'))
TIMING = json.load(open(os.path.join(HERE, 'timing.json'), encoding='utf-8'))
EV = CUES['events']
DUR = CUES['duration']
N = int(round(DUR * SR))
ORDER = ['vo', 'ambience', 'hum', 'bass', 'water', 'whoosh', 'music_bed', 'piano', 'sad_cue', 'glasses', 'wipers']

# palette (single series per panel; second series only where two things are compared)
INK = '#191919'; INK2 = '#666666'; GRID = '#e3e3e3'; C1 = '#257de0'; C2 = '#f47230'


def ns(t):
    return int(round(t * SR))


def db(x):
    return 20 * np.log10(np.maximum(x, 1e-12))


def rms_db(x):
    return float(10 * np.log10(np.mean(np.square(x)) + 1e-24)) if len(x) else float('nan')


def load(path):
    x, sr = sf.read(path, dtype='float64', always_2d=True)
    assert sr == SR, (path, sr)
    return x


def env_db(x, win=0.010, hop=0.002):
    """RMS envelope (dB) of the mean channel power, sampled every `hop` seconds."""
    p = np.mean(x ** 2, axis=1) if x.ndim == 2 else x ** 2
    w = max(1, int(win * SR)); h = max(1, int(hop * SR))
    c = np.concatenate([[0.0], np.cumsum(p)])
    idx = np.arange(0, len(p) - w + 1, h)
    e = (c[idx + w] - c[idx]) / w
    return (idx + w / 2) / SR, 10 * np.log10(e + 1e-24)


def speech_mask():
    m = np.zeros(N, dtype=bool)
    for ph in TIMING['phrases']:
        for w in ph['words']:
            m[max(0, ns(w['t0'])):min(N, ns(w['t1']))] = True
    return m


def true_peak_db(x):
    return float(db(np.max(np.abs(signal.resample_poly(x, 4, 1, axis=0)))))


def ffmpeg_ebur128(path):
    r = subprocess.run(['ffmpeg', '-nostats', '-hide_banner', '-i', path, '-af', 'ebur128=peak=true', '-f', 'null', '-'],
                       capture_output=True, text=True)
    tail = r.stderr[r.stderr.rfind('Summary:'):]
    out = {}
    for key, pat in [('I', r'I:\s*(-?[\d.]+) LUFS'), ('LRA', r'LRA:\s*(-?[\d.]+) LU'), ('TP', r'Peak:\s*(-?[\d.]+) dBFS'),
                     ('thr', r'Threshold:\s*(-?[\d.]+) LUFS')]:
        m = re.search(pat, tail)
        out[key] = float(m.group(1)) if m else None
    return out


def band(x, f1, f2):
    return signal.sosfiltfilt(signal.butter(4, [f1, f2], 'bandpass', fs=SR, output='sos'), x, axis=0)


# ------------------------------------------------------------------------------------------------ numbers

def numbers(stems, mix):
    print('=' * 100)
    print('FILES')
    for k in ORDER + ['mix']:
        x = mix if k == 'mix' else stems[k]
        dc = np.mean(x, axis=0)
        print(f'  {k:10s} samples={len(x)} ch={x.shape[1]} peak={db(np.max(np.abs(x))):7.2f} dBFS  rms={rms_db(x):7.2f}  '
              f'dc=({dc[0]:+.1e},{dc[1]:+.1e})  L/R corr={np.corrcoef(x[:, 0], x[:, 1])[0, 1]:+.2f}')
    info = sf.info(os.path.join(HERE, 'mix_final.wav'))
    print(f'  mix_final.wav: {info.samplerate} Hz, {info.channels} ch, {info.subtype}, frames={info.frames}, dur={info.frames / info.samplerate:.6f} s')
    assert info.frames == N and info.samplerate == SR and info.channels == 2

    print('LOUDNESS')
    eb = ffmpeg_ebur128(os.path.join(HERE, 'mix_final.wav'))
    print(f'  ffmpeg ebur128: I={eb["I"]} LUFS  LRA={eb["LRA"]} LU  true peak={eb["TP"]} dBFS')
    try:
        import pyloudnorm as pyln
        print(f'  pyloudnorm:     I={pyln.Meter(SR).integrated_loudness(mix):.2f} LUFS   voice stem I={pyln.Meter(SR).integrated_loudness(stems["vo"]):.2f} LUFS')
    except Exception as e:                                       # pragma: no cover
        print('  pyloudnorm unavailable:', e)
    print(f'  4x-oversampled true peak: {true_peak_db(mix):.2f} dBTP   sample peak: {db(np.max(np.abs(mix))):.2f} dBFS   '
          f'clipped samples: {int(np.sum(np.abs(mix) >= 0.9999))}')
    s = sum(stems[k] for k in ORDER)
    d = mix - s
    print(f'  sum(stems) vs mix: residual rms {rms_db(d):.1f} dBFS, max |diff| {db(np.max(np.abs(d))):.1f} dBFS (limiter + 24-bit quantisation)')
    mono = mix.mean(axis=1)
    print(f'  mono fold-down: {rms_db(mono) - rms_db(mix):+.2f} dB vs stereo rms; L/R correlation {np.corrcoef(mix[:, 0], mix[:, 1])[0, 1]:+.3f}')

    sm = speech_mask()
    vo = stems['vo']
    others = sum(stems[k] for k in ORDER if k != 'vo')
    secs = list(CUES['shots'].items()) + [('sad 17.74-20.48', (17.74, 20.48)), ('wipers 21.87-23.09', (21.87, 23.09))]
    print('VOICE vs EVERYTHING ELSE (rms dBFS, during words only; margin = voice - others)')
    print(f'  {"section":20s} {"voice":>7s} {"others":>7s} {"margin":>7s} {"1-4k margin":>12s} {"others in pauses":>17s}   loudest other stems during speech')
    vo_b = band(vo, 1000, 4000); ot_b = band(others, 1000, 4000)
    for name, (a, b) in secs:
        i0, i1 = ns(a), min(N, ns(b)); m = sm[i0:i1]
        if not m.any():
            continue
        v = rms_db(vo[i0:i1][m]); o = rms_db(others[i0:i1][m])
        vb = rms_db(vo_b[i0:i1][m]); ob = rms_db(ot_b[i0:i1][m])
        op = rms_db(others[i0:i1][~m]) if (~m).any() else float('nan')
        per = sorted(((rms_db(stems[k][i0:i1][m]), k) for k in ORDER if k != 'vo'), reverse=True)[:4]
        print(f'  {name:20s} {v:7.1f} {o:7.1f} {v - o:7.1f} {vb - ob:12.1f} {op:17.1f}   ' + ', '.join(f'{k} {l:.1f}' for l, k in per))

    # short-term worst case: 150 ms windows that are fully inside words
    print('SHORT-TERM MARGIN (150 ms windows inside words): lowest 8')
    w = ns(0.15); h = ns(0.05); rows = []
    for i in range(0, N - w, h):
        if sm[i:i + w].mean() > 0.95:
            v = rms_db(vo[i:i + w]); o = rms_db(others[i:i + w])
            if v > -40:
                rows.append((v - o, i / SR, v, o))
    rows.sort()
    for mgn, t, v, o in rows[:8]:
        i = ns(t)
        per = sorted(((rms_db(stems[k][i:i + w]), k) for k in ORDER if k != 'vo'), reverse=True)[:2]
        print(f'  t={t:6.2f}s margin={mgn:5.1f} dB (voice {v:.1f}, others {o:.1f}; ' + ', '.join(f'{k} {l:.1f}' for l, k in per) + ')')
    arr = np.array([r[0] for r in rows])
    print(f'  percentiles of margin: 5%={np.percentile(arr, 5):.1f}  25%={np.percentile(arr, 25):.1f}  50%={np.percentile(arr, 50):.1f} dB  (n={len(arr)})')

    print('START / CUTS / HARD STOP (everything except the voice, rms dBFS)')
    def r(a, b, x=others):
        return rms_db(x[ns(a):ns(b)])
    print(f'  start: 0-5 ms {r(0, .005):.1f} | 5-30 ms {r(.005, .03):.1f} | 30-100 ms {r(.03, .1):.1f} | 100-500 ms {r(.1, .5):.1f}')
    mc = EV['match_cut']
    print(f'  match cut {mc}: ambience+hum {mc - .1:.2f}-{mc - .004:.3f} {r(mc - .1, mc - .004, stems["ambience"] + stems["hum"]):.1f} | '
          f'{mc + .004:.3f}-{mc + .1:.2f} {r(mc + .004, mc + .1, stems["ambience"] + stems["hum"]):.1f}')
    st = EV['music_hard_stop']
    for a, b in [(st - .30, st - .01), (st - .01, st - .004), (st - .004, st), (st, st + .002), (st + .002, st + .01), (st + .01, st + .1), (st + .1, EV['glasses_snap_on'] - .005)]:
        print(f'  hard stop: {a:7.3f}-{b:7.3f}  others {r(a, b):7.1f} dBFS   music stems {r(a, b, stems["music_bed"] + stems["piano"] + stems["sad_cue"]):7.1f}')
    seg = others[ns(st + 0.002):ns(EV['glasses_snap_on'] - 0.005)]
    print(f'  dead air {st + .002:.3f}-{EV["glasses_snap_on"] - .005:.3f}: rms {rms_db(seg):.1f} dBFS, peak {db(np.max(np.abs(seg))):.1f} dBFS')
    for k in ORDER:
        if k in ('vo', 'ambience', 'glasses', 'wipers'):
            continue
        tail = stems[k][ns(st):]
        print(f'    {k:10s} after stop: max |x| = {np.max(np.abs(tail)):.2e}')
    print(f'  end of file: last 5 ms rms {rms_db(mix[-ns(.005):]):.1f} dBFS, last 50 ms {rms_db(mix[-ns(.05):]):.1f} dBFS, last sample {mix[-1]}')

    print('LARGEST SAMPLE-TO-SAMPLE STEPS (click check; per stem, time of the largest jump)')
    for k in ORDER + ['mix']:
        x = mix if k == 'mix' else stems[k]
        dlt = np.abs(np.diff(x, axis=0)).max(axis=1)
        i = int(np.argmax(dlt))
        print(f'    {k:10s} max step {db(dlt[i]):7.1f} dBFS at t={i / SR:8.4f}s')

    print('ONSETS (first sample where a stem exceeds -60 dBFS inside a window around each cue)')
    def onset(x, a, b, thr_db=-60.0):
        seg = np.abs(x[ns(a):ns(b)]).max(axis=1)
        idx = np.argmax(seg > 10 ** (thr_db / 20))
        return a + idx / SR if seg.max() > 10 ** (thr_db / 20) else None
    def peak_t(x, a, b):
        seg = np.abs(x[ns(a):ns(b)]).max(axis=1)
        return a + int(np.argmax(seg)) / SR
    g = stems['glasses']; wp = stems['wipers']
    print(f'    glasses click onset: {onset(g, 21.6, 21.9)}  (cue {EV["glasses_snap_on"]}); peak at {peak_t(g, 21.6, 21.9):.4f}')
    print(f'    wipers first sound:  {onset(wp, 21.6, 22.0)}  (cue {EV["wiper"]["t0"]})')
    return eb


# ------------------------------------------------------------------------------------------------ plots

def setup_mpl():
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    plt.rcParams.update({'font.size': 9, 'axes.edgecolor': INK2, 'axes.labelcolor': INK, 'xtick.color': INK2, 'ytick.color': INK2,
                         'axes.spines.top': False, 'axes.spines.right': False, 'axes.grid': True, 'grid.color': GRID,
                         'grid.linewidth': 0.6, 'text.color': INK, 'figure.facecolor': 'white', 'axes.facecolor': 'white',
                         'axes.titlesize': 10, 'axes.titleweight': 'bold', 'axes.titlelocation': 'left'})
    return plt


CUE_LINES = None


def cue_list():
    global CUE_LINES
    if CUE_LINES is None:
        c = []
        for k, v in EV.items():
            if isinstance(v, (int, float)):
                c.append((float(v), k))
            elif isinstance(v, list) and all(isinstance(x, (int, float)) for x in v):
                for j, x in enumerate(v):
                    c.append((float(x), f'{k}[{j}]'))
            elif isinstance(v, dict) and 't0' in v:
                t = v['t0']; j = 0
                while t < DUR:
                    c.append((t, f'wiper sweep {j}')); t += v['sweep']; j += 1
        CUE_LINES = sorted(c)
    return CUE_LINES


def draw_cues(ax, t0, t1, labels=True, y=1.0):
    last_x = -1e9
    span = t1 - t0
    row = 0
    for t, name in cue_list():
        if t0 <= t <= t1:
            ax.axvline(t, color=INK, lw=0.6, alpha=0.55, zorder=5)
            if labels:
                row = (row + 1) % 3 if (t - last_x) < span * 0.06 else 0
                ax.annotate(f'{name} {t:g}', xy=(t, y), xycoords=('data', 'axes fraction'), xytext=(2, 2 + 9 * row),
                            textcoords='offset points', fontsize=6.5, color=INK2, rotation=0, va='bottom', ha='left', clip_on=False)
                last_x = t


def draw_words(ax, t0, t1, y=0.02):
    for ph in TIMING['phrases']:
        for w in ph['words']:
            if w['t1'] >= t0 and w['t0'] <= t1:
                ax.axvspan(max(w['t0'], t0), min(w['t1'], t1), ymin=y, ymax=y + 0.035, color=C2, alpha=0.85, lw=0, zorder=6)


def seq_cmap():
    from matplotlib.colors import LinearSegmentedColormap
    return LinearSegmentedColormap.from_list('one_hue', ['#ffffff', '#cfe2f8', '#7fb1ec', '#257de0', '#124a8c', '#061c3a'])


def spectrogram(ax, x, t0, t1, nper=2048, fmin=40.0, fmax=16000.0, floor=-100.0, top=-20.0):
    i0 = max(0, ns(t0) - nper); i1 = min(len(x), ns(t1) + nper)
    seg = x[i0:i1]
    hop = max(16, nper // 16)
    f, tt, z = signal.stft(seg, SR, nperseg=nper, noverlap=nper - hop, window='hann', boundary=None, padded=False)
    tt = tt + i0 / SR
    mag = 20 * np.log10(np.abs(z) + 1e-9)
    keep = (f >= fmin) & (f <= fmax)
    pc = ax.pcolormesh(tt, f[keep], mag[keep], shading='auto', cmap=seq_cmap(), vmin=floor, vmax=top, rasterized=True)
    ax.set_yscale('log'); ax.set_ylim(fmin, fmax); ax.set_xlim(t0, t1)
    ax.set_yticks([50, 100, 200, 500, 1000, 2000, 5000, 10000]); ax.set_yticklabels(['50', '100', '200', '500', '1k', '2k', '5k', '10k'])
    ax.set_ylabel('Hz'); ax.grid(False)
    return pc


def fig_overview(plt, stems, mix, path, t0=0.0, t1=None, title='mix_final.wav'):
    t1 = DUR if t1 is None else t1
    fig, axs = plt.subplots(3, 1, figsize=(24, 12), sharex=True, gridspec_kw={'height_ratios': [1.0, 1.2, 2.2], 'hspace': 0.16})
    t = np.arange(N) / SR
    i0, i1 = ns(t0), min(N, ns(t1))
    ax = axs[0]
    step = max(1, (i1 - i0) // 60000)
    ax.plot(t[i0:i1:step], mix[i0:i1:step, 0], color=C1, lw=0.5)
    ax.set_ylim(-1, 1); ax.set_ylabel('amplitude (L)'); ax.set_title(f'{title} — waveform, levels and spectrogram with picture cues (orange ticks = spoken words)', pad=34)
    draw_cues(ax, t0, t1); draw_words(ax, t0, t1)
    ax = axs[1]
    others = sum(stems[k] for k in ORDER if k != 'vo')
    te, ev = env_db(stems['vo'], 0.03, 0.005); _, eo = env_db(others, 0.03, 0.005)
    ax.plot(te, ev, color=C2, lw=1.2, label='voice stem'); ax.plot(te, eo, color=C1, lw=1.2, label='everything else (sum of the other 10 stems)')
    ax.set_ylim(-75, 0); ax.set_ylabel('rms dBFS (30 ms)'); ax.legend(loc='lower left', frameon=False, ncol=2, fontsize=8)
    draw_cues(ax, t0, t1, labels=False)
    ax = axs[2]
    spectrogram(ax, mix.mean(axis=1), t0, t1, nper=2048)
    draw_cues(ax, t0, t1, labels=False)
    ax.set_xlabel('time (s)'); ax.set_xlim(t0, t1)
    fig.savefig(path, dpi=100, bbox_inches='tight'); plt.close(fig)


def fig_stems(plt, stems, path, t0=0.0, t1=None):
    t1 = DUR if t1 is None else t1
    fig, axs = plt.subplots(len(ORDER), 1, figsize=(24, 16), sharex=True, gridspec_kw={'hspace': 0.22})
    for ax, k in zip(axs, ORDER):
        te, e = env_db(stems[k], 0.02, 0.004)
        ax.fill_between(te, -90, e, color=C1, alpha=0.25, lw=0); ax.plot(te, e, color=C1, lw=0.8)
        ax.set_ylim(-90, 0); ax.set_yticks([-80, -60, -40, -20, 0]); ax.set_xlim(t0, t1)
        ax.text(0.003, 0.80, k, transform=ax.transAxes, fontsize=10, fontweight='bold', color=INK)
        draw_cues(ax, t0, t1, labels=(k == ORDER[0])); draw_words(ax, t0, t1)
    axs[0].set_title('stems — rms envelope in dBFS (20 ms), same scale; orange ticks = spoken words', pad=34)
    axs[-1].set_xlabel('time (s)')
    fig.savefig(path, dpi=100, bbox_inches='tight'); plt.close(fig)


def fig_zoom(plt, stems, mix, path, t0, t1, names, nper=1024, title='', spec_of=None, fmax=16000.0, floor=-100.0):
    """Zoom: waveform of the mix-minus-voice + mix, spectrogram, and the listed stems' envelopes (small multiples)."""
    rows = 2 + len(names)
    fig, axs = plt.subplots(rows, 1, figsize=(20, 3.2 + 2.2 + 1.25 * len(names) + 2.2), sharex=True,
                            gridspec_kw={'height_ratios': [1.3, 2.6] + [0.8] * len(names), 'hspace': 0.2})
    t = np.arange(N) / SR
    i0, i1 = ns(t0), min(N, ns(t1))
    others = sum(stems[k] for k in ORDER if k != 'vo')
    ax = axs[0]
    step = max(1, (i1 - i0) // 80000)
    ax.plot(t[i0:i1:step], mix[i0:i1:step, 0], color=C2, lw=0.5, label='mix (L)')
    ax.plot(t[i0:i1:step], others[i0:i1:step, 0], color=C1, lw=0.5, label='mix minus voice (L)')
    m = max(0.02, 1.1 * np.max(np.abs(mix[i0:i1])))
    ax.set_ylim(-m, m); ax.set_ylabel('amplitude'); ax.legend(loc='upper right', frameon=False, ncol=2, fontsize=8)
    ax.set_title(title or f'zoom {t0}-{t1} s', pad=34)
    draw_cues(ax, t0, t1); draw_words(ax, t0, t1)
    ax = axs[1]
    src = mix.mean(axis=1) if spec_of is None else sum(stems[k] for k in spec_of).mean(axis=1)
    spectrogram(ax, src, t0, t1, nper=nper, fmax=fmax, floor=floor)
    ax.text(0.003, 0.92, 'spectrogram: ' + ('mix' if spec_of is None else ' + '.join(spec_of)), transform=ax.transAxes, fontsize=8, color=INK,
            bbox=dict(facecolor='white', edgecolor='none', alpha=0.8, pad=1.5))
    draw_cues(ax, t0, t1, labels=False)
    for ax, k in zip(axs[2:], names):
        te, e = env_db(stems[k], 0.004, 0.0005)
        sel = (te >= t0) & (te <= t1)
        ax.fill_between(te[sel], -100, e[sel], color=C1, alpha=0.25, lw=0); ax.plot(te[sel], e[sel], color=C1, lw=0.8)
        ax.set_ylim(-100, 0); ax.set_yticks([-90, -60, -30, 0])
        ax.text(0.003, 0.72, k, transform=ax.transAxes, fontsize=9, fontweight='bold', color=INK)
        draw_cues(ax, t0, t1, labels=False)
    axs[-1].set_xlabel('time (s)'); axs[-1].set_xlim(t0, t1)
    fig.savefig(path, dpi=100, bbox_inches='tight'); plt.close(fig)


def main():
    stems = {k: load(os.path.join(HERE, 'stems', k + '.wav')) for k in ORDER}
    mix = load(os.path.join(HERE, 'mix_final.wav'))
    for k in ORDER:
        assert stems[k].shape == (N, 2), (k, stems[k].shape)
    assert mix.shape == (N, 2)
    numbers(stems, mix)
    if '--no-plots' in sys.argv:
        return
    plt = setup_mpl()
    os.makedirs(OUT, exist_ok=True)
    p = lambda n: os.path.join(OUT, f'audio_{n}.png')
    fig_overview(plt, stems, mix, p('01_mix_overview'))
    fig_overview(plt, stems, mix, p('02_mix_0-8s'), 0.0, 8.0)
    fig_overview(plt, stems, mix, p('03_mix_8-16s'), 8.0, 16.0)
    fig_overview(plt, stems, mix, p('04_mix_15-23s'), 15.0, DUR)
    fig_stems(plt, stems, p('05_stems_envelopes'))
    fig_zoom(plt, stems, mix, p('10_zoom_start_0-0.6s'), 0.0, 0.6, ['ambience', 'hum', 'music_bed', 'water'], nper=512, title='start: hard cut in, bed present from the first samples')
    fig_zoom(plt, stems, mix, p('11_zoom_matchcut_3.5-4.6s'), 3.5, 4.6, ['ambience', 'hum', 'whoosh', 'music_bed', 'piano'], nper=512, title='match cut 4.08: station → room tone, crash-in whoosh cut, gravity ping 4.35')
    fig_zoom(plt, stems, mix, p('12_zoom_dive_5.8-6.8s'), 5.8, 6.8, ['water', 'bass', 'ambience', 'hum'], nper=512, title='through-the-tear transition 6.05–6.55 and station reveal 6.5', spec_of=['water', 'bass', 'ambience', 'hum'])
    fig_zoom(plt, stems, mix, p('13_zoom_micro_9.7-11.8s'), 9.7, 11.8, ['whoosh', 'bass', 'water', 'piano'], nper=1024, title='micro shot 9.95–11.55 (sparkles + sine swell) and hero cut 11.6', spec_of=['whoosh', 'bass', 'water', 'piano'])
    fig_zoom(plt, stems, mix, p('14_zoom_bridge_15.0-17.8s'), 15.0, 17.8, ['water', 'whoosh', 'piano', 'music_bed', 'sad_cue'], nper=1024, title='bridge creep 15.2–17.3, bloop 16.85, pizz 16.95, hand-over to the sad cue 17.65', spec_of=['water', 'whoosh', 'piano', 'sad_cue'])
    fig_zoom(plt, stems, mix, p('15_zoom_sadcue_17.3-21.0s'), 17.3, 21.0, ['sad_cue', 'music_bed', 'ambience'], nper=4096, title='sad cue 17.65–20.78 (stem only): piano triplets, violin line with vibrato, string swell; hard stop', spec_of=['sad_cue'], fmax=8000.0)
    fig_zoom(plt, stems, mix, p('16_zoom_hardstop_20.70-20.86s'), 20.70, 20.86, ['sad_cue', 'ambience', 'hum', 'water', 'whoosh', 'bass'], nper=256, title='music_hard_stop 20.78: everything except the faint air tone is gone within 3–4 ms')
    fig_zoom(plt, stems, mix, p('17_zoom_punchline_21.55-23.249s'), 21.55, DUR, ['glasses', 'wipers', 'vo', 'ambience'], nper=512, title='glasses snap 21.70, wipers from 21.86 every 0.40 s, hard end 23.249', spec_of=['glasses', 'wipers'], fmax=12000.0)
    fig_zoom(plt, stems, mix, p('18_zoom_punchline_mix_21.55-23.249s'), 21.55, DUR, ['glasses', 'wipers', 'vo'], nper=512, title='punchline, full mix (voice + wipers)', fmax=12000.0)
    fig_zoom(plt, stems, mix, p('19_zoom_water_s1_0.1-1.8s'), 0.1, 1.8, ['water', 'vo'], nper=512, title='tear-bead plinks 0.25 / 0.9 / 1.5 (water stem)', spec_of=['water'])
    fig_zoom(plt, stems, mix, p('20_zoom_s4_11.5-15.3s'), 11.5, 15.3, ['water', 'bass', 'piano', 'music_bed'], nper=2048, title='S4: viscous surface + merge plinks (water stem)', spec_of=['water'])
    print('plots written to', OUT)


if __name__ == '__main__':
    main()
