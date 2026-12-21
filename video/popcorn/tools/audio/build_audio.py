#!/usr/bin/env python3
"""
build_audio.py - one-command, deterministic rebuild of the whole soundtrack for
"ليش الفشار ينفجر؟" (FORS):

    python3 tools/audio/build_audio.py            # build + verify
    python3 tools/audio/build_audio.py --no-verify

Reads   src/timeline.json  (shots + audioCues)  and  assets/audio/words.json
        assets/audio/vo_48k.wav (never time-stretched / re-pitched)
Writes  assets/audio/music.wav  sfx.wav  mix.wav   (48 kHz, stereo, 24-bit)
        assets/audio/stems/*   (VO processed, raw music, music sub-stems, duck env, MIDI)
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, HERE)

import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402

import dsp  # noqa: E402
import music  # noqa: E402
import sfx  # noqa: E402
from dsp import SR, db, n_samples  # noqa: E402

AUDIO = os.path.join(ROOT, "assets", "audio")
STEMS = os.path.join(AUDIO, "stems")
MIDI_DIR = os.path.join(STEMS, "midi")
TIMELINE = os.path.join(ROOT, "src", "timeline.json")
WORDS = os.path.join(AUDIO, "words.json")
VO = os.path.join(AUDIO, "vo_48k.wav")

SEED = 20261221

# ---------------------------------------------------------------------------
# mix design
# ---------------------------------------------------------------------------
MIX_LUFS = -14.0          # integrated loudness target of mix.wav
CEILING_DBTP = -1.3       # limiter ceiling (true peak, 4x oversampled) -> <= -1.0 dBTP after 24-bit
MUSIC_UNDER_VO_DB = 10.0  # VO louder than the (ducked) music while speaking
DUCK_DB = 7.5             # broadband music duck under VO
DUCK_MID_EXTRA_DB = 3.0   # extra duck of the 700 Hz - 4 kHz band of the music (speech presence)
DUCK_ATTACK = 0.040
DUCK_RELEASE = 0.250

# SFX loudness: target max momentary loudness relative to the VO integrated
# loudness (LU), and how much each type is ducked under the voice (dB).
SFX_TARGETS = {
    "sizzle_bed": (-9.0, 3.0),
    "tremble_rattle": (-9.0, 3.0),
    "tremble_rattle_hard": (-8.0, 1.5),
    "pop_glimpse": (-7.0, 0.0),
    "rewind": (-9.0, 0.0),
    "freeze_hit": (-11.0, 0.0),
    "dive_whoosh": (-9.0, 1.5),
    "micro_ambience": (-16.0, 3.0),
    "droplet_sparkles": (-12.0, 2.0),
    "whoosh_cut": (-9.0, 0.0),
    "flame_roar": (-9.0, 2.0),
    "steam_hiss": (-9.0, 3.0),
    "pressure_rumble": (-8.0, 3.0),
    "gauge_creak": (-14.0, 1.5),
    "stab_whoosh": (-7.0, 0.0),
    "crack_ticks": (-13.0, 0.0),
    "suck_out": (-18.0, 0.0),
    "boom_pop": (1.0, 0.0),
    "slowmo_debris": (-14.0, 3.0),
    "speed_ramp_whoosh": (-10.0, 0.0),
    "bounce_tap": (-11.0, 0.0),
    "many_pops": (-5.0, 3.0),
    "popcorn_pour": (-7.0, 3.0),
    "cinema_ambience": (-16.0, 3.0),
    "crash_zoom_whoosh": (-9.0, 0.0),
    "pos_beep": (-8.0, 0.0),
}


def log(*a):
    print(*a, flush=True)


def write24(path, x):
    x = np.asarray(x, dtype=np.float64)
    if np.max(np.abs(x)) >= 1.0:
        raise RuntimeError(f"{path}: would clip ({np.max(np.abs(x)):.3f})")
    sf.write(path, x, SR, subtype="PCM_24")


# ---------------------------------------------------------------------------
# voice
# ---------------------------------------------------------------------------
def process_vo(vo):
    """Gentle zero-phase 70 Hz high-pass + light soft-knee compression (gain only,
    so no sample is moved in time)."""
    y = dsp.hp(vo, 70.0, order=2, zero_phase=True)
    pk = dsp.to_db(np.max(np.abs(y)))
    y, gr = dsp.compressor(y, thresh_db=pk - 9.0, ratio=2.0, attack=0.006, release=0.12, knee_db=6.0)
    return y, float(-np.min(gr))


def duck_envelope(words, n, depth_db, attack=DUCK_ATTACK, release=DUCK_RELEASE, pre=0.03, bridge=0.2):
    """Gain curve (linear) that sits at -depth_db while words are spoken."""
    iv = sorted((float(w.get("s", w["start"])) - pre, float(w.get("e", w["end"]))) for w in words)
    merged = []
    for a, b in iv:
        if merged and a - merged[-1][1] < bridge:
            merged[-1][1] = max(merged[-1][1], b)
        else:
            merged.append([a, b])
    rate = 1000
    m = int(n / SR * rate) + 2
    tgt = np.zeros(m)
    for a, b in merged:
        tgt[max(0, int(a * rate)):max(0, int(b * rate))] = 1.0
    ca = np.exp(-1.0 / (attack * rate))
    cr = np.exp(-1.0 / (release * rate))
    e = np.zeros(m)
    v = 0.0
    for i in range(m):
        c = ca if tgt[i] > v else cr
        v = c * v + (1 - c) * tgt[i]
        e[i] = v
    act = np.interp(np.arange(n) / SR, np.arange(m) / rate, e)
    return act, merged  # activity 0..1


def act_to_gain(act, depth_db):
    return db(-depth_db * act)


# ---------------------------------------------------------------------------
# SFX bus
# ---------------------------------------------------------------------------
def build_sfx(timeline, n, act, vo_lufs):
    ac = timeline["audioCues"]
    events = sorted(ac["events"], key=lambda e: e["t"])
    rew = [e for e in events if e["type"] == "rewind"]
    t_rew = float(rew[0]["t"]) if rew else None
    t_suck = float(ac.get("suckOutFrom", 1e9))
    pad = n_samples(8.0)
    busA = np.zeros((n + pad, 2))  # before the rewind
    busB = np.zeros((n + pad, 2))  # rewind .. suck-out
    busC = np.zeros((n + pad, 2))  # suck-out onwards
    report = []
    act_p = dsp.pad_to(act, n + pad)

    def render_event(i, e, ctx=None):
        typ = e["type"]
        fn = sfx.REGISTRY[typ]
        rng = np.random.default_rng(SEED + 101 * i)
        kw = {}
        if "dur" in e:
            kw["dur"] = float(e["dur"])
        x, pre = fn(rng, intensity=e.get("intensity"), gain=1.0, ctx=ctx, **kw)
        tgt, duck = SFX_TARGETS.get(typ, (-14.0, 0.0))
        mm = dsp.max_momentary(x)
        g = db(vo_lufs + tgt - mm) * float(e.get("gain", 1.0))
        x = x * g
        start = n_samples(float(e["t"]) - pre)
        if duck > 0:
            a0 = max(0, start)
            seg = act_p[a0:a0 + len(x) - max(0, -start)]
            gseg = db(-duck * seg)
            off = max(0, -start)
            x = x.copy()
            x[off:off + len(gseg)] *= gseg[:, None]
        report.append((float(e["t"]), typ, mm, 20 * np.log10(g + 1e-12), pre))
        return x, start

    for i, e in enumerate(events):
        t = float(e["t"])
        if e["type"] == "rewind":
            continue
        x, s = render_event(i, e)
        bus = busA if (t_rew is not None and t < t_rew) else (busB if t < t_suck else busC)
        dsp.add_at(bus, x, s)

    def cut(bus, t0, fo):
        a = n_samples(t0)
        k = n_samples(fo)
        bus[a:a + k] *= np.linspace(1, 0, k)[:, None]
        bus[a + k:] = 0

    if t_rew is not None:
        cut(busA, t_rew, 0.008)
        i = [k for k, e in enumerate(events) if e["type"] == "rewind"][0]
        src = busA[max(0, n_samples(t_rew - 2.0)):n_samples(t_rew)].copy()
        x, s = render_event(i, rew[0], ctx={"src": src})
        dsp.add_at(busB, x, s)
    cut(busB, t_suck, 0.02)
    bus = (busA + busB + busC)[:n]
    return bus, report


# ---------------------------------------------------------------------------
# master
# ---------------------------------------------------------------------------
def master(mix):
    g_db = MIX_LUFS - dsp.integrated_loudness(mix)
    for it in range(6):
        y, gr = dsp.lookahead_limiter(mix * db(g_db), ceiling_db=CEILING_DBTP, lookahead=0.005, release=0.10)
        L = dsp.integrated_loudness(y)
        err = MIX_LUFS - L
        if abs(err) < 0.03:
            break
        g_db += err
    return y, g_db, gr


def ffmpeg_loudness(path):
    r = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", path, "-af", "ebur128=peak=true", "-f", "null", "-"],
                       capture_output=True, text=True)
    txt = r.stderr
    out = {}
    for line in txt.splitlines()[-14:]:
        line = line.strip()
        if line.startswith("I:"):
            out["I"] = float(line.split()[1])
        elif line.startswith("LRA:"):
            out["LRA"] = float(line.split()[1])
        elif line.startswith("Peak:"):
            out["TP"] = float(line.split()[1])
    return out


# ---------------------------------------------------------------------------
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-verify", action="store_true")
    args = ap.parse_args()
    t_start = time.time()
    os.makedirs(STEMS, exist_ok=True)
    os.makedirs(MIDI_DIR, exist_ok=True)
    timeline = json.load(open(TIMELINE, encoding="utf-8"))
    words = json.load(open(WORDS, encoding="utf-8"))
    dur = float(timeline["duration"])
    n = n_samples(dur)
    log(f"[build] duration {dur:.2f}s = {n} samples @ {SR} Hz")

    # ---- voice ----
    vo, sr = sf.read(VO, always_2d=False)
    assert sr == SR, "VO must be 48 kHz"
    if vo.ndim == 2:
        vo = vo.mean(axis=1)
    vo = dsp.pad_to(vo, n)
    vo_p, vo_gr = process_vo(vo)
    vo_st = np.stack([vo_p, vo_p], axis=1) * np.sqrt(0.5)
    vo_lufs = dsp.integrated_loudness(vo_st)
    log(f"[vo] HPF70 (zero-phase) + 2:1 comp (max GR {vo_gr:.1f} dB); VO stem {vo_lufs:.1f} LUFS")

    act, speech = duck_envelope(words, n, DUCK_DB)
    np.save(os.path.join(STEMS, "vo_activity.npy"), act.astype(np.float32))

    # ---- music ----
    log("[music] composing + rendering with FluidSynth ...")
    music_raw, music_stems, cues = music.build(timeline, words, MIDI_DIR, seed=SEED, log=log)
    music_raw = dsp.pad_to(music_raw, n)
    # spectral duck: whole band -DUCK_DB, presence band a little more
    mid = dsp.bp(music_raw, 700, 4000, order=2, zero_phase=True)
    rest = music_raw - mid
    music_d = (rest + mid * act_to_gain(act, DUCK_MID_EXTRA_DB)[:, None]) * act_to_gain(act, DUCK_DB)[:, None]
    music_d *= dsp.pad_to(cues.stop_gate, n)[:, None]  # hard music cut survives the (zero-phase) duck filter
    # calibrate music level against the voice during speech
    tv, lv = dsp.momentary_loudness(vo_st)
    tm, lm = dsp.momentary_loudness(music_d)
    sel = lv > vo_lufs - 8
    pv = np.mean(10 ** (lv[sel] / 10))
    pm = np.mean(10 ** (lm[sel] / 10))
    gap_now = 10 * np.log10(pv / pm)
    g_music = db(gap_now - MUSIC_UNDER_VO_DB)
    music_d *= g_music
    music_raw *= g_music
    log(f"[music] gain {20*np.log10(g_music):+.1f} dB so VO is {MUSIC_UNDER_VO_DB:.0f} dB over music while speaking")

    # ---- sfx ----
    log("[sfx] synthesising events ...")
    sfx_bus, rep = build_sfx(timeline, n, act, vo_lufs)
    for t, typ, mm, g, pre in rep:
        log(f"  {t:6.2f}s  {typ:20s} raw {mm:6.1f} LUFS(M max) gain {g:+6.1f} dB  pre-roll {pre:.2f}s")

    # ---- bus processing: sub clean-up + peak control relative to the voice ----
    # (SFX/music transients are tamed on their own buses so the master limiter
    #  never has to pull the voice down for a pop or a boom)
    vo_pk = dsp.to_db(np.max(dsp.true_peak_per_sample(vo_st)))
    sfx_bus = dsp.hp(sfx_bus, 28, order=2)
    music_d = dsp.hp(music_d, 28, order=2) * dsp.pad_to(cues.stop_gate, n)[:, None]
    sfx_bus, g_s = dsp.lookahead_limiter(sfx_bus, ceiling_db=vo_pk - 1.0, lookahead=0.004, release=0.08)
    music_d, g_m = dsp.lookahead_limiter(music_d, ceiling_db=vo_pk - 2.0, lookahead=0.004, release=0.12)
    log(f"[bus] VO true peak {vo_pk:.1f} dBTP; SFX bus limiter max GR {-dsp.to_db(g_s.min()):.1f} dB, "
        f"music bus limiter max GR {-dsp.to_db(g_m.min()):.1f} dB")

    # ---- mix + master ----
    mix = vo_st + music_d + sfx_bus
    y, g_master, gr = master(mix)
    gm = db(g_master)
    log(f"[master] pre-gain {g_master:+.2f} dB, limiter max GR {-20*np.log10(gr.min()):.2f} dB, "
        f"GR>1dB for {np.mean(gr < db(-1)) * 100:.1f}% of samples")
    y = dsp.pad_to(y, n)

    # ---- write ----
    write24(os.path.join(AUDIO, "mix.wav"), y)
    # stems share one trim so that  vo_processed + music + sfx  == mix before the limiter
    # (minus `stem_trim_db`); the trim only exists to keep the 24-bit stems from clipping.
    peak = max(np.max(np.abs(v * gm)) for v in (music_d, sfx_bus, vo_st))
    stem_trim_db = min(0.0, 20 * np.log10(0.89 / peak))
    gs = gm * db(stem_trim_db)
    write24(os.path.join(AUDIO, "music.wav"), music_d * gs)
    write24(os.path.join(AUDIO, "sfx.wav"), sfx_bus * gs)
    write24(os.path.join(STEMS, "vo_processed.wav"), vo_st * gs)
    log(f"[write] stems written at master gain {stem_trim_db:+.2f} dB (common trim)")
    write24(os.path.join(STEMS, "music_unducked.wav"), dsp.normalize_peak(music_raw, 0.89))
    for k, v in music_stems.items():
        v = dsp.pad_to(v, n)
        if np.max(np.abs(v)) > 0:
            write24(os.path.join(STEMS, f"music_{k}.wav"), dsp.normalize_peak(v, 0.89))
    json.dump({"speech_intervals": speech, "master_gain_db": g_master, "vo_lufs_prelimit": vo_lufs,
               "music_gain_db": float(20 * np.log10(g_music)), "stem_trim_db": float(stem_trim_db),
               "sfx_events": [dict(t=t, type=typ, gain_db=float(g), pre_roll=pre) for t, typ, mm, g, pre in rep]},
              open(os.path.join(STEMS, "build_report.json"), "w"), indent=1)
    log(f"[build] done in {time.time() - t_start:.1f}s")

    if not args.no_verify:
        import verify
        verify.run(timeline, words)


if __name__ == "__main__":
    main()
