# Styled QR — vCard QR backend

A small Node.js backend that renders **fully styled QR codes** — **22 dot styles,
21 eye styles**, gradients, transparent backgrounds and logo overlays: everything the
free Android QR apps gate behind a subscription. It specializes in **vCard** payloads
(digital business cards) but can encode any text.

A live **`/gallery`** page shows every style (so you never need to screenshot an app to
compare them), and `npm run verify` decodes each style to report which ones are actually
scan-reliable.

Output is a resolution-independent **SVG** (or rasterized **PNG**), so you can
drop the QR onto your own templates in any image editor — no template system
needed.

## Quick start

```bash
npm install
npm start          # http://localhost:3000
```

Open http://localhost:3000 for the demo page: fill in the contact fields, tap a style
card, download. http://localhost:3000/gallery shows every style and preset side by side.

## The simple way: presets

Instead of choosing shapes and colours yourself, ask for one of **24 named looks** —
a single parameter sets dots, eyes, colours and gradient:

```bash
curl "http://localhost:3000/api/qr?fn=Jane%20Doe&tel=%2B81-90-1234-5678&email=jane@example.com&preset=corporate-blue&size=1024&format=png" -o card.png
```

```bash
curl -X POST http://localhost:3000/api/qr -H 'Content-Type: application/json' \
  -d '{"vcard":{"fn":"Jane Doe","tel":"+81-90-1234-5678"},"preset":"sakura","format":"svg"}' -o card.svg
```

`GET /api/presets` lists them (add `?grouped=1` for grouped-by-category).

| Group | Presets |
|---|---|
| Minimal | `classic` `soft` `pin-dot` `squircle-mono` `quiet-ring` |
| Corporate | `corporate-blue` `navy-cyan` `exec-purple` `slate-steel` `tech-teal` |
| Creative | `sunset-heart` `berry-petal` `ocean-drop` `forest-hex` `bloom` `terracotta` |
| Bold | `crimson` `midnight` `gold-lux` `indigo-neon` `leaf-green` |
| Seasonal | `sakura` `matcha` `sparkle` |

Contact sheet: `samples/gallery-presets.png`.

**Every preset is decode-tested.** `npm run verify` renders each preset and reads it
back with jsQR — at 1200 px *and* downscaled to 420 px — against both a dense 9-field
vCard and a short URL. All 24 pass. Shapes that could not pass reliably were replaced or
given an explicit `dotScale` (that is why, for example, `sparkle` uses `plus` modules
rather than `star4`). Anything still in the full list below remains available if you want
to trade guaranteed scanning for a specific look.

Explicit options always override a preset, so `?preset=navy-cyan&fg=%23000000` works.

## API

### `POST /api/qr` — generate a QR (JSON in, SVG/PNG out)

```bash
curl -X POST http://localhost:3000/api/qr \
  -H 'Content-Type: application/json' \
  -d '{
    "vcard": {
      "fn": "Jane Doe",
      "tel": "+81-90-1234-5678",
      "email": "jane@example.com",
      "org": "Acme Inc",
      "title": "CTO"
    },
    "dotStyle": "dots",
    "eyeStyle": "circle",
    "fg": "#0d47a1",
    "fg2": "#00acc1",
    "format": "png",
    "size": 1024
  }' --output jane.png
```

### `GET /api/qr` — same thing via query params (handy for `<img>` tags)

```
GET /api/qr?payload=hello&dotStyle=rounded&eyeStyle=leaf&fg=%23b71c1c&format=png&size=1024
GET /api/qr?fn=Jane%20Doe&tel=%2B81-90-1234-5678&email=jane%40example.com&format=svg
```

### `GET /api/vcard` — preview the vCard payload text

```
GET /api/vcard?fn=Jane%20Doe&tel=%2B81-90-1234-5678
```

### `GET /api/styles` — all options, defaults and measured tiers
### `GET /api/presets` — the 24 named looks (`?grouped=1` to group by category)

## Payload options

| Field | Type | Description |
|---|---|---|
| `payload` | string | Raw text to encode (URL, Wi-Fi string, plain text, …) |
| `vcard` | object | vCard fields — see below. Takes precedence over flat fields |

**vCard fields:** `fn` (full name), `n` (`{family, given, additional, prefix, suffix}`),
`nickname`, `bday`, `org` (string or `{name, unit}`), `title`, `role`,
`tel` (string or `[{value, type}]`), `email`, `url`, `adr`
(`{street, city, region, zip, country, type}`), `note`, `uid`, plus `extra`
for any other verbatim vCard lines. Output is vCard 3.0 with proper escaping
and 75-octet line folding. UTF-8 (e.g. Japanese names) is supported.

## Style options

