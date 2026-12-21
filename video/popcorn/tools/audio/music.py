"""
music.py - original score for "ليش الفشار ينفجر؟" (FORS), composed in code.

The score is written in absolute seconds (synced to the cue sheet, not to a
fixed grid), exported as one General-MIDI file per instrument group with mido,
rendered offline by FluidSynth with the MuseScore_General (MIT) soundfont
(reverb/chorus OFF), then processed in numpy: convolution reverb, synthesised
risers / sub drops / reverse swells, a tape-rewind of the hook, and hard gates
(rewind, suck-out, final music cut).
"""
from __future__ import annotations

import os
import subprocess

import mido
import numpy as np
import soundfile as sf

import dsp
import sfx
from dsp import SR, n_samples, tvec, stereo, fade, db, lp, hp

SOUNDFONT_CANDIDATES = [
    "/usr/share/sounds/sf3/MuseScore_General_Full.sf3",
    "/usr/share/sounds/sf3/MuseScore_General.sf3",
    "/usr/share/sounds/sf2/FluidR3_GM.sf2",
]
TPS = 1920  # MIDI ticks per second (960 ppq @ 120 bpm)

NOTE_BASE = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def N(name):
    """'C#4' -> 61, 'Bb1' -> 34 (C4 = 60)."""
    if isinstance(name, (int, np.integer)):
        return int(name)
    p = NOTE_BASE[name[0]]
    i = 1
    while i < len(name) and name[i] in "#b":
        p += 1 if name[i] == "#" else -1
        i += 1
    return p + 12 * (int(name[i:]) + 1)


def soundfont():
    for f in SOUNDFONT_CANDIDATES:
        if os.path.exists(f):
            return f
    raise FileNotFoundError("No GM soundfont found")


# ---------------------------------------------------------------------------
# tiny score model
# ---------------------------------------------------------------------------
class Part:
    def __init__(self, stem, ch, drum=False):
        self.stem, self.ch, self.drum = stem, ch, drum

    def _ev(self, t, prio, msg):
        self.stem.events.append((max(0, int(round(t * TPS))), prio, msg))

    def note(self, t, dur, pitches, vel=80):
        if not isinstance(pitches, (list, tuple)):
            pitches = [pitches]
        vel = int(np.clip(round(vel), 1, 127))
        for p in pitches:
            self.stem.notes.append((self.ch, N(p), max(0.0, t), max(0.0, t) + max(0.01, dur), vel))

    def cc(self, t, ctrl, val):
        self._ev(t, 1, mido.Message("control_change", channel=self.ch, control=ctrl, value=int(np.clip(round(val), 0, 127))))

    def ramp(self, t0, t1, ctrl, v0, v1, curve=1.0, step=0.02):
        k = max(2, int((t1 - t0) / step))
        for i in range(k + 1):
            u = i / k
            self.cc(t0 + (t1 - t0) * u, ctrl, v0 + (v1 - v0) * (u ** curve))

    def program(self, t, bank, prog):
        if not self.drum:  # drum channel: program change alone selects the kit
            self._ev(t, 1, mido.Message("control_change", channel=self.ch, control=0, value=bank))
        self._ev(t, 1, mido.Message("program_change", channel=self.ch, program=prog))


class Stem:
    def __init__(self, name):
        self.name = name
        self.events = []
        self.notes = []  # (ch, pitch, t_on, t_off, vel)
        self._free = [c for c in range(16) if c != 9]

    def part(self, bank, prog, vol=100, pan=64, drum=False, expr=127, cc2=None):
        ch = 9 if drum else self._free.pop(0)
        p = Part(self, ch, drum)
        if not drum:
            p.program(0, bank, prog)
        else:
            p._ev(0, 1, mido.Message("program_change", channel=9, program=prog))
        p.cc(0, 7, vol)
        p.cc(0, 10, pan)
        p.cc(0, 11, expr)
        p.cc(0, 91, 0)
        p.cc(0, 93, 0)
        if cc2 is not None:
            p.cc(0, 2, cc2)
        return p

    def write(self, path, end_t):
        mid = mido.MidiFile(ticks_per_beat=960)
        tr = mido.MidiTrack()
        mid.tracks.append(tr)
        tr.append(mido.MetaMessage("set_tempo", tempo=500000, time=0))
        # legato overlaps on the SAME pitch would let an old note-off kill the new
        # note: clip each note so it ends one tick before the next identical pitch.
        evs = list(self.events)
        groups = {}
        for ch, p, a, b, v in self.notes:
            groups.setdefault((ch, p), []).append((int(round(a * TPS)), int(round(b * TPS)), v))
        for (ch, p), lst in groups.items():
            lst.sort()
            for i, (a, b, v) in enumerate(lst):
                if i + 1 < len(lst):
                    b = min(b, lst[i + 1][0] - 1)
                b = max(b, a + 1)
                evs.append((a, 2, mido.Message("note_on", channel=ch, note=p, velocity=v)))
                evs.append((b, 0, mido.Message("note_off", channel=ch, note=p, velocity=0)))
        evs.sort(key=lambda e: (e[0], e[1]))
        last = 0
        for tk, _, msg in evs:
            tr.append(msg.copy(time=tk - last))
            last = tk
        tail = int(end_t * TPS) - last
        tr.append(mido.Message("control_change", channel=0, control=20, value=0, time=max(1, tail)))
        mid.save(path)


