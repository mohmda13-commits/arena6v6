#!/usr/bin/env python3
"""verify.py - objective checks of the rendered soundtrack (run by build_audio.py,
or standalone: python3 tools/audio/verify.py). Writes PNGs to assets/audio/stems/."""
from __future__ import annotations

import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, HERE)

import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402
from scipy import signal  # noqa: E402

import dsp  # noqa: E402
from dsp import SR  # noqa: E402

AUDIO = os.path.join(ROOT, "assets", "audio")
STEMS = os.path.join(AUDIO, "stems")


def rms_db(x):
    if len(x) == 0:
        return -200.0
    return 20 * np.log10(np.sqrt(np.mean(np.square(x))) + 1e-12)


def seg(x, t0, t1):
    return x[int(round(t0 * SR)):int(round(t1 * SR))]


def ffmpeg_loudness(path):
    r = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", path, "-af", "ebur128=peak=true",
                        "-f", "null", "-"], capture_output=True, text=True)
    out = {}
    for line in r.stderr.splitlines()[-14:]:
        line = line.strip()
        if line.startswith("I:"):
            out["I"] = float(line.split()[1])
        elif line.startswith("LRA:"):
            out["LRA"] = float(line.split()[1])
        elif line.startswith("Peak:"):
            out["TP"] = float(line.split()[1])
    return out


def band_rms_db(x, lo, hi):
    return rms_db(dsp.bp(dsp.mono(x), lo, hi, order=4))


def run(timeline=None, words=None):
    if timeline is None:
        timeline = json.load(open(os.path.join(ROOT, "src", "timeline.json"), encoding="utf-8"))
    ac = timeline["audioCues"]
    dur = float(timeline["duration"])
    files = {k: os.path.join(AUDIO, f"{k}.wav") for k in ("mix", "music", "sfx")}
    files["vo"] = os.path.join(STEMS, "vo_processed.wav")
    X = {}
    for k, p in files.items():
        x, sr = sf.read(p, always_2d=True)
        info = sf.info(p)
        assert sr == SR
        X[k] = x
        print(f"[verify] {k:5s} {info.frames} frames = {info.frames / SR:.4f}s, {info.channels}ch, {info.subtype}")
    ok = True

    def check(cond, msg):
        nonlocal ok
        print(("  PASS  " if cond else "  FAIL  ") + msg)
        ok &= bool(cond)

    mix, mus, fx, vo = X["mix"], X["music"], X["sfx"], X["vo"]
    check(len(mix) == int(round(dur * SR)), f"mix duration {len(mix) / SR:.4f}s == {dur:.2f}s")

    # ---- per-section table ----
    print("\n  section                   t0     t1    VO    MUSIC   SFX    MIX   (RMS dBFS)")
    for s in timeline["shots"]:
        a, b = s["start"], s["end"]
        print(f"  {s['id']:22s} {a:6.2f} {b:6.2f} {rms_db(seg(vo, a, b)):6.1f} {rms_db(seg(mus, a, b)):6.1f} "
              f"{rms_db(seg(fx, a, b)):6.1f} {rms_db(seg(mix, a, b)):6.1f}")

    # ---- music cut ----
    stop = float(ac["musicStopAt"])
    after = rms_db(seg(mus, stop + 0.010, dur))
    before = rms_db(seg(mus, stop - 0.5, stop))
    pk_after = float(np.max(np.abs(seg(mus, stop + 0.010, dur)))) if dur > stop else 0.0
    check(after < -90, f"music after {stop:.2f}s: RMS {after:.1f} dBFS (before: {before:.1f}), peak {pk_after:.2e}")
    # ---- suck-out ----
    s0, s1 = float(ac["suckOutFrom"]), float(ac["boomAt"])
    g_mix = rms_db(seg(mix, s0 + 0.04, s0 + 0.6 * (s1 - s0)))
    g_mus = rms_db(seg(mus, s0 + 0.04, s0 + 0.6 * (s1 - s0)))
    g_all = rms_db(seg(mix, s0 + 0.04, s1 - 0.005))
    pre_mix = rms_db(seg(mix, s0 - 0.35, s0))
    boom_mix = rms_db(seg(mix, s1, s1 + 0.15))
    check(g_mix < pre_mix - 20, f"suck-out gap {s0:.2f}-{s1:.2f}: mix {g_mix:.1f} dBFS (music {g_mus:.1f}) in its first 60%, "
          f"{g_all:.1f} incl. the breath swell; {pre_mix:.1f} before")
    check(boom_mix > g_all + 15, f"boom at {s1:.2f}: mix {boom_mix:.1f} dBFS over 150 ms")
    # boom onset precision
    env = np.abs(dsp.mono(seg(mix, s1 - 0.05, s1 + 0.05)))
    on = np.argmax(env > 0.3 * env.max()) / SR + s1 - 0.05
    check(abs(on - s1) < 0.006, f"boom transient onset at {on:.4f}s (cue {s1:.2f})")
    # ---- POS beep ----
    pb = float(ac["posBeepAt"])
    beep_band = band_rms_db(seg(fx, pb, pb + 0.08), 2550, 2900)
    pre_band = band_rms_db(seg(fx, pb - 0.12, pb - 0.02), 2550, 2900)
    e = np.abs(dsp.bp(dsp.mono(seg(fx, pb - 0.05, pb + 0.1)), 2550, 2900, order=4))
    on = np.argmax(e > 0.3 * e.max()) / SR + pb - 0.05
    check(beep_band > pre_band + 15, f"POS beep 2.73 kHz band at {pb:.2f}: {beep_band:.1f} dB vs {pre_band:.1f} before; onset {on:.4f}s")
    # ---- clipping / peaks ----
    pk = float(np.max(np.abs(mix)))
    n_hot = int(np.sum(np.abs(mix) > 0.999))
    check(pk < 0.999 and n_hot == 0, f"no clipping: sample peak {20 * np.log10(pk):.2f} dBFS, {n_hot} samples >= -0.01 dBFS")
    lo = ffmpeg_loudness(files["mix"])
    check(abs(lo.get("I", 0) - (-14.0)) <= 0.5, f"integrated loudness {lo.get('I')} LUFS (target -14)")
    check(lo.get("TP", 0) <= -1.0, f"true peak {lo.get('TP')} dBTP (<= -1.0)")
    print(f"  INFO  loudness range {lo.get('LRA')} LU")
    # ---- VO alignment ----
    m = dsp.mono(mix)
    v = dsp.mono(vo)
    a, b = int(0.5 * SR), int(13 * SR)
    L = 2000
    seg_v = v[a:b]
    cc = signal.correlate(m[a - L:b + L], seg_v, mode="valid")
    lag = int(np.argmax(cc)) - L
    check(lag == 0, f"VO not time-shifted in mix: cross-correlation peak at lag {lag} samples")
    # ---- VO vs music during speech ----
    act = np.load(os.path.join(STEMS, "vo_activity.npy"))
    tv, lv = dsp.momentary_loudness(vo)
    tm, lm = dsp.momentary_loudness(mus)
    sp = np.interp(tv, np.arange(len(act)) / SR, act) > 0.9
    gap = 10 * np.log10(np.mean(10 ** (lv[sp] / 10)) / np.mean(10 ** (lm[sp] / 10)))
    check(8 <= gap <= 12.5, f"VO over music while speaking: {gap:.1f} dB")
    tf, lf = dsp.momentary_loudness(fx)
    gap_fx = 10 * np.log10(np.mean(10 ** (lv[sp] / 10)) / np.mean(10 ** (lf[sp] / 10)))
    print(f"  INFO  VO over SFX while speaking: {gap_fx:.1f} dB")
    # ---- deterministic duration of all deliverables ----
    for k in ("music", "sfx"):
        check(len(X[k]) == len(mix), f"{k}.wav length matches mix")

    plots(X, timeline)
    print("\n[verify] " + ("ALL CHECKS PASSED" if ok else "SOME CHECKS FAILED"))
    return ok


