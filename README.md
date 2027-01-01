# Styled QR — vCard QR backend

A small Node.js backend that renders **fully styled QR codes** — the dot style,
eye style, colors, gradients and logo options that Android QR apps usually
put behind a paywall are all free here. It specializes in **vCard** payloads
(digital business cards) but can encode any text.

Output is a resolution-independent **SVG** (or rasterized **PNG**), so you can
drop the QR onto your own templates in any image editor — no template system
needed.

## Quick start

```bash
npm install
npm start          # http://localhost:3000
```

Open http://localhost:3000 for a demo page with every styling option.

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

### `GET /api/styles` — list all available options and defaults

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

## Styling options

| Option | Values | Default | Description |
|---|---|---|---|
| `dotStyle` | `square`, `rounded`, `dots`, `extra-rounded`, `diamond`, `cross` | `square` | Shape of the data modules |
| `eyeStyle` | `square`, `rounded`, `circle`, `diamond`, `leaf`, `dot` | `square` | Shape of the 3 finder patterns |
| `fg` | CSS color | `#000000` | Foreground (module) color |
| `fg2` | CSS color | — | If set, modules use a linear gradient `fg → fg2` |
| `gradientAngle` | 0–360 | `45` | Gradient direction (0 = left→right, 90 = top→bottom) |
| `bg` | CSS color or `transparent` | `#ffffff` | Background. `transparent` removes it (finder gaps stay white for contrast) |
| `quietZone` | modules | `4` | White margin around the QR |
| `ecLevel` | `L`, `M`, `Q`, `H` | `M` | Error-correction level. Auto-`H` when a logo is used |
| `size` | px | `1024` | Output size (SVG width/height, PNG raster size) |
| `format` | `svg`, `png` | `svg` | Output format |
| `logo` | data URI | — | Center logo image, e.g. `data:image/png;base64,…` |
| `logoSize` | 0–0.4 | `0.22` | Logo size as a fraction of the QR body |
| `logoBg` | bool | `true` | White rounded backdrop behind the logo |
| `logoBgColor` | CSS color | `#ffffff` | Backdrop color |
| `logoPadding` | fraction | `0.02` | Backdrop padding around the logo |
| `logoShape` | `rounded`, `square`, `circle` | `rounded` | Logo clipping shape |

## Scannability notes

- **Logo:** keep `logoSize` ≤ ~0.3. A logo occludes modules; error correction
  `H` (auto-selected when a logo is present) recovers up to ~30% damage.
- **Styling:** `dots`, `diamond` and `cross` modules shrink the dark area —
  use them on high-contrast color pairs (dark on white) and test with your
  phone before printing.
- **Quiet zone:** keep at least 2 modules; 4 is the standard.
- **PNG size:** 1024 px is plenty for print at typical card sizes; SVG is
  infinitely scalable — prefer SVG for print templates.

## Project layout

```
server.js        Express API (endpoints above)
lib/qr.js        QR matrix + styled SVG renderer (dot/eye styles, gradient, logo)
lib/vcard.js     vCard 3.0 builder (escaping, line folding)
lib/png.js       SVG -> PNG via resvg (optional dependency)
public/index.html  demo page with all options
samples/         example outputs
```

PNG export needs the optional `@resvg/resvg-js` package
(`npm install @resvg/resvg-js`); SVG export works without it.
