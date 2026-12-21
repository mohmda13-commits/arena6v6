"""
build.py - score, sound design and mix for «دموع الفضاء» (FORS short).

  python3 tools/audio/build.py            -> assets/audio/mix.wav (48 kHz stereo) + stems

Everything is generated here: the score is written as MIDI and rendered through
FluidSynth with the FluidR3 GM soundfont (MIT), the effects are synthesised with numpy.
The voice-over is used untouched (only resampled 44.1k -> 48k; no tempo/pitch change).
"""
from __future__ import annotations

import json
import os
import subprocess
import sys

import mido
import numpy as np
import soundfile as sf

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import dsp  # noqa: E402
import sfx  # noqa: E402
from dsp import SR, n_samples, tvec, stereo, fade, lp, hp, bp  # noqa: E402

ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
OUT = os.path.join(ROOT, 'assets', 'audio')
WORK = os.path.join(OUT, 'stems')
SF2 = '/usr/share/sounds/sf2/FluidR3_GM.sf2'
END = 24.40
NS = n_samples(END + 0.6)

words = json.load(open(os.path.join(ROOT, 'src', 'words.json'), encoding='utf-8'))
W = lambda i: words[i]['start']  # noqa: E731

NOTE = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}


def N(s):
    if isinstance(s, int):
        return s
    p = NOTE[s[0]]; i = 1
    while i < len(s) and s[i] in '#b':
        p += 1 if s[i] == '#' else -1; i += 1
    return p + 12 * (int(s[i:]) + 1)


