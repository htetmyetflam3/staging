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
const { PRESETS } = require('../lib/presets');
const { svgToPng } = require('../lib/png');

const PAYLOADS = {
  vcard: [
    'BEGIN:VCARD', 'VERSION:3.0', 'FN:Alex Morgan', 'N:Morgan;Alex;;;', 'ORG:Acme Studio',
    'TITLE:Product Designer', 'TEL;TYPE=CELL:+81-90-0000-0000', 'EMAIL;TYPE=INTERNET:alex@example.com',
    'URL:https://example.com/alex', 'END:VCARD',
  ].join('\r\n'),
  url: 'https://example.com/card/alex-morgan?src=qr',
};

const NATIVE = 1200;
const SMALL = 420;

/** Area-average downsample of an RGBA PNG buffer. */
function downscale(img, factor) {
  const w = Math.floor(img.width / factor);
  const h = Math.floor(img.height / factor);
  const out = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, n = 0;
      for (let dy = 0; dy < factor; dy++) {
        for (let dx = 0; dx < factor; dx++) {
          const i = ((y * factor + dy) * img.width + (x * factor + dx)) * 4;
          r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; n++;
        }
      }
      const o = (y * w + x) * 4;
      out.data[o] = r / n; out.data[o + 1] = g / n; out.data[o + 2] = b / n; out.data[o + 3] = 255;
    }
  }
  return out;
}

function decode(img, expect) {
  const res = jsQR(new Uint8ClampedArray(img.data), img.width, img.height);
  return !!res && res.data === expect;
}

function probe(opts, payload) {
  const { svg } = renderQR(payload, { ...opts, size: NATIVE });
  const img = PNG.sync.read(svgToPng(svg, NATIVE));
  const native = decode(img, payload);
  const small = decode(downscale(img, Math.floor(NATIVE / SMALL)), payload);
  return { native, small };
}

const tierFor = (best) => (best.small ? 'safe' : best.native ? 'ok' : 'decorative');

function measure(label, opts, payload = PAYLOADS.vcard) {
  const a = probe(opts, payload);
  const b = probe(opts, PAYLOADS.url);
  const native = a.native || b.native;
  const small = a.small || b.small;
  const tier = tierFor({ native, small });
  console.log(
    `${tier.padEnd(11)} ${label.padEnd(20)} native:${a.native ? 'y' : 'n'}/${b.native ? 'y' : 'n'}` +
    `  small:${a.small ? 'y' : 'n'}/${b.small ? 'y' : 'n'}`
  );
  return tier;
}

const results = { generatedBy: 'node scripts/verify.js', decoder: 'jsQR (strict global threshold)', dot: {}, eye: {} };

console.log('--- dot styles ---');
for (const d of DOT_STYLES) results.dot[d] = measure(`dot:${d}`, { dotStyle: d, eyeStyle: 'rounded' });

console.log('--- eye styles ---');
for (const e of EYE_STYLES) results.eye[e] = measure(`eye:${e}`, { eyeStyle: e, dotStyle: 'rounded' });

console.log('--- logo occlusion ---');
const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
for (const [label, o] of [
  ['logo 20%', { logo: LOGO, logoSize: 0.2 }],
  ['logo 26%', { logo: LOGO, logoSize: 0.26 }],
  ['logo 32%', { logo: LOGO, logoSize: 0.32 }],
]) results[' ' + label] = { note: measure(label, { dotStyle: 'rounded', eyeStyle: 'classy-rounded', ...o }) };

console.log('--- presets (both payloads, both sizes) ---');
let presetPass = 0;
for (const p of PRESETS) {
  const a = probe(p.options, PAYLOADS.vcard);
  const b = probe(p.options, PAYLOADS.url);
  const ok = a.native && a.small && b.native && b.small;
  if (ok) presetPass++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${p.id.padEnd(16)} ${p.dotStyle}/${p.eyeStyle}`);
}
console.log(`presets: ${presetPass}/${PRESETS.length} pass`);

if (!process.argv.includes('--no-json')) {
  const out = path.join(__dirname, '..', 'lib', 'scan-profiles.json');
  fs.writeFileSync(out, JSON.stringify(results, null, 2) + '\n');
  console.log(`\nwrote ${path.relative(process.cwd(), out)}`);
}

results.presets = Object.fromEntries(PRESETS.map((p) => [p.id, p.tier]));
const counts = { safe: 0, ok: 0, decorative: 0 };
for (const t of Object.values(results.dot)) counts[t]++;
for (const t of Object.values(results.eye)) counts[t]++;
console.log(`tiers: ${counts.safe} safe, ${counts.ok} ok, ${counts.decorative} decorative`);