def render(stem, workdir, end_t, gain=0.5):
    mid = os.path.join(workdir, f"{stem.name}.mid")
    wav = os.path.join(workdir, f"{stem.name}_dry.wav")
    stem.write(mid, end_t)
    subprocess.run(["fluidsynth", "-ni", "-q", "-R", "0", "-C", "0", "-r", str(SR), "-g", str(gain),
                    "-o", "synth.polyphony=1024", "-O", "float", "-F", wav, soundfont(), mid],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    x, sr = sf.read(wav, always_2d=True)
    assert sr == SR
    return x


def accel_grid(t0, t1, n, first):
    """n onsets from t0 with geometrically shrinking intervals summing to t1-t0."""
    total = t1 - t0
    lo, hi = 0.5, 1.0
    for _ in range(80):
        r = (lo + hi) / 2
        s = first * (1 - r ** n) / (1 - r) if r != 1 else first * n
        if s > total:
            hi = r
        else:
            lo = r
    r = (lo + hi) / 2
    d = first * r ** np.arange(n)
    d *= total / d.sum()
    return t0 + np.concatenate([[0], np.cumsum(d)[:-1]]), d


def exp_grid(t0, t1, d0, d1):
    """Onsets from t0 to t1 with interval going exponentially d0 -> d1."""
    out = []
    t = t0
    while t < t1 - 1e-6:
        out.append(t)
        u = (t - t0) / (t1 - t0)
        t += d0 * (d1 / d0) ** u
    return np.array(out)


# ---------------------------------------------------------------------------
# cue extraction
# ---------------------------------------------------------------------------
class Cues:
    def __init__(self, timeline, words):
        sh = {s["id"]: s for s in timeline["shots"]}
        ac = timeline["audioCues"]

        def st(i, d):
            return float(sh[i]["start"]) if i in sh else d
        self.duration = float(timeline["duration"])
        self.angry = st("S1b_angry", 2.62)
        self.glimpse = st("S1c_flashforward", 3.20)
        self.rewind = st("S1d_rewind", 3.50)
        self.look = st("S2a_look", 3.95)
        self.dive = st("S2b_dive", 4.70)
        self.micro = st("S2c_micro", 6.05)
        self.heat = st("S3a_heat", 8.18)
        self.steam = st("S3b_steam", 9.22)
        self.trapped = st("S3c_trapped", 10.80)
        self.gauge = st("S4a_gauge", 13.18)
        self.suck = float(ac.get("suckOutFrom", 15.62))
        self.boom = float(ac.get("boomAt", 15.92))
        self.land = st("S4f_land", 19.30)
        self.popping = st("S5a_popping", 20.40)
        self.bucket = st("S5b_bucket", 21.35)
        self.reveal = st("S6a_reveal", 22.85)
        self.look2 = st("S6b_look", 24.35)
        self.crash = st("S6c_crash", 25.46)
        self.stop = float(ac.get("musicStopAt", 25.50))
        ev = ac.get("events", [])
        rw = [e for e in ev if e["type"] == "rewind"]
        self.rewind_dur = float(rw[0].get("dur", self.look - self.rewind)) if rw else self.look - self.rewind
        self.bounces = [(float(e["t"]), float(e.get("gain", 1.0))) for e in ev if e["type"] == "bounce_tap"]
        st_ = [float(w.get("s", w.get("start"))) for w in words if w["w"] == "ويزيد"]
        self.stabs = st_[:3] if len(st_) >= 3 else [13.20, 14.28, 14.97]
        # dramatic heat sub-cues (proportional fallbacks inside the heat section)
        self.heat_chords = [self.heat, self.steam, self.trapped,
                            self.trapped + (self.gauge - self.trapped) * 0.38,
                            self.trapped + (self.gauge - self.trapped) * 0.715]


# ---------------------------------------------------------------------------
# the composition
# ---------------------------------------------------------------------------
def compose(c: Cues, rng):
    S = {k: Stem(k) for k in ["strings", "brass", "winds", "mallets", "timp", "perc", "kit", "pads", "slowmo"]}
    st, br, wd, ml, tp, pc, kt, pd, sm = (S[k] for k in ["strings", "brass", "winds", "mallets", "timp", "perc", "kit", "pads", "slowmo"])

    # ---- instruments (orchestral seating pans) ----
    vln_trem = st.part(21, 44, 100, 38, cc2=30)
    vln_fast = st.part(20, 48, 96, 38)
    vln_pizz = st.part(20, 45, 92, 42)
    vla_trem = st.part(31, 44, 96, 70, cc2=30)
    vla_fast = st.part(30, 48, 92, 70)
    vla_pizz = st.part(30, 45, 90, 70)
    vc_trem = st.part(41, 44, 100, 86, cc2=30)
    vc_fast = st.part(40, 48, 100, 86)
    vc_pizz = st.part(40, 45, 100, 84)
    cb_trem = st.part(51, 44, 100, 96, cc2=30)
    cb_pizz = st.part(50, 45, 104, 94)
    upright = st.part(0, 32, 100, 72)

    horns = br.part(17, 60, 100, 50, cc2=40)
    tbn = br.part(0, 57, 96, 74)
    tuba = br.part(0, 58, 96, 82)
    brass = br.part(0, 61, 100, 62)
    tpt = br.part(0, 56, 88, 56)

    bsn = wd.part(0, 70, 100, 70)
    cla = wd.part(0, 71, 92, 52)
    flt = wd.part(0, 73, 84, 46)

    cel = ml.part(0, 8, 100, 44)
    glk = ml.part(0, 9, 80, 82)
    xyl = ml.part(0, 13, 92, 76)
    vib = ml.part(0, 11, 96, 54)
    harp = ml.part(0, 46, 100, 30)

    timp = tp.part(0, 47, 110, 54)

    okit = pc.part(0, 48, 105, 64, drum=True)
    wblk = pc.part(0, 115, 90, 58)

    kit = kt.part(0, 0, 90, 64, drum=True)

    strpad = pd.part(0, 49, 90, 64)
    glass = pd.part(0, 92, 80, 64)

    oohs = sm.part(17, 53, 100, 60, cc2=0)
    halo = sm.part(0, 94, 90, 64)
    vln_slow = sm.part(21, 49, 96, 40, cc2=30)
    vc_slow = sm.part(41, 49, 96, 86, cc2=50)
    cb_slow = sm.part(51, 49, 100, 96, cc2=55)
    cel_sm = sm.part(0, 8, 90, 50)

    # =====================================================================
    # 1. HOOK 0.00 -> glimpse: bomb-countdown suspense (D minor)
    # =====================================================================
    T0, TA, TG, TR = 0.0, c.angry, c.glimpse, c.rewind
    vc_trem.ramp(0.0, TG, 2, 56, 120, curve=1.5)
    vc_trem.note(0.0, TR - 0.0, ["D2", "A2"], 72)
    cb_trem.ramp(0.0, TG, 2, 60, 124, curve=1.5)
    cb_trem.note(0.0, TR, ["D1"], 76)
    creep = [(0.0, "A3"), (0.85, "Bb3"), (1.60, "B3"), (2.15, "C4"), (TA, "C#4")]
    vla_trem.ramp(0.0, TG, 2, 48, 114, curve=1.4)
    for i, (t, p) in enumerate(creep):
        end = creep[i + 1][0] if i + 1 < len(creep) else TG
        vla_trem.note(t, end - t + 0.03, p, 70)
    vln_trem.cc(0.9, 2, 18)
    vln_trem.ramp(0.95, TG, 2, 18, 108, curve=1.8)
    vln_trem.note(0.95, TA - 0.95 + 0.02, ["D5", "A5"], 62)
    vln_trem.note(TA, TG - TA, ["Eb5", "A5"], 76)
    # clock: tick-tock accelerating
    ticks = exp_grid(0.0, TG - 0.02, 0.25, 0.085)
    for k, t in enumerate(ticks):
        u = t / TG
        wblk.note(t, 0.05, "C6" if k % 2 == 0 else "G5", 66 + 34 * u)
    # pizz pulse every 2 ticks, semitone nudge every 4th
    for k, t in enumerate(ticks[::2]):
        u = t / TG
        cb_pizz.note(t, 0.2, "Eb2" if k % 4 == 3 else "D2", 80 + 30 * u)
    # timpani: soft downbeat, then a crescendo roll
    timp.note(0.0, 1.0, "D2", 92)
    roll = exp_grid(1.25, TG - 0.01, 0.06, 0.038)
    for k, t in enumerate(roll):
        u = (t - 1.25) / (TG - 1.25)
        timp.note(t, 0.08, "D2", 22 + 92 * u ** 1.4 + (6 if k % 2 else -6))
    # 'معصبة' : brass snarl + violins run
    horns.cc(TA - 0.01, 2, 45)
    horns.ramp(TA, TG, 2, 45, 122, curve=1.2)
    horns.note(TA, TG - TA + 0.02, ["D3", "A3"], 96)
    tbn.cc(TA - 0.01, 11, 70)
    tbn.ramp(TA, TG, 11, 70, 127)
    tbn.note(TA, TG - TA + 0.02, ["D2", "A2"], 92)
    run = ["D5", "E5", "F5", "G5", "A5", "Bb5", "C#6", "D6"]
    for k, p in enumerate(run):
        t = TA + 0.04 + k * (TG - TA - 0.08) / len(run)
        vln_fast.note(t, 0.07, p, 70 + 4 * k)
    # glimpse hit (cut by the rewind at TR)
    brass.note(TG, 0.26, ["D3", "F3", "A3", "D4", "F4"], 122)
    tbn.note(TG, 0.3, ["D2", "A2"], 120)
    tuba.note(TG, 0.3, ["D1", "D2"], 116)
    vln_fast.note(TG, 0.16, ["D5", "F5", "A5", "D6"], 120)
    vla_fast.note(TG, 0.16, ["A3", "D4", "F4"], 120)
    vc_fast.note(TG, 0.18, ["D2", "D3"], 122)
    timp.note(TG, 0.3, "D2", 127)
    okit.note(TG, 0.3, 36, 122)
    okit.note(TG, 0.3, 57, 112)

    # =====================================================================
    # 2. SCIENCE look -> heat: curious, wondrous, playful (F lydian)
    # =====================================================================
    TL, TH = c.look, c.heat
    b = (TH - TL) / 8.0

    def B(i):
        return TL + i * b
    cel.note(B(0), 1.2, ["F5", "A5", "C6", "E6"], 86)
    harp.note(B(0), 1.5, ["F2", "C3", "F3"], 92)
    cb_pizz.note(B(0), 0.4, "F2", 96)
    glk.note(B(0), 0.5, "C7", 62)
    walk = [("F2", "C3"), ("A2", "C3"), ("G2", "D3"), ("Bb1", "F2"), ("D3", "F2"), ("G2", "D3"), ("A2", "C#3")]
    for i, (p1, p2) in enumerate(walk, start=1):
        vc_pizz.note(B(i), 0.2, p1, 74)
        vc_pizz.note(B(i) + b / 2, 0.2, p2, 62)
    for i, p in [(2, "G2"), (4, "Bb1"), (6, "G1"), (7, "A1")]:
        cb_pizz.note(B(i), 0.4, p, 86)
    for i, ch in [(1, ["A4", "C5"]), (3, ["B4", "D5"]), (5, ["A4", "D5"]), (7, ["G4", "C#5"])]:
        vln_pizz.note(B(i) + b / 2, 0.12, ch, 56)
    mel = [(1.0, "C6", .5), (1.5, "F6", .5), (2.0, "G6", .5), (2.5, "A6", .5), (3.0, "B6", .75), (3.75, "A6", .25),
           (4.0, "F6", 1.0), (5.0, "D6", .5), (5.5, "E6", .5), (6.0, "F6", .5), (6.5, "A6", .5), (7.0, "G6", .5),
           (7.5, "C#6", .5)]
    for bt, p, d in mel:
        cel.note(B(bt), d * b * 0.95, p, 78 if bt % 1 == 0 else 70)
    glk.note(B(3.0), 0.4, "B6", 58)
    # dive: harp glissando downward through F lydian
    scale = sorted({p + 12 * o for p in [5, 7, 9, 11, 0, 2, 4] for o in range(0, 9)})
    gl = [p for p in scale if N("F3") <= p <= N("F6")][::-1]
    t_g0 = c.dive - 0.06
    for k, p in enumerate(gl):
        harp.note(t_g0 + k * 0.38 / len(gl), 0.45, p, 50 + 20 * k / len(gl))
    # soft string pad from the dive (open, high voicing to stay off the voice)
    strpad.cc(c.dive, 11, 0)
    strpad.ramp(c.dive, c.dive + 0.7, 11, 0, 72)
    strpad.note(c.dive, c.micro - c.dive + 0.05, ["C5", "E5", "A5"], 70)
    strpad.note(c.micro, B(6) - c.micro, ["D5", "F5", "A5"], 66)
    strpad.note(B(6), b, ["D5", "F5", "Bb5"], 62)
    strpad.note(B(7), b, ["C#5", "E5", "G5"], 62)
    # micro-world shimmer: bowed glass + harp harmonics-like arpeggio + glock droplets
    glass.cc(c.micro, 11, 30)
    glass.ramp(c.micro, c.micro + 0.8, 11, 30, 100)
    glass.ramp(B(7.3), TH, 11, 100, 40)
    glass.note(c.micro, B(6) - c.micro, ["D6", "A6", "E7"], 70)
    glass.note(B(6), B(7) - B(6), ["D6", "F6", "A6"], 66)
    glass.note(B(7), TH - B(7), ["C#6", "E6", "A6"], 66)
    arp = ["Bb5", "D6", "F6", "A6", "E7", "A6", "F6", "D6"]
    t = c.micro
    k = 0
    while t < B(6) - 0.01:
        harp.note(t, 0.3, arp[k % len(arp)], 42 + 10 * ((k % 4) == 0))
        t += b / 4
        k += 1
    for tt in np.sort(rng.uniform(c.micro + 0.3, TH - 0.2, 6)):
        glk.note(tt, 0.3, rng.choice(["A6", "D7", "E7", "F7"]), 40 + 15 * rng.random())
    # lead-in to heat: low A swell + timpani roll
    cb_trem.cc(B(7) - 0.01, 2, 30)
    cb_trem.ramp(B(7), TH, 2, 30, 100, curve=1.5)
    cb_trem.note(B(7), TH - B(7), "A1", 70)
    for k, t in enumerate(exp_grid(B(7), TH - 0.02, 0.06, 0.04)):
        timp.note(t, 0.07, "A1", 20 + 60 * (t - B(7)) / (TH - B(7)))

    # =====================================================================
    # 3. HEAT heat -> gauge: warm, accelerating ostinato (D minor)
    # =====================================================================
    TGa = c.gauge
    on, dur = accel_grid(TH, TGa, 22, 0.27)
    hc = c.heat_chords
    chords = [  # (start, ostinato R/3/5, bass, viola pair, violins pair, horns pair)
        (hc[0], ("D3", "F3", "A3"), "D2", ["F3", "A3"], None, None),
        (hc[1], ("D3", "F3", "A3"), "C2", ["E3", "A3"], ["A4"], None),
        (hc[2], ("Bb2", "D3", "F3"), "Bb1", ["F3", "A3"], ["A4", "D5"], ["D4", "F4"]),
        (hc[3], ("G2", "Bb2", "D3"), "G1", ["G3", "Bb3"], ["Bb4", "D5"], ["D4", "G4"]),
        (hc[4], ("A2", "C#3", "E3"), "A1", ["G3", "C#4"], ["C#5", "E5"], ["C#4", "E4"]),
    ]

    def chord_at(t):
        cur = chords[0]
        for ch in chords:
            if t >= ch[0] - 1e-6:
                cur = ch
        return cur
    pat = [0, 0, 2, 0, 1, 0, 2, 0]
    for k, (t, d) in enumerate(zip(on, dur)):
        u = (t - TH) / (TGa - TH)
        R = chord_at(t)[1]
        p = R[pat[k % 8]]
        if chord_at(t)[0] == hc[4] and k % 8 == 6:
            p = "G3"
        v = 70 + 30 * u + (12 if k % 4 == 0 else 0)
        vc_fast.note(t, d * 0.55, p, v)
        if t >= c.steam - 1e-6:
            bsn.note(t, d * 0.5, p, 46 + 34 * u)
        if k % 2 == 0:
            cb_pizz.note(t, 0.25, chord_at(t)[2], 84 + 22 * u)
        if k % 4 == 0 or (t >= c.trapped and k % 2 == 0):
            timp.note(t, 0.2, "A1" if chord_at(t)[0] == hc[4] else "D2", 64 + 40 * u)
    vla_trem.cc(c.steam - 0.02, 2, 30)
    vla_trem.ramp(c.steam, TGa, 2, 30, 96, curve=1.3)
    vln_trem.cc(c.steam - 0.02, 2, 22)
    vln_trem.ramp(c.steam, TGa, 2, 22, 92, curve=1.3)
    horns.ramp(c.trapped, TGa, 2, 66, 104, curve=1.2)
    for i, ch in enumerate(chords):
        t1 = chords[i + 1][0] if i + 1 < len(chords) else TGa
        if ch[0] >= c.steam - 1e-6:
            vla_trem.note(ch[0], t1 - ch[0] + 0.02, ch[3], 72)
        if ch[4]:
            vln_trem.note(ch[0], t1 - ch[0] + 0.02, ch[4], 70)
        if ch[5]:
            horns.note(ch[0], t1 - ch[0] + 0.02, ch[5], 84)
    # ignition: low brass sforzando-piano + soft horn bed while the heat creeps in
    tbn.cc(TH - 0.01, 11, 127)
    tbn.ramp(TH + 0.08, TH + 0.9, 11, 127, 50)
    tbn.note(TH, 1.0, ["D2", "A2"], 96)
    tuba.note(TH, 0.9, "D1", 90)
    horns.cc(TH - 0.01, 2, 52)
    horns.ramp(TH, c.steam, 2, 52, 72)
    horns.note(TH, c.steam - TH, ["D3", "A3"], 80)
    horns.note(c.steam, c.trapped - c.steam, ["C3", "G3"], 80)
    tbn.cc(hc[4] - 0.02, 11, 55)
    tbn.ramp(hc[4], TGa, 11, 55, 120, curve=1.5)
    tbn.note(hc[4], TGa - hc[4] + 0.01, ["A2", "E3"], 88)
    # bubbling clarinet trill as the steam gets trapped
    t = hc[4]
    k = 0
    while t < TGa - 0.03:
        cla.note(t, 0.05, "D5" if k % 2 == 0 else "E5", 40 + 30 * (t - hc[4]) / (TGa - hc[4]))
        t += 0.06
        k += 1

    # =====================================================================
    # 4. PRESSURE gauge -> suck: three stabs + accelerating build
    # =====================================================================
    TS = c.suck
    s1, s2, s3 = c.stabs
    stab = [
        dict(t=s1, bass=["Bb1"], low=["Bb2", "F3"], mid=["Bb3", "D4", "F4"], high=["D5", "F5", "Bb5"], vel=98, timp="Bb1"),
        dict(t=s2, bass=["B1"], low=["B2", "F3"], mid=["Ab3", "B3", "D4", "F4"], high=["D5", "F5", "Ab5", "B5"], vel=112, timp="B1"),
        dict(t=s3, bass=["C#2"], low=["C#3", "G3"], mid=["Bb3", "C#4", "E4", "G4"], high=["E5", "G5", "Bb5", "C#6"], vel=126, timp="C#2"),
    ]
    for i, sd in enumerate(stab):
        t = sd["t"]
        t_next = stab[i + 1]["t"] if i + 1 < len(stab) else TS
        v = sd["vel"]
        brass.note(t, 0.28, sd["mid"], v)
        tbn.note(t, 0.34, sd["low"], v)
        tuba.note(t, 0.4, sd["bass"], v - 4)
        vln_fast.note(t, 0.16, sd["high"], v)
        vla_fast.note(t, 0.16, sd["mid"][:3], v)
        vc_fast.note(t, 0.18, sd["low"], v)
        cb_pizz.note(t, 0.3, sd["bass"], v)
        timp.note(t, 0.3, sd["timp"], v)
        okit.note(t, 0.4, 36, v - 6)
        if i == 2:
            okit.note(t, 0.6, 57, 118)
        if i > 0:
            okit.note(t, 0.6, 59, 80 + 20 * i)
        # sustain + crescendo to the next stab
        base = 48 + 12 * i
        for prt, notes in [(vln_trem, sd["high"]), (vla_trem, sd["mid"][:3]), (vc_trem, sd["low"]), (cb_trem, sd["bass"])]:
            prt.cc(t + 0.12, 2, base)
            prt.ramp(t + 0.14, t_next - 0.02, 2, base, 100 + 9 * i, curve=1.6)
            prt.note(t + 0.1, t_next - t - 0.12, notes, 80)
        horns.cc(t + 0.05, 2, base)
        horns.ramp(t + 0.06, t_next - 0.02, 2, base, 110 + 6 * i, curve=1.4)
        horns.note(t, t_next - t - 0.02, sd["mid"][-2:], 92)
    # snare roll, accelerating & crescendo
    for k, t in enumerate(exp_grid(s1 + 0.05, TS - 0.012, 0.075, 0.03)):
        u = (t - s1) / (TS - s1)
        okit.note(t, 0.05, 38, 26 + 94 * u ** 1.3 + rng.uniform(-6, 6))
    # timpani accelerating on the roots
    for t in exp_grid(s2 + 0.18, TS - 0.02, 0.18, 0.07):
        u = (t - s2) / (TS - s2)
        timp.note(t, 0.1, "B1" if t < s3 else "C#2", 70 + 50 * u)
    # chromatic violin run up to the rupture
    run = ["C#5", "D5", "D#5", "E5", "F5", "F#5", "G5", "G#5", "A5", "A#5", "B5", "C6", "C#6", "D6"]
    for k, p in enumerate(run):
        t = s3 + 0.08 + k * (TS - s3 - 0.1) / len(run)
        vln_fast.note(t, 0.06, p, 84 + 3 * k)

    # =====================================================================
    # 5/6. BOOM + ultra slow-motion
    # =====================================================================
    TB = c.boom
    tuba.note(TB, 1.2, ["D1", "D2"], 127)
    tbn.note(TB, 1.0, ["D2", "A2", "D3"], 127)
    horns.cc(TB - 0.01, 2, 127)
    horns.ramp(TB + 0.15, TB + 1.6, 2, 127, 50)
    horns.note(TB, 1.7, ["F#3", "A3", "D4"], 124)
    brass.note(TB, 0.6, ["D4", "F#4", "A4", "D5"], 127)
    tpt.note(TB, 0.5, ["A4", "D5", "F#5"], 120)
    vln_fast.note(TB, 0.35, ["D5", "A5", "D6"], 127)
    vla_fast.note(TB, 0.35, ["A3", "F#4"], 127)
    vc_fast.note(TB, 0.4, ["D2", "D3"], 127)
    cb_pizz.note(TB, 0.4, "D2", 127)
    timp.note(TB, 1.0, "D2", 127)
    okit.note(TB, 1.2, 36, 127)
    okit.note(TB, 1.4, 57, 127)
    okit.note(TB, 1.4, 59, 120)
    # slow-mo: choir oohs + halo pad + high violins + low pedal, all in a huge space
    TLd = c.land
    t_a, t_b, t_c, t_d = TB + 0.12, TB + (TLd - TB) * 0.51, TB + (TLd - TB) * 0.82, TB + (TLd - TB) * 0.925
    sm_ch = [(t_a, ["D4", "A4", "E5", "F#5"], ["D3", "A3", "E4"], ["A5", "D6"], "D1", "D2"),
             (t_b, ["D4", "G4", "B4", "F#5"], ["D3", "G3", "B3"], ["B5", "D6"], "D1", "D2"),
             (t_c, ["E4", "G4", "B4", "F#5"], ["E3", "G3", "B3"], ["B5", "E6"], "E1", "E2"),
             (t_d, ["E4", "A4", "D5", "G5"], ["A2", "D3", "G3"], ["A5", "D6"], "A1", "A2")]
    oohs.ramp(t_a, t_a + 0.7, 2, 0, 88, curve=0.8)
    oohs.ramp(t_d, TLd + 0.05, 2, 88, 40)
    vln_slow.cc(t_a, 2, 20)
    vln_slow.ramp(t_a, t_a + 1.0, 2, 20, 70)
    halo.cc(t_a, 11, 60)
    halo.ramp(t_a, t_a + 0.4, 11, 60, 110)
    for i, (t, oo, hl, vs, cb, vc) in enumerate(sm_ch):
        t1 = sm_ch[i + 1][0] if i + 1 < len(sm_ch) else TLd
        d = t1 - t + 0.04
        oohs.note(t, d, oo, 80)
        halo.note(t, d, hl, 70)
        vln_slow.note(t, d, vs, 70)
        cb_slow.note(t, d, cb, 78)
        vc_slow.note(t, d, vc, 70)
    for k, t in enumerate([TB + 0.63, TB + 1.73, TB + 2.83]):
        if t + 0.25 < TLd:
            timp.note(t, 0.3, "D2", 58)
            timp.note(t + 0.23, 0.3, "D2", 42)
    for t, p in zip(np.linspace(TB + 0.45, TLd - 0.5, 4), ["A6", "F#6", "E6", "D6"]):
        cel_sm.note(t, 1.0, p, 56)

    # =====================================================================
    # 7. LAND + GROOVE + LOBBY: playful comedic groove (D major)
    # =====================================================================
    TP, TRv, TSt = c.popping, c.reveal, c.stop
    # spin-up harp gliss at the speed ramp
    dmaj = sorted({p + 12 * o for p in [2, 4, 6, 7, 9, 11, 1] for o in range(0, 9)})
    up = [p for p in dmaj if N("D4") <= p <= N("D6")]
    for k, p in enumerate(up):
        harp.note(TLd + 0.02 + k * 0.24 / len(up), 0.4, p, 56 + 30 * k / len(up))
    # mickey-mouse the bounces
    for (t, g), xp, cp in zip(c.bounces, ["A5", "F#5", "D5"], ["A2", "F#2", "D2"]):
        xyl.note(t, 0.25, xp, 60 + 50 * g)
        vc_pizz.note(t, 0.25, cp, 60 + 40 * g)
    # bassoon pickup into the groove
    bA = (TRv - TP) / 5.0
    bsn.note(TP - bA / 2, 0.09, "A2", 70)
    bsn.note(TP - bA / 4, 0.09, "C#3", 74)

    def A(i):
        return TP + i * bA
    u16 = bA / 4
    # oom-pah pizz
    for i, root in enumerate(["D2", "A1", "G1", "A1", "A1"]):
        cb_pizz.note(A(i), 0.28, root, 96 if i % 2 == 0 else 86)
    cb_pizz.note(A(4) + bA / 2, 0.2, "C#2", 84)
    for i, ch in enumerate([["F#4", "A4", "D5"], ["F#4", "A4", "D5"], ["G4", "B4", "D5"], ["G4", "C#5", "E5"]]):
        vln_pizz.note(A(i) + bA / 2, 0.12, ch, 70)
        vla_pizz.note(A(i) + bA / 2, 0.12, ["D4"] if i < 2 else (["D4"] if i == 2 else ["E4"]), 60)
    # cheeky staccato bassoon line (16ths; None = rest), flute doubling 2 octaves up
    line = ["D3", None, "F#3", "A3", "D4", None, "C#4", None, "B3", None, "G3", None, "A3", "G3", "F#3", "E3"]
    for k, p in enumerate(line):
        if p:
            bsn.note(A(0) + k * u16, 0.075, p, 80 if k % 4 == 0 else 70)
            flt.note(A(0) + k * u16, 0.06, N(p) + 24, 58 if k % 4 == 0 else 50)
    # energy up on the mass popping: short brass + string stab and a soft crash
    brass.note(TP, 0.16, ["D4", "F#4", "A4"], 92)
    tbn.note(TP, 0.18, ["D3", "A3"], 88)
    vln_fast.note(TP, 0.12, ["D5", "F#5", "A5"], 96)
    vc_fast.note(TP, 0.14, ["D2", "D3"], 100)
    kit.note(TP, 1.0, 49, 70)
    brass.note(A(2), 0.14, ["D4", "G4", "B4"], 80)
    brass.note(A(3), 0.14, ["C#4", "E4", "G4", "A4"], 84)
    # beat 4: clarinet run as fill into the lobby (sits in the VO gap)
    fill = ["A4", "B4", "C#5", "D5", "E5", "F#5", "G5", "A5"]
    for k, p in enumerate(fill):
        cla.note(A(4) + k * bA / len(fill), 0.06, p, 62 + 4 * k)
    # xylophone 'pops' quantised to 16ths, density rising with the popping
    pent = ["D6", "E6", "F#6", "A6", "B6", "D7"]
    for k in range(int(4 * 4)):
        t = A(0) + k * u16
        u = k / 16
        if rng.random() < 0.25 + 0.5 * u:
            xyl.note(t, 0.12, pent[int(rng.integers(0, len(pent)))], 46 + 26 * rng.random())
    # light percussion: shaker 16ths, soft kick on 1/3, side-stick on 2/4
    for k in range(16):
        kit.note(A(0) + k * u16, 0.05, 82, 52 if k % 2 == 0 else 36)
    for i in range(4):
        kit.note(A(i), 0.1, 36 if i % 2 == 0 else 37, 72 if i % 2 == 0 else 60)
    kit.note(A(4), 0.08, 38, 50)
    kit.note(A(4) + bA * 0.5, 0.08, 38, 58)
    kit.note(A(4) + bA * 0.75, 0.08, 38, 66)
    # harp 'reveal' gliss as the camera pulls back to the cinema
    rv = [p for p in dmaj if N("D4") <= p <= N("A6")]
    for k, p in enumerate(rv):
        harp.note(TRv - 0.26 + k * 0.25 / len(rv), 0.5, p, 50 + 2 * k)
    # ---- lobby: classy, swung (vibes, upright walking bass, brushes) ----
    bL = (TSt - TRv) / 5.0

    def L(i):
        return TRv + i * bL
    sw = bL * 2 / 3
    kit.program(TRv - 0.005, 0, 40)  # brush kit
    walk = [(0, "D2"), (1, "F#2"), (2, "B1"), (3, "E2"), (4, "A1"), (4 + 1 / 3, "B1"), (4 + 2 / 3, "C#2")]
    for bt, p in walk:
        dd = bL * (0.9 if bt == int(bt) else 0.3)
        upright.note(L(bt), dd, p, 92 if bt == int(bt) else 80)
    comp = [(0, ["F#3", "A3", "C#4", "E4"], 0.8), (1 + 2 / 3, ["F#3", "A3", "C#4", "E4"], 0.3),
            (2, ["A3", "C#4", "D4", "F#4"], 0.8), (3, ["G3", "B3", "D4", "F#4"], 0.8),
            (4, ["G3", "C#4", "F#4"], 0.45), (4 + 2 / 3, ["G3", "C#4", "F#4"], 0.25)]
    for bt, ch, d in comp:
        vib.note(L(bt), d * bL, ch, 64)
    vib.note(L(0), 0.6 * bL, "A5", 50)
    for i in range(5):
        kit.note(L(i), 0.3, 51, 62 if i % 2 == 0 else 54)
        if i in (1, 3):
            kit.note(L(i) + sw, 0.2, 51, 46)
            kit.note(L(i), 0.1, 44, 48)
            kit.note(L(i), 0.12, 38, 40)
        kit.note(L(i), 0.1, 36, 34)
    kit.note(L(4) + sw, 0.2, 51, 50)
    kit.note(L(3) + sw, 0.2, 40, 44)
    strpad.cc(TRv, 11, 35)
    strpad.ramp(TRv, TRv + 0.5, 11, 35, 58)
    strpad.note(TRv, L(2) - TRv, ["F#5", "A5", "C#6"], 58)
    strpad.note(L(2), L(4) - L(2), ["F#5", "B5", "D6"], 56)
    strpad.note(L(4), TSt - L(4), ["E5", "G5", "C#6"], 56)
    return S


# ---------------------------------------------------------------------------
# synthesised score elements
# ---------------------------------------------------------------------------
def riser(rng, t0, t1):
    n = n_samples(t1 - t0)
    t = tvec(n)
    u = t / (t1 - t0)
    amp = db(-32 + 32 * u ** 1.3)
    nz = np.stack([dsp.shaped_noise(rng, n, 380 * (18 ** u), 0.55, amp),
                   dsp.shaped_noise(rng, n, 400 * (18 ** u), 0.55, amp)], axis=1)
    tone = np.zeros(n)
    for det in (-0.12, 0.0, 0.11):
        fr = 146.83 * (4 ** (u ** 1.15)) * 2 ** (det / 12)
        ph = np.cumsum(fr) / SR
        for k in range(1, 7):
            tone += np.sin(2 * np.pi * k * ph + k) / k
    tone = lp(tone, 4000) * amp * 0.08
    y = nz * 0.12 + stereo(tone)
    return fade(y, 0.2, 0.005)


def sub_drop(t_len=2.2):
    n = n_samples(t_len)
    t = tvec(n)
    f = 38 + 44 * np.exp(-t / 0.30)
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.5) * (1 - np.exp(-t / 0.004))
    y = np.tanh(1.8 * y) / np.tanh(1.8)
    return stereo(lp(y, 220, order=2))


