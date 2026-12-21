"""pianoroll.py - draw the composed MIDI stems as a piano roll (visual score check)."""
import glob
import os
import sys

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import mido

TPS = 1920


def notes(path):
    mid = mido.MidiFile(path)
    t = 0
    on = {}
    out = []
    for msg in mid.tracks[0]:
        t += msg.time
        if msg.type == "note_on" and msg.velocity > 0:
            on[(msg.channel, msg.note)] = (t, msg.velocity)
        elif msg.type in ("note_off", "note_on"):
            k = (msg.channel, msg.note)
            if k in on:
                t0, v = on.pop(k)
                out.append((t0 / TPS, (t - t0) / TPS, msg.note, v, msg.channel))
    return out


def main(midi_dir, out, t0=0, t1=28):
    files = sorted(glob.glob(os.path.join(midi_dir, "*.mid")))
    fig, ax = plt.subplots(figsize=(26, 12))
    cmap = plt.get_cmap("tab10")
    for i, f in enumerate(files):
        name = os.path.basename(f)[:-4]
        for (s, d, p, v, ch) in notes(f):
            if ch == 9:
                p = 12 + (p - 27) * 0.5  # drums squeezed at the bottom
            ax.add_patch(plt.Rectangle((s, p - 0.4), d, 0.8, color=cmap(i % 10), alpha=0.25 + 0.75 * v / 127))
        ax.plot([], [], color=cmap(i % 10), lw=6, label=name)
    ax.set_xlim(t0, t1)
    ax.set_ylim(10, 106)
    ax.set_yticks(range(12, 106, 12))
    ax.set_yticklabels([f"C{o}" for o in range(0, 8)])
    ax.grid(alpha=0.3)
    ax.legend(loc="upper right", ncol=3)
    plt.tight_layout()
    plt.savefig(out, dpi=60)


if __name__ == "__main__":
    a = sys.argv
    main(a[1], a[2], float(a[3]) if len(a) > 3 else 0, float(a[4]) if len(a) > 4 else 28)
