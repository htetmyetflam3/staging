'use strict';

/**
 * Preset tuner: for presets that fail the decode test, search small variations
 * (module scale, connector bars, gradient off/on, alternative eye) and report
 * the first variant that passes BOTH full-size and downscaled decoding.
 *
 *   node scripts/tune-presets.js
 */

const jsQR = require('jsqr');
const { PNG } = require('pngjs');
const { renderQR } = require('../lib/qr');
const { svgToPng } = require('../lib/png');
const { PRESETS } = require('../lib/presets');

const DENSE = [
  'BEGIN:VCARD', 'VERSION:3.0', 'FN:Alex Morgan', 'N:Morgan;Alex;;;', 'ORG:Acme Studio',
  'TITLE:Product Designer', 'TEL;TYPE=CELL:+81-90-0000-0000', 'TEL;TYPE=WORK:+81-3-0000-0000',
  'EMAIL;TYPE=INTERNET:alex@example.com', 'URL:https://example.com/alex', 'END:VCARD',
].join('\r\n');
const SHORT = 'https://example.com/card/alex-morgan';

const downscale = (img, f) => {
  const w = Math.floor(img.width / f), h = Math.floor(img.height / f);
  const out = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let dy = 0; dy < f; dy++) for (let dx = 0; dx < f; dx++) {
      const i = ((y * f + dy) * img.width + (x * f + dx)) * 4;
      r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; n++;
    }
    const q = (y * w + x) * 4;
    out.data[q] = r / n; out.data[q + 1] = g / n; out.data[q + 2] = b / n; out.data[q + 3] = 255;
  }
  return out;
};

const passes = (opts, payload) => {
  try {
    const { svg } = renderQR(payload, { ...opts, size: 1200 });
    const img = PNG.sync.read(svgToPng(svg, 1200));
    const a = jsQR(new Uint8ClampedArray(img.data), img.width, img.height);
    if (!a || a.data !== payload) return false;
    const small = downscale(img, Math.floor(1200 / 420));
    const b = jsQR(new Uint8ClampedArray(small.data), small.width, small.height);
    return !!b && b.data === payload;
  } catch (_) { return false; }
};

const safeEyes = ['square', 'rounded', 'extra-rounded', 'squircle', 'circle', 'dot', 'classy', 'classy-rounded', 'ring'];

const VARIANTS = (p) => {
  const base = p.options;
  const out = [];
  for (const sc of [1.15, 1.3, 1.45, 1]) {
    for (const br of [0, 0.25, 0.4]) {
      out.push({ ...base, dotScale: sc, bridge: br });
      if (base.fg2) out.push({ ...base, dotScale: sc, bridge: br, fg2: null });
    }
  }
  for (const eye of safeEyes) {
    for (const sc of [1.15, 1.3, 1]) out.push({ ...base, eyeStyle: eye, dotScale: sc });
  }
  return out;
};

let fixed = 0, unfixed = 0;
for (const p of PRESETS) {
  if (passes(p.options, DENSE) && passes(p.options, SHORT)) {
    console.log(`OK       ${p.id}`);
    continue;
  }
  const hit = VARIANTS(p).find((o) => passes(o, DENSE) && passes(o, SHORT));
  if (hit) {
    const diff = Object.keys(hit).filter((k) => String(hit[k]) !== String(p.options[k]));
    console.log(`TUNED    ${p.id.padEnd(16)} -> ${diff.map((k) => `${k}:${hit[k]}`).join(' ')}`);
    p.options = hit;
    p.dotStyle = hit.dotStyle;
    p.eyeStyle = hit.eyeStyle;
    fixed++;
  } else {
    console.log(`UNFIXED  ${p.id}  (needs a different shape pair)`);
    unfixed++;
  }
}
console.log(`\n${fixed} tuned, ${unfixed} unfixed`);
if (fixed) {
  console.log('\n// paste into lib/presets.js as needed:');
  for (const p of PRESETS) {
    const o = p.options;
    const bits = [`'${p.dotStyle}'`, `'${p.eyeStyle}'`,
      `{ fg: '${o.fg}'${o.fg2 ? `, fg2: '${o.fg2}'` : ''}${o.bg !== '#ffffff' ? `, bg: '${o.bg}'` : ''}${o.gradientAngle !== 45 ? `, angle: ${o.gradientAngle}` : ''} }`];
    const ex = {};
    if (o.dotScale != null && o.dotScale !== 1) ex.dotScale = o.dotScale;
    if (o.bridge) ex.bridge = o.bridge;
    if (Object.keys(ex).length) bits.push(JSON.stringify(ex));
    console.log(`  P('${p.id}', '${p.name}', '${p.group}', ${bits.join(', ')})`);
  }
}
