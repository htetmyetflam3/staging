'use strict';

/**
 * Styled QR (vCard) backend.
 *
 *   POST /api/qr   JSON body  -> SVG or PNG file
 *   GET  /api/qr   query params -> SVG or PNG file (handy for <img> / browser)
 *   GET  /api/vcard             -> vCard text (preview the payload)
 *   GET  /api/styles            -> available styling options + measured tiers
 *   GET  /gallery               -> browsable sheet of every dot / eye style
 *   GET  /api/health            -> { ok, png }
 *
 * Payload: either `payload` (raw string) or `vcard` (object, see lib/vcard.js).
 * Styling options: see DEFAULTS in lib/qr.js.
 */

const express = require('express');
const path = require('path');
const { renderQR, DOT_STYLES, EYE_STYLES, EC_LEVELS, DEFAULTS, DOT_AUTO_SCALE, BRIDGE_AUTO } = require('./lib/qr');
const { buildVCard } = require('./lib/vcard');
const { svgToPng, hasPngSupport } = require('./lib/png');
const { galleryHTML } = require('./lib/gallery');
const { PRESETS, BY_ID, groups } = require('./lib/presets');

// Measured decode tiers from `node scripts/verify.js` (missing file = no tiers).
let SCAN_PROFILES = null;
try { SCAN_PROFILES = require('./lib/scan-profiles.json'); } catch (_) {}

const app = express();
app.use(express.json({ limit: '12mb' })); // room for base64 logos
app.use(express.static(path.join(__dirname, 'public')));

const STYLE_KEYS = [
  'ecLevel', 'dotStyle', 'eyeStyle', 'dotScale', 'bridge', 'fg', 'fg2', 'gradientAngle',
  'bg', 'quietZone', 'size', 'logo', 'logoSize', 'logoBg',
  'logoBgColor', 'logoPadding', 'logoShape',
];

/**
 * Build the option set. A named preset provides the base look and any option
 * passed explicitly wins over it, so `?preset=corporate-blue&fg=%23000` works.
 */
function pickStyle(src) {
  const out = {};
  const preset = src.preset ? BY_ID.get(String(src.preset)) : null;
  if (src.preset && !preset) {
    throw new Error(`Unknown preset "${src.preset}". See GET /api/presets.`);
  }
  if (preset) Object.assign(out, preset.options);
  for (const k of STYLE_KEYS) {
    if (src[k] !== undefined) out[k] = src[k];
  }
  // coerce numerics that arrive as query strings (null/'' stay unset -> auto)
  for (const k of ['gradientAngle', 'quietZone', 'size', 'logoSize', 'logoPadding', 'dotScale', 'bridge']) {
    if (out[k] != null && out[k] !== '') out[k] = Number(out[k]);
  }
  for (const k of ['logoBg']) {
    if (out[k] !== undefined) out[k] = out[k] === true || out[k] === 'true' || out[k] === '1';
  }
  return out;
}

function resolvePayload(src) {
  if (src.payload != null && src.payload !== '') return String(src.payload);
  if (src.vcard && typeof src.vcard === 'object') return buildVCard(src.vcard);
  // flat vCard fields as query params, e.g. ?fn=Jane&tel=+81...
  const vcardKeys = ['fn', 'n', 'nickname', 'bday', 'org', 'title', 'role', 'tel', 'email', 'url', 'adr', 'note', 'uid'];
  const vcard = {};
  for (const k of vcardKeys) if (src[k] !== undefined) vcard[k] = src[k];
  if (vcard.fn || vcard.tel || vcard.email) return buildVCard(vcard);
  return null;
}

function sendQR(res, src) {
  const payload = resolvePayload(src);
  if (!payload) {
    return res.status(400).json({ error: 'Provide `payload` (string) or `vcard` (object).' });
  }
  const format = String(src.format || 'svg').toLowerCase();
  if (!['svg', 'png'].includes(format)) {
    return res.status(400).json({ error: 'format must be "svg" or "png".' });
  }
  try {
    const { svg, modules, version, options } = renderQR(payload, pickStyle(src));
    res.set('X-QR-Modules', String(modules));
    res.set('X-QR-Version', String(version));
    if (format === 'png') {
      const png = svgToPng(svg, options.size);
      res.type('image/png').send(png);
    } else {
      res.type('image/svg+xml').send(svg);
    }
  } catch (err) {
    // qrcode-generator throws plain strings (e.g. "code length overflow")
    res.status(400).json({ error: String((err && err.message) || err) });
  }
}

app.get('/api/health', (_req, res) => res.json({ ok: true, png: hasPngSupport() }));

app.get('/api/styles', (_req, res) =>
  res.json({
    dotStyles: DOT_STYLES,
    eyeStyles: EYE_STYLES,
    dotCount: DOT_STYLES.length,
    eyeCount: EYE_STYLES.length,
    ecLevels: EC_LEVELS,
    defaults: DEFAULTS,
    dotAutoScale: DOT_AUTO_SCALE,
    bridgeAuto: BRIDGE_AUTO,
    tiers: SCAN_PROFILES ? { dot: SCAN_PROFILES.dot, eye: SCAN_PROFILES.eye, decoder: SCAN_PROFILES.decoder } : null,
    safe: { dot: ['square', 'rounded', 'dots', 'extra-rounded', 'squircle'], eye: ['square', 'rounded', 'circle', 'extra-rounded'] },
    notes: [
      'Set fg2 to get a linear gradient (fg -> fg2) at gradientAngle degrees.',
      'bg: "transparent" removes the background (finder gaps stay white for contrast).',
      'logo: data URI image, centered. When a logo is set and ecLevel is omitted, ecLevel defaults to H.',
      'logoSize is a fraction of the QR body (0.22 = 22%). Keep it <= 0.3 for reliable scanning.',
      'dotScale: null = auto. Sparse shapes (star, heart, clover, cross, triangle) are enlarged by the factor in dotAutoScale so they still scan; set 1 to disable, up to 1.5 for heavier ink.',
      'Browsable preview of every style: GET /gallery',
    ],
  })
);

// Named looks: one parameter instead of assembling shapes + colours yourself.
app.get('/api/presets', (req, res) => {
  const mode = String(req.query.grouped || '').toLowerCase();
  if (mode === '1' || mode === 'true') {
    return res.json({ count: PRESETS.length, groups: groups(), sizes: { preview: 190, export: 1024 } });
  }
  res.json({
    count: PRESETS.length,
    presets: PRESETS.map((p) => ({
      id: p.id, name: p.name, group: p.group, tier: p.tier,
      dotStyle: p.dotStyle, eyeStyle: p.eyeStyle, options: p.options,
    })),
  });
});

// Browsable sheet of every dot / eye style — no screenshots needed.
app.get('/gallery', (_req, res) => res.type('html').send(galleryHTML()));

app.get('/api/vcard', (req, res) => {
  const payload = resolvePayload(req.query);
  if (!payload) return res.status(400).json({ error: 'Provide vCard fields, e.g. ?fn=Jane%20Doe&tel=+81...' });
  res.type('text/plain; charset=utf-8').send(payload);
});

app.get('/api/qr', (req, res) => sendQR(res, req.query));
app.post('/api/qr', (req, res) => sendQR(res, req.body || {}));

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Styled QR backend listening on http://0.0.0.0:${PORT} (PNG: ${hasPngSupport() ? 'yes' : 'no'})`);
});
