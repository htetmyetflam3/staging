'use strict';

/**
 * Styled QR (vCard) backend.
 *
 *   POST /api/qr   JSON body  -> SVG or PNG file
 *   GET  /api/qr   query params -> SVG or PNG file (handy for <img> / browser)
 *   GET  /api/vcard             -> vCard text (preview the payload)
 *   GET  /api/styles            -> available styling options + measured tiers
 *   GET  /gallery               -> browsable sheet of every dot / eye style
 *   GET  /api/health            -> { ok, png, store }
 *
 * Payload: either `payload` (raw string) or `vcard` (object, see lib/vcard.js).
 * Styling options: see DEFAULTS in lib/qr.js.
 */

const express = require('express');
const path = require('path');
const { renderQR, DOT_STYLES, EYE_STYLES, EC_LEVELS, DEFAULTS, DOT_AUTO_SCALE, BRIDGE_AUTO } = require('./lib/qr');
const { buildVCard } = require('./lib/vcard');
const { BY_KEY: SOCIAL_KEYS, SERVICES: SOCIAL_SERVICES } = require('./lib/social');
const { svgToPng, crispSize, crispSvg, hasPngSupport } = require('./lib/png');
const { galleryHTML } = require('./lib/gallery');
const { router: cardsRouter } = require('./lib/cards');
const store = require('./lib/store');
const storeDriver = store.driver;

// Measured decode tiers from `node scripts/verify.js` (missing file = no tiers).
let SCAN_PROFILES = null;
try { SCAN_PROFILES = require('./lib/scan-profiles.json'); } catch (_) {}

const app = express();
// Behind Vercel's edge the real client IP / protocol arrive as forwarded headers.
app.set('trust proxy', 1);
app.use(express.json({ limit: '12mb' })); // room for base64 logos
app.use(express.urlencoded({ extended: false })); // sign-in / sign-up forms post urlencoded
app.use(express.static(path.join(__dirname, 'public'), {
  // HTML must never be cached, or an edited page can look broken in a preview tab.
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-store');
  },
}));

const STYLE_KEYS = [
  'ecLevel', 'dotStyle', 'eyeStyle', 'dotScale', 'bridge', 'fg', 'fg2', 'gradientAngle',
  'bg', 'quietZone', 'size', 'logo', 'logoSize', 'logoBg', 'crop',
  'logoBgColor', 'logoPadding', 'logoShape',
];

/**
 * Build the option set from the request. There is no preset layer: a look is
 * exactly what you ask for — dotStyle + eyeStyle + fg/fg2 + bg (+ knobs).
 */
function pickStyle(src) {
  const out = {};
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

  // Social profiles: either `social` as an object, or one flat param per
  // service (?linkedin=handle&github=handle), which is what the builder sends.
  const social = {};
  let hasSocial = false;
  if (src.social && typeof src.social === 'object') { Object.assign(social, src.social); hasSocial = true; }
  for (const key of SOCIAL_KEYS.keys()) {
    if (typeof src[key] === 'string' && src[key] !== '') { social[key] = src[key]; hasSocial = true; }
  }
  if (hasSocial) vcard.social = social;

  if (vcard.fn || vcard.tel || vcard.email || hasSocial) return buildVCard(vcard);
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
      // PNG is rasterised at the nearest whole-module size (crisper, more reliable scans),
      // so tell the caller what it actually got.
      res.set('X-QR-Rendered-Size', String(crispSize(svg, options.size)));
      res.type('image/png').send(png);
    } else {
      // declare a size whose module width is a whole number of pixels
      const out = crispSvg(svg, options.size);
      res.set('X-QR-Rendered-Size', String(crispSize(svg, options.size)));
      res.type('image/svg+xml').send(out);
    }
  } catch (err) {
    // qrcode-generator throws plain strings (e.g. "code length overflow")
    res.status(400).json({ error: String((err && err.message) || err) });
  }
}

app.get('/api/health', (_req, res) => res.json({ ok: true, png: hasPngSupport(), store: storeDriver.name }));

