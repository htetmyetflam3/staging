#!/usr/bin/env python3
"""Amuze 4K marketing walkthrough: realistic UI navigation, camera moves,
3D device, tap ripples, BGM + UI click SFX. No voiceover."""
import sys, os, math, time, subprocess, wave
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageEnhance, ImageFont, ImageChops

import screens as SU  # reuse fonts/colors/helpers from screens.py

# ------------------------------------------------------------------ config
TEST = "test" in sys.argv
FPS = 30
DUR = 62.0
NF = int(DUR * FPS)
SW, SH = 1080, 1920                      # phone screen
W, H = (960, 540) if TEST else (3840, 2160)
SC = H / 2160.0                          # global scale for 4K layout
OUT_V = "work/amuze_4k_silent.mp4"
OUT_A = "work/amuze_mix.wav"
OUT_F = "work/Amuze_Marketing_Walkthrough_4K.mp4"
ASSET = SU.ASSET
rng = np.random.default_rng(7)

# ------------------------------------------------------------- timeline (s)
T = dict(
    s2=6.0,  s2_tap=10.15,
    s3=12.6, s3_navtap=18.15,
    s4=18.6, s4_tap=24.45,
    s5=24.45, s5_ep=29.8, s5_back=31.5,
    s6=32.1, s6_navtap=32.65, s6_topup=36.1,
    s7=39.4, s7_open=40.0, s7_press=43.05, s7_close=45.5,
    s8=46.4, s8_navtap=47.0, s8_logout=50.5, s8_stay=52.55,
    s9=53.4, end=62.0,
)

# ------------------------------------------------------------------ utils
def F(sz): return SU.F(sz)
def ease(p): return p * p * (3 - 2 * p)                       # smoothstep
def ease_out(p): return 1 - (1 - p) ** 3
def clamp01(x): return max(0.0, min(1.0, x))
def lerp(a, b, p): return a + (b - a) * p
def seg(t, t0, t1): return clamp01((t - t0) / (t1 - t0))
def rr(d, box, r, **kw): d.rounded_rectangle(box, radius=r, **kw)

def tw(d, s, sz):
    return d.textlength(s, font=F(sz))

def load(name): return Image.open(f"work/screens/{name}.png").convert("RGBA")

SCR = {k: load(v) for k, v in dict(
    splash="01_splash", home="02_home", explore="03_explore", detail="04_detail",
    points="05_points", create="06_create", account="07_account", logout="08_logout").items()}

# ------------------------------------------------------------ audio decode
FFMPEG = subprocess.run([sys.executable, "-c",
    "import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())"],
    capture_output=True, text=True).stdout.strip()

def decode(path):
    p = subprocess.run([FFMPEG, "-v", "quiet", "-i", path, "-f", "f32le",
                        "-ac", "2", "-ar", "48000", "-"], capture_output=True)
    a = np.frombuffer(p.stdout, np.float32).reshape(-1, 2).copy()
    return a

# ------------------------------------------------------------- SFX synth
SR = 48000
def _t(dur): return np.arange(int(dur * SR)) / SR

def sine(f, dur, decay=None, ph=0.0):
    t = _t(dur)
    e = np.exp(-t / decay) if decay else 1.0
    return np.sin(2 * np.pi * f * t + ph) * e

def noise(dur): return rng.standard_normal(int(dur * SR))

