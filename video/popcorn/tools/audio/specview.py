"""specview.py - render spectrogram + waveform PNGs for visual inspection.
usage: python3 specview.py out.png file1.wav [file2.wav ...]  (or a single long file with --mark t1,t2,...)"""
import sys
import numpy as np
import soundfile as sf
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from scipy import signal


def spec_panel(ax, x, sr, title, t0=0.0, fmax=20000, marks=(), vmin=-100):
    m = x.mean(axis=1) if x.ndim == 2 else x
    f, t, S = signal.spectrogram(m, sr, nperseg=2048, noverlap=2048 - 256, window="hann", mode="magnitude")
    S = 20 * np.log10(S + 1e-12)
    S -= S.max()
    ax.pcolormesh(t + t0, f, S, shading="auto", vmin=vmin, vmax=0, cmap="magma")
    ax.set_yscale("symlog", linthresh=200)
    ax.set_ylim(30, fmax)
    ax.set_title(title, fontsize=8)
    for mk in marks:
        ax.axvline(mk, color="cyan", lw=0.6, alpha=0.8)


def main():
    args = sys.argv[1:]
    out = args.pop(0)
    marks = []
    if "--mark" in args:
        i = args.index("--mark")
        marks = [float(v) for v in args[i + 1].split(",")]
        del args[i:i + 2]
    files = args
    rows = len(files)
    fig, axes = plt.subplots(rows, 2, figsize=(16, 2.2 * rows), gridspec_kw={"width_ratios": [3, 1]}, squeeze=False)
    for r, fn in enumerate(files):
        x, sr = sf.read(fn, always_2d=True)
        spec_panel(axes[r][0], x, sr, fn.split("/")[-1], marks=marks)
        t = np.arange(len(x)) / sr
        axes[r][1].plot(t, x[:, 0], lw=0.3)
        axes[r][1].set_ylim(-1, 1)
        axes[r][1].set_title("wave L", fontsize=7)
    plt.tight_layout()
    plt.savefig(out, dpi=70)


if __name__ == "__main__":
    main()
