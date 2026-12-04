#!/usr/bin/env python3
"""Amuze.apk — exact UI mockup screens rebuilt from extracted APK assets."""
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageChops
import os, math

W, H = 1080, 1920
ASSET = "work/apk/extracted/assets/flutter_assets/assets"
FONTP = f"{ASSET}/font/medium.otf"
OUT = "work/screens"
os.makedirs(OUT, exist_ok=True)

# palette derived from APK assets (brand black/white, gold points, live red)
BG      = (12, 12, 16)
SURF    = (23, 23, 29)
SURF2   = (31, 31, 40)
LINE    = (44, 44, 56)
TXT     = (255, 255, 255)
TXT2    = (158, 158, 172)
TXT3    = (110, 110, 126)
GOLD    = (245, 179, 1)
RED     = (254, 79, 96)
BLUE    = (56, 130, 255)
GREEN   = (52, 199, 89)
PURPLE  = (155, 107, 255)

_fc = {}
def F(sz):
    if sz not in _fc:
        _fc[sz] = ImageFont.truetype(FONTP, sz)
    return _fc[sz]

def rr(d, box, r, fill=None, outline=None, width=1):
    d.rounded_rectangle(box, radius=r, fill=fill, outline=outline, width=width)

def txt(d, xy, s, sz, fill=TXT, anchor="la", spacing=2, stroke=0):
    d.text(xy, s, font=F(sz), fill=fill, anchor=anchor, spacing=spacing,
           stroke_width=stroke, stroke_fill=fill)

def txt_ls(d, xy, s, sz, fill=TXT, anchor="la", ls=2):
    """letter-spaced text"""
    x, y = xy
    if anchor[0] == "m":
        w = sum(F(sz).getlength(c) + ls for c in s) - ls
        x -= w / 2
    elif anchor[0] == "r":
        w = sum(F(sz).getlength(c) + ls for c in s) - ls
        x -= w
    for c in s:
        d.text((x, y), c, font=F(sz), fill=fill, anchor="l" + anchor[1])
        x += F(sz).getlength(c) + ls

def icon(name, size):
    im = Image.open(f"{ASSET}/icon/{name}.png").convert("RGBA")
    if name == "muze":
        # APK ships muze as a tiny near-black glyph; recolor to white for dark UI
        px = im.load()
        for y in range(im.height):
            for x in range(im.width):
                r, g, b, a = px[x, y]
                if a > 30:
                    px[x, y] = (255, 255, 255, a)
        im = im.resize((im.width * 6, im.height * 6), Image.LANCZOS)
    im.thumbnail((size, size), Image.LANCZOS)
    return im

def paste_icon(base, name, cx, cy, size):
    im = icon(name, size)
    base.alpha_composite(im, (int(cx - im.width / 2), int(cy - im.height / 2)))

