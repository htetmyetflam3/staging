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

Open http://localhost:3000 for the demo page: type your contact details, then pick a
**dot style** from a gallery of magnified previews, an **eye style** from another gallery,
a **dot size**, and the **colours** (ink + background, optional gradient) from the colour
picker. Download. http://localhost:3000/gallery shows every shape on one sheet.

Tiles are magnified patches of a real QR, not whole codes: a 25-module grid squeezed into a
150 px box turns every shape into mush. Dot tiles show an 8-module data patch (clear of the
finder patterns and timing rows), eye tiles show one finder pattern. All tiles use the same
payload, so the module layout is identical between them and the only thing that changes is
the shape.

## Four things to choose

There is no preset layer. A look is exactly what you ask for:

| Knob | Parameter | Values |
|---|---|---|
| Dot (module) shape | `dotStyle` | 22 shapes — see below |
| Eye (finder) shape | `eyeStyle` | 21 shapes — see below |
| Ink colour | `fg` (+ `fg2`, `gradientAngle`, `useGrad`) | any hex |
| Background | `bg` | any hex, or `transparent` |
| Ink weight | `dotScale` | `null` = measured auto per shape, or 0.8–1.7 |
| Preview zoom | `crop` | `"x,y,w"` in module units — magnified patch (tiles only) |

```bash
curl "http://localhost:3000/api/qr?fn=Jane%20Doe&tel=%2B81-90-1234-5678&email=jane@example.com&dotStyle=dots&eyeStyle=circle&fg=%230d47a1&bg=%23ffffff&size=1024&format=png" -o card.png
```

```bash
curl -X POST http://localhost:3000/api/qr -H 'Content-Type: application/json' \
  -d '{"vcard":{"fn":"Jane Doe","tel":"+81-90-1234-5678","note":"Open for freelance work."},
       "dotStyle":"heart","eyeStyle":"classy-rounded","fg":"#16213e","bg":"#ffffff",
       "format":"png","size":1024}' --output card.png
```

Everything is decoded back with jsQR in `npm run verify` — the same render path the API
serves, at 1024 px and 400 px. Shapes that a strict reader rejects stay available but are
badged `decorative` in the picker, so you know to test on a phone before printing.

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

The gallery renders **live from the API** — every dot style and every eye style, each tile
click-through to a 1024 px version, with a tier badge from the decode test below. The same sheets are also committed as PNGs: `samples/gallery-dots.png` and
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

## Shape previews (`crop`)

`crop=x,y,w` rewrites only the SVG `viewBox`, so you get a magnified patch of the same
drawing — used by the pickers and `/gallery` so shapes can be judged at a glance:

```bash
curl "http://localhost:3000/api/qr?payload=HELLO&dotStyle=heart&crop=11,11,8&size=300&format=svg" -o dot-preview.svg
curl "http://localhost:3000/api/qr?payload=HELLO&eyeStyle=flower&crop=2,2,11&size=300&format=svg" -o eye-preview.svg
```

Every shape also gets a measured **dotScale window** (`npm run verify` sweeps 0.8-1.7
against a dense card at both sizes and records which values decode), served as
`dotScaleWindows` from `/api/styles` and used by the page's Dot size control to warn in red
when you drag past what was proven to scan. Windows are lists, not ranges, because some
shapes are genuinely non-contiguous — `rounded` decodes at 1.4 and 1.6 but not 1.5.
`ring`, `star`, `star4` and `cross` have no scale in that range that decodes, which is why
they are badged decorative.

Bad or out-of-range crops fall back to the whole code. It never affects downloads: the demo
page keeps `crop` out of the download/preview requests.

Near-square shapes were pulled further apart so they are distinguishable when small:
`rounded` radius 0.20 → 0.28, `extra-rounded` 0.35 → 0.50, and `squircle` now uses a steeper
superellipse (n = 5). `npm run verify` still measures every shape safe.

## Crisp PNG output

PNGs are rasterised at the smallest size that is a whole number of modules (requested
1024 px on a 57-module grid renders 1026 px — 18 px per module). Fractional module widths
are what make thin shapes (heart, diamond, triangle) drop out on one size and work on
another, so the renderer snaps instead. The size you actually got is in the
`X-QR-Rendered-Size` response header; SVG is unaffected (vector).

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
lib/gallery.js      /gallery page builder
lib/scan-profiles.json  measured decode tiers (npm run verify)
scripts/gallery.js  contact sheets + per-style PNGs
scripts/showcase.js samples/*.png
scripts/verify.js   decode test: every shape + logo occlusion (writes lib/scan-profiles.json)
public/index.html   demo page: magnified dot/eye pickers, dot-size slider, colour picker
samples/            committed example outputs
```

Adding a shape: drop a `(cx, cy, r) => pathData` entry in `SHAPES` (lib/qr.js), add its
name to `DOT_STYLES` / `EYE_STYLES`, and (for eyes) one line in `EYE_SPEC` describing the
outer / gap / centre layers. Then `npm run samples && npm run verify`.

PNG export needs the optional `@resvg/resvg-js` package
(`npm install @resvg/resvg-js`); SVG export works without it.