def plots(X, timeline):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    ac = timeline["audioCues"]
    marks = [s["start"] for s in timeline["shots"]]
    key = [ac["suckOutFrom"], ac["boomAt"], ac["musicStopAt"], ac["posBeepAt"]]
    fig, axes = plt.subplots(5, 1, figsize=(22, 15), sharex=True)
    for ax, k in zip(axes[:4], ["vo", "music", "sfx", "mix"]):
        m = dsp.mono(X[k])
        f, t, S = signal.spectrogram(m, SR, nperseg=2048, noverlap=2048 - 384, mode="magnitude")
        S = 20 * np.log10(S + 1e-10)
        ax.pcolormesh(t, f, S, shading="auto", vmin=S.max() - 95, vmax=S.max(), cmap="magma")
        ax.set_yscale("symlog", linthresh=200)
        ax.set_ylim(30, 20000)
        ax.set_ylabel(k)
        for mk in marks:
            ax.axvline(mk, color="white", lw=0.4, alpha=0.5)
        for mk in key:
            ax.axvline(mk, color="cyan", lw=0.8)
    ax = axes[4]
    for k, c in [("vo", "k"), ("music", "tab:blue"), ("sfx", "tab:orange"), ("mix", "tab:red")]:
        m = dsp.mono(X[k])
        hop = SR // 100
        r = np.sqrt(np.convolve(m ** 2, np.ones(hop * 5) / (hop * 5), mode="same")[::hop])
        ax.plot(np.arange(len(r)) / 100, 20 * np.log10(r + 1e-9), c, lw=0.8, label=k)
    ax.set_ylim(-80, 0)
    ax.legend(loc="lower left")
    ax.grid(alpha=0.3)
    for mk in key:
        ax.axvline(mk, color="cyan", lw=0.8)
    ax.set_xticks(np.arange(0, timeline["duration"] + 0.01, 0.5))
    ax.tick_params(axis="x", labelsize=7)
    plt.tight_layout()
    out = os.path.join(STEMS, "analysis_spectrograms.png")
    plt.savefig(out, dpi=60)
    plt.close(fig)
    # single big mix spectrogram
    fig, ax = plt.subplots(1, 1, figsize=(22, 6))
    m = dsp.mono(X["mix"])
    f, t, S = signal.spectrogram(m, SR, nperseg=2048, noverlap=2048 - 256, mode="magnitude")
    S = 20 * np.log10(S + 1e-10)
    ax.pcolormesh(t, f, S, shading="auto", vmin=S.max() - 100, vmax=S.max(), cmap="magma")
    ax.set_yscale("symlog", linthresh=200)
    ax.set_ylim(30, 20000)
    for s in timeline["shots"]:
        ax.axvline(s["start"], color="white", lw=0.4, alpha=0.6)
        ax.text(s["start"] + 0.02, 15000, s["id"].split("_")[0], color="white", fontsize=6)
    for mk in key:
        ax.axvline(mk, color="cyan", lw=0.8)
    ax.set_xticks(np.arange(0, timeline["duration"] + 0.01, 0.5))
    ax.set_title("mix.wav")
    plt.tight_layout()
    plt.savefig(os.path.join(STEMS, "mix_spectrogram.png"), dpi=70)
    plt.close(fig)
    print(f"  INFO  plots: {out}, {os.path.join(STEMS, 'mix_spectrogram.png')}")


if __name__ == "__main__":
    sys.exit(0 if run() else 1)
