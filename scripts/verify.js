'use strict';

/**
 * Scan-reliability measurement.
 *
 * Renders every dot style and every eye style, then decodes each image twice:
 *   1. native  — 1200 px raster (screen / close-up scan)
 *   2. small   — area-averaged down to 420 px (simulates a distant print scan)
 *
 * Decoding uses jsQR, whose global-threshold binarizer is deliberately stricter
 * than the adaptive binarizers in Android/iOS scanners — so a PASS here means
 * the style is safe even for weak readers.
 *
 *   node scripts/verify.js            print table + write lib/scan-profiles.json
 *   node scripts/verify.js --no-json  print only
 */

const fs = require('fs');
const path = require('path');
const jsQR = require('jsqr');
const { PNG } = require('pngjs');
const { renderQR, DOT_STYLES, EYE_STYLES } = require('../lib/qr');
const { svgToPng } = require('../lib/png');

const PAYLOADS = {
  vcard: [
    'BEGIN:VCARD', 'VERSION:3.0', 'FN:Alex Morgan', 'N:Morgan;Alex;;;', 'ORG:Acme Studio',
    'TITLE:Product Designer', 'TEL;TYPE=CELL:+81-90-0000-0000', 'EMAIL;TYPE=INTERNET:alex@example.com',
    'URL:https://example.com/alex', 'END:VCARD',
  ].join('\r\n'),
  url: 'https://example.com/card/alex-morgan?src=qr',
  // A dense card with a NOTE — a realistic worst case: higher QR version, tighter modules.
  busy: [
    'BEGIN:VCARD', 'VERSION:3.0', 'FN:Ei Myat Phyo', 'N:Phyo;Ei Myat;;;', 'ORG:Example Co',
    'TITLE:CTO', 'TEL;TYPE=CELL:+95-9-4123-456', 'EMAIL;TYPE=INTERNET:ei.myat.phyo@example.com',
    'URL:https://example.com/jane',
    'NOTE:Hi! Save my card and call me anytime. Open for freelance work.', 'END:VCARD',
  ].join('\r\n'),
};

// Measured the way the API actually serves them: rasterise at the requested
// pixel size (lib/png.js snaps it to whole modules) and decode each render.
const NATIVE = 1024;
const SMALL = 400;

function decode(img, expect) {
  const res = jsQR(new Uint8ClampedArray(img.data), img.width, img.height);
  return !!res && res.data === expect;
}

function probe(opts, payload) {
  const { svg } = renderQR(payload, { ...opts, size: NATIVE });
  const native = decode(PNG.sync.read(svgToPng(svg, NATIVE)), payload);
  const { svg: svgSmall } = renderQR(payload, { ...opts, size: SMALL });
  const small = decode(PNG.sync.read(svgToPng(svgSmall, SMALL)), payload);
  return { native, small };
}

const tierFor = (best) => (best.small ? 'safe' : best.native ? 'ok' : 'decorative');

/**
 * Conservative by design: a shape is only `safe` if it decodes on EVERY payload.
 * An earlier `||` here badged shapes safe that fail on a dense card (e.g. one with a NOTE).
 */
function measure(label, opts) {
  const runs = Object.entries(PAYLOADS).map(([k, payload]) => [k, probe(opts, payload)]);
  const native = runs.every(([, r]) => r.native);
  const small = runs.every(([, r]) => r.small);
  const tier = tierFor({ native, small });
  const cell = (pick) => runs.map(([k, r]) => `${k}:${r[pick] ? 'y' : 'n'}`).join(' ');
  console.log(`${tier.padEnd(11)} ${label.padEnd(20)} native[${cell('native')}]  small[${cell('small')}]`);
  return tier;
}

const results = { generatedBy: 'node scripts/verify.js', decoder: 'jsQR (strict global threshold)', dot: {}, eye: {} };

console.log('--- dot styles ---');
for (const d of DOT_STYLES) results.dot[d] = measure(`dot:${d}`, { dotStyle: d, eyeStyle: 'rounded' });

console.log('--- eye styles ---');
for (const e of EYE_STYLES) results.eye[e] = measure(`eye:${e}`, { eyeStyle: e, dotStyle: 'rounded' });

/**
 * Which dotScale values actually decode, per shape. The UI warns when the slider
 * leaves this set, because "bigger dots" past a point merges neighbouring modules
 * and below it thins the shape until a reader gives up.
 */
console.log('--- dotScale windows (dense card, both sizes) ---');
results.dotWindow = {};
const SCALES = [0.8, 0.9, 1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7];
for (const d of DOT_STYLES) {
  const ok = SCALES.filter((ds) => {
    const r = probe({ dotStyle: d, eyeStyle: 'rounded', dotScale: ds }, PAYLOADS.busy);
    return r.native && r.small;
  });
  results.dotWindow[d] = ok;
  console.log(`${ok.length ? 'ok  ' : 'none'} ${d.padEnd(14)} ${ok.length ? ok.join(' ') : 'no scale in 0.8-1.7 decodes'}`);
}

console.log('--- logo occlusion ---');
const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
for (const [label, o] of [
  ['logo 20%', { logo: LOGO, logoSize: 0.2 }],
  ['logo 26%', { logo: LOGO, logoSize: 0.26 }],
  ['logo 32%', { logo: LOGO, logoSize: 0.32 }],
]) results[' ' + label] = { note: measure(label, { dotStyle: 'rounded', eyeStyle: 'classy-rounded', ...o }) };


if (!process.argv.includes('--no-json')) {
  const out = path.join(__dirname, '..', 'lib', 'scan-profiles.json');
  fs.writeFileSync(out, JSON.stringify(results, null, 2) + '\n');
  console.log(`\nwrote ${path.relative(process.cwd(), out)}`);
}

const counts = { safe: 0, ok: 0, decorative: 0 };
for (const t of Object.values(results.dot)) counts[t]++;
for (const t of Object.values(results.eye)) counts[t]++;
console.log(`tiers: ${counts.safe} safe, ${counts.ok} ok, ${counts.decorative} decorative`);