def cover(w, h, icon_name, c1, c2, title="", sub="", badge=None):
    """content cover placeholder: gradient + real category icon + label"""
    im = Image.new("RGBA", (w, h))
    d = ImageDraw.Draw(im)
    for i in range(h):
        t = i / h
        d.line([(0, i), (w, i)], fill=tuple(int(c1[k] + (c2[k] - c1[k]) * t) for k in range(3)))
    # subtle diagonal shine
    sh = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ds = ImageDraw.Draw(sh)
    ds.polygon([(0, 0), (w * 0.55, 0), (w * 0.2, h), (0, h)], fill=(255, 255, 255, 14))
    im.alpha_composite(sh)
    paste_icon(im, icon_name, w // 2, h // 2 - (28 if title else 0), int(min(w, h) * 0.42))
    if title:
        dd = ImageDraw.Draw(im)
        txt(dd, (w // 2, h - 66), title, 34, (255, 255, 255, 255), anchor="mm", stroke=6)
    if badge:
        dd = ImageDraw.Draw(im)
        bw = dd.textlength(badge, font=F(26)) + 28
        rr(dd, (16, 16, 16 + bw, 58), 21, fill=(0, 0, 0, 170))
        txt(dd, (30, 37), badge, 26, TXT, anchor="lm")
    return im

def status_bar(d, light=True):
    c = TXT
    txt(d, (64, 44), "9:41", 40, c, anchor="lm")
    # signal bars
    x, y = 880, 54
    for i in range(4):
        hh = 10 + i * 7
        d.rectangle([x + i * 12, y + 18 - hh, x + i * 12 + 8, y + 18], fill=c)
    # wifi
    cx, cy = 958, 56
    for r in (18, 12, 6):
        d.arc([cx - r, cy - r, cx + r, cy + r], 200, 340, fill=c, width=5)
    # battery
    d.rounded_rectangle([996, 40, 1044, 66], radius=8, outline=c, width=4)
    d.rectangle([1046, 48, 1051, 58], fill=c)
    d.rectangle([1001, 45, 1034, 61], fill=c)

def home_indicator(d):
    d.rounded_rectangle([340, 1878, 740, 1894], radius=8, fill=TXT)

# ---------- geometric nav icons ----------
def nav_icon(d, kind, cx, cy, active=False):
    c = TXT if active else TXT3
    w = 5
    if kind == "home":
        d.polygon([(cx, cy - 26), (cx + 28, cy + 2), (cx + 22, cy + 2), (cx + 22, cy + 26),
                   (cx - 22, cy + 26), (cx - 22, cy + 2), (cx - 28, cy + 2)], outline=c, width=w)
    elif kind == "explore":
        d.ellipse([cx - 26, cy - 26, cx + 26, cy + 26], outline=c, width=w)
        d.polygon([(cx + 10, cy - 10), (cx - 4, cy - 4), (cx - 10, cy + 10), (cx + 4, cy + 4)], fill=c)
    elif kind == "plus":
        d.ellipse([cx - 30, cy - 30, cx + 30, cy + 30], outline=c, width=w)
        d.line([(cx - 14, cy), (cx + 14, cy)], fill=c, width=w + 2)
        d.line([(cx, cy - 14), (cx, cy + 14)], fill=c, width=w + 2)
    elif kind == "points":
        d.ellipse([cx - 26, cy - 26, cx + 26, cy + 26], outline=c, width=w)
        # star
        pts = []
        for i in range(10):
            ang = -math.pi / 2 + i * math.pi / 5
            r = 13 if i % 2 == 0 else 6
            pts.append((cx + r * math.cos(ang), cy + r * math.sin(ang)))
        d.polygon(pts, fill=c)
    elif kind == "account":
        d.ellipse([cx - 12, cy - 30, cx + 12, cy - 6], outline=c, width=w)
        d.arc([cx - 26, cy - 6, cx + 26, cy + 44], 180, 360, fill=c, width=w)

def bottom_nav(active_idx):
    im = Image.new("RGBA", (W, 170), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rectangle([0, 0, W, 170], fill=(17, 17, 22, 245))
    d.line([(0, 0), (W, 0)], fill=LINE, width=2)
    items = [("home", "Home"), ("explore", "Explore"), ("plus", "Post"),
             ("points", "Points"), ("account", "Account")]
    for i, (k, label) in enumerate(items):
        cx = 108 + i * 216
        if k == "plus":
            d.ellipse([cx - 34, 24, cx + 34, 92], fill=(255, 255, 255, 24))
            nav_icon(d, "plus", cx, 58, active=(i == active_idx))
        else:
            nav_icon(d, k, cx, 52, active=(i == active_idx))
        col = TXT if i == active_idx else TXT3
        txt(d, (cx, 118), label, 28, col, anchor="ma")
    return im

def screen_chrome(active_idx=0, title=None, back=False, right_icon=None):
    """common frame: returns (base RGBA, d) with status bar drawn"""
    im = Image.new("RGBA", (W, H), BG + (255,))
    d = ImageDraw.Draw(im)
    status_bar(d)
    return im, d

def header(d, title, back=True, right=None):
    if back:
        # chevron
        d.line([(66, 130), (46, 152), (66, 174)], fill=TXT, width=7, joint="curve")
    txt(d, (540, 152), title, 46, TXT, anchor="mm")
    if right:
        rr(d, (950, 120, 1040, 200), 22, fill=SURF)
        txt(d, (995, 160), right, 40, TXT, anchor="mm")

def save(im, name):
    im.convert("RGB").save(f"{OUT}/{name}.png")
    print("saved", name)

# =====================================================================
# 1. SPLASH
# =====================================================================
def sc_splash():
    im = Image.new("RGBA", (W, H), (0, 0, 0, 255))
    d = ImageDraw.Draw(im)
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([140, 560, 940, 1360], fill=(255, 255, 255, 26))
    glow = glow.filter(ImageFilter.GaussianBlur(180))
    im.alpha_composite(glow)
    logo = Image.open(f"{ASSET}/logo.png").convert("RGBA").resize((560, 469), Image.LANCZOS)
    im.alpha_composite(logo, ((W - 560) // 2, 640))
    d = ImageDraw.Draw(im)
    txt_ls(d, (540, 1210), "MYANMAR'S STORY SUPER-APP", 34, (190, 190, 200), anchor="mm", ls=6)
    home_indicator(d)
    save(im, "01_splash")

# =====================================================================
# 2. HOME
# =====================================================================
def sc_home():
    im, d = screen_chrome()
    # top bar
    logo = Image.open(f"{ASSET}/logo.png").convert("RGBA")
    logo.thumbnail((150, 150), Image.LANCZOS)
    im.alpha_composite(logo, (40, 96))
    d = ImageDraw.Draw(im)
    # search pill
    rr(d, (230, 118, 800, 194), 38, fill=SURF)
    d.ellipse([266, 144, 300, 178], outline=TXT2, width=5)
    d.line([(294, 172), (312, 190)], fill=TXT2, width=5)
    txt(d, (340, 156), "Search", 36, TXT3, anchor="lm")
    # bell with red dot
    d.pieslice([866, 128, 926, 188], 200, 340, fill=TXT)
    d.rectangle([878, 168, 914, 184], fill=TXT)
    d.ellipse([916, 126, 940, 150], fill=RED)
    # category chips row
    chips = ["New & Now", "Popular Now", "Daily Pick", "Top Comic", "Weekly Hot Drama"]
    x = 40
    for i, c in enumerate(chips):
        w = int(d.textlength(c, font=F(34))) + 56
        act = i == 1
        rr(d, (x, 236, x + w, 312), 38, fill=(255, 255, 255, 255) if act else SURF)
        txt(d, (x + w / 2, 274), c, 34, (12, 12, 16) if act else TXT2, anchor="mm")
        x += w + 18
    # section: Popular Now
    txt(d, (40, 366), "Popular Now", 46, TXT)
    txt(d, (1040, 372), "See All", 32, TXT2, anchor="ra")
    cards = [
        ("muzeBox", (46, 24, 90), (120, 30, 70), "MuzeBox Drama", "E12 · Views 1.2M"),
        ("comic", (18, 60, 40), (10, 24, 66), "Top Comic", "E48 · Views 860K"),
        ("novel", (70, 34, 12), (30, 14, 60), "Top Novel", "Ch. 21 · Views 540K"),
        ("story_telling", (12, 46, 74), (36, 12, 60), "StoryTelling", "E09 · Views 410K"),
    ]
    cw, ch, gap = 494, 400, 24
    for i, (ic, c1, c2, t, s) in enumerate(cards):
        cx = 40 + (i % 2) * (cw + gap)
        cy = 436 + (i // 2) * (ch + gap + 58)
        rr(d, (cx - 6, cy - 6, cx + cw + 6, cy + ch + 122), 26, fill=SURF)
        cov = cover(cw, ch, ic, c1, c2, badge="FREE" if i == 0 else None)
        im.alpha_composite(cov, (cx, cy))
        d = ImageDraw.Draw(im)
        txt(d, (cx + 6, cy + ch + 24), t, 36, TXT)
        txt(d, (cx + 6, cy + ch + 72), s, 28, TXT2)
    # weekly hot drama strip
    y = 436 + 2 * (ch + gap + 58) + 20
    txt(d, (40, y), "Weekly Hot Drama", 46, TXT)
    txt(d, (1040, y + 6), "See All", 32, TXT2, anchor="ra")
    for i in range(3):
        cx = 40 + i * 336
        cov = cover(312, 200, ["muzeBox", "live", "gallery"][i],
                    [(60, 20, 70), (90, 24, 40), (20, 50, 90)][i],
                    [(24, 12, 60), (40, 14, 60), (12, 30, 70)][i])
        im.alpha_composite(cov, (cx, y + 76))
        d = ImageDraw.Draw(im)
    nav = bottom_nav(0)
    im.alpha_composite(nav, (0, H - 170))
    d = ImageDraw.Draw(im)
    home_indicator(d)
    save(im, "02_home")

# =====================================================================
# 3. EXPLORE / CATEGORIES
# =====================================================================
def sc_explore():
    im, d = screen_chrome()
    txt(d, (40, 140), "Explore", 60, TXT)
    rr(d, (40, 216, 1040, 300), 42, fill=SURF)
    d.ellipse([80, 244, 116, 280], outline=TXT2, width=5)
    d.line([(110, 274), (130, 294)], fill=TXT2, width=5)
    txt(d, (160, 258), "Search comics, novels, drama…", 34, TXT3, anchor="lm")
    txt(d, (40, 356), "Categories", 46, TXT)
    cats = [
        ("comic", "Comic"), ("novel", "Novel"), ("story_telling", "StoryTelling"),
        ("magazines", "Journals"), ("muzeBox", "MuzeBox"), ("gallery", "Gallery"),
        ("museum", "Museum"), ("education", "Education"), ("live", "Live"),
        ("point", "Shop"), ("muze", "Muze"), ("creator", "Creator"),
    ]
    cw, chh, gap = 314, 240, 24
    for i, (ic, name) in enumerate(cats):
        cx = 40 + (i % 3) * (cw + gap)
        cy = 424 + (i // 3) * (chh + gap)
        rr(d, (cx, cy, cx + cw, cy + chh), 28, fill=SURF)
        paste_icon(im, ic, cx + cw // 2, cy + 92, 118)
        d = ImageDraw.Draw(im)
        txt(d, (cx + cw // 2, cy + 186), name, 34, TXT, anchor="mm")
    # live banner
    by = 424 + 4 * (chh + gap) + 8
    rr(d, (40, by, 1040, by + 150), 28, fill=(58, 16, 26))
    paste_icon(im, "live", 130, by + 75, 110)
    d = ImageDraw.Draw(im)
    txt(d, (230, by + 52), "Live now", 40, TXT)
    txt(d, (230, by + 104), "Interactive streams with creators", 30, (255, 170, 180))
    rr(d, (850, by + 46, 1000, by + 104), 29, fill=RED)
    txt(d, (925, by + 75), "WATCH", 30, TXT, anchor="mm", stroke=0)
    nav = bottom_nav(1)
    im.alpha_composite(nav, (0, H - 170))
    d = ImageDraw.Draw(im)
    home_indicator(d)
    save(im, "03_explore")

# =====================================================================
# 4. CONTENT DETAIL (comic/episode)
# =====================================================================
def sc_detail():
    im, d = screen_chrome()
    cov = cover(W, 640, "comic", (16, 62, 44), (10, 20, 60))
    # darken bottom of hero for text legibility
    grad = Image.new("RGBA", (W, 320))
    gd = ImageDraw.Draw(grad)
    for i in range(320):
        gd.line([(0, i), (W, i)], fill=(12, 12, 16, int(255 * (i / 320) ** 1.4)))
    im.alpha_composite(cov, (0, 0))
    im.alpha_composite(grad, (0, 320))
    d = ImageDraw.Draw(im)
    status_bar(d)
    # back + share circles
    for cx, glyph in ((70, "back"), (1010, "share")):
        d.ellipse([cx - 38, 116, cx + 38, 192], fill=(0, 0, 0, 150))
    d.line([(84, 140), (62, 154), (84, 168)], fill=TXT, width=6, joint="curve")
    # share icon (real asset)
    paste_icon(im, "muze_share", 1010, 154, 44)
    d = ImageDraw.Draw(im)
    # title block
    rr(d, (40, 664, 246, 724), 16, fill=GOLD)
    txt(d, (143, 694), "TOP COMIC", 28, (30, 22, 0), anchor="mm")
    txt(d, (40, 756), "The Dolphin's Tale", 64, TXT)
    txt(d, (40, 836), "by Amuze Studio · 48 episodes", 34, TXT2)
    # stats chips
    stats = [("Views :", "1.2M"), ("Date :", "2026-11-28"), ("FREE", "")]
    x = 40
    for k, v in stats:
        s = f"{k} {v}".strip()
        w = int(d.textlength(s, font=F(30))) + 44
        rr(d, (x, 906, x + w, 966), 30, fill=SURF)
        txt(d, (x + w / 2, 936), s, 30, TXT2, anchor="mm")
        x += w + 16
    # tabs
    tabs = ["Overview", "Episodes", "Review"]
    x = 40
    for i, t in enumerate(tabs):
        w = int(d.textlength(t, font=F(38))) + 30
        col = TXT if i == 1 else TXT3
        txt(d, (x, 1046), t, 38, col)
        if i == 1:
            d.rounded_rectangle([x, 1100, x + w - 30, 1110], radius=5, fill=RED)
        x += w + 44
    d.line([(40, 1112), (1040, 1112)], fill=LINE, width=2)
    # episode rows
    eps = [
        ("01", "The First Wave", "FREE", GREEN),
        ("02", "Black Sand Beach", "FREE", GREEN),
        ("03", "The Old Lighthouse", "50 pts", GOLD),
        ("04", "Storm Warning", "50 pts", GOLD),
        ("05", "Legacy of the Reef", "100 pts", GOLD),
    ]
    for i, (n, t, price, col) in enumerate(eps):
        y = 1156 + i * 132
        rr(d, (40, y, 1040, y + 112), 24, fill=SURF)
        rr(d, (64, y + 20, 164, y + 92), 18, fill=SURF2)
        txt(d, (114, y + 56), n, 36, TXT2, anchor="mm")
        txt(d, (196, y + 42), t, 36, TXT)
        txt(d, (196, y + 84), "12 pages · sample", 26, TXT3)
        pw = int(d.textlength(price, font=F(30))) + 36
        rr(d, (1016 - pw, y + 36, 1016, y + 78), 21, fill=col)
        txt(d, (1016 - pw / 2, y + 57), price, 30,
            (20, 40, 10) if col == GREEN else (40, 28, 0), anchor="mm")
    # sticky CTA
    rr(d, (0, 1712, W, H), 0, fill=(17, 17, 22, 250))
    d.line([(0, 1712), (W, 1712)], fill=LINE, width=2)
    rr(d, (40, 1752, 1040, 1868), 34, fill=(255, 255, 255))
    txt(d, (540, 1810), "Free Download & Read", 44, (12, 12, 16), anchor="mm")
    save(im, "04_detail")

# =====================================================================
# 5. AMUZE POINTS
# =====================================================================
def sc_points():
    im, d = screen_chrome()
    header(d, "AMUZE POINTS")
    # balance card
    rr(d, (40, 232, 1040, 560), 36, fill=(24, 20, 8))
    rr(d, (40, 232, 1040, 560), 36, outline=(90, 72, 16), width=3)
    paste_icon(im, "point_icon", 170, 396, 170)
    d = ImageDraw.Draw(im)
    txt(d, (300, 320), "Balance", 34, (190, 170, 110))
    txt(d, (300, 376), "12,450", 96, TXT)
    txt(d, (300, 496), "AMUZE POINTS", 30, GOLD)
    # quick actions
    acts = [("Top Up", "point"), ("Daily Reward", "point_icon"), ("Promo Code", "otp"), ("History", "point")]
    for i, (label, ic) in enumerate(acts):
        cx = 40 + i * 255
        rr(d, (cx, 604, cx + 235, 794), 28, fill=SURF)
        paste_icon(im, ic, cx + 117, 684, 92)
        d = ImageDraw.Draw(im)
        txt(d, (cx + 117, 754), label, 30, TXT, anchor="mm")
    # point shop
    txt(d, (40, 856), "Point Shop", 46, TXT)
    txt(d, (1040, 862), "See All", 32, TXT2, anchor="ra")
    shop = [("Daily Reward", "Everyday", "FREE"), ("Bonus", "Top Up 10,000", "+10%"),
            ("Invite Friend", "Per referral", "500 pts"), ("Promo Code", "Seasonal", "BONUS")]
    for i, (t, s, b) in enumerate(shop):
        cx = 40 + (i % 2) * 512
        cy = 926 + (i // 2) * 190
        rr(d, (cx, cy, cx + 488, cy + 166), 26, fill=SURF)
        txt(d, (cx + 28, cy + 34), t, 36, TXT)
        txt(d, (cx + 28, cy + 84), s, 28, TXT2)
        col = GOLD if i in (1, 3) else GREEN
        bw = int(d.textlength(b, font=F(28))) + 36
        rr(d, (cx + 460 - bw, cy + 108, cx + 460, cy + 150), 21, fill=col)
        txt(d, (cx + 460 - bw / 2, cy + 129), b, 28,
            (40, 28, 0) if col == GOLD else (10, 40, 16), anchor="mm")
    # payment methods
    txt(d, (40, 1336), "Top Up With", 46, TXT)
    pays = ["paymentlogo/kpay", "paymentlogo/mmqr", "paymentlogo/mpu",
            "paymentlogo/uab_final", "paymentlogo/upi", "paymentlogo/visa"]
    for i, p in enumerate(pays):
        cx = 40 + (i % 3) * 336
        cy = 1406 + (i // 3) * 168
        rr(d, (cx, cy, cx + 312, cy + 144), 24, fill=(255, 255, 255))
        paste_icon(im, p, cx + 156, cy + 72, 110)
        d = ImageDraw.Draw(im)
    # note strip
    rr(d, (40, 1758, 1040, 1856), 24, fill=SURF)
    txt(d, (540, 1807), "Receive Points · Spend Points · Invoice history", 30, TXT2, anchor="mm")
    save(im, "05_points")

# =====================================================================
# 6. CREATE WITH AMUZE
# =====================================================================
def sc_create():
    im, d = screen_chrome()
    header(d, "Create with Amuze")
    txt(d, (540, 246), "All creator tools are ready.", 34, TXT2, anchor="mm")
    txt(d, (540, 294), "Choose a format and start posting.", 34, TXT2, anchor="mm")
    txt(d, (40, 372), "Choose your format", 46, TXT)
    cats = [
        ("muze", "Muze", "Create a Muze video directly", GREEN),
        ("creator", "Post", "Share a quick creator post", BLUE),
        ("comic", "Comic", "Create a title, add episodes", (26, 168, 90)),
        ("novel", "Novel", "Upload details, publish", (230, 130, 30)),
        ("gallery", "Gallery", "Images and description", (60, 150, 240)),
        ("story_telling", "StoryTelling", "Title first, then audio", PURPLE),
        ("muzeBox", "MuzeBox", "Title first, then episodes", RED),
        ("live", "Live", "Interactive live stream", RED),
    ]
    cw, chh, gap = 488, 236, 24
    for i, (ic, name, sub, col) in enumerate(cats):
        cx = 40 + (i % 2) * (cw + gap)
        cy = 442 + (i // 2) * (chh + gap)
        rr(d, (cx, cy, cx + cw, cy + chh), 28, fill=SURF)
        d.rounded_rectangle([cx, cy, cx + 10, cy + chh], radius=5, fill=col)
        paste_icon(im, ic, cx + 96, cy + chh // 2, 108)
        d = ImageDraw.Draw(im)
        txt(d, (cx + 176, cy + 66), name, 40, TXT)
        # wrap sub
        words, line, lines = sub.split(), "", []
        for w_ in words:
            if d.textlength(line + " " + w_, font=F(28)) > 280:
                lines.append(line); line = w_
            else:
                line = (line + " " + w_).strip()
        lines.append(line)
        for j, ln in enumerate(lines[:2]):
            txt(d, (cx + 176, cy + 122 + j * 40), ln, 28, TXT2)
    # posting guide banner
    gy = 442 + 4 * (chh + gap) + 4
    rr(d, (40, gy, 1040, gy + 140), 28, fill=(20, 26, 44))
    txt(d, (80, gy + 46), "Posting guide", 38, TXT)
    txt(d, (80, gy + 96), "3 steps · choose, create, publish", 28, TXT2)
    d.line([(976, gy + 52), (1006, gy + 74), (976, gy + 96)], fill=TXT2, width=6, joint="curve")
    save(im, "06_create")

# =====================================================================
# 7. ACCOUNT
# =====================================================================
def sc_account():
    im, d = screen_chrome()
    txt(d, (40, 140), "Account", 60, TXT)
    # profile card
    rr(d, (40, 224, 1040, 560), 36, fill=SURF)
    d.ellipse([88, 288, 248, 448], fill=SURF2)
    txt(d, (168, 368), "AM", 64, TXT, anchor="mm")
    txt(d, (296, 300), "Aye Min", 52, TXT)
    rr(d, (296, 372, 520, 424), 26, fill=(24, 44, 30))
    txt(d, (408, 398), "Reader Role", 28, (120, 230, 150), anchor="mm")
    txt(d, (296, 468), "128 followers · 56 following", 32, TXT2)
    rr(d, (800, 300, 1000, 372), 34, fill=(255, 255, 255))
    txt(d, (900, 336), "Edit", 34, (12, 12, 16), anchor="mm")
    rr(d, (800, 396, 1000, 468), 34, fill=SURF2)
    txt(d, (900, 432), "Share", 34, TXT, anchor="mm")
    # stats strip
    stats = [("Points", "12,450"), ("Downloads", "18"), ("Favourites", "42")]
    for i, (k, v) in enumerate(stats):
        cx = 80 + i * 320
        txt(d, (cx, 510), v, 34, TXT)
        txt(d, (cx + d.textlength(v, font=F(34)) + 12, 514), k, 28, TXT3)
    # menu sections
    def section(y, title_):
        txt(d, (40, y), title_, 32, TXT3, anchor="la")
        return y + 56
    def rows(y, items):
        d = ImageDraw.Draw(im)
        h = 84
        rr(d, (40, y, 1040, y + len(items) * h + 16), 28, fill=SURF)
        for i, (label, ic, right, col) in enumerate(items):
            ry = y + 8 + i * h
            if i:
                d.line([(140, ry), (1016, ry)], fill=LINE, width=2)
            paste_icon(im, ic, 96, ry + h // 2, 56)
            d = ImageDraw.Draw(im)
            txt(d, (164, ry + h // 2), label, 36, col or TXT, anchor="lm")
            if right:
                txt(d, (1016, ry + h // 2), right, 30, TXT3, anchor="rm")
            d.line([(1006, ry + h // 2 - 12), (1022, ry + h // 2), (1006, ry + h // 2 + 12)],
                   fill=TXT3, width=5, joint="curve")
        return y + len(items) * h + 32
    y = 616
    y = section(y, "EARN & SPEND")
    y = rows(y, [("AMUZE POINTS", "point_icon", "12,450", GOLD),
                 ("Daily Reward", "point", "Ready", GREEN),
                 ("Invite Friend", "creator", "500 pts", None)])
    y = section(y, "ACCOUNT & SECURITY")
    y = rows(y, [("Creator Request", "creator", "Apply", None),
                 ("Account & Security", "otp", None, None),
                 ("NRC Verification", "nrc_front", "Verified", GREEN)])
    y = section(y, "PREFERENCES")
    y = rows(y, [("Dark Mode", "app_icon_default", "On", None),
                 ("Notifications", "live", None, None),
                 ("Log Out", "muze_share", None, RED)])
    home_indicator(d)
    save(im, "07_account")

# =====================================================================
# 8. LOGOUT SHEET
# =====================================================================
def sc_logout():
    # reuse account as backdrop
    base = Image.open(f"{OUT}/07_account.png").convert("RGBA")
    dim = Image.new("RGBA", (W, H), (0, 0, 0, 150))
    base.alpha_composite(dim)
    d = ImageDraw.Draw(base)
    # bottom sheet
    rr(d, (0, 940, W, H), 44, fill=(24, 24, 30, 255))
    d.rounded_rectangle([0, 940, W, 1000], radius=44, fill=(24, 24, 30, 255))
    d.rectangle([0, 980, W, H], fill=(24, 24, 30, 255))
    d.rounded_rectangle([470, 984, 610, 996], radius=6, fill=LINE)
    paste_icon(base, "app_icon_default", 540, 1120, 150)
    d = ImageDraw.Draw(base)
    txt(d, (540, 1240), "Leaving So Soon?", 62, TXT, anchor="mm")
    msg = ("Your favorite stories, reading progress, and daily reward\n"
           "points are waiting for you. Are you sure you want to log out?")
    for i, ln in enumerate(msg.split("\n")):
        txt(d, (540, 1330 + i * 48), ln, 34, TXT2, anchor="mm")
    pills = ["Daily Rewards", "Synced Library", "New Updates"]
    x = 130
    for p in pills:
        w = int(d.textlength(p, font=F(30))) + 52
        rr(d, (x, 1460, x + w, 1524), 32, fill=SURF2)
        txt(d, (x + w / 2, 1492), p, 30, TXT, anchor="mm")
        x += w + 24
    rr(d, (60, 1600, 1020, 1720), 36, fill=(255, 255, 255))
    txt(d, (540, 1660), "Stay & Keep Reading", 44, (12, 12, 16), anchor="mm")
    rr(d, (60, 1748, 1020, 1860), 36, fill=(46, 20, 26), outline=(120, 40, 56), width=3)
    txt(d, (540, 1804), "Log Out", 42, (255, 120, 134), anchor="mm")
    home_indicator(d)
    base.convert("RGB").save(f"{OUT}/08_logout.png")
    print("saved 08_logout")

if __name__ == "__main__":
    sc_splash(); sc_home(); sc_explore(); sc_detail()
    sc_points(); sc_create(); sc_account(); sc_logout()
    # contact sheet
    names = ["01_splash", "02_home", "03_explore", "04_detail",
             "05_points", "06_create", "07_account", "08_logout"]
    tw, th = 360, 640
    sheet = Image.new("RGB", (tw * 4, th * 2), (8, 8, 10))
    for i, n in enumerate(names):
        s = Image.open(f"{OUT}/{n}.png").resize((tw, th), Image.LANCZOS)
        sheet.paste(s, ((i % 4) * tw, (i // 4) * th))
    sheet.save("work/screens_contact_sheet.png")
    print("contact sheet done")