| Option | Values | Default | Description |
|---|---|---|---|
| `dotStyle` | **22 variants** (table below) | `square` | Shape of the data modules |
| `eyeStyle` | **21 variants** (table below) | `square` | Shape of the 3 finder patterns |
| `dotScale` | number | `auto` | Module size multiplier. `auto` uses a per-shape value so thin shapes stay readable |
| `bridge` | 0–0.9 | `auto` | Connector bars drawn between touching modules; rescues pointy shapes. `0` disables |
| `fg` | CSS color | `#000000` | Foreground (module) color |
| `fg2` | CSS color | — | If set, modules use a linear gradient `fg → fg2` |
| `gradientAngle` | 0–360 | `45` | Gradient direction (0 = left→right, 90 = top→bottom) |
| `bg` | CSS color or `transparent` | `#ffffff` | Background. `transparent` removes it (finder gaps stay white for contrast) |
| `quietZone` | modules | `4` | White margin around the QR |
| `ecLevel` | `L`, `M`, `Q`, `H` | `M` | Error correction. Auto-`H` when a logo is used |
| `size` | px | `1024` | Output size (SVG width/height, PNG raster size) |
| `format` | `svg`, `png` | `svg` | Output format |
| `logo` | data URI | — | Center logo image, e.g. `data:image/png;base64,…` |
| `logoSize` | 0–0.4 | `0.22` | Logo size as a fraction of the QR body |
| `logoBg` | bool | `true` | Rounded backdrop behind the logo |
| `logoBgColor` | CSS color | `#ffffff` | Backdrop color |
| `logoPadding` | fraction | `0.02` | Backdrop padding around the logo |
| `logoShape` | `rounded`, `square`, `circle` | `rounded` | Logo clipping shape |

### 22 dot styles

`square` · `rounded` · `extra-rounded` · `squircle` · `dots` · `ring` · `diamond` ·
`hexagon` · `octagon` · `triangle` · `star` · `star4` · `heart` · `drop` · `leaf` ·
`clover` · `flower` · `cross` · `plus` · `bars` · `notch` · `classy`

### 21 eye styles

`square` · `rounded` · `extra-rounded` · `squircle` · `circle` · `dot` · `ring` ·
`diamond` · `hexagon` · `octagon` · `triangle` · `star` · `star4` · `heart` · `drop` ·
`leaf` · `clover` · `flower` · `notch` · `classy` · `classy-rounded`

Every style is drawn from a shared shape library in `lib/qr.js` (`SHAPES`), so adding
a variant is ~5 lines. `classy` / `classy-rounded` round the corner facing outward on
each finder, like the paid Android apps do.

## Seeing the styles without screenshots

```bash
npm start
# open http://localhost:3000/gallery
```

The gallery renders **live from the API** — every dot style, every eye style, 8 curated
presets, each tile click-through to a 1024 px version, and a tier badge from the decode
test below. The same sheets are also committed as PNGs: `samples/gallery-dots.png` and
`samples/gallery-eyes.png` (regenerate with `npm run samples`).

## Scan reliability (measured, not guessed)

```bash
npm run verify
```

Renders each style, then decodes it with **jsQR** at full size and downscaled to 420 px
(simulating a distant print). jsQR's global threshold is deliberately harsher than the
adaptive binarizers in Android/iOS scanners, so a `safe` tier is a strong signal.
Results are written to `lib/scan-profiles.json` and served at `GET /api/styles`
(`tiers.dot` / `tiers.eye`) plus shown as badges in the gallery.

Current measurement: **18/22 dot styles** and **14/21 eye styles** are `safe`;
`ring`, `star`, `star4`, `cross` (dots) and `hexagon`, `octagon`, `triangle`, `star`,
`star4`, `heart`, `flower` (eyes) are `decorative` — strict decoders reject them because
their silhouette no longer presents the 1:1:3:1:1 module ratio a finder needs. Phones
often still read them, but test before printing.

## Scannability notes

- **Logo:** keep `logoSize` ≤ ~0.3. A logo occludes modules; error correction `H`
  (auto-selected when a logo is present) recovers up to ~30% damage. Logo at 20–32%
  all pass the decode test above with `rounded` dots + `classy-rounded` eyes.
- **Decorative tiers:** use them for screen display, not for print or low light.
  When you do, keep the payload short (smaller QR version = chunkier modules),
  render at 1200+ px, use dark-on-light colors, and raise `bridge`.
- **Contrast:** total ink matters more than shape. Light foreground on dark
  background (`fg` brighter than `bg`) inverts the code — most scanners handle it,
  but some do not.
- **Quiet zone:** keep at least 2 modules; 4 is the standard.
- **Size:** PNG at 1024 px is plenty for card printing; SVG is infinitely scalable —
  prefer SVG for print templates and rasterize at final output size.

## Project layout

```
server.js           Express API (endpoints above)
lib/qr.js           QR matrix + styled SVG renderer (shape library, gradient, logo)
lib/vcard.js        vCard 3.0 builder (escaping, line folding)
lib/png.js          SVG -> PNG via resvg (optional dependency)
lib/presets.js      24 named looks (decode-tested)
lib/gallery.js      /gallery page builder
lib/scan-profiles.json  measured decode tiers (npm run verify)
scripts/gallery.js  contact sheets + per-style PNGs
scripts/showcase.js samples/*.png
scripts/verify.js   decode test: styles, logos and presets
scripts/tune-presets.js  searches dotScale/bridge/shape fixes for a preset
public/index.html   demo page, dropdowns loaded from /api/styles
samples/            committed example outputs
```

Adding a preset: append one `P(id, name, group, dot, eye, colors, extra)` line in
`lib/presets.js`, then `npm run verify` — a preset that does not decode at both sizes
should be tuned with `node scripts/tune-presets.js` instead of shipped.

Adding a shape: drop a `(cx, cy, r) => pathData` entry in `SHAPES` (lib/qr.js), add its
name to `DOT_STYLES` / `EYE_STYLES`, and (for eyes) one line in `EYE_SPEC` describing the
outer / gap / centre layers. Then `npm run samples && npm run verify`.

PNG export needs the optional `@resvg/resvg-js` package
(`npm install @resvg/resvg-js`); SVG export works without it.