def heart(t_len=0.5):
    n = n_samples(t_len)
    t = tvec(n)
    f = 40 + 30 * np.exp(-t / 0.04)
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.09) * (1 - np.exp(-t / 0.004))
    return stereo(y)


# ---------------------------------------------------------------------------
# full build
# ---------------------------------------------------------------------------
STEM_MIX = {  # gain dB, reverb IR, wet
    "strings": (0.0, "hall", 0.30),
    "brass": (-1.5, "hall", 0.30),
    "winds": (-3.0, "hall", 0.26),
    "mallets": (-4.0, "hall", 0.34),
    "timp": (-2.0, "hall", 0.26),
    "perc": (-3.0, "hall", 0.24),
    "kit": (-7.0, "lobby", 0.20),
    "pads": (-6.0, "hall", 0.45),
    "slowmo": (-3.0, "cathedral", 0.85),
}


def build(timeline, words, workdir, seed=2024, log=print):
    rng = np.random.default_rng(seed)
    c = Cues(timeline, words)
    total = n_samples(c.duration)
    os.makedirs(workdir, exist_ok=True)
    S = compose(c, rng)
    dry = {}
    for name, stem in S.items():
        x = render(stem, workdir, c.duration + 1.0)
        dry[name] = dsp.pad_to(x, total + n_samples(6.0))
    nn = len(next(iter(dry.values())))
    # level-normalise each stem by its loudness so STEM_MIX gains are meaningful
    ref = -26.0
    bus = np.zeros((nn, 2))
    processed = {}
    stem_gain = {}
    for name, x in dry.items():
        g, irn, wet = STEM_MIX[name]
        L = dsp.integrated_loudness(x[:total])
        stem_gain[name] = ref - L + g if L > -70 else 0.0
        x = x * db(stem_gain[name])
        y = dsp.reverb(x, sfx.ir(irn), wet=wet, dry=1.0)[:nn]
        processed[name] = y
        bus += y
        log(f"  music stem {name:8s} raw {L:6.1f} LUFS  -> gain {stem_gain[name]:+5.1f} dB, {irn} wet {wet}")

    # ---------- gates ----------
    t = tvec(nn)

    def gate_closed(t0, t1, fo=0.008, fi=0.004):
        g = np.ones(nn)
        a, b_ = n_samples(t0), n_samples(t1)
        nfo, nfi = n_samples(fo), n_samples(fi)
        g[a:a + nfo] = np.linspace(1, 0, nfo)
        g[a + nfo:b_] = 0
        if b_ < nn:
            g[b_:b_ + nfi] = np.minimum(g[b_:b_ + nfi], np.linspace(0, 1, nfi))
        return g
    gate = gate_closed(c.rewind, c.look - 0.003) * gate_closed(c.suck, c.boom - 0.002, fo=0.025)
    bus *= gate[:, None]

    # ---------- inserts ----------
    # (a) tape-rewind of the hook music itself
    src = bus[n_samples(max(0.0, c.rewind - 2.0)):n_samples(c.rewind)].copy()
    rw, _ = sfx.rewind(np.random.default_rng(seed + 1), dur=c.look - c.rewind, ctx={"src": src})
    rw = rw / (np.max(np.abs(rw)) + 1e-9) * np.max(np.abs(src)) * 0.75
    dsp.add_at(bus, rw, n_samples(c.rewind))
    # reversed cymbal swell landing on 'شوف'
    cym = processed["perc"][n_samples(c.glimpse):n_samples(c.glimpse + 1.2)].copy()
    rc = cym[::-1][-n_samples(c.look - c.rewind):]
    rc = fade(rc, 0.05, 0.004) * 0.35
    dsp.add_at(bus, rc, n_samples(c.rewind))
    # (b) riser through the pressure section
    dsp.add_at(bus, riser(rng, c.gauge, c.suck) * db(-6), n_samples(c.gauge))
    # (c) pre-verb breath into the boom: reversed reverb of the boom hit
    hit_dry = sum(dry[k][n_samples(c.boom):n_samples(c.boom + 1.5)] * db(stem_gain[k]) for k in ("brass", "strings", "perc", "timp"))
    hit = sum(processed[k][n_samples(c.boom):n_samples(c.boom + 1.5)] for k in ("brass", "strings", "perc", "timp"))
    # classic pre-verb: reverb the hit, reverse it -> a swell that ends on the attack
    wet_hit = dsp.reverb(hit_dry, sfx.ir("cathedral"), wet=1.0, dry=0.0)[::-1]
    L_pre = n_samples(c.boom - c.suck)
    pv = wet_hit[-L_pre:]
    uu = np.linspace(0, 1, len(pv))
    pv = pv / (np.max(np.abs(pv)) + 1e-9) * (uu ** 3.5)[:, None]  # breath out of silence
    pv = fade(pv / (np.max(np.abs(pv)) + 1e-9), 0.0, 0.003) * np.max(np.abs(hit)) * 0.16
    dsp.add_at(bus, pv, n_samples(c.suck))
    # (d) sub drop on the boom
    dsp.add_at(bus, sub_drop() * np.max(np.abs(hit)) * 0.35, n_samples(c.boom))
    # (e) the boom hit an octave lower / 2x slower, drifting in the slow-mo space
    slow = dsp.resample_ratio(hit, 0.5)
    slow = dsp.reverb(lp(slow, 2500), sfx.ir("cathedral"), wet=0.9, dry=0.4)
    slow = fade(slow[:n_samples(c.land - c.boom)], 0.25, 0.6)
    dsp.add_at(bus, slow * 0.35, n_samples(c.boom + 0.08))
    # (f) slow-mo heartbeat sub layer under the timpani lub-dub
    for tt in [c.boom + 0.63, c.boom + 1.73, c.boom + 2.83]:
        if tt + 0.25 < c.land:
            dsp.add_at(bus, heart() * 0.12 * np.max(np.abs(hit)), n_samples(tt))
            dsp.add_at(bus, heart() * 0.08 * np.max(np.abs(hit)), n_samples(tt + 0.23))
    # slow-mo tail is cut quickly when real time snaps back
    sm_gate = np.ones(nn)
    a = n_samples(c.land)
    sm_gate[a:a + n_samples(0.15)] = np.linspace(1, 0.15, n_samples(0.15))
    sm_gate[a + n_samples(0.15):] = 0.15
    sm_part = processed["slowmo"] * gate[:, None]
    bus -= sm_part * (1 - sm_gate)[:, None]

    # gentle bus EQ: clean lows, slight presence dip to leave room for the voice
    bus = hp(bus, 28, order=2)
    bus = dsp.peq(bus, 2800, -2.0, 0.9)
    # ---------- final hard stop (no tail, applied after every filter) ----------
    stop = gate_closed(c.stop, c.duration + 10, fo=0.008)
    bus *= stop[:, None]
    bus = bus[:total]
    c.stop_gate = stop[:total]
    return bus, {k: v[:total] * stop[:total, None] for k, v in processed.items()}, c
