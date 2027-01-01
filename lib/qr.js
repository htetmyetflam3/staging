'use strict';

/**
 * Styled QR renderer.
 *
 * Uses `qrcode-generator` only to compute the raw module matrix
 * (which modules are dark/light), then draws the QR as SVG with
 * fully custom styling:
 *   - dot styles  (the data modules)
 *   - eye styles  (the 3 finder patterns)
 *   - solid or gradient foreground, solid/transparent background
 *   - centered logo overlay (data-URI image) with optional backdrop
 *
 * Output is a resolution-independent SVG string; convert to PNG
 * with lib/png.js (resvg) or any SVG rasterizer.
 */

const qrcode = require('qrcode-generator');
qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

const DOT_STYLES = ['square', 'rounded', 'dots', 'extra-rounded', 'diamond', 'cross'];
const EYE_STYLES = ['square', 'rounded', 'circle', 'diamond', 'leaf', 'dot'];
const EC_LEVELS = ['L', 'M', 'Q', 'H'];

const DEFAULTS = {
  ecLevel: 'M',
  dotStyle: 'square',
  eyeStyle: 'square',
  fg: '#000000',
  fg2: null, // gradient end color; null = solid fg
  gradientAngle: 45, // degrees, 0 = left->right, 90 = top->bottom
  bg: '#ffffff', // or 'transparent'
  quietZone: 4, // in modules
  size: 1024, // px (SVG width/height; PNG raster size)
  logo: null, // data URI, e.g. 'data:image/png;base64,...'
  logoSize: 0.22, // fraction of the QR body (excluding quiet zone)
  logoBg: true, // white rounded backdrop behind the logo
  logoBgColor: '#ffffff',
  logoPadding: 0.02, // extra backdrop padding, fraction of QR body
  logoShape: 'rounded', // 'rounded' | 'square' | 'circle'
};