# ------------------------------------------------------------------ score model
class Stem:
    def __init__(self, name):
        self.name = name; self.ev = []; self.progs = {}

    def prog(self, ch, program):
        self.progs[ch] = program

    def note(self, ch, t, pitch, dur, vel=80):
        p = N(pitch)
        self.ev.append((t, 1, mido.Message('note_on', channel=ch, note=p, velocity=int(np.clip(vel, 1, 127)))))
        self.ev.append((t + dur, 0, mido.Message('note_off', channel=ch, note=p, velocity=0)))

    def chord(self, ch, t, pitches, dur, vel=70, strum=0.0):
        for k, p in enumerate(pitches):
            self.note(ch, t + k * strum, p, dur, vel)

    def cc(self, ch, t, num, val):
        self.ev.append((t, 0, mido.Message('control_change', channel=ch, control=num, value=int(np.clip(val, 0, 127)))))

    def ramp(self, ch, t0, t1, num, v0, v1, steps=24):
        for k in range(steps + 1):
            u = k / steps
            self.cc(ch, t0 + (t1 - t0) * u, num, v0 + (v1 - v0) * u)

    def render(self, gain=0.6):
        TPB = 960; tempo = 500000  # 120 bpm -> 1 tick = 1/1920 s
        tps = TPB * 2
        mid = mido.MidiFile(ticks_per_beat=TPB); tr = mido.MidiTrack(); mid.tracks.append(tr)
        tr.append(mido.MetaMessage('set_tempo', tempo=tempo, time=0))
        for ch, pg in self.progs.items():
            tr.append(mido.Message('program_change', channel=ch, program=pg, time=0))
            tr.append(mido.Message('control_change', channel=ch, control=91, value=0, time=0))   # dry: we add our own space
            tr.append(mido.Message('control_change', channel=ch, control=93, value=0, time=0))
        last = 0
        for t, pr, msg in sorted(self.ev, key=lambda e: (e[0], e[1])):
            tk = max(0, int(round(t * tps)))
            tr.append(msg.copy(time=tk - last)); last = tk
        tr.append(mido.MetaMessage('end_of_track', time=int(END * tps) + 2 * tps - last))
        mp = os.path.join(WORK, self.name + '.mid'); wp = os.path.join(WORK, self.name + '_dry.wav')
        mid.save(mp)
        subprocess.run(['fluidsynth', '-ni', '-q', '-R', '0', '-C', '0', '-r', str(SR), '-g', str(gain),
                        '-o', 'synth.polyphony=512', '-O', 'float', '-F', wp, SF2, mp], check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        x, sr = sf.read(wp, always_2d=True); assert sr == SR
        y = np.zeros((NS, 2)); m = min(NS, len(x)); y[:m] = x[:m]
        return y


# GM programs
CELESTA, GLOCK, MUSICBOX, VIBES, HARP, PIZZ, STRINGS, PAD_WARM, PAD_HALO, CHOIR = 8, 9, 10, 11, 46, 45, 48, 89, 94, 52
PIANO, VIOLIN, CELLO, TIMP, ORCHHIT, BASS, MUTED_TPT = 0, 40, 42, 47, 55, 32, 59
DR = 9


def grid(t0, t1, n):
    return [t0 + (t1 - t0) * k / n for k in range(n + 1)]


def compose():
    lead = Stem('lead'); bed = Stem('bed'); low = Stem('low'); perc = Stem('perc'); sad = Stem('sad'); hit = Stem('hit')
    for s, chs in [(lead, {0: CELESTA, 1: GLOCK, 2: HARP, 3: MUSICBOX}), (bed, {0: PAD_WARM, 1: PAD_HALO, 2: CHOIR, 3: STRINGS}),
                   (low, {0: PIZZ, 1: BASS, 2: TIMP}), (sad, {0: PIANO, 1: VIOLIN, 2: STRINGS, 3: CELLO}), (hit, {0: ORCHHIT, 1: TIMP, 2: PIZZ, 3: GLOCK})]:
        for c, p in chs.items():
            s.prog(c, p)

    # ---------------- A  0.00–6.32  curious / playful (Dm)   16 beats
    bA = grid(0.0, 6.32, 16); beat = bA[1] - bA[0]
    chordsA = [('D', ['D4', 'F4', 'A4', 'E5']), ('Bb', ['D4', 'F4', 'Bb4', 'C5']), ('G', ['D4', 'G4', 'Bb4', 'F5']), ('A', ['C#4', 'E4', 'A4', 'G4'])]
    arps = {'D': ['D5', 'A5', 'E6', 'F6', 'A5', 'E6', 'D6', 'A5'], 'Bb': ['D5', 'F5', 'C6', 'D6', 'F5', 'C6', 'Bb5', 'F5'],
            'G': ['D5', 'G5', 'D6', 'Bb5', 'G5', 'D6', 'A5', 'G5'], 'A': ['C#5', 'E5', 'A5', 'G5', 'E5', 'A5', 'C#6', 'E6']}
    bassA = {'D': 'D3', 'Bb': 'Bb2', 'G': 'G2', 'A': 'A2'}
    for bar, (root, ch) in enumerate(chordsA):
        t0 = bA[bar * 4]
        bed.chord(0, t0, ch, beat * 4 + 0.05, vel=52)
        for k, p in enumerate(arps[root]):
            lead.note(0, t0 + k * beat / 2, p, beat * 0.5, vel=78 if k % 2 == 0 else 62)
        low.note(0, t0, bassA[root], 0.25, 92); low.note(0, t0 + 2 * beat, bassA[root], 0.25, 82)
        low.note(0, t0 + 3.5 * beat, N(bassA[root]) + 12, 0.18, 70)
        if bar >= 1:
            for b in (1, 3):
                perc.note(DR, t0 + b * beat, 'D#5', 0.05, 70)   # hand clap (GM 39) soft
        for k in range(8):
            perc.note(DR, t0 + k * beat / 2, 'F#5', 0.04, 34 if k % 2 else 46)  # shaker-ish: closed hat 42 -> use 70 maracas
    lead.note(1, bA[0], 'A6', 0.6, 70)                        # hook sparkle on frame 1
    lead.note(1, W(3), 'E7', 0.5, 60)
    # ---------------- B  6.32–11.60  space wonder (F major lift) 12 beats
    bB = grid(6.32, 11.60, 12); beatB = bB[1] - bB[0]
    chordsB = [['F3', 'C4', 'A4', 'E5'], ['E3', 'C4', 'G4', 'D5'], ['D3', 'A3', 'F4', 'C5']]
    for k, ch in enumerate(chordsB):
        t0 = bB[k * 4]
        bed.chord(1, t0, ch, beatB * 4 + 0.3, vel=72)
        bed.chord(2, t0, ch[1:], beatB * 4 + 0.2, vel=48)
        low.note(1, t0, N(ch[0]) - 12, beatB * 4, 70)
        for j in range(8):  # harp rising arpeggio
            lead.note(2, t0 + j * beatB / 2, N(ch[j % 4]) + 12 * (1 + j // 4), beatB * 1.5, 58 + j * 3)
    bed.ramp(1, 6.32, 7.4, 11, 40, 110); bed.ramp(2, 6.32, 7.6, 11, 30, 100)
    for t, p in zip([bB[0], bB[2], bB[3], bB[4], bB[6], bB[8], bB[9], bB[10]], ['A5', 'C6', 'F6', 'E6', 'G5', 'F5', 'A5', 'C6']):
        lead.note(1, t, p, 0.9, 66)
    lead.note(3, W(23), 'C7', 0.4, 70); lead.note(3, W(23) + 0.12, 'E7', 0.4, 66); lead.note(3, W(24), 'G7', 0.6, 70)  # sparkle on التوتر السطحي
    # ---------------- C  11.60–16.89  growing tension: pizzicato ostinato, accelerating + rising
    tC0, tHit = 11.60, W(39) + 0.0  # hit on "الثانية"
    hits = []
    t = tC0; d = 0.36
    while t < tHit - 0.05:
        hits.append(t); d = max(0.13, d * 0.955); t += d
    base = ['D4', 'D4', 'Eb4', 'E4', 'F4', 'F#4', 'G4', 'Ab4', 'A4']
    for k, t in enumerate(hits):
        step = min(len(base) - 1, int(8 * (t - tC0) / (tHit - tC0)))
        p = N(base[step])
        low.note(0, t, p - 12, 0.12, 70 + 40 * (t - tC0) / (tHit - tC0))
        if k % 2 == 0:
            low.note(0, t, p, 0.1, 56 + 40 * (t - tC0) / (tHit - tC0))
    bed.chord(3, tC0, ['D4', 'A4'], tHit - tC0, 40); bed.ramp(3, tC0, tHit, 11, 30, 120)
    # water ball inflating: celesta chromatic run 13.13 -> 14.9
    gl = np.linspace(W(29), W(34) + 0.3, 16)
    for k, t in enumerate(gl):
        lead.note(0, t, N('A5') + k, 0.16, 60 + k * 2)
    # timpani roll crescendo into the hit
    tr = np.arange(tHit - 1.2, tHit - 0.02, 0.06)
    for k, t in enumerate(tr):
        hit.note(1, t, 'D3', 0.08, 40 + 70 * k / len(tr))
    hit.chord(0, tHit, ['D4', 'A4', 'D5'], 0.6, 112)
    hit.note(1, tHit, 'D2', 1.2, 120)
    perc.note(DR, tHit, 'C#3', 1.5, 105)    # crash cymbal (49)
    # ---------------- D  17.60–21.70  melodramatic sad parody (Dm, piano + solo violin)
    tD0, tStop = 17.60, 21.70
    bD = grid(tD0, tD0 + 4 * 1.05, 4)
    chordsD = [['D3', 'A3', 'D4', 'F4'], ['Bb2', 'F3', 'Bb3', 'D4'], ['G2', 'D3', 'G3', 'Bb3'], ['A2', 'E3', 'A3', 'C#4']]
    for k, ch in enumerate(chordsD):
        t0 = bD[k]
        for j in range(6):
            sad.note(0, t0 + j * 0.175, ch[[0, 1, 2, 3, 2, 1][j]], 0.6, 56)
        sad.chord(2, t0, ch[1:], 1.1, 50)
        sad.note(3, t0, ch[0], 1.1, 62)
    mel = [(0.00, 'A5', 0.95), (1.05, 'Bb5', 0.5), (1.55, 'A5', 0.45), (2.10, 'G5', 0.55), (2.65, 'F5', 0.45), (3.15, 'E5', 0.9)]
    for o, p, dlen in mel:
        sad.note(1, tD0 + o, p, dlen, 84)
    sad.ramp(1, tD0, tD0 + 4.1, 1, 30, 90, 30)    # vibrato depth (mod wheel)
    sad.ramp(1, tD0, tD0 + 0.6, 11, 60, 110)
    # ---------------- tail: punchline sting + CTA ding
    tS = 23.05
    hit.note(2, tS, 'F4', 0.2, 100); hit.note(2, tS + 0.17, 'C5', 0.25, 104)
    hit.note(3, tS + 0.17, 'C7', 0.8, 80); hit.note(3, tS + 0.55, 'F7', 1.0, 76)
    return dict(lead=lead, bed=bed, low=low, perc=perc, sad=sad, hit=hit), tStop


# ------------------------------------------------------------------ sound design
def place(bus, x, t, g=1.0):
    dsp.add_at(bus, stereo(x), n_samples(max(0.0, t)), g)


def norm(x):
    return x / (np.max(np.abs(x)) + 1e-9)


def gloop(rng, f0=180, dur=0.35):
    """Big water ball wobble: low bubble cluster with formant-ish glide."""
    n = n_samples(dur); t = tvec(n)
    f = f0 * (1 + 0.6 * np.exp(-t / 0.05)) * (1 + 0.08 * np.sin(2 * np.pi * 14 * t))
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / (dur * 0.35)) * (1 - np.exp(-t / 0.003))
    for k in range(5):
        b = sfx.bubble(rng, f0 * rng.uniform(2.5, 5.0), dur=rng.uniform(0.03, 0.06), rise=1.5)
        dsp.add_at(y, b * rng.uniform(0.2, 0.45), n_samples(rng.uniform(0.0, dur * 0.6)))
    return sfx._verb(stereo(lp(y, 2400)), 'tiny', 0.25)[:n_samples(dur + 0.2)]


def drip(rng):
    y = sfx.bubble(rng, 900, dur=0.07, rise=1.9)
    dsp.add_at(y, sfx.bubble(rng, 1500, dur=0.04, rise=1.4), 0, 0.4)
    return sfx._verb(stereo(y), 'plate', 0.25)


def whoosh(rng, kind='zoom'):
    if kind == 'big':
        pre = 0.42; D = pre + 0.7
        w = sfx.whoosh(rng, D, pre, 250, 2600, 700, bw=1.0, sharp=2.0)
        th = stereo(sfx.low_thump(rng, 60, 34, 0.3, 1.2, 0.2))
        y = norm(w) * 0.8; dsp.add_at(y, th * 0.8, n_samples(pre))
        return fade(sfx._verb(y, 'hall', 0.25)[:n_samples(D + 0.8)], 0.01, 0.3), pre
    if kind == 'whip':
        pre = 0.16; D = pre + 0.24
        w = sfx.whoosh(rng, D, pre, 900, 5200, 1800, bw=0.8, sharp=2.6)
        return fade(norm(w), 0.005, 0.06), pre
    if kind == 'soft':
        pre = 0.3; D = pre + 0.35
        w = sfx.whoosh(rng, D, pre, 400, 1800, 900, bw=1.0, sharp=2.0)
        return fade(norm(w) * 0.7, 0.01, 0.12), pre
    pre = 0.24; D = pre + 0.3          # zoom: rising zip
    w = sfx.whoosh(rng, D, pre, 600, 4200, 2400, bw=0.75, sharp=2.4)
    return fade(norm(w), 0.005, 0.08), pre


def water_swish(rng):
    pre = 0.15; D = 0.7
    w = norm(sfx.whoosh(rng, D, pre, 500, 2200, 800, bw=1.2, sharp=1.6)) * 0.5
    for k in range(9):
        b = sfx.bubble(rng, rng.uniform(500, 1400), dur=rng.uniform(0.03, 0.07), rise=1.6)
        dsp.add_at(w, stereo(b) * rng.uniform(0.15, 0.4), n_samples(pre + rng.uniform(-0.05, 0.3)))
    return fade(sfx._verb(w, 'plate', 0.3)[:n_samples(D + 0.3)], 0.005, 0.2), pre


def inflate(rng, dur):
    """Water ball swelling: rising gurgle + stretched resonant tone."""
    n = n_samples(dur); t = tvec(n)
    f = 140 * (2.4 ** (t / dur))
    tone = np.sin(2 * np.pi * np.cumsum(f * (1 + 0.04 * np.sin(2 * np.pi * 9 * t))) / SR) * (0.3 + 0.7 * t / dur)
    y = lp(tone, 1800) * 0.5
    k = 0.0
    while k < dur:
        b = sfx.bubble(rng, 300 + 900 * (k / dur) + rng.uniform(-60, 60), dur=rng.uniform(0.025, 0.06), rise=1.5)
        dsp.add_at(y, b * rng.uniform(0.25, 0.6), n_samples(k)); k += rng.uniform(0.035, 0.09)
    y *= np.minimum(1, t / 0.1) * np.where(t > dur - 0.08, (dur - t) / 0.08, 1)
    return sfx._verb(stereo(y), 'tiny', 0.2)


def boing(rng):
    D = 0.7; n = n_samples(D); t = tvec(n)
    f = 150 + 120 * (1 - np.exp(-t / 0.05)) + 55 * np.exp(-t / 0.25) * np.sin(2 * np.pi * 11 * t)
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.25) * (1 - np.exp(-t / 0.002))
    y += 0.35 * np.sin(2 * np.pi * np.cumsum(f * 2.01) / SR) * np.exp(-t / 0.15)
    return sfx._verb(stereo(y), 'plate', 0.2)


def sparkle(rng):
    y = np.zeros(n_samples(1.0))
    for k, f in enumerate([2093, 2637, 3136, 4186]):
        m = n_samples(0.6); tt = tvec(m)
        s = np.sin(2 * np.pi * f * tt) * np.exp(-tt / 0.18) * (1 - np.exp(-tt / 0.002))
        dsp.add_at(y, s, n_samples(k * 0.045))
    return sfx._verb(stereo(y), 'plate', 0.35)


def squeak(rng, dur=0.42):
    """Rubber wiper blade on wet glass: stick-slip pulse train through glass/blade resonances."""
    n = n_samples(dur); t = tvec(n)
    v = np.sin(np.pi * t / dur) ** 0.7                         # blade speed over the sweep
    rate = 520 + 520 * v + 60 * np.sin(2 * np.pi * 7 * t) + 25 * rng.standard_normal(n).cumsum() / np.sqrt(n)
    ph = np.cumsum(rate) / SR
    pulse = (np.mod(ph, 1.0) < 0.12).astype(float) - 0.12
    jitter = 1 + 0.25 * dsp.smooth_random(rng, n, 40)
    y = pulse * jitter
    y = 0.7 * bp(y, 1500, 2600, order=2) + 0.5 * bp(y, 3200, 4200, order=2) + 0.25 * bp(y, 700, 1100, order=2)
    y *= v * (0.6 + 0.4 * (dsp.smooth_random(rng, n, 25) > -0.3))
    y = norm(y)
    th = sfx.low_thump(rng, 220, 120, 0.03, 0.12, 0.6) * 0.35  # blade reversal knock
    dsp.add_at(y, th, n - n_samples(0.03))
    return sfx._verb(stereo(y), 'tiny', 0.2)


def motor(rng, dur):
    n = n_samples(dur); t = tvec(n)
    f = 92 * (1 + 0.02 * np.sin(2 * np.pi * 2.0 * t))
    ph = 2 * np.pi * np.cumsum(f) / SR
    y = sum(np.sin(ph * k) / k ** 1.2 for k in range(1, 9)) * (0.7 + 0.3 * np.sin(2 * np.pi * 2.0 * t))
    y = bp(y, 80, 1400) * np.minimum(1, t / 0.15) * np.minimum(1, (dur - t) / 0.3)
    return stereo(norm(y))


def iss_ambience(rng, dur):
    """Station interior: fan/air-handler roar, 120 Hz hum, faint high fan whine."""
    n = n_samples(dur); t = tvec(n)
    air = dsp.shaped_noise(rng, n, 380 * np.ones(n), 2.2, np.ones(n), tilt_db_oct=-3.0)
    hum = 0.35 * np.sin(2 * np.pi * 120 * t) + 0.12 * np.sin(2 * np.pi * 240 * t)
    whine = 0.04 * np.sin(2 * np.pi * 3170 * t + 0.4 * np.sin(2 * np.pi * 0.3 * t))
    y = norm(air) * 0.8 + hum * 0.25 + whine
    l = y; r = np.roll(y, 311)
    st = np.stack([l, r], axis=1)
    return fade(st, 0.4, 0.4)


def beep(rng, f=1760):
    m = n_samples(0.18); tt = tvec(m)
    s = np.sin(2 * np.pi * f * tt) * np.clip(tt / 0.004, 0, 1) * np.clip((0.12 - tt) / 0.01, 0, 1)
    return sfx._verb(stereo(s), 'tiny', 0.3)


def pop_ui(rng):
    y = sfx.bubble(rng, 520, dur=0.05, rise=2.2)
    dsp.add_at(y, sfx.bubble(rng, 980, dur=0.03, rise=1.6), 0, 0.5)
    return stereo(norm(y))


def design(rng):
    bus = np.zeros((NS, 2)); amb = np.zeros((NS, 2))
    cuts = {1.95: 'zoom', 3.27: 'whip', 4.10: 'zoom', 6.32: 'big', 7.22: 'zoom', 9.97: 'whip', 11.60: 'zoom',
            13.07: 'soft', 15.15: 'whip', 17.60: 'soft', 19.28: 'soft', 20.70: 'zoom', 21.84: 'whip'}
    for tc, kind in cuts.items():
        y, pre = whoosh(rng, kind); place(bus, y, tc - pre, 0.55 if kind != 'big' else 0.8)
    y, pre = water_swish(rng); place(bus, y, 8.27 - pre, 0.7)
    place(bus, gloop(rng, 170), 0.05, 0.9)
    place(bus, gloop(rng, 210, 0.3), 1.30, 0.7)
    place(bus, sfx.bubble(rng, 700, dur=0.08, rise=1.8), 2.62, 0.8)
    place(bus, drip(rng), W(13) + 0.25, 0.9)
    place(bus, sparkle(rng), W(23) - 0.05, 0.35)
    place(bus, gloop(rng, 150, 0.4), W(28) - 0.02, 0.8)
    dur_inf = W(34) + 0.32 - W(29)
    place(bus, inflate(rng, dur_inf), W(29) - 0.05, 0.75)
    place(bus, boing(rng), W(39) + 0.02, 0.75)
    place(bus, gloop(rng, 190, 0.35), 20.75, 0.5)
    # punchline wipers: motor + squeaks on every sweep (matches s15 wiper cycle in timeline)
    sweeps = [22.36, 22.86, 23.36, 23.86]
    place(bus, motor(rng, END + 0.3 - 22.25), 22.25, 0.18)
    for k, ts in enumerate(sweeps):
        place(bus, squeak(rng, 0.44), ts, 0.9 if k < 2 else 0.6)
    place(bus, pop_ui(rng), 23.05, 0.7)
    # station ambience under the ISS shots
    for a, b in [(6.32, 17.60), (19.28, 21.84)]:
        place(amb, iss_ambience(rng, b - a + 0.2), a, 1.0)
    for tb in [7.6, 9.1, 14.2]:
        place(amb, beep(rng, 1760 if tb != 9.1 else 2093), tb, 0.25)
    return bus, amb


def tape_stop(x, t0, t1):
    """Music slows to a halt between t0 and t1 (comedic record stop), silence after."""
    i0, i1 = n_samples(t0), n_samples(t1)
    seg_len = i1 - i0
    rate = np.ones(seg_len)
    u = np.linspace(0, 1, seg_len)
    rate = (1 - u) ** 1.6
    src = x[i0:i0 + seg_len * 2]
    y = dsp.varispeed(src, rate)
    out = x.copy(); out[i0:i1] = y[:seg_len] * (1 - u[:, None] ** 4); out[i1:] = 0
    return out


def main():
    os.makedirs(WORK, exist_ok=True)
    rng = np.random.default_rng(1406)
    stems, tStop = compose()
    gains = dict(lead=0.55, bed=0.5, low=0.6, perc=0.5, sad=0.6, hit=0.6)
    music = np.zeros((NS, 2)); parts = {}
    for k, s in stems.items():
        parts[k] = s.render(gains[k])
    hall = sfx.ir('hall'); plate = sfx.ir('plate')
    music += dsp.reverb(parts['lead'], plate, wet=0.35, dry=1.0)[:NS] * 0.9
    music += dsp.reverb(parts['bed'], hall, wet=0.5, dry=0.8)[:NS] * 0.8
    music += dsp.reverb(parts['low'], plate, wet=0.15, dry=1.0)[:NS] * 0.9
    music += dsp.reverb(parts['perc'], plate, wet=0.12, dry=1.0)[:NS] * 0.45
    music += dsp.reverb(parts['sad'], hall, wet=0.45, dry=1.0)[:NS] * 0.95
    hitbus = dsp.reverb(parts['hit'], hall, wet=0.35, dry=1.0)[:NS]
    music = tape_stop(music, tStop - 0.32, tStop)
    music = hp(music, 35)
    sfxbus, amb = design(rng)

    # voice-over: untouched content, resampled to 48 kHz
    vo_path = os.path.join(ROOT, 'assets', 'audio', 'vo.mp3')
    tmp = os.path.join(WORK, 'vo48.wav')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', vo_path, '-ar', str(SR), '-ac', '1', '-c:a', 'pcm_f32le', tmp], check=True)
    vo, _ = sf.read(tmp); vo = stereo(vo)
    V = np.zeros((NS, 2)); V[:min(NS, len(vo))] = vo[:NS]

    # loudness staging relative to the VO
    def lufs(x):
        return dsp.integrated_loudness(x)
    Lvo = lufs(V)
    def at(x, target_rel):
        L = lufs(x); return x * 10 ** ((Lvo + target_rel - L) / 20)
    music = at(music, -8.5)
    hitbus = at(hitbus, -10.0)
    sfxbus = at(sfxbus, -9.0)
    amb = at(amb, -24.0)
    # duck music under speech (sidechain from VO envelope)
    env = dsp.env_follow(V.mean(axis=1), attack=0.02, release=0.25)
    envn = np.clip(env / (np.percentile(env, 95) + 1e-9), 0, 1)
    duck = 10 ** (-5.5 * envn / 20)
    music *= duck[:, None]
    mix = V + music + hitbus + sfxbus + amb
    mix = hp(mix, 25)
    # master: gentle glue compression then normalise to -14 LUFS, true-peak ceiling -1.2 dBTP
    mix, _ = dsp.compressor(mix, thresh_db=-16, ratio=1.8, attack=0.01, release=0.15)
    L = lufs(mix); mix *= 10 ** ((-14.0 - L) / 20)
    mix, _ = dsp.lookahead_limiter(mix, ceiling_db=-1.2)
    L2 = lufs(mix); mix *= 10 ** ((-14.0 - L2) / 20)
    mix, _ = dsp.lookahead_limiter(mix, ceiling_db=-1.2)
    mix = fade(mix[:n_samples(END)], 0.0, 0.25)
    sf.write(os.path.join(OUT, 'mix.wav'), mix.astype(np.float32), SR, subtype='FLOAT')
    for name, x in [('music', music + hitbus), ('sfx', sfxbus + amb), ('vo', V)]:
        sf.write(os.path.join(WORK, name + '.wav'), x[:n_samples(END)].astype(np.float32), SR, subtype='FLOAT')
    tp = 20 * np.log10(np.max(dsp.true_peak_per_sample(mix)) + 1e-12)
    print(f'mix: {lufs(mix):.2f} LUFS integrated, true peak {tp:.2f} dBTP, {len(mix) / SR:.2f}s')


if __name__ == '__main__':
    main()