def sweep_filter(x, f0, f1, f2, q_lp=1.0):
    """one-pole LP with sweeping cutoff f0->f1->f2 (per-sample loop, short bursts)"""
    n = len(x); out = np.empty(n); prev = 0.0
    cut = np.concatenate([np.linspace(f0, f1, n // 2), np.linspace(f1, f2, n - n // 2)])
    alpha = 1 - np.exp(-2 * np.pi * cut / SR)
    for i in range(n):
        prev += alpha[i] * (x[i] - prev)
        out[i] = prev
    return out

def hp(x, fc):
    y = np.empty_like(x); prev_x = prev_y = 0.0
    a = math.exp(-2 * math.pi * fc / SR)
    for i, xi in enumerate(x):
        prev_y = a * (prev_y + xi - prev_x); prev_x = xi; y[i] = prev_y
    return y

def whoosh(dur=0.5, lo=400, hi=3800, gain=1.0):
    x = noise(dur)
    x = sweep_filter(x, lo, hi, lo * 0.8)
    x = hp(x, 250)
    t = _t(dur); env = np.sin(np.pi * t / dur) ** 2
    y = x * env * 0.35 * gain
    return np.stack([y, np.roll(y, 90)], 1)

def swipe(dur=0.24):
    return whoosh(dur, 700, 5200, 0.8)

def click(kind=0):
    f = (2100, 1750, 1350)[kind % 3]
    n = int(0.045 * SR)
    t = np.arange(n) / SR
    body = (np.sin(2 * np.pi * f * t) * np.exp(-t / 0.012) * 0.9 +
            np.sin(2 * np.pi * 2 * f * t) * np.exp(-t / 0.008) * 0.3)
    tick_n = int(0.006 * SR)
    tick = hp(noise(0.006), 3000) * np.exp(-np.arange(tick_n) / SR / 0.002) * 0.5
    y = body.copy()
    k = min(tick_n, n)
    y[:k] += tick[:k]
    return np.stack([y, y], 1)

def pop(gain=1.0):
    t = _t(0.09); f = 700 * np.exp(t * 6) + 500
    ph = 2 * np.pi * np.cumsum(f) / SR
    y = np.sin(ph) * np.exp(-t / 0.04) * 0.5 * gain
    return np.stack([y, y], 1)

def thud():
    t = _t(0.25); f = 110 * np.exp(-t * 9) + 45
    ph = 2 * np.pi * np.cumsum(f) / SR
    y = np.sin(ph) * np.exp(-t / 0.09) * 0.8
    return np.stack([y, y], 1)

def chime_note(f, dur=1.2, gain=0.5):
    t = _t(dur)
    y = (np.sin(2 * np.pi * f * t) + 0.45 * np.sin(2 * np.pi * f * 2 * t) +
         0.2 * np.sin(2 * np.pi * f * 3.01 * t)) * np.exp(-t / (dur * 0.3)) * gain
    return np.stack([y, np.roll(y, 140)], 1)

# ------------------------------------------------------------ BGM compose
BPM = 104.0
BEAT = 60.0 / BPM
CHORDS = [  # (root, [midi notes]) A minor pop progression
    (57, [57, 60, 64, 69]),   # Am
    (53, [53, 57, 60, 65]),   # F
    (48, [48, 52, 55, 60]),   # C
    (55, [55, 59, 62, 67]),   # G
]
def m2f(m): return 440.0 * 2 ** ((m - 69) / 12)

def pad_chord(notes, dur, gain=0.16):
    t = _t(dur); n = len(t); y = np.zeros(n)
    for m in notes:
        f = m2f(m)
        for det in (-0.15, 0.0, 0.16):
            ph = 2 * np.pi * (f + det) * t
            y += (2 * (ph / (2 * np.pi) % 1.0) - 1) * 0.33   # saw
    # lowpass (one-pole)
    a = 1 - math.exp(-2 * math.pi * 900 / SR)
    lp = np.empty(n); p = 0.0
    for i in range(n):
        p += a * (y[i] - p); lp[i] = p
    atk = int(0.4 * SR); rel = int(0.5 * SR)
    env = np.ones(n)
    env[:atk] = np.linspace(0, 1, atk) ** 2
    env[-rel:] *= np.linspace(1, 0, rel) ** 1.5
    y = lp * env * gain / max(1, len(notes) * 0.25)
    return np.stack([y, np.roll(y, 300)], 1)

def bass_note(f, dur, gain=0.5):
    t = _t(dur); n = len(t)
    y = np.sin(2 * np.pi * f * t) + 0.3 * np.sin(4 * np.pi * f * t)
    env = np.minimum(1, t / 0.01) * np.exp(-t / (dur * 0.55))
    y = y * env * gain
    return y

def kick(gain=0.9):
    t = _t(0.28); f = 52 + 130 * np.exp(-t * 32)
    ph = 2 * np.pi * np.cumsum(f) / SR
    y = np.sin(ph) * np.exp(-t / 0.10) * gain
    clickn = hp(noise(0.004), 5000) * 0.25
    y[: len(clickn)] += clickn
    return np.stack([y, y], 1)

def hat(open_=False, gain=0.16):
    d = 0.16 if open_ else 0.045
    y = hp(noise(d), 7000) * np.exp(-_t(d) / (d * 0.35)) * gain
    return np.stack([y, np.roll(y, 13)], 1)

def snap(gain=0.30):
    d = 0.14
    y = hp(noise(d), 1600) * np.exp(-_t(d) / 0.035) * gain
    y2 = hp(noise(d), 900) * np.exp(-_t(d) / 0.05) * gain * 0.6
    y = y + y2
    return np.stack([y, np.roll(y, 40)], 1)

def pluck(m, dur=0.5, gain=0.30):
    t = _t(dur); f = m2f(m)
    y = (np.sin(2 * np.pi * f * t + 2.2 * np.exp(-t * 9) * np.sin(2 * np.pi * f * 2 * t)) *
         np.exp(-t / 0.16) * gain)
    return np.stack([y, np.roll(y, 200)], 1)

def build_bgm():
    total = int(DUR * SR)
    mix = np.zeros((total, 2), np.float32)
    def put(sig, at, g=1.0, pan=0.0):
        i0 = int(at * SR)
        if i0 >= total: return
        s = sig[: total - i0] * g
        if s.ndim == 1: s = np.stack([s, s], 1)
        gl = 1 - max(0.0, float(pan)); gr = 1 + min(0.0, float(pan))
        mix[i0:i0 + len(s), 0] += s[:, 0] * gl
        mix[i0:i0 + len(s), 1] += s[:, 1] * gr

    T0 = 6.0                                   # groove anchor
    # intro pad (0-6) on Am
    put(pad_chord(CHORDS[0][1], 6.4, 0.20), 0.0)
    put(chime_note(m2f(81), 2.2, 0.10), 1.2, 1.0, 0.3)
    # main loop pads: 2 bars per chord from T0 to 53.6
    tt = T0
    ci = 0
    while tt < 53.6:
        dur = 4 * BEAT * 2
        g = 0.22 if tt >= 12.6 else 0.17
        if tt >= 50: g = 0.24
        put(pad_chord(CHORDS[ci % 4][1], dur + 0.4, g), tt)
        tt += dur; ci += 1
    # tail pad
    put(pad_chord(CHORDS[0][1], 8.5, 0.22), 53.4)

    # kick 6 -> 53.4 (every beat)
    b = T0
    while b < 53.4:
        put(kick(0.9 if abs((b - T0) % (4 * BEAT)) < 1e-6 else 0.75), b)
        b += BEAT
    # hats 12.6 -> 53.4 (8ths, accent offbeats)
    b = T0 + int((12.6 - T0) / (BEAT / 2)) * (BEAT / 2)
    while b < 53.4:
        off = abs(((b - T0) / (BEAT / 2)) % 2 - 1) < 0.01
        put(hat(off and abs((b - T0) % (4 * BEAT) - 3 * BEAT) < 1e-6, 0.15 if not off else 0.20), b,
            pan=0.25 if off else -0.2)
        b += BEAT / 2
    # snaps on 2 & 4 from 12.6
    b = T0 + int((12.6 - T0) / BEAT) * BEAT
    k = int(round((b - T0) / BEAT))
    while b < 53.4:
        if k % 4 in (1, 3): put(snap(), b, pan=0.15)
        b += BEAT; k += 1
    # bass: root pattern from 8s
    b = T0 + int((8.0 - T0) / BEAT) * BEAT
    k = int(round((b - T0) / BEAT))
    while b < 53.4:
        root = CHORDS[(k // 8) % 4][0] - 12
        pat = k % 8
        if pat in (0, 3, 6):
            put(bass_note(m2f(root), BEAT * (1.4 if pat == 0 else 0.8), 0.5), b)
        b += BEAT; k += 1
    # pluck melody from 18.6: pentatonic motif
    scale = [69, 72, 74, 76, 79, 81]
    motif = [0, 2, 4, 3, 2, 0, 1, 2]
    b = T0 + int((18.6 - T0) / (BEAT / 2)) * (BEAT / 2)
    k = 0
    while b < 53.0:
        if k % 8 not in (5,):                       # rests
            idx = motif[k % len(motif)] + (2 if (k // 8) % 2 else 0)
            put(pluck(scale[idx % len(scale)], 0.55, 0.26), b, pan=0.3 * math.sin(k))
            if k % 4 == 0:
                put(pluck(scale[idx % len(scale)] - 12, 0.5, 0.14), b, pan=-0.2)
        b += BEAT / 2; k += 1
    # arp sparkle 33 -> 46 (points/create)
    b = 33.0
    k = 0
    while b < 46.0:
        ch = CHORDS[(k // 4) % 4][1]
        put(pluck(ch[k % len(ch)] + 12, 0.3, 0.13), b, pan=0.4 * (1 if k % 2 else -1))
        b += BEAT / 4; k += 1
    # riser into modal open (38.9-40.0)
    d = 1.1; x = noise(d)
    x = sweep_filter(x, 300, 2500, 6500)
    env = np.linspace(0, 1, len(x)) ** 2
    put(np.stack([x, x], 1) * (env * 0.22)[:, None], 38.9)
    # outro bells
    put(chime_note(m2f(81), 1.6, 0.20), 54.4, 1.0, -0.3)
    put(chime_note(m2f(84), 1.8, 0.16), 55.0, 1.0, 0.3)
    # master
    mix = np.tanh(mix * 1.15) * 0.9
    fi = int(1.0 * SR); mix[:fi] *= np.linspace(0, 1, fi)[:, None]
    fo = int(3.2 * SR); mix[-fo:] *= np.linspace(1, 0, fo)[:, None] ** 1.4
    return mix

def build_sfx():
    total = int(DUR * SR)
    mix = np.zeros((total, 2), np.float32)
    app_tap = decode(f"{ASSET}/sounds/default.mp3")
    bell = decode(f"{ASSET}/sounds/bell.wav")
    jingle = decode(f"{ASSET}/sounds/amuze.mp3")
    # classify default.mp3: percussive?
    env = np.abs(app_tap).max(1)
    peak = int(np.argmax(env))
    percussive = peak < int(0.12 * SR) and env[peak] > 3 * (env.mean() + 1e-9)

    def put(sig, at, g=1.0, pan=0.0):
        i0 = int(at * SR)
        if i0 >= total or i0 < 0: return
        s = sig[: total - i0] * g
        if s.ndim == 1: s = np.stack([s, s], 1)
        mix[i0:i0 + len(s), 0] += s[:, 0] * (1 - max(0, pan))
        mix[i0:i0 + len(s), 1] += s[:, 1] * (1 + min(0, pan))

    def tap(at, kind=0):
        put(click(kind), at, 0.9)
        if percussive:
            put(app_tap[: int(0.25 * SR)], at, 0.55)
    # intro
    put(whoosh(0.7, 300, 2600, 1.1), 0.15)
    put(jingle, 0.55, 1.0)
    put(thud(), T["s2"] + 0.55)                     # device lands
    put(whoosh(0.6, 500, 3500, 0.9), T["s2"] + 0.15)
    tap(T["s2_tap"], 0)
    # pops on callouts
    for ct in (7.4, 13.0, 19.0, 25.8, 33.5, 40.6, 47.8, 51.2, 55.6, 57.2):
        put(pop(0.5), ct)
    # nav tap explore + tab slide
    tap(T["s3_navtap"], 1); put(swipe(), T["s3_navtap"] + 0.02, 0.9)
    tap(T["s4_tap"], 0)
    put(whoosh(0.55, 600, 4200, 1.0), T["s4_tap"] + 0.03)      # push detail
    tap(T["s5_ep"], 2)
    tap(T["s5_back"], 0); put(swipe(0.2), T["s5_back"] + 0.02)
    tap(T["s6_navtap"], 1); put(swipe(), T["s6_navtap"] + 0.02)
    tap(T["s6_topup"], 0)
    put(bell[: int(1.4 * SR)], T["s6_topup"] + 0.15, 0.9)
    put(chime_note(m2f(88), 0.9, 0.22), T["s6_topup"] + 0.18, 1.0, 0.4)
    tap(T["s7_open"], 2); put(whoosh(0.5, 350, 3000, 1.1), T["s7_open"] + 0.02)
    tap(T["s7_press"], 1); put(pop(0.7), T["s7_press"] + 0.03)
    tap(T["s7_close"], 0); put(whoosh(0.45, 3000, 500, 1.0), T["s7_close"] + 0.02)
    tap(T["s8_navtap"], 1); put(swipe(), T["s8_navtap"] + 0.02)
    tap(T["s8_logout"], 0); put(whoosh(0.5, 400, 3200, 1.0), T["s8_logout"] + 0.05)
    tap(T["s8_stay"], 2); put(whoosh(0.45, 3200, 450, 1.0), T["s8_stay"] + 0.05)
    put(whoosh(0.8, 400, 3000, 1.0), T["s9"] + 0.1)
    put(jingle, 54.2, 1.0)
    # soft ui slide layer for all slide transitions (if default.mp3 not percussive)
    if not percussive:
        for st in (T["s3_navtap"], T["s4_tap"] + 0.05, T["s6_navtap"],
                   T["s7_open"] + 0.05, T["s8_navtap"]):
            put(app_tap, st, 0.35)
    mix = np.tanh(mix * 1.2) * 0.95
    return mix, percussive

def build_audio():
    print("audio: bgm ...", flush=True)
    bgm = build_bgm()
    print("audio: sfx ...", flush=True)
    sfx, per = build_sfx()
    print("audio: default.mp3 classified as", "percussive tap" if per else "slide whoosh")
    mix = bgm * 0.85 + sfx * 0.9
    peak = np.abs(mix).max() or 1.0
    mix = mix / peak * 0.92
    data = (mix * 32767).astype(np.int16)
    with wave.open(OUT_A, "wb") as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(data.tobytes())
    print("audio written", OUT_A)

# ------------------------------------------------------- image primitives
def blurred_bg(screen):
    small = screen.convert("RGB").resize((W // 10, H // 10), Image.Resampling.BILINEAR)
    small = small.filter(ImageFilter.GaussianBlur(W // 400 + 2))
    bg = small.resize((W, H), Image.Resampling.BILINEAR).convert("RGBA")
    dark = Image.new("RGBA", (W, H), (6, 6, 9, 140))
    bg.alpha_composite(dark)
    return bg

BG_CACHE = {}
def get_bg(key, screen):
    if key not in BG_CACHE:
        if len(BG_CACHE) >= 4:
            BG_CACHE.pop(next(iter(BG_CACHE)))
        BG_CACHE[key] = blurred_bg(screen)
    return BG_CACHE[key]

def place_screen(screen, z=1.0, u=0.5, v=0.5):
    """crop window (9:16) of screen scaled to full frame height; returns (img, x0)"""
    k = (H / SH) * z
    ww, hh = SW / z, SH / z
    cx, cy = u * SW, v * SH
    x0 = max(0.0, min(cx - ww / 2, SW - ww)); y0 = max(0.0, min(cy - hh / 2, SH - hh))
    crop = screen.crop((int(x0), int(y0), int(x0 + ww), int(y0 + hh)))
    disp = crop.resize((max(1, int(SW * k)), max(1, int(SH * k))), Image.Resampling.LANCZOS)
    x = (W - disp.width) // 2
    return disp, x

def place_stack(stack, z=1.0):
    k = (H / stack.height) * z
    disp = stack.resize((int(stack.width * k), int(stack.height * k)), Image.Resampling.BILINEAR)
    if disp.width > W:
        cx = (disp.width - W) // 2
        disp = disp.crop((cx, 0, cx + W, disp.height))
        x = 0
    else:
        x = (W - disp.width) // 2
    return disp, x

def push_stack(a, b, p):
    """p=0 -> a centered, p=1 -> b centered (slide)"""
    gap = int(60 * SC)
    sw = SW + int(SW * 0.42)
    st = Image.new("RGBA", (sw + SW, SH), (0, 0, 0, 0))
    ax = int(-p * (SW + gap))
    bx = int((1 - p) * (SW + gap) + SW)
    st.alpha_composite(a, (ax, 0))
    st.alpha_composite(b, (bx, 0))
    return st

def tab_stack(a, b, p):
    st = Image.new("RGBA", (SW, SH), (0, 0, 0, 0))
    a2 = a.copy(); a2.putalpha(int(255 * (1 - p)))
    b2 = b.copy(); b2.putalpha(int(255 * p))
    off = int((1 - p) * 14 * SC * 4)
    st.alpha_composite(b2, (off, 0))
    st.alpha_composite(a2, (-off, 0))
    return st

# ------------------------------------------------------------- callouts
def make_callout(title, lines, accent=(245, 179, 1), w=1180):
    pad = int(56 * SC)
    fT, fL = F(int(86 * SC)), F(int(52 * SC))
    d = ImageDraw.Draw(Image.new("RGBA", (10, 10)))
    tw_ = max(d.textlength(title, font=fT), max((d.textlength(l, font=fL) for l in lines), default=0))
    Wc = int(tw_ + pad * 2)
    Lh = int(fL.size * 1.45)
    Hc = pad * 2 + int(fT.size * 1.3) + Lh * len(lines) + int(14 * SC)
    im = Image.new("RGBA", (Wc, Hc), (0, 0, 0, 0))
    dr = ImageDraw.Draw(im)
    rr(dr, (0, 0, Wc - 1, Hc - 1), int(34 * SC), fill=(14, 14, 19, 216),
       outline=(255, 255, 255, 34), width=max(1, int(2 * SC)))
    dr.rounded_rectangle((int(14 * SC), int(26 * SC), int(14 * SC) + int(9 * SC), Hc - int(26 * SC)),
                         radius=int(5 * SC), fill=accent + (255,))
    tx = int(pad - 6 * SC)
    dr.text((tx, pad - int(8 * SC)), title, font=fT, fill=(255, 255, 255, 255))
    y = pad + int(fT.size * 1.3)
    for l in lines:
        dr.text((tx, y), l, font=fL, fill=(168, 168, 184, 255))
        y += Lh
    return im

CO = {}
def co(key, title, lines, accent=(245, 179, 1)):
    if key not in CO:
        CO[key] = make_callout(title, lines, accent)
    return CO[key]

def blit_alpha(dst, img, xy, alpha=1.0):
    if alpha <= 0.01: return
    if alpha >= 0.999:
        dst.alpha_composite(img, xy); return
    tmp = img.copy()
    tmp.putalpha(tmp.getchannel("A").point(lambda v: int(v * alpha)))
    dst.alpha_composite(tmp, xy)

# ------------------------------------------------------------ touch/ripple
class Touch:
    def __init__(self):
        self.x = self.y = 0.0; self.vis = 0.0; self.press = 0.0
    def move(self, t, t0, t1, p0, p1):
        p = ease(seg(t, t0, t1))
        self.x, self.y = lerp(p0[0], p1[0], p), lerp(p0[1], p1[1], p)
        self.vis = 1.0 if t0 - 0.1 <= t <= t1 + 0.9 else 0.0
        if t1 <= t <= t1 + 0.14:
            self.press = 1 - (t - t1) / 0.14
        else:
            self.press = 0.0
    def hide_after(self, t, te):
        if t > te: self.vis = max(0.0, 1 - (t - te) / 0.5)

def draw_touch(img, x, y, vis, press, S=1.0):
    if vis <= 0: return
    d = ImageDraw.Draw(img, "RGBA")
    r = int(46 * S * (1 - 0.25 * press))
    a = int(120 * vis)
    d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 255, 255, a))
    d.ellipse([x - r, y - r, x + r, y + r], outline=(255, 255, 255, int(a * 1.4)), width=max(1, int(3 * S)))
    d.ellipse([x - r * 0.35, y - r * 0.35, x + r * 0.35, y + r * 0.35], fill=(255, 255, 255, int(a * 1.6)))

def draw_ripple(img, x, y, p, S=1.0):
    """p 0..1 lifecycle"""
    if p <= 0 or p >= 1: return
    d = ImageDraw.Draw(img, "RGBA")
    r0, r1 = 40 * S, 190 * S
    r = lerp(r0, r1, ease_out(p))
    a = int(230 * (1 - p) ** 1.4)
    wdt = max(2, int(7 * S * (1 - p) + 2 * S))
    d.ellipse([x - r, y - r, x + r, y + r], outline=(255, 255, 255, a), width=wdt)
    r2 = r * 0.55
    d.ellipse([x - r2, y - r2, x + r2, y + r2], outline=(255, 255, 255, int(a * 0.6)), width=max(1, wdt - 2))

# ----------------------------------------------------- 3D device (homography)
def quad_from_pose(cx, cy, h, yaw=0.32, pitch=0.10, f=2600.0):
    w = h * SW / SH
    pts = []
    for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
        x, y, z = sx * w / 2, sy * h / 2, 0.0
        # yaw (around Y)
        x2 = x * math.cos(yaw) + z * math.sin(yaw)
        z2 = -x * math.sin(yaw) + z * math.cos(yaw)
        # pitch (around X)
        y2 = y * math.cos(pitch) - z2 * math.sin(pitch)
        z3 = y * math.sin(pitch) + z2 * math.cos(pitch)
        zc = z3 + f * 1.35
        X = cx + f * x2 / zc
        Y = cy + f * y2 / zc
        pts.append((X, Y))
    return pts

def homography(src_wh, quad):
    sw, sh = src_wh
    src = np.array([[0, 0], [sw, 0], [sw, sh], [0, sh]], float)
    dst = np.array(quad, float)
    A, b = [], []
    for (x, y), (X, Y) in zip(src, dst):
        A += [[x, y, 1, 0, 0, 0, -X * x, -X * y], [0, 0, 0, x, y, 1, -Y * x, -Y * y]]
        b += [X, Y]
    h = np.linalg.solve(np.array(A), np.array(b))
    Hm = np.append(h, 1).reshape(3, 3)
    return np.linalg.inv(Hm)          # dst -> src

def warp(img, Hout, out_w, out_h, ss=1):
    """bilinear warp img with dst->src homography (row-chunked, float32)"""
    Hout = np.asarray(Hout, np.float64)
    if ss > 1:
        out_w, out_h = out_w // ss, out_h // ss
        Hout = Hout @ np.diag([float(ss), float(ss), 1.0])  # dst coords are pre-scaled
    a = np.asarray(img, np.float32)
    ih, iw = a.shape[:2]
    out = np.zeros((out_h, out_w, 4), np.float32)
    chunk = max(1, int(4_000_000 // max(out_w, 1)))
    for row0 in range(0, out_h, chunk):
        row1 = min(out_h, row0 + chunk)
        ys, xs = np.meshgrid(np.arange(row0, row1, dtype=np.float32),
                             np.arange(out_w, dtype=np.float32), indexing="ij")
        den = Hout[2, 0] * xs + Hout[2, 1] * ys + Hout[2, 2]
        X = (Hout[0, 0] * xs + Hout[0, 1] * ys + Hout[0, 2]) / den
        Y = (Hout[1, 0] * xs + Hout[1, 1] * ys + Hout[1, 2]) / den
        valid = (X >= 0) & (X < iw - 1) & (Y >= 0) & (Y < ih - 1)
        Xv = np.clip(X, 0, iw - 1.001); Yv = np.clip(Y, 0, ih - 1.001)
        xi = Xv.astype(np.int32); yi = Yv.astype(np.int32)
        fx = (Xv - xi)[..., None]; fy = (Yv - yi)[..., None]
        c00 = a[yi, xi]; c01 = a[yi, xi + 1]; c10 = a[yi + 1, xi]; c11 = a[yi + 1, xi + 1]
        blk = (c00 * (1 - fx) * (1 - fy) + c01 * fx * (1 - fy) +
               c10 * (1 - fx) * fy + c11 * fx * fy)
        blk[~valid] = 0
        out[row0:row1] = blk
    im = Image.fromarray(out.astype(np.uint8), "RGBA")
    if ss > 1:
        im = im.resize((out_w * ss, out_h * ss), Image.Resampling.BILINEAR)
    return im

def flat_phone(screen):
    m = int(20 * SC * 4); r = int(96 * SC * 4)
    pw, ph = SW + m * 2, SH + m * 2
    im = Image.new("RGBA", (pw, ph), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    # shadow
    sh = Image.new("RGBA", (pw + 300, ph + 300), (0, 0, 0, 0))
    ds = ImageDraw.Draw(sh)
    rr(ds, (150 + 40, 150 + 60, 150 + pw + 40, 150 + ph + 60), r, fill=(0, 0, 0, 165))
    sh = sh.filter(ImageFilter.GaussianBlur(60))
    im.alpha_composite(sh, (-60, -80))
    # body
    rr(d, (0, 0, pw, ph), r, fill=(16, 16, 20, 255), outline=(58, 58, 66, 255),
       width=max(2, int(3 * SC * 4)))
    im.paste(screen, (m, m))
    # screen glare
    gl = Image.new("RGBA", im.size, (0, 0, 0, 0))
    dg = ImageDraw.Draw(gl)
    dg.polygon([(0, ph * 0.0), (pw * 0.5, 0), (pw * 0.18, ph), (0, ph)], fill=(255, 255, 255, 16))
    gl = gl.filter(ImageFilter.GaussianBlur(40))
    # mask glare to inner screen only
    mask = Image.new("L", im.size, 0)
    dm = ImageDraw.Draw(mask)
    rr(dm, (m, m, m + SW, m + SH), int(r * 0.85), fill=255)
    gl.putalpha(ImageChops.multiply(gl.getchannel("A"), mask))
    im.alpha_composite(gl)
    # dynamic island
    d = ImageDraw.Draw(im)
    rr(d, (pw // 2 - int(110 * SC * 4), m + int(26 * SC * 4),
           pw // 2 + int(110 * SC * 4), m + int(86 * SC * 4)), int(32 * SC * 4), fill=(0, 0, 0, 255))
    # side buttons
    d.rectangle((0, ph * 0.28, int(10 * SC * 4), ph * 0.40), fill=(70, 70, 80, 255))
    d.rectangle((pw - int(10 * SC * 4), ph * 0.30, pw, ph * 0.44), fill=(70, 70, 80, 255))
    return im

# ---------------------------------------------------------------- overlays
def vignette():
    small = Image.new("L", (W // 6, H // 6), 0)
    d = ImageDraw.Draw(small)
    d.ellipse((-W // 14, -H // 12, W // 6 + W // 14, H // 6 + H // 12), fill=255)
    small = small.filter(ImageFilter.GaussianBlur(W // 90))
    v = small.resize((W, H), Image.Resampling.BILINEAR)
    inv = Image.eval(v, lambda p: int(70 * (1 - p / 255)))   # darken corners
    return Image.merge("RGBA", [Image.new("L", (W, H), 0)] * 3 + [inv])

def grain_tiles():
    tiles = []
    for _ in range(2):
        n = rng.integers(0, 255, (H // 3, W // 3), dtype=np.uint8)
        im = Image.fromarray(n, "L").resize((W, H), Image.Resampling.BILINEAR)
        tiles.append(Image.merge("RGBA", [im] * 3 + [Image.new("L", (W, H), 14)]))
    return tiles

VIG = None; GRAIN = None

# ------------------------------------------------------------ scene assets
DEVICE = None
def device_layer():
    global DEVICE
    if DEVICE is None:
        sc = SCR["home"]
        flat = flat_phone(sc)
        h = 2150 * SC
        quad = quad_from_pose(W * 0.66, H * 0.52, h, yaw=0.36, pitch=0.10)
        Hm = homography(flat.size, quad)
        DEVICE = warp(flat, Hm, W, H, ss=2 if TEST else 1)
        DEVICE.quad = quad
        DEVICE.homog = Hm
        # map helper: src(flat) -> dst(frame): invert Hm
        DEVICE.forward = np.linalg.inv(Hm)
    return DEVICE

def proj(dev, sx, sy):
    v = dev.forward @ np.array([sx, sy, 1.0])
    return v[0] / v[2], v[1] / v[2]

def backdrop(dim=0.0):
    key = f"bd{dim}"
    if not hasattr(backdrop, "cache"): backdrop.cache = {}
    if key not in backdrop.cache:
        bd = Image.open("work/backdrop.jpg").convert("RGBA").resize((W, H), Image.Resampling.BILINEAR)
        if dim > 0:
            bd.alpha_composite(Image.new("RGBA", (W, H), (0, 0, 0, int(255 * dim))))
        backdrop.cache[key] = bd
    return backdrop.cache[key].copy()

def logo_layer(h_px):
    key = ("logo", int(h_px))
    if not hasattr(logo_layer, "cache"): logo_layer.cache = {}
    if key not in logo_layer.cache:
        lg = Image.open(f"{ASSET}/logo.png").convert("RGBA")
        wpx = int(lg.width * h_px / lg.height)
        lg = lg.resize((wpx, int(h_px)), Image.Resampling.LANCZOS)
        lg = lg.filter(ImageFilter.UnsharpMask(radius=3, percent=120, threshold=2))
        glow = lg.filter(ImageFilter.GaussianBlur(h_px * 0.12))
        glow.putalpha(glow.getchannel("A").point(lambda v: int(v * 0.55)))
        pad = int(h_px * 0.3)
        canvas = Image.new("RGBA", (wpx + pad * 2, int(h_px) + pad * 2), (0, 0, 0, 0))
        canvas.alpha_composite(glow, (pad, pad))
        canvas.alpha_composite(lg, (pad, pad))
        logo_layer.cache[key] = canvas
    return logo_layer.cache[key]

def draw_cta(img, x, y, w, h, label, scale=1.0):
    d = ImageDraw.Draw(img, "RGBA")
    rr(d, (x, y, x + w, y + h), h // 2, fill=(255, 255, 255, 240))
    d.text((x + w / 2, y + h / 2), label, font=F(int(h * 0.42)), fill=(12, 12, 16, 255), anchor="mm")

def payment_strip(y, scale=1.0, alpha=1.0):
    im = Image.new("RGBA", (int(1500 * scale), int(240 * scale)), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    pays = ["kpay", "mmqr", "mpu", "uab_final", "upi", "visa"]
    pw = int(210 * scale); gap = int(36 * scale)
    for i, p in enumerate(pays):
        x = i * (pw + gap)
        rr(d, (x, 0, x + pw, int(150 * scale)), int(26 * scale), fill=(255, 255, 255, 235))
        ic = Image.open(f"{ASSET}/icon/paymentlogo/{p}.png").convert("RGBA")
        k = min(int(pw * 0.68) / ic.width, int(150 * scale * 0.6) / ic.height)
        ic = ic.resize((int(ic.width * k), int(ic.height * k)), Image.Resampling.LANCZOS)
        im.alpha_composite(ic, (x + (pw - ic.width) // 2, (int(150 * scale) - ic.height) // 2))
    if alpha < 1:
        im.putalpha(im.getchannel("A").point(lambda v: int(v * alpha)))
    return im

# ============================================================ SCENE RENDERERS
TOUCH = Touch()

def sc_intro(t):
    img = backdrop(0.1)
    p = ease(seg(t, 0.4, 1.6))
    lg = logo_layer(int(560 * SC))
    lgg = lg.copy(); lgg.putalpha(lgg.getchannel("A").point(lambda v: int(v * p)))
    s = lerp(0.86, 1.0, p)
    nw, nh = int(lgg.width * s), int(lgg.height * s)
    lgg = lgg.resize((nw, nh), Image.Resampling.BILINEAR)
    img.alpha_composite(lgg, ((W - nw) // 2, int(H * 0.30) - nh // 2 + int((1 - p) * 40 * SC)))
    d = ImageDraw.Draw(img, "RGBA")
    # tagline
    p2 = ease(seg(t, 1.8, 2.8))
    if p2 > 0:
        f = F(int(110 * SC))
        s_ = "READ. WATCH. CREATE."
        gg = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        dg = ImageDraw.Draw(gg)
        dg.text((W / 2, H * 0.54), s_, font=f, fill=(255, 255, 255, int(255 * p2)), anchor="mm",
                stroke_width=int(1 * SC), stroke_fill=(255, 255, 255, int(255 * p2)))
        img.alpha_composite(gg, (0, int((1 - p2) * 30 * SC)))
    p3 = ease(seg(t, 2.6, 3.6))
    if p3 > 0:
        f = F(int(54 * SC))
        s2 = "Myanmar's story super-app"
        gg = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        dg = ImageDraw.Draw(gg)
        dg.text((W / 2, H * 0.62), s2, font=f, fill=(176, 176, 190, int(255 * p3)), anchor="mm")
        img.alpha_composite(gg, (0, int((1 - p3) * 24 * SC)))
    return img

def sc_device(t):
    """6.0 - 12.6 : 3D device home + tap Top Comic chip"""
    img = backdrop(0.05)
    dev = device_layer()
    # entry slide
    p_in = ease_out(seg(t, T["s2"], T["s2"] + 0.8))
    dx = int((1 - p_in) * 900 * SC)
    dy = int((1 - p_in) * 60 * SC)
    fl = math.sin((t - T["s2"]) * 1.1) * 10 * SC
    layer = dev
    br = ease(seg(t, T["s2"] + 0.35, T["s2"] + 1.0))
    if br < 1:
        layer = ImageEnhance.Brightness(dev).enhance(lerp(0.15, 1.0, br))
    alpha = int(255 * p_in)
    if alpha < 255:
        layer = layer.copy(); layer.putalpha(layer.getchannel("A").point(lambda v: int(v * alpha / 255)))
    img.alpha_composite(layer, (dx, int(dy + fl)))
    # screen-space tap on Top Comic chip (915, 274) + flat coords incl bezel margin
    m = int(20 * SC * 4)
    fx, fy = m + 915, m + 274
    ox, oy = proj(dev, fx, fy)
    ox += dx; oy += dy + fl
    TOUCH.move(t, T["s2"] + 3.4, T["s2"] + 4.15, (W * 0.2, H * 0.85), (ox, oy))
    TOUCH.hide_after(t, T["s2_tap"] + 0.6)
    draw_touch(img, int(ox), int(oy), TOUCH.vis, TOUCH.press, 1.4 * SC)
    draw_ripple(img, int(ox), int(oy), seg(t, T["s2_tap"], T["s2_tap"] + 0.5), 1.4 * SC)
    # callout left
    p = ease(seg(t, 7.4, 8.0)) * (1 - ease(seg(t, 11.8, 12.35)))
    if p > 0.5:
        c = co("home", "HOME", ["New & Now · Popular Now · Daily Pick",
                                "Comics · Novels · StoryTelling · Journals",
                                "Weekly Hot Drama · Daily Reward"])
        blit_alpha(img, c, (int(140 * SC), int(H * 0.34)), min(1.0, p * 2))
    return img

def sc_home_full(t):
    """12.6 - 18.6 fullscreen home, camera push-in, nav tap Explore"""
    bg = get_bg("home", SCR["home"])
    img = bg.copy()
    z = lerp(1.0, 1.16, ease(seg(t, 13.0, 18.6)))
    v = lerp(0.46, 0.52, ease(seg(t, 13.0, 18.6)))
    disp, x = place_screen(SCR["home"], z=z, u=0.5, v=v)
    img.alpha_composite(disp, (x, 0))
    ww, hh = SW / z, SH / z
    cx, cy = 0.5 * SW, v * SH
    x0 = min(max(cx - ww / 2, 0), SW - ww); y0 = min(max(cy - hh / 2, 0), SH - hh)
    px = (324 - x0) / ww * disp.width + x
    py = (1800 - y0) / hh * disp.height
    TOUCH.move(t, 17.6, 18.1, (W * 0.7, H * 0.92), (px, py))
    TOUCH.hide_after(t, T["s3_navtap"] + 0.4)
    draw_touch(img, int(px), int(py), TOUCH.vis, TOUCH.press, 1.3 * SC)
    draw_ripple(img, int(px), int(py), seg(t, T["s3_navtap"], T["s3_navtap"] + 0.45), 1.3 * SC)
    p = ease(seg(t, 13.0, 13.6)) * (1 - ease(seg(t, 17.9, 18.45)))
    if p > 0:
        c = co("feed", "One feed. Every story.", ["Top Comic · Top Novel · StoryTelling",
                                                  "MuzeBox · Journals · Daily Pick"])
        blit_alpha(img, c, (int(W * 0.66), int(H * 0.16)), p)
    return img

def sc_explore_full(t):
    """18.6 - 24.45 : tab transition in, pan categories, tap MuzeBox"""
    bg = get_bg("explore", SCR["explore"])
    img = bg.copy()
    # tab transition from home for first 0.45s
    p_tr = seg(t, T["s3_navtap"], T["s3_navtap"] + 0.45)
    if p_tr < 1 and t < T["s4"]:
        stack = tab_stack(SCR["home"], SCR["explore"], ease(p_tr))
        disp, x = place_stack(stack, z=1.0)
        img.alpha_composite(disp, (x, 0))
        return img
    z = lerp(1.14, 1.02, ease(seg(t, 19.0, 25.0)))
    v = lerp(0.30, 0.60, ease(seg(t, 19.0, 24.4)))
    disp, x = place_screen(SCR["explore"], z=z, u=0.5, v=v)
    img.alpha_composite(disp, (x, 0))
    # touch to MuzeBox tile (535, 808)
    ww, hh = SW / z, SH / z
    cx, cy = 0.5 * SW, v * SH
    x0 = min(max(cx - ww / 2, 0), SW - ww); y0 = min(max(cy - hh / 2, 0), SH - hh)
    px = (535 - x0) / ww * disp.width + x
    py = (808 - y0) / hh * disp.height
    TOUCH.move(t, 23.9, 24.4, (W * 0.75, H * 0.8), (px, py))
    TOUCH.hide_after(t, T["s4_tap"] + 0.4)
    draw_touch(img, int(px), int(py), TOUCH.vis, TOUCH.press, 1.3 * SC)
    draw_ripple(img, int(px), int(py), seg(t, T["s4_tap"], T["s4_tap"] + 0.45), 1.3 * SC)
    p = ease(seg(t, 19.0, 19.6)) * (1 - ease(seg(t, 24.0, 24.45)))
    if p > 0:
        c = co("cats", "12 CATEGORIES", ["Comic · Novel · StoryTelling · Journals",
                                         "MuzeBox · Gallery · Museum · Education",
                                         "Live · Shop · Muze · Creator"])
        blit_alpha(img, c, (int(W * 0.05), int(H * 0.14)), p)
    return img

def sc_detail(t):
    """24.45 - 32.1 : push in, pan list, tap FREE, back pop"""
    if t < T["s4_tap"] + 0.6:      # push transition (explore sliding out)
        p = ease(seg(t, T["s4_tap"], T["s4_tap"] + 0.6))
        stack = push_stack(SCR["explore"], SCR["detail"], p)
        bg = get_bg("explore", SCR["explore"])
        img = bg.copy()
        disp, x = place_stack(stack, z=1.0)
        img.alpha_composite(disp, (x, 0))
        return img
    if t > T["s5_back"]:           # pop back to explore
        p = ease(seg(t, T["s5_back"], T["s5_back"] + 0.6))
        stack = push_stack(SCR["explore"], SCR["detail"], 1 - p)
        bg = get_bg("explore", SCR["explore"])
        img = bg.copy()
        disp, x = place_stack(stack, z=1.0)
        img.alpha_composite(disp, (x, 0))
        return img
    bg = get_bg("detail", SCR["detail"])
    img = bg.copy()
    z = lerp(1.2, 1.1, ease(seg(t, 25.6, 31.0)))
    v = lerp(0.30, 0.66, ease(seg(t, 25.8, 30.8)))
    disp, x = place_screen(SCR["detail"], z=z, u=0.5, v=v)
    img.alpha_composite(disp, (x, 0))
    # tap FREE chip (970, 1213)
    ww, hh = SW / z, SH / z
    cx, cy = 0.5 * SW, v * SH
    x0 = min(max(cx - ww / 2, 0), SW - ww); y0 = min(max(cy - hh / 2, 0), SH - hh)
    px = (970 - x0) / ww * disp.width + x
    py = (1213 - y0) / hh * disp.height
    TOUCH.move(t, 29.3, 29.75, (W * 0.8, H * 0.75), (px, py))
    TOUCH.move(t, 31.0, 31.45, (px, py), ((60 - x0) / ww * disp.width + x,
                                          (152 - y0) / hh * disp.height))
    TOUCH.hide_after(t, T["s5_back"] + 0.5)
    draw_touch(img, int(TOUCH.x), int(TOUCH.y), TOUCH.vis, TOUCH.press, 1.3 * SC)
    draw_ripple(img, int(px), int(py), seg(t, T["s5_ep"], T["s5_ep"] + 0.45), 1.3 * SC)
    draw_ripple(img, int((60 - x0) / ww * disp.width + x), int((152 - y0) / hh * disp.height),
                seg(t, T["s5_back"], T["s5_back"] + 0.45), 1.3 * SC)
    p = ease(seg(t, 25.9, 26.5)) * (1 - ease(seg(t, 31.0, 31.45)))
    if p > 0:
        c = co("eps", "EPISODES", ["Free samples · Points · Purchase & Download",
                                   "Read · Listen · Collect"])
        blit_alpha(img, c, (int(W * 0.05), int(H * 0.12)), p)
    return img

def sc_points(t):
    """32.1 - 39.4 : pop ends, nav tap Points, top up + chime"""
    bg = get_bg("points", SCR["points"])
    img = bg.copy()
    p_tr = seg(t, T["s6_navtap"], T["s6_navtap"] + 0.45)
    if t < T["s6_navtap"] + 0.45:
        stack = tab_stack(SCR["explore"], SCR["points"], ease(p_tr))
        disp, x = place_stack(stack, z=1.0)
        img.alpha_composite(disp, (x, 0))
        if t < T["s6_navtap"]:
            px = 756 / SW * disp.width + x; py = 1800 / SH * disp.height
            TOUCH.move(t, 32.2, 32.6, (W * 0.7, H * 0.9), (px, py))
            draw_touch(img, int(px), int(py), TOUCH.vis, TOUCH.press, 1.3 * SC)
            draw_ripple(img, int(px), int(py), seg(t, T["s6_navtap"], T["s6_navtap"] + 0.4), 1.3 * SC)
        return img
    # camera: zoom to balance then pull to payments
    if t < 36.5:
        z = lerp(1.0, 1.32, ease(seg(t, 33.2, 35.6)))
        v = lerp(0.42, 0.30, ease(seg(t, 33.2, 35.6)))
    else:
        z = lerp(1.32, 1.06, ease(seg(t, 36.6, 38.8)))
        v = lerp(0.30, 0.62, ease(seg(t, 36.6, 38.8)))
    disp, x = place_screen(SCR["points"], z=z, u=0.5, v=v)
    img.alpha_composite(disp, (x, 0))
    # glow pulse on payment area after top up
    gp = seg(t, T["s6_topup"] + 0.15, T["s6_topup"] + 1.2)
    if 0 < gp < 1:
        ww, hh = SW / z, SH / z
        cx, cy = 0.5 * SW, v * SH
        x0 = min(max(cx - ww / 2, 0), SW - ww); y0 = min(max(cy - hh / 2, 0), SH - hh)
        ry0 = (1390 - y0) / hh * disp.height; ry1 = (1750 - y0) / hh * disp.height
        rx0 = (40 - x0) / ww * disp.width + x; rx1 = (1040 - x0) / ww * disp.width + x
        gl = Image.new("RGBA", img.size, (0, 0, 0, 0))
        dg = ImageDraw.Draw(gl)
        a = int(120 * math.sin(math.pi * gp))
        rr(dg, (rx0 - 14, ry0 - 14, rx1 + 14, ry1 + 14), int(40 * SC),
           outline=(255, 220, 120, a), width=int(8 * SC))
        rr(dg, (rx0 - 14, ry0 - 14, rx1 + 14, ry1 + 14), int(40 * SC),
           fill=(255, 210, 90, int(a * 0.25)))
        img.alpha_composite(gl)
    # touch Top Up (157, 699)
    if 35.2 < t < T["s6_topup"] + 0.7:
        ww, hh = SW / z, SH / z
        cx, cy = 0.5 * SW, v * SH
        x0 = min(max(cx - ww / 2, 0), SW - ww); y0 = min(max(cy - hh / 2, 0), SH - hh)
        px = (157 - x0) / ww * disp.width + x
        py = (699 - y0) / hh * disp.height
        TOUCH.move(t, 35.6, 36.05, (W * 0.7, H * 0.85), (px, py))
        TOUCH.hide_after(t, T["s6_topup"] + 0.6)
        draw_touch(img, int(px), int(py), TOUCH.vis, TOUCH.press, 1.3 * SC)
        draw_ripple(img, int(px), int(py), seg(t, T["s6_topup"], T["s6_topup"] + 0.45), 1.3 * SC)
    p = ease(seg(t, 33.5, 34.1)) * (1 - ease(seg(t, 38.7, 39.3)))
    if p > 0:
        c = co("pts", "AMUZE POINTS", ["Top Up · Daily Reward · Promo Code · Point Shop",
                                       "KBZPay · MMQR · MPU · UAB · UnionPay · Visa"],
               accent=(245, 179, 1))
        blit_alpha(img, c, (int(W * 0.62), int(H * 0.2)), p)
    return img

def sc_create(t):
    """39.4 - 46.4 : modal up, press Comic, close"""
    if t < T["s7_close"] + 0.55:
        p_up = ease(seg(t, T["s7_open"], T["s7_open"] + 0.5))
        # base points screen dimmed
        bg = get_bg("points", SCR["points"])
        img = bg.copy()
        disp, x = place_screen(SCR["points"], z=1.06, u=0.5, v=0.62)
        img.alpha_composite(disp, (x, 0))
        if p_up > 0:
            img.alpha_composite(Image.new("RGBA", (W, H), (0, 0, 0, int(150 * p_up))))
            cdisp, cx0 = place_screen(SCR["create"], z=1.06, u=0.5, v=0.5)
            off = int((1 - p_up) * H)
            tmp = Image.new("RGBA", (W, H), (0, 0, 0, 0))
            tmp.alpha_composite(cdisp, (cx0, 0))
            img.alpha_composite(tmp, (0, off))
        else:
            # touch Post nav on points (540,1800)
            ww, hh = SW / 1.06, SH / 1.06
            v = 0.62
            cx, cy = 0.5 * SW, v * SH
            x0 = min(max(cx - ww / 2, 0), SW - ww); y0 = min(max(cy - hh / 2, 0), SH - hh)
            px = (540 - x0) / ww * disp.width + x
            py = (1800 - y0) / hh * disp.height
            TOUCH.move(t, 39.5, 39.95, (W * 0.65, H * 0.9), (px, py))
            draw_touch(img, int(px), int(py), TOUCH.vis, TOUCH.press, 1.3 * SC)
            draw_ripple(img, int(px), int(py), seg(t, T["s7_open"], T["s7_open"] + 0.4), 1.3 * SC)
        return img
    # fully open modal
    if t < T["s7_close"]:
        img = backdrop(0.42)
        disp, x = place_screen(SCR["create"], z=1.08, u=0.5, v=lerp(0.5, 0.46, ease(seg(t, 41, 45))))
        img.alpha_composite(disp, (x, 0))
        # press Comic card (284, 820)
        ww, hh = SW / 1.08, SH / 1.08
        v = lerp(0.5, 0.46, ease(seg(t, 41, 45)))
        cx, cy = 0.5 * SW, v * SH
        x0 = min(max(cx - ww / 2, 0), SW - ww); y0 = min(max(cy - hh / 2, 0), SH - hh)
        px = (284 - x0) / ww * disp.width + x
        py = (820 - y0) / hh * disp.height
        TOUCH.move(t, 42.6, 43.0, (W * 0.75, H * 0.8), (px, py))
        TOUCH.move(t, 45.0, 45.45, (px, py), ((54 - x0) / ww * disp.width + x,
                                              (152 - y0) / hh * disp.height))
        TOUCH.hide_after(t, T["s7_close"] + 0.4)
        draw_touch(img, int(TOUCH.x), int(TOUCH.y), TOUCH.vis, TOUCH.press, 1.3 * SC)
        # press darkening on comic card region (40..528, 702..938)
        pr = seg(t, T["s7_press"] - 0.05, T["s7_press"] + 0.02) * (1 - seg(t, T["s7_press"] + 0.02, T["s7_press"] + 0.3))
        if pr > 0:
            gx0 = (40 - x0) / ww * disp.width + x; gx1 = (528 - x0) / ww * disp.width + x
            gy0 = (702 - y0) / hh * disp.height; gy1 = (938 - y0) / hh * disp.height
            ov = Image.new("RGBA", img.size, (0, 0, 0, 0))
            ImageDraw.Draw(ov).rounded_rectangle(
                (gx0, gy0, gx1, gy1), radius=int(28 * SC * 1.08),
                fill=(0, 0, 0, int(90 * pr)))
            img.alpha_composite(ov)
        draw_ripple(img, int(px), int(py), seg(t, T["s7_press"], T["s7_press"] + 0.45), 1.3 * SC)
        draw_ripple(img, int((54 - x0) / ww * disp.width + x), int((152 - y0) / hh * disp.height),
                    seg(t, T["s7_close"], T["s7_close"] + 0.45), 1.3 * SC)
        p = ease(seg(t, 40.6, 41.2)) * (1 - ease(seg(t, 45.4, 45.9)))
        if p > 0:
            c = co("create", "CREATE WITH AMUZE",
                   ["All creator tools are ready.",
                    "Choose a format and start posting."], accent=(52, 199, 89))
            blit_alpha(img, c, (int(W * 0.045), int(H * 0.16)), p)
        return img
    # closing: modal slides down revealing points
    p_dn = ease(seg(t, T["s7_close"], T["s7_close"] + 0.55))
    if p_dn < 1:
        img = backdrop(0.42)
        disp, x = place_screen(SCR["points"], z=1.06, u=0.5, v=0.62)
        img.alpha_composite(disp, (x, 0))
        img.alpha_composite(Image.new("RGBA", (W, H), (0, 0, 0, int(150 * (1 - p_dn)))))
        cdisp, cx0 = place_screen(SCR["create"], z=1.08, u=0.5, v=0.5)
        tmp = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        tmp.alpha_composite(cdisp, (cx0, 0))
        img.alpha_composite(tmp, (0, int(p_dn * H)))
        return img
    # after close: points with nav tap Account
    img = backdrop(0.05)
    disp, x = place_screen(SCR["points"], z=1.06, u=0.5, v=0.62)
    img.alpha_composite(disp, (x, 0))
    ww, hh = SW / 1.06, SH / 1.06
    v = 0.62
    cx, cy = 0.5 * SW, v * SH
    x0 = min(max(cx - ww / 2, 0), SW - ww); y0 = min(max(cy - hh / 2, 0), SH - hh)
    px = (972 - x0) / ww * disp.width + x
    py = (1800 - y0) / hh * disp.height
    TOUCH.move(t, 46.5, 46.95, (W * 0.7, H * 0.9), (px, py))
    draw_touch(img, int(px), int(py), TOUCH.vis, TOUCH.press, 1.3 * SC)
    draw_ripple(img, int(px), int(py), seg(t, T["s8_navtap"], T["s8_navtap"] + 0.4), 1.3 * SC)
    return img

def sc_account(t):
    """46.4 - 53.4 : tab to account, pan, logout sheet"""
    bg = get_bg("account", SCR["account"])
    img = bg.copy()
    p_tr = seg(t, T["s8_navtap"], T["s8_navtap"] + 0.45)
    if t < T["s8_navtap"] + 0.45:
        stack = tab_stack(SCR["points"], SCR["account"], ease(p_tr))
        disp, x = place_stack(stack, z=1.0)
        img.alpha_composite(disp, (x, 0))
        return img
    if t < T["s8_logout"]:
        z = lerp(1.05, 1.22, ease(seg(t, 47.6, 50.4)))
        v = lerp(0.42, 0.68, ease(seg(t, 47.6, 50.4)))
        disp, x = place_screen(SCR["account"], z=z, u=0.5, v=v)
        img.alpha_composite(disp, (x, 0))
        # touch Log Out row (~400, 1608)
        ww, hh = SW / z, SH / z
        cx, cy = 0.5 * SW, v * SH
        x0 = min(max(cx - ww / 2, 0), SW - ww); y0 = min(max(cy - hh / 2, 0), SH - hh)
        px = (400 - x0) / ww * disp.width + x
        py = (1608 - y0) / hh * disp.height
        TOUCH.move(t, 50.0, 50.45, (W * 0.7, H * 0.85), (px, py))
        draw_touch(img, int(px), int(py), TOUCH.vis, TOUCH.press, 1.3 * SC)
        draw_ripple(img, int(px), int(py), seg(t, T["s8_logout"], T["s8_logout"] + 0.45), 1.3 * SC)
        p = ease(seg(t, 47.8, 48.4)) * (1 - ease(seg(t, 50.2, 50.5)))
        if p > 0:
            c = co("acct", "ACCOUNT", ["Invite Friend · Creator Request · NRC Verification",
                                       "Dark Mode · Notifications · Point History"])
            blit_alpha(img, c, (int(W * 0.05), int(H * 0.14)), p)
        return img
    # logout sheet animation over account
    if t < T["s8_stay"]:
        p = ease(seg(t, T["s8_logout"] + 0.05, T["s8_logout"] + 0.6))
        z, v = 1.22, 0.68
        disp, x = place_screen(SCR["account"], z=z, u=0.5, v=v)
        img.alpha_composite(disp, (x, 0))
        img.alpha_composite(Image.new("RGBA", (W, H), (0, 0, 0, int(140 * p))))
        # sheet = crop of logout screen y>=940, slide up
        sheet = SCR["logout"].crop((0, 940, SW, SH))
        k = (H / SH) * 1.12
        sd = sheet.resize((int(SW * k), int(sheet.height * k)), Image.Resampling.LANCZOS)
        sx = (W - sd.width) // 2
        off = int((1 - p) * sd.height)
        img.alpha_composite(sd, (sx, off))
        p2 = ease(seg(t, 51.2, 51.8)) * (1 - ease(seg(t, 52.9, 53.35)))
        if p2 > 0:
            c = co("bye", "LEAVING SO SOON?", ["Your stories, progress and daily rewards",
                                               "stay synced across the app"])
            blit_alpha(img, c, (int(W * 0.05), int(H * 0.12)), p2)
        if t > T["s8_stay"] - 0.6:
            py = (1660 - 940) * k + off
            px = W / 2
            TOUCH.move(t, 52.1, 52.5, (W * 0.6, H * 0.75), (px, py))
            draw_touch(img, int(px), int(py), TOUCH.vis, TOUCH.press, 1.3 * SC)
            draw_ripple(img, int(px), int(py), seg(t, T["s8_stay"], T["s8_stay"] + 0.45), 1.3 * SC)
        return img
    # sheet dismiss
    p = ease(seg(t, T["s8_stay"] + 0.05, T["s8_stay"] + 0.55))
    z, v = 1.22, 0.68
    disp, x = place_screen(SCR["account"], z=z, u=0.5, v=v)
    img.alpha_composite(disp, (x, 0))
    img.alpha_composite(Image.new("RGBA", (W, H), (0, 0, 0, int(140 * (1 - p)))))
    sheet = SCR["logout"].crop((0, 940, SW, SH))
    k = (H / SH) * 1.12
    sd = sheet.resize((int(SW * k), int(sheet.height * k)), Image.Resampling.LANCZOS)
    sx = (W - sd.width) // 2
    off = int(p * sd.height)
    img.alpha_composite(sd, (sx, off))
    return img

def sc_outro(t):
    """53.4 - 62 : device pull-back, logo, payments, CTA"""
    img = backdrop(0.0)
    # pull-back device fading
    p_dev = 1 - ease(seg(t, 53.4, 55.2))
    if p_dev > 0.01:
        dev = device_layer()
        s = lerp(1.0, 0.7, ease(seg(t, 53.4, 55.2)))
        sh = dev.resize((int(dev.width * s), int(dev.height * s)), Image.Resampling.BILINEAR)
        sh.putalpha(sh.getchannel("A").point(lambda v: int(v * p_dev)))
        img.alpha_composite(sh, ((W - sh.width) // 2, (H - sh.height) // 2 + int(60 * SC)))
    # logo
    p = ease(seg(t, 54.6, 55.8))
    if p > 0:
        lg = logo_layer(int(430 * SC))
        lg = lg.copy(); lg.putalpha(lg.getchannel("A").point(lambda v: int(v * p)))
        s = lerp(0.9, 1.0, p)
        lg2 = lg.resize((int(lg.width * s), int(lg.height * s)), Image.Resampling.BILINEAR)
        img.alpha_composite(lg2, ((W - lg2.width) // 2, int(H * 0.24) - lg2.height // 2))
    d = ImageDraw.Draw(img, "RGBA")
    p2 = ease(seg(t, 55.6, 56.4))
    if p2 > 0:
        f = F(int(96 * SC))
        s_ = "READ. WATCH. CREATE."
        gg = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        ImageDraw.Draw(gg).text((W / 2, H * 0.47), s_, font=f,
                                fill=(255, 255, 255, int(255 * p2)), anchor="mm")
        img.alpha_composite(gg, (0, int((1 - p2) * 26 * SC)))
    p3 = ease(seg(t, 56.4, 57.2))
    if p3 > 0:
        strip = payment_strip(int(H * 0.60), scale=0.9 * SC, alpha=p3)
        img.alpha_composite(strip, ((W - strip.width) // 2, int(H * 0.565)))
    p4 = ease(seg(t, 57.2, 58.0))
    if p4 > 0:
        bw, bh = int(760 * SC), int(150 * SC)
        ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        draw_cta(ov, (W - bw) // 2, int(H * 0.74), bw, bh, "Download Amuze today")
        ov.putalpha(ov.getchannel("A").point(lambda v: int(v * p4)))
        img.alpha_composite(ov)
    p5 = ease(seg(t, 58.4, 59.2))
    if p5 > 0:
        f = F(int(46 * SC))
        gg = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        ImageDraw.Draw(gg).text((W / 2, H * 0.85), "mm.com.amuze", font=f,
                                fill=(150, 150, 164, int(255 * p5)), anchor="mm")
        img.alpha_composite(gg)
    return img

# ---------------------------------------------------------------- dispatch
SCENES = [
    (0.0, 6.0, sc_intro),
    (6.0, 12.6, sc_device),
    (12.6, 18.6, sc_home_full),
    (18.6, 24.45, sc_explore_full),
    (24.45, 32.1, sc_detail),
    (32.1, 39.4, sc_points),
    (39.4, 46.4, sc_create),
    (46.4, 53.4, sc_account),
    (53.4, 62.01, sc_outro),
]
XFADE = 0.30

def render_frame(t):
    cur = SCENES[-1]
    for s in SCENES:
        if s[0] <= t < s[1]:
            cur = s; break
    img = cur[2](t)
    idx = SCENES.index(cur)
    if idx > 0 and t < cur[0] + XFADE:
        prev = SCENES[idx - 1]
        p = ease(seg(t, cur[0], cur[0] + XFADE))
        a = prev[2](t)
        img = Image.blend(a, img, p)
    # global fade in/out
    al = 1.0
    if t < 0.4: al = t / 0.4
    if t > 61.3: al = clamp01((62.0 - t) / 0.7)
    if al < 1:
        black = Image.new("RGBA", (W, H), (0, 0, 0, 255))
        img = Image.blend(black, img.convert("RGBA"), al)
    return img.convert("RGB")

# ------------------------------------------------------------------- main
def main():
    global VIG, GRAIN
    t0 = time.time()
    if not TEST:
        build_audio()
    VIG = vignette(); GRAIN = grain_tiles()
    cmd = [FFMPEG, "-y", "-v", "error",
           "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS),
           "-i", "-",
           "-c:v", "libx264", "-preset", "medium", "-crf", "17" if not TEST else "26",
           "-pix_fmt", "yuv420p", OUT_V]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    n = NF if not TEST else int(8 * FPS)
    step = max(1, n // 40)
    for i in range(n):
        t = i / FPS
        fr = render_frame(t)
        p.stdin.write(fr.tobytes())
        if i % step == 0:
            print(f"frame {i}/{n}  t={t:.1f}s  elapsed={time.time()-t0:.0f}s", flush=True)
    p.stdin.close(); p.wait()
    print("video encode done", time.time() - t0, "s")
    if TEST:
        for tt in (1.5, 9.0, 15.0, 22.0, 27.0, 35.0, 42.0, 51.0, 57.0):
            render_frame(tt).save(f"work/probe_{tt:04.1f}.png")
        print("probe frames written")
        return
    subprocess.run([FFMPEG, "-y", "-v", "error", "-i", OUT_V, "-i", OUT_A,
                    "-c:v", "copy", "-c:a", "aac", "-b:a", "256k",
                    "-movflags", "+faststart", "-shortest", OUT_F], check=True)
    print("DONE ->", OUT_F)

if __name__ == "__main__":
    main()