app.get('/api/styles', (_req, res) =>
  res.json({
    dotStyles: DOT_STYLES,
    eyeStyles: EYE_STYLES,
    dotCount: DOT_STYLES.length,
    eyeCount: EYE_STYLES.length,
    ecLevels: EC_LEVELS,
    defaults: DEFAULTS,
    dotAutoScale: DOT_AUTO_SCALE,
    dotScaleWindows: SCAN_PROFILES ? SCAN_PROFILES.dotWindow || null : null,
    bridgeAuto: BRIDGE_AUTO,
    social: SOCIAL_SERVICES.map(({ key, label, hint, example, hosts }) =>
      ({ key, label, prefix: hint, example, hosts })),
    tiers: SCAN_PROFILES ? { dot: SCAN_PROFILES.dot, eye: SCAN_PROFILES.eye, decoder: SCAN_PROFILES.decoder } : null,
    safe: { dot: ['square', 'rounded', 'dots', 'extra-rounded', 'squircle'], eye: ['square', 'rounded', 'circle', 'extra-rounded'] },
    notes: [
      'Set fg2 to get a linear gradient (fg -> fg2) at gradientAngle degrees.',
      'bg: "transparent" removes the background (finder gaps stay white for contrast).',
      'logo: data URI image, centered. When a logo is set and ecLevel is omitted, ecLevel defaults to H.',
      'logoSize is a fraction of the QR body (0.22 = 22%). Keep it <= 0.3 for reliable scanning.',
      'dotScale: null = auto. Sparse shapes (star, heart, clover, cross, triangle) are enlarged by the factor in dotAutoScale so they still scan; set 1 to disable, up to 1.5 for heavier ink.',
      'Social profiles: send ?linkedin=handle&github=handle (or vcard.social) — stored as X-SOCIALPROFILE in the vCard.',
      'Browsable preview of every style: GET /gallery',
    ],
  })
);

// Browsable sheet of every dot / eye style — no screenshots needed.
app.get('/gallery', (_req, res) => res.type('html').send(galleryHTML()));

app.get('/api/vcard', (req, res) => {
  const payload = resolvePayload(req.query);
  if (!payload) return res.status(400).json({ error: 'Provide vCard fields, e.g. ?fn=Jane%20Doe&tel=+81...' });
  // text/vcard (not text/plain) is what makes a phone offer "Add Contact".
  res.type('text/vcard; charset=utf-8').send(payload);
});

app.get('/api/qr', (req, res) => sendQR(res, req.query));
app.post('/api/qr', (req, res) => sendQR(res, req.body || {}));

// Accounts, saved cards and the public /c/:handle pages.
app.use(cardsRouter());

// Last-resort net: a rejected promise from middleware must not kill a warm instance.
process.on('unhandledRejection', (err) => console.error('[qrad] unhandled rejection:', (err && err.stack) || err));

app.use((err, req, res, next) => {
  // Expected rejections (400 validation, 401/403, 404) are responses, not incidents.
  if (!err || !err.status || err.status >= 500) console.error('[qrad] request failed:', (err && err.stack) || String(err));
  if (res.headersSent) return next(err);
  const status = Number(err && err.status) || 500;
  if (!String(req.path).startsWith('/api/')) {
    return res.status(status).type('html').send(
      '<!doctype html><meta charset=utf-8><title>qrad error</title>' +
      '<body style="font:15px system-ui;padding:40px;max-width:640px;margin:auto">' +
      '<h1 style="font-size:20px">Something went wrong</h1>' +
      '<p style="color:#64748b">' + String(status) + ' — ' +
      String((err && err.message) || 'internal error').replace(/[<>&]/g, '') +
      '</p><p><a href="/">Back to the builder</a></p>');
  }
  res.status(status).json({ error: status >= 500 ? 'Internal error.' : String((err && err.message) || err) });
});

const PORT = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`qrad listening on http://0.0.0.0:${PORT} (PNG: ${hasPngSupport() ? 'yes' : 'no'}, store: ${store.driver.name})`);
    if (store.driver.name !== 'vercel-kv' && process.env.VERCEL) {
      console.warn('[qrad] running on Vercel with the file store: accounts and cards vanish on the next cold start. Set KV_REST_API_URL + KV_REST_API_TOKEN.');
    }
  });
}

module.exports = app;
