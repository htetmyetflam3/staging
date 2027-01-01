'use strict';

/**
 * Style gallery generator.
 *
 *   node scripts/gallery.js
 *
 * Writes:
 *   samples/dots/<style>.png      one QR per dot style
 *   samples/eyes/<style>.png      one QR per eye style
 *   samples/gallery-dots.png      labelled contact sheet of every dot style
 *   samples/gallery-eyes.png      labelled contact sheet of every eye style
 */

const fs = require('fs');
const path = require('path');
const { renderQR, DOT_STYLES, EYE_STYLES } = require('../lib/qr');
const { svgToPngNative } = require('../lib/png');

const PAYLOAD = [
  'BEGIN:VCARD',
  'VERSION:3.0',
  'FN:Style Gallery',
  'N:Gallery;Style;;;',
  'ORG:QR Studio',
  'TEL;TYPE=CELL:+81-90-0000-0000',
  'EMAIL;TYPE=INTERNET:hello@example.com',
  'URL:https://example.com',
  'END:VCARD',
].join('\r\n');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'samples');
const TILE = 150;
const LABEL = 22;
const PAD = 12;
const COLS = 5;

const b64 = (png) => 'data:image/png;base64,' + Buffer.from(png).toString('base64');

function tileSVG(opts, size) {
  return renderQR(PAYLOAD, { ...opts, size, quietZone: 3, fg: '#16213e' }).svg;
}

function writeDir(dir, styles, key, other) {
  fs.mkdirSync(dir, { recursive: true });
  const files = {};
  for (const s of styles) {
    const opts = { [key]: s };
    Object.assign(opts, other);
    const png = svgToPngNative(tileSVG(opts, TILE));
    fs.writeFileSync(path.join(dir, s + '.png'), png);
    files[s] = b64(png);
  }
  return files;
}

function montage(title, styles, images, cols) {
  const cell = TILE + PAD;
  const rowH = TILE + LABEL + PAD;
  const rows = Math.ceil(styles.length / cols);
  const W = cols * cell + PAD;
  const H = rows * rowH + PAD + 30;
  let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
  out += `<rect width="${W}" height="${H}" fill="#f4f5f7"/>`;
  out += `<text x="12" y="22" font-family="DejaVu Sans, sans-serif" font-size="17" font-weight="bold" fill="#16213e">${title}</text>`;
  styles.forEach((s, i) => {
    const x = PAD + (i % cols) * cell;
    const y = PAD + 30 + Math.floor(i / cols) * rowH;
    out += `<rect x="${x}" y="${y}" width="${TILE}" height="${TILE}" rx="6" fill="#ffffff"/>`;
    out += `<image href="${images[s]}" x="${x}" y="${y}" width="${TILE}" height="${TILE}"/>`;
    out += `<text x="${x + TILE / 2}" y="${y + TILE + 16}" text-anchor="middle" font-family="DejaVu Sans, sans-serif" font-size="13" fill="#333">${s}</text>`;
  });
  out += '</svg>';
  return out;
}

// named presets
const { PRESETS } = require('../lib/presets');
const presetImgs = {};
for (const pr of PRESETS) presetImgs[pr.id] = b64(svgToPngNative(renderQR(PAYLOAD, { ...pr.options, size: TILE, quietZone: 3 }).svg));
fs.writeFileSync(path.join(OUT, 'gallery-presets.png'), svgToPngNative(
  montage('Named presets - request with preset=ID', PRESETS.map((p) => p.id), presetImgs, COLS)));

const dotImages = writeDir(path.join(OUT, 'dots'), DOT_STYLES, 'dotStyle', { eyeStyle: 'rounded' });
const eyeImages = writeDir(path.join(OUT, 'eyes'), EYE_STYLES, 'eyeStyle', { dotStyle: 'rounded' });

fs.writeFileSync(path.join(OUT, 'gallery-dots.png'), svgToPngNative(montage('Dot styles (' + DOT_STYLES.length + ')', DOT_STYLES, dotImages, COLS)));
fs.writeFileSync(path.join(OUT, 'gallery-eyes.png'), svgToPngNative(montage('Eye styles (' + EYE_STYLES.length + ')', EYE_STYLES, eyeImages, COLS)));

console.log(`Gallery written: ${DOT_STYLES.length} dot + ${EYE_STYLES.length} eye styles`);
console.log(`  samples/gallery-dots.png, samples/gallery-eyes.png, samples/gallery-presets.png`);
console.log(`  samples/dots/*.png (${DOT_STYLES.length}), samples/eyes/*.png (${EYE_STYLES.length})`);