/** Compute the dark/light module matrix for `text`. */
function getMatrix(text, ecLevel) {
  const qr = qrcode(0, ecLevel); // 0 = smallest version that fits
  qr.addData(String(text), 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  const dark = new Array(n);
  for (let r = 0; r < n; r++) {
    const row = new Array(n);
    for (let c = 0; c < n; c++) row[c] = qr.isDark(r, c);
    dark[r] = row;
  }
  return { dark, modules: n, version: (n - 17) / 4 };
}

function inFinder(r, c, n) {
  return (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
}

const f3 = (v) => Math.round(v * 1000) / 1000;

/** One data module, drawn per dot style. (x,y) = top-left corner, 1 unit = 1 module. */
function dotShape(style, x, y) {
  switch (style) {
    case 'rounded':
      return `<rect x="${f3(x + 0.06)}" y="${f3(y + 0.06)}" width="0.88" height="0.88" rx="0.26"/>`;
    case 'dots':
      return `<circle cx="${f3(x + 0.5)}" cy="${f3(y + 0.5)}" r="0.46"/>`;
    case 'extra-rounded':
      return `<rect x="${f3(x + 0.1)}" y="${f3(y + 0.1)}" width="0.8" height="0.8" rx="0.4"/>`;
    case 'diamond':
      return `<path d="M ${f3(x + 0.5)} ${f3(y)} L ${f3(x + 1)} ${f3(y + 0.5)} L ${f3(x + 0.5)} ${f3(y + 1)} L ${f3(x)} ${f3(y + 0.5)} Z"/>`;
    case 'cross':
      return `<path d="M ${f3(x + 0.38)} ${f3(y + 0.08)} h0.24 v0.3 h0.3 v0.24 h-0.3 v0.3 h-0.24 v-0.3 h-0.3 v-0.24 h0.3 Z"/>`;
    case 'square':
    default:
      return `<rect x="${f3(x)}" y="${f3(y)}" width="1" height="1"/>`;
  }
}

/** Leaf/petal path centered at (cx,cy) with the given width; point at top-left. */
function leafPath(cx, cy, w) {
  const h = w / 2;
  const p = (dx, dy) => `${f3(cx + dx)} ${f3(cy + dy)}`;
  return (
    `M ${p(-h, -h)}` +
    ` Q ${p(h, -h)} ${p(h, 0)}` +
    ` Q ${p(h, h)} ${p(0, h)}` +
    ` Q ${p(-h, h)} ${p(-h, -h)} Z`
  );
}

/** One finder pattern (7x7) drawn per eye style. (x,y) = top-left corner. */
function eyeShape(style, x, y, gapFill) {
  const cx = x + 3.5;
  const cy = y + 3.5;
  switch (style) {
    case 'rounded':
      return (
        `<rect x="${x}" y="${y}" width="7" height="7" rx="1.4"/>` +
        `<rect x="${x + 1}" y="${y + 1}" width="5" height="5" rx="1" fill="${gapFill}"/>` +
        `<rect x="${x + 2}" y="${y + 2}" width="3" height="3" rx="0.6"/>`
      );
    case 'circle':
      return (
        `<circle cx="${cx}" cy="${cy}" r="3.5"/>` +
        `<circle cx="${cx}" cy="${cy}" r="2.5" fill="${gapFill}"/>` +
        `<circle cx="${cx}" cy="${cy}" r="1.5"/>`
      );
    case 'dot':
      return (
        `<circle cx="${cx}" cy="${cy}" r="3.5"/>` +
        `<circle cx="${cx}" cy="${cy}" r="2.5" fill="${gapFill}"/>` +
        `<circle cx="${cx}" cy="${cy}" r="1"/>`
      );
    case 'diamond':
      return (
        `<path d="M ${cx} ${y} L ${x + 7} ${cy} L ${cx} ${y + 7} L ${x} ${cy} Z"/>` +
        `<path d="M ${cx} ${y + 1} L ${x + 6} ${cy} L ${cx} ${y + 6} L ${x + 1} ${cy} Z" fill="${gapFill}"/>` +
        `<path d="M ${cx} ${y + 2} L ${x + 5} ${cy} L ${cx} ${y + 5} L ${x + 2} ${cy} Z"/>`
      );
    case 'leaf':
      return (
        `<path d="${leafPath(cx, cy, 7)}"/>` +
        `<path d="${leafPath(cx, cy, 5)}" fill="${gapFill}"/>` +
        `<path d="${leafPath(cx, cy, 3)}"/>`
      );
    case 'square':
    default:
      return (
        `<rect x="${x}" y="${y}" width="7" height="7"/>` +
        `<rect x="${x + 1}" y="${y + 1}" width="5" height="5" fill="${gapFill}"/>` +
        `<rect x="${x + 2}" y="${y + 2}" width="3" height="3"/>`
      );
  }
}

function gradientDef(o) {
  const rad = (o.gradientAngle * Math.PI) / 180;
  const x1 = f3(0.5 - 0.5 * Math.cos(rad));
  const y1 = f3(0.5 - 0.5 * Math.sin(rad));
  const x2 = f3(0.5 + 0.5 * Math.cos(rad));
  const y2 = f3(0.5 + 0.5 * Math.sin(rad));
  return (
    `<linearGradient id="fgGrad" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">` +
    `<stop offset="0" stop-color="${o.fg}"/>` +
    `<stop offset="1" stop-color="${o.fg2}"/>` +
    `</linearGradient>`
  );
}

function logoLayer(o, total, n) {
  if (!o.logo) return '';
  const qz = o.quietZone;
  const body = n; // logoSize is relative to the QR body
  const size = o.logoSize * body;
  const x = qz + (body - size) / 2;
  const y = qz + (body - size) / 2;
  const pad = o.logoPadding * body;
  const bx = x - pad;
  const by = y - pad;
  const bs = size + pad * 2;
  const rx = o.logoShape === 'circle' ? bs / 2 : o.logoShape === 'square' ? 0 : bs * 0.18;

  let out = '';
  if (o.logoBg) {
    out += `<rect x="${f3(bx)}" y="${f3(by)}" width="${f3(bs)}" height="${f3(bs)}" rx="${f3(rx)}" fill="${o.logoBgColor}"/>`;
  }
  const clipId = 'logoClip';
  const clip =
    o.logoShape === 'circle'
      ? `<circle cx="${f3(x + size / 2)}" cy="${f3(y + size / 2)}" r="${f3(size / 2)}"/>`
      : `<rect x="${f3(x)}" y="${f3(y)}" width="${f3(size)}" height="${f3(size)}" rx="${f3(size * 0.18)}"/>`;
  out +=
    `<clipPath id="${clipId}">${clip}</clipPath>` +
    `<image href="${o.logo}" x="${f3(x)}" y="${f3(y)}" width="${f3(size)}" height="${f3(size)}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})"/>`;
  return out;
}

/**
 * Render `text` as a styled QR SVG string.
 * @returns {{ svg: string, modules: number, version: number, options: object }}
 */
function renderQR(text, options = {}) {
  const o = { ...DEFAULTS, ...options };

  if (!DOT_STYLES.includes(o.dotStyle)) throw new Error(`Unknown dotStyle "${o.dotStyle}". Use one of: ${DOT_STYLES.join(', ')}`);
  if (!EYE_STYLES.includes(o.eyeStyle)) throw new Error(`Unknown eyeStyle "${o.eyeStyle}". Use one of: ${EYE_STYLES.join(', ')}`);
  if (!EC_LEVELS.includes(o.ecLevel)) throw new Error(`Unknown ecLevel "${o.ecLevel}". Use one of: ${EC_LEVELS.join(', ')}`);

  // A center logo occludes modules — error correction H is the safe default.
  const ecLevel = o.logo && options.ecLevel === undefined ? 'H' : o.ecLevel;

  const { dark, modules: n, version } = getMatrix(text, ecLevel);
  const qz = Math.max(0, Number(o.quietZone) || 0);
  const total = n + qz * 2;
  const transparent = String(o.bg).toLowerCase() === 'transparent';
  const gapFill = transparent ? '#ffffff' : o.bg; // keep finder contrast on any backdrop
  const fgFill = o.fg2 ? 'url(#fgGrad)' : o.fg;

  const parts = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${o.size}" height="${o.size}" viewBox="0 0 ${total} ${total}" shape-rendering="geometricPrecision">`
  );
  if (o.fg2) parts.push(`<defs>${gradientDef(o)}</defs>`);
  if (!transparent) parts.push(`<rect width="${total}" height="${total}" fill="${o.bg}"/>`);

  // Data modules (skip the 3 finder zones — drawn separately below).
  let body = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (dark[r][c] && !inFinder(r, c, n)) {
        body += dotShape(o.dotStyle, c + qz, r + qz);
      }
    }
  }
  parts.push(`<g fill="${fgFill}">${body}</g>`);

  // Finder patterns.
  const eyes =
    eyeShape(o.eyeStyle, qz, qz, gapFill) +
    eyeShape(o.eyeStyle, qz + n - 7, qz, gapFill) +
    eyeShape(o.eyeStyle, qz, qz + n - 7, gapFill);
  parts.push(`<g fill="${fgFill}">${eyes}</g>`);

  parts.push(logoLayer(o, total, n));
  parts.push('</svg>');

  return { svg: parts.join(''), modules: n, version, options: { ...o, ecLevel } };
}

module.exports = { renderQR, getMatrix, DOT_STYLES, EYE_STYLES, EC_LEVELS, DEFAULTS };
