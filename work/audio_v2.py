#!/usr/bin/env python3
"""Audio for the browser-rendered Amuze walkthrough (57s).
Reuses the synth engine from build_4k.py, retimed to the new scene timeline."""
import sys, os, math, wave
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_4k as B

SR = B.SR
BEAT = B.BEAT
CHORDS = B.CHORDS
DUR = 57.0
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSET = os.path.join(REPO, "source", "assets", "flutter_assets", "assets")
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web", "Amuze_audio.wav")

# scene times — must match work/web/seek.js
T = dict(
    device=5.4, home_scroll=7.6,
    tap_explore=13.0, ex_scroll=14.2,
    tap_card=20.0, det_scroll=21.2, tap_cta=26.0,
    back=27.0, tap_account=28.0, banner=31.0,
    tap_report=34.5, back2=41.5, tap_library=43.0,
    outro_cam=51.8, outro=53.4, end=57.0,
)

def put(mix, sig, at, g=1.0, pan=0.0):
    total = len(mix)
    i0 = int(at * SR)
    if i0 >= total or i0 < 0:
        return
    s = sig[: total - i0] * g
    if s.ndim == 1:
        s = np.stack([s, s], 1)
    mix[i0:i0 + len(s), 0] += s[:, 0] * (1 - max(0.0, float(pan)))
    mix[i0:i0 + len(s), 1] += s[:, 1] * (1 + min(0.0, float(pan)))

