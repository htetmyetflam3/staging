'use strict';

/**
 * Showcase samples — regenerates samples/*.png with the current renderer.
 *   node scripts/showcase.js
 */

const fs = require('fs');
const path = require('path');
const { renderQR } = require('../lib/qr');
const { buildVCard } = require('../lib/vcard');
const { svgToPng, svgToPngNative } = require('../lib/png');

const OUT = path.join(__dirname, '..', 'samples');

const CARD = buildVCard({
  fn: 'Jane Doe',
  tel: '+81-90-1234-5678',
  email: 'jane@example.com',
  org: 'Acme Inc',
  title: 'CTO',
});
const SHORT = buildVCard({ fn: 'Jane Doe', tel: '+81-90-1234-5678', email: 'jane@example.com' });

/** Make a small test logo (rounded square + circle) as a data URI. */
function makeLogo() {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">' +
    '<rect width="64" height="64" rx="14" fill="#e53935"/>' +
    '<circle cx="32" cy="32" r="13" fill="#ffffff"/></svg>';
  return 'data:image/png;base64,' + svgToPng(svg, 64).toString('base64');
}

const LOGO = makeLogo();

const SHOTS = [
  ['vcard-square.png', SHORT, { dotStyle: 'square', eyeStyle: 'square' }],
  ['vcard-dots-gradient.png', SHORT, { dotStyle: 'dots', eyeStyle: 'circle', fg: '#0d47a1', fg2: '#00acc1' }],
  ['vcard-leaf-eyes.png', CARD, { dotStyle: 'rounded', eyeStyle: 'leaf', fg: '#b71c1c', bg: '#fff5f5' }],
  ['vcard-logo.png', CARD, { dotStyle: 'rounded', eyeStyle: 'classy-rounded', fg: '#16213e', logo: LOGO, logoSize: 0.24 }],
  ['vcard-heart-gradient.png', SHORT, { dotStyle: 'heart', eyeStyle: 'heart', fg: '#7c4dff', fg2: '#00e5ff', gradientAngle: 120 }],
  ['vcard-diamond-transparent.png', 'https://example.com/card/jane', { dotStyle: 'diamond', eyeStyle: 'diamond', fg: '#006400', bg: 'transparent' }],
];

fs.mkdirSync(OUT, { recursive: true });
for (const [file, payload, opts] of SHOTS) {
  const { svg, modules } = renderQR(payload, { ...opts, size: 900 });
  fs.writeFileSync(path.join(OUT, file), svgToPng(svg, 900));
  console.log(`${file.padEnd(30)} modules=${modules} ec=${renderQR(payload, opts).options.ecLevel}`);
}
console.log('\nwrote', SHOTS.length, 'showcase samples to samples/');