def build_bgm():
    mix = np.zeros((int(DUR * SR), 2), np.float32)
    T0 = 6.0
    put(mix, B.pad_chord(CHORDS[0][1], 6.4, 0.20), 0.0)
    put(mix, B.chime_note(B.m2f(81), 2.2, 0.10), 1.2, 1.0, 0.3)
    # pads: 2 bars each
    tt, ci = T0, 0
    while tt < 51.6:
        dur = 4 * BEAT * 2
        g = 0.22 if tt >= 13.0 else 0.17
        put(mix, B.pad_chord(CHORDS[ci % 4][1], dur + 0.4, g), tt)
        tt += dur; ci += 1
    put(mix, B.pad_chord(CHORDS[0][1], 6.5, 0.24), 51.4)   # outro pad
    # kick 6 -> 51.3
    b = T0
    while b < 51.3:
        put(mix, B.kick(0.9 if abs((b - T0) % (4 * BEAT)) < 1e-6 else 0.75), b)
        b += BEAT
    # hats + snaps from first tab switch (13.0)
    b = T0 + int((13.0 - T0) / (BEAT / 2)) * (BEAT / 2)
    while b < 51.3:
        off = abs(((b - T0) / (BEAT / 2)) % 2 - 1) < 0.01
        put(mix, B.hat(off, 0.15 if not off else 0.20), b, pan=0.25 if off else -0.2)
        b += BEAT / 2
    b = T0 + int((13.0 - T0) / BEAT) * BEAT
    k = int(round((b - T0) / BEAT))
    while b < 51.3:
        if k % 4 in (1, 3):
            put(mix, B.snap(), b, pan=0.15)
        b += BEAT; k += 1
    # bass from 8
    b = T0 + int((8.0 - T0) / BEAT) * BEAT
    k = int(round((b - T0) / BEAT))
    while b < 51.3:
        root = CHORDS[(k // 8) % 4][0] - 12
        pat = k % 8
        if pat in (0, 3, 6):
            put(mix, B.bass_note(B.m2f(root), BEAT * (1.4 if pat == 0 else 0.8), 0.5), b)
        b += BEAT; k += 1
    # melody from 14.2 (explore)
    scale = [69, 72, 74, 76, 79, 81]
    motif = [0, 2, 4, 3, 2, 0, 1, 2]
    b = T0 + int((14.2 - T0) / (BEAT / 2)) * (BEAT / 2)
    k = 0
    while b < 51.0:
        if k % 8 != 5:
            idx = motif[k % len(motif)] + (2 if (k // 8) % 2 else 0)
            put(mix, B.pluck(scale[idx % len(scale)], 0.55, 0.26), b, pan=0.3 * math.sin(k))
            if k % 4 == 0:
                put(mix, B.pluck(scale[idx % len(scale)] - 12, 0.5, 0.14), b, pan=-0.2)
        b += BEAT / 2; k += 1
    # arp sparkle 28 -> 41 (account + report)
    b, k = 28.0, 0
    while b < 41.0:
        ch = CHORDS[(k // 4) % 4][1]
        put(mix, B.pluck(ch[k % len(ch)] + 12, 0.3, 0.13), b, pan=0.4 * (1 if k % 2 else -1))
        b += BEAT / 4; k += 1
    # riser into report open (33.4 - 34.5)
    d = 1.1
    x = B.noise(d)
    x = B.sweep_filter(x, 300, 2500, 6500)
    env = np.linspace(0, 1, len(x)) ** 2
    put(mix, np.stack([x, x], 1) * (env * 0.22)[:, None], 33.4)
    # outro bells
    put(mix, B.chime_note(B.m2f(81), 1.6, 0.20), 53.9, 1.0, -0.3)
    put(mix, B.chime_note(B.m2f(84), 1.8, 0.16), 54.5, 1.0, 0.3)
    # master
    mix = np.tanh(mix * 1.15) * 0.9
    fi = int(1.0 * SR); mix[:fi] *= np.linspace(0, 1, fi)[:, None]
    fo = int(2.6 * SR); mix[-fo:] *= np.linspace(1, 0, fo, endpoint=False)[:, None] ** 1.3
    return mix

def build_sfx():
    mix = np.zeros((int(DUR * SR), 2), np.float32)
    app_tap = B.decode(f"{ASSET}/sounds/default.mp3")
    bell = B.decode(f"{ASSET}/sounds/bell.wav")
    jingle = B.decode(f"{ASSET}/sounds/amuze.mp3")
    env = np.abs(app_tap).max(1)
    peak = int(np.argmax(env))
    percussive = peak < int(0.12 * SR) and env[peak] > 3 * (env.mean() + 1e-9)

    def tap(at, kind=0):
        put(mix, B.click(kind), at, 0.9)
        if percussive:
            put(mix, app_tap[: int(0.25 * SR)], at, 0.55)

    put(mix, B.whoosh(0.7, 300, 2600, 1.1), 0.15)
    put(mix, jingle, 0.55, 1.0)
    put(mix, B.whoosh(0.6, 500, 3500, 0.9), T["device"] + 0.1)
    put(mix, B.thud(), 9.4)                                # device settles fullscreen
    put(mix, B.swipe(), T["home_scroll"], 0.85)            # feed scroll
    tap(T["tap_explore"], 1); put(mix, B.swipe(), T["tap_explore"] + 0.02, 0.9)
    put(mix, B.swipe(), T["ex_scroll"], 0.8)               # explore scroll
    tap(T["tap_card"], 0)
    put(mix, B.whoosh(0.55, 600, 4200, 1.0), T["tap_card"] + 0.03)
    put(mix, B.swipe(), T["det_scroll"], 0.8)
    tap(T["tap_cta"], 2)
    tap(T["back"], 0); put(mix, B.whoosh(0.45, 3000, 500, 1.0), T["back"] + 0.02)
    tap(T["tap_account"], 1); put(mix, B.swipe(), T["tap_account"] + 0.02, 0.9)
    put(mix, bell[: int(1.4 * SR)], T["banner"] + 0.1, 0.85)   # yellow banner focus
    put(mix, B.chime_note(B.m2f(88), 0.9, 0.20), T["banner"] + 0.14, 1.0, 0.4)
    tap(T["tap_report"], 2)
    put(mix, B.whoosh(0.55, 600, 4200, 1.0), T["tap_report"] + 0.03)
    tap(T["back2"], 0); put(mix, B.whoosh(0.45, 3000, 500, 1.0), T["back2"] + 0.02)
    tap(T["tap_library"], 2)
    put(mix, B.whoosh(0.55, 600, 4200, 1.0), T["tap_library"] + 0.03)
    put(mix, B.whoosh(0.8, 400, 3000, 1.0), T["outro_cam"] + 0.1)
    put(mix, jingle, 53.6, 1.0)
    if not percussive:
        for st in (T["tap_explore"], T["tap_account"], T["tap_report"] + 0.05, T["tap_library"] + 0.05):
            put(mix, app_tap, st, 0.35)
    mix = np.tanh(mix * 1.2) * 0.95
    return mix, percussive

def main():
    print("bgm ...", flush=True)
    bgm = build_bgm()
    print("sfx ...", flush=True)
    sfx, per = build_sfx()
    print("default.mp3:", "percussive tap" if per else "slide whoosh")
    mix = bgm * 0.85 + sfx * 0.9
    peak = np.abs(mix).max() or 1.0
    mix = mix / peak * 0.92
    data = (mix * 32767).astype(np.int16)
    with wave.open(OUT, "wb") as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(data.tobytes())
    print("written", OUT, f"{len(mix)/SR:.2f}s")

if __name__ == "__main__":
    main()
