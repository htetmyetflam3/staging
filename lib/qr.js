'use strict';

/**
 * Styled QR renderer.
 *
 * `qrcode-generator` computes the raw module matrix only; the drawing is
 * entirely custom SVG, so every option is free:
 *   - dot styles  (data modules)      22 variants
 *   - eye styles  (finder patterns)   21 variants
 *   - solid or gradient foreground, solid/transparent background
 *   - centered logo overlay (data-URI image) with optional backdrop
 *
 * Shapes are generated as path data (arcs / beziers / Catmull-Rom-smoothed
 * polylines) and merged into one <path> per layer, so the SVG stays compact.
 */

const qrcode = require('qrcode-generator');
qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

/* ---------------------------------------------------------------- helpers */

const f3 = (v) => Math.round(v * 1000) / 1000;

/** Full circle subpath (one or two arc commands). ccw=true for holes. */
function circleSub(cx, cy, r, ccw = false) {
  const s = ccw ? 0 : 1;
  return (
    `M ${f3(cx - r)} ${f3(cy)} ` +
    `a ${f3(r)} ${f3(r)} 0 1 ${s} ${f3(2 * r)} 0 ` +
    `a ${f3(r)} ${f3(r)} 0 1 ${s} ${f3(-2 * r)} 0`
  );
}

/** Closed polyline path (straight segments). */
function polyPath(pts) {
  let d = '';
  for (let i = 0; i < pts.length; i++) {
    d += (i === 0 ? 'M ' : 'L ') + f3(pts[i][0]) + ' ' + f3(pts[i][1]) + ' ';
  }
  return d + 'Z';
}

/** Closed smooth path through all points (uniform Catmull-Rom -> cubic bezier). */
function smoothPath(pts) {
  const n = pts.length;
  if (n < 3) return polyPath(pts);
  let d = `M ${f3(pts[0][0])} ${f3(pts[0][1])} `;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += `C ${f3(c1x)} ${f3(c1y)} ${f3(c2x)} ${f3(c2y)} ${f3(p2[0])} ${f3(p2[1])} `;
  }
  return d + 'Z';
}

/** Regular polygon, first vertex at angle `start` (radians), `sides` vertices. */
function ngon(cx, cy, r, sides, start = -Math.PI / 2) {
  const pts = [];
  for (let i = 0; i < sides; i++) {
    const a = start + (i * 2 * Math.PI) / sides;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return polyPath(pts);
}

/** Star polygon: `points` tips at radius r, valleys at radius r*inner. */
function starPoly(cx, cy, r, points, inner, start = -Math.PI / 2) {
  const pts = [];
  for (let i = 0; i < points * 2; i++) {
    const rad = i % 2 === 0 ? r : r * inner;
    const a = start + (i * Math.PI) / points;
    pts.push([cx + rad * Math.cos(a), cy + rad * Math.sin(a)]);
  }
  return polyPath(pts);
}

/** Rectangle path with independent corner radii [tl, tr, br, bl] (absolute). */
function rectRR(cx, cy, r, [tl, tr, br, bl]) {
  const x0 = cx - r, y0 = cy - r, x1 = cx + r, y1 = cy + r;
  return (
    `M ${f3(x0 + tl)} ${f3(y0)}` +
    `L ${f3(x1 - tr)} ${f3(y0)} Q ${f3(x1)} ${f3(y0)} ${f3(x1)} ${f3(y0 + tr)}` +
    `L ${f3(x1)} ${f3(y1 - br)} Q ${f3(x1)} ${f3(y1)} ${f3(x1 - br)} ${f3(y1)}` +
    `L ${f3(x0 + bl)} ${f3(y1)} Q ${f3(x0)} ${f3(y1)} ${f3(x0)} ${f3(y1 - bl)}` +
    `L ${f3(x0)} ${f3(y0 + tl)} Q ${f3(x0)} ${f3(y0)} ${f3(x0 + tl)} ${f3(y0)} Z`
  );
}

/** Symmetric rounded rectangle; `rf` = corner radius as a fraction of the side. */
function roundRect(cx, cy, r, rf) {
  const rad = 2 * r * rf;
  return rectRR(cx, cy, r, [rad, rad, rad, rad]);
}

/** Greek cross / plus sign; `th` = arm thickness as a fraction of the side. */
function crossPath(cx, cy, r, th) {
  const a = 2 * r * th * 0.5; // half thickness
  const h = r;
  const P = [
    [cx - a, cy - h], [cx + a, cy - h], [cx + a, cy - a], [cx + h, cy - a],
    [cx + h, cy + a], [cx + a, cy + a], [cx + a, cy + h], [cx - a, cy + h],
    [cx - a, cy + a], [cx - h, cy + a], [cx - h, cy - a], [cx - a, cy - a],
  ];
  return polyPath(P);
}

/* ------------------------------------------------------------------ shapes */

/**
 * Every shape: (cx, cy, r) -> path data for a figure inscribed in the 2r x 2r
 * box centred at (cx, cy). Coordinates use SVG's y-down convention.
 */
const SHAPES = {
  square: { path: (cx, cy, r) => rectRR(cx, cy, r, [0, 0, 0, 0]) },
  rounded: { path: (cx, cy, r) => roundRect(cx, cy, r, 0.28) },
  'extra-rounded': { path: (cx, cy, r) => roundRect(cx, cy, r, 0.5) },
  squircle: {
    path: (cx, cy, r) => {
      const pts = [];
      const n = 5; // steeper superellipse: flat sides, tight corners, clearly not a circle
      for (let i = 0; i < 28; i++) {
        const t = (i / 28) * 2 * Math.PI;
        const c = Math.cos(t), s = Math.sin(t);
        pts.push([
          cx + r * Math.sign(c) * Math.pow(Math.abs(c), 2 / n),
          cy + r * Math.sign(s) * Math.pow(Math.abs(s), 2 / n),
        ]);
      }
      return smoothPath(pts);
    },
  },
  circle: { path: (cx, cy, r) => circleSub(cx, cy, r) },
  ring: {
    path: (cx, cy, r) => circleSub(cx, cy, r) + circleSub(cx, cy, r * 0.55, true),
  },
  diamond: { path: (cx, cy, r) => ngon(cx, cy, r, 4) },
  hexagon: { path: (cx, cy, r) => ngon(cx, cy, r, 6, -Math.PI / 2) },
  octagon: { path: (cx, cy, r) => ngon(cx, cy, r, 8, -Math.PI / 8) },
  triangle: { path: (cx, cy, r) => ngon(cx, cy, r, 3, -Math.PI / 2) },
  star: { path: (cx, cy, r) => starPoly(cx, cy, r, 5, 0.42) },
  star4: {
    path: (cx, cy, r) => {
      const k = r * 0.16;
      return (
        `M ${f3(cx)} ${f3(cy - r)}` +
        `Q ${f3(cx + k)} ${f3(cy - k)} ${f3(cx + r)} ${f3(cy)}` +
        `Q ${f3(cx + k)} ${f3(cy + k)} ${f3(cx)} ${f3(cy + r)}` +
        `Q ${f3(cx - k)} ${f3(cy + k)} ${f3(cx - r)} ${f3(cy)}` +
        `Q ${f3(cx - k)} ${f3(cy - k)} ${f3(cx)} ${f3(cy - r)} Z`
      );
    },
  },
  heart: {
    path: (cx, cy, r) => {
      const s = r; // lobes at top (y negative), tip at bottom
      return (
        `M ${f3(cx)} ${f3(cy + 0.92 * s)}` +
        `C ${f3(cx - 1.15 * s)} ${f3(cy + 0.05 * s)} ${f3(cx - 0.8 * s)} ${f3(cy - 1 * s)} ${f3(cx)} ${f3(cy - 0.42 * s)}` +
        `C ${f3(cx + 0.8 * s)} ${f3(cy - 1 * s)} ${f3(cx + 1.15 * s)} ${f3(cy + 0.05 * s)} ${f3(cx)} ${f3(cy + 0.92 * s)} Z`
      );
    },
  },
  drop: {
    path: (cx, cy, r) => {
      const s = r;
      return (
        `M ${f3(cx)} ${f3(cy - s)}` +
        `C ${f3(cx + 0.14 * s)} ${f3(cy - 0.7 * s)} ${f3(cx + s)} ${f3(cy - 0.32 * s)} ${f3(cx + s)} ${f3(cy + 0.2 * s)}` +
        `C ${f3(cx + s)} ${f3(cy + 0.75 * s)} ${f3(cx + 0.55 * s)} ${f3(cy + s)} ${f3(cx)} ${f3(cy + s)}` +
        `C ${f3(cx - 0.55 * s)} ${f3(cy + s)} ${f3(cx - s)} ${f3(cy + 0.75 * s)} ${f3(cx - s)} ${f3(cy + 0.2 * s)}` +
        `C ${f3(cx - s)} ${f3(cy - 0.32 * s)} ${f3(cx - 0.14 * s)} ${f3(cy - 0.7 * s)} ${f3(cx)} ${f3(cy - s)} Z`
      );
    },
  },
  leaf: {
    path: (cx, cy, r) => {
      const h = r;
      const P = (dx, dy) => `${f3(cx + dx)} ${f3(cy + dy)}`;
      return (
        `M ${P(-h, -h)} Q ${P(h, -h)} ${P(h, 0)} Q ${P(h, h)} ${P(0, h)} Q ${P(-h, h)} ${P(-h, -h)} Z`
      );
    },
  },
  clover: {
    path: (cx, cy, r) => {
      const d = r / 2;
      return (
        circleSub(cx, cy - d, d) +
        circleSub(cx + d, cy, d) +
        circleSub(cx, cy + d, d) +
        circleSub(cx - d, cy, d)
      );
    },
  },
  flower: {
    path: (cx, cy, r) => {
      const d = r / 2;
      const rad = r / 2;
      let out = '';
      for (let i = 0; i < 6; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 3;
        out += circleSub(cx + d * Math.cos(a), cy + d * Math.sin(a), rad);
      }
      return out + circleSub(cx, cy, rad * 0.9);
    },
  },
  cross: { path: (cx, cy, r) => crossPath(cx, cy, r, 0.3) },
  plus: { path: (cx, cy, r) => crossPath(cx, cy, r, 0.62) },
  bars: { path: (cx, cy, r) => rectRR(cx, cy, r, [0.42 * r, 0.42 * r, 0.42 * r, 0.42 * r]) },
  notch: {
    path: (cx, cy, r) => {
      const c = 0.62;
      return (
        `M ${f3(cx - r)} ${f3(cy - r)} L ${f3(cx + r * c)} ${f3(cy - r)}` +
        `L ${f3(cx + r)} ${f3(cy - r * c)} L ${f3(cx + r)} ${f3(cy + r)}` +
        `L ${f3(cx - r)} ${f3(cy + r)} Z`
      );
    },
  },
  // Finder-only looks: one corner strongly rounded (the outer corner of each eye).
  // `corner` = which corner is emphasised; `strong` = fraction of the radius.
  classy: {
    path: (cx, cy, r, corner = 'tl') => {
      const big = 0.95 * r, small = 0.1 * r;
      return rectRR(cx, cy, r, [
        corner === 'tl' ? big : small,
        corner === 'tr' ? big : small,
        corner === 'br' ? big : small,
        corner === 'bl' ? big : small,
      ]);
    },
  },
  'classy-rounded': {
    path: (cx, cy, r, corner = 'tl') => {
      const big = 0.9 * r, small = 0.4 * r;
      return rectRR(cx, cy, r, [
        corner === 'tl' ? big : small,
        corner === 'tr' ? big : small,
        corner === 'br' ? big : small,
        corner === 'bl' ? big : small,
      ]);
    },
  },
};

/* ------------------------------------------------------------- style lists */

const DOT_STYLES = [
  'square', 'rounded', 'extra-rounded', 'squircle', 'dots', 'ring',
  'diamond', 'hexagon', 'octagon', 'triangle', 'star', 'star4',
  'heart', 'drop', 'leaf', 'clover', 'flower', 'cross', 'plus',
  'bars', 'notch', 'classy',
];

const EYE_STYLES = [
  'square', 'rounded', 'extra-rounded', 'squircle', 'circle', 'dot', 'ring',
  'diamond', 'hexagon', 'octagon', 'triangle', 'star', 'star4', 'heart',
  'drop', 'leaf', 'clover', 'flower', 'notch', 'classy', 'classy-rounded',
];

/** dotStyle name -> shape key override (otherwise the key is the style name). */
const DOT_SHAPE = { dots: 'circle' };

/** Base size as a fraction of the cell. */
const DOT_BASE = { dots: 0.92, ring: 0.96, leaf: 0.94, drop: 0.94 };

/**
 * Parse "x,y,w" (module units) into a crop, clamped to the grid.
 * Returns null when absent or unusable, so the whole QR is shown.
 */
function parseCrop(crop, total) {
  if (!crop) return null;
  const p = Array.isArray(crop) ? crop : String(crop).split(',');
  const w = Math.round(Number(p[2]));
  if (!Number.isFinite(w) || w < 1) return null;
  const cw = Math.min(Math.max(1, w), total);
  const x = Math.min(Math.max(0, Math.round(Number(p[0]) || 0)), total - cw);
  const y = Math.min(Math.max(0, Math.round(Number(p[1]) || 0)), total - cw);
  return { x, y, w: cw };
}

/**
 * Shapes that carve away a lot of ink (points, lobes, thin arms) get scaled up
 * automatically so the code stays readable at small sizes. `dotScale` overrides.
 */
/*
 * Measured on this repo with `node scripts/verify.js`: every shape has a
 * window of scales where the module centres still read reliably. Too small and
 * the ink is too sparse, too large and neighbouring modules merge. These are
 * the middle of each passing window, so exotic shapes look right by default.
 */
const DOT_AUTO_SCALE = {
  dots: 1.3, drop: 1.3, hexagon: 1.25, octagon: 1.25, triangle: 1.5,
  plus: 1.15, heart: 1.5, star: 1.35, star4: 1.35, clover: 1.35, leaf: 1.25,
  flower: 1.4, ring: 1.25, diamond: 1.4, cross: 1.5,
};

/** eyeStyle name -> layer spec. Each layer: [shapeKey, radius, isGap]. */
const EYE_SPEC = {
  square: [['square', 3.5], ['square', 2.5, 1], ['square', 1.5]],
  rounded: [['rounded', 3.5], ['rounded', 2.5, 1], ['rounded', 1.5]],
  'extra-rounded': [['extra-rounded', 3.5], ['extra-rounded', 2.5, 1], ['extra-rounded', 1.5]],
  squircle: [['squircle', 3.5], ['squircle', 2.5, 1], ['squircle', 1.5]],
  circle: [['circle', 3.5], ['circle', 2.5, 1], ['circle', 1.5]],
  // Centre blocks are kept near 3 modules wide: strict decoders (ZXing/jsQR)
  // locate finders by the 1:1:3:1:1 ratio along the scan line.
  dot: [['circle', 3.5], ['circle', 2.5, 1], ['circle', 1.3]],
  ring: [['circle', 3.5], ['circle', 2.35, 1], ['circle', 1.35]],
  diamond: [['diamond', 3.5], ['diamond', 2.5, 1], ['diamond', 1.5]],
  hexagon: [['hexagon', 3.5], ['hexagon', 2.5, 1], ['hexagon', 1.5]],
  octagon: [['octagon', 3.5], ['octagon', 2.5, 1], ['octagon', 1.5]],
  triangle: [['triangle', 3.5], ['triangle', 2.4, 1], ['circle', 1.3]],
  star: [['star', 3.5], ['star', 2.15, 1], ['circle', 1.3]],
  star4: [['star4', 3.5], ['star4', 2.15, 1], ['circle', 1.3]],
  heart: [['heart', 3.5], ['heart', 2.35, 1], ['circle', 1.35]],
  drop: [['drop', 3.5], ['drop', 2.4, 1], ['drop', 1.4]],
  leaf: [['leaf', 3.5], ['leaf', 2.5, 1], ['leaf', 1.5]],
  clover: [['clover', 3.5], ['clover', 2.4, 1], ['clover', 1.4]],
  flower: [['flower', 3.5], ['flower', 2.4, 1], ['circle', 1.3]],
  notch: [['notch', 3.5], ['notch', 2.5, 1], ['notch', 1.5]],
  classy: [['classy', 3.5], ['classy', 2.5, 1], ['rounded', 1.45]],
  'classy-rounded': [['classy-rounded', 3.5], ['classy-rounded', 2.4, 1], ['rounded', 1.5]],
};

/* --------------------------------------------------------------- generator */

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

/** One data module: `r` is the effective module radius in SVG units. */
function dotShape(style, x, y, r) {
  const key = DOT_SHAPE[style] || style;
  return SHAPES[key].path(x + 0.5, y + 0.5, r);
}

/**
 * Three finder patterns. Paint order matters: outer ring, then the light gap,
 * then the centre block on top (merging ring+centre would let the gap erase it).
 * @returns {[string, string, string]} outer / gap / centre path data
 */
function eyePaths(style, qz, n) {
  const spec = EYE_SPEC[style];
  const positions = [
    [qz, qz, 'tl'],
    [qz + n - 7, qz, 'tr'],
    [qz, qz + n - 7, 'bl'],
  ];
  const layers = ['', '', '']; // outer, gap, centre (spec is ordered that way)
  for (const [ex, ey, corner] of positions) {
    spec.forEach(([key, rad, isGap], i) => {
      layers[isGap ? 1 : i === 0 ? 0 : 2] += SHAPES[key].path(ex + 3.5, ey + 3.5, rad, corner);
    });
  }
  return layers;
}

/* ------------------------------------------------------------------ render */

const EC_LEVELS = ['L', 'M', 'Q', 'H'];

/** Shapes whose lobes/petals meet at a point get a thin connector by default. */
const BRIDGE_AUTO = { flower: 0.3, clover: 0.28, heart: 0.22, star: 0.24, star4: 0.24 };

const DEFAULTS = {
  ecLevel: 'M',
  dotStyle: 'square',
  eyeStyle: 'square',
  dotScale: null, // null = auto (sparse shapes scaled up); number to override
  bridge: null,   // null = auto per shape; 0 to disable; connector bar width (0-0.9)
  fg: '#000000',
  fg2: null,
  gradientAngle: 45,
  bg: '#ffffff',
  quietZone: 4,
  size: 1024,
  logo: null,
  logoSize: 0.22,
  logoBg: true,
  logoBgColor: '#ffffff',
  logoPadding: 0.02,
  logoShape: 'rounded',
  crop: null, // "x,y,w" in module units — magnified preview of one patch (tiles/pickers)
};

function gradientDef(o, id) {
  const rad = (Number(o.gradientAngle) * Math.PI) / 180;
  return (
    `<linearGradient id="${id}" x1="${f3(0.5 - 0.5 * Math.cos(rad))}" y1="${f3(0.5 - 0.5 * Math.sin(rad))}" ` +
    `x2="${f3(0.5 + 0.5 * Math.cos(rad))}" y2="${f3(0.5 + 0.5 * Math.sin(rad))}">` +
    `<stop offset="0" stop-color="${o.fg}"/><stop offset="1" stop-color="${o.fg2}"/></linearGradient>`
  );
}

/** @returns {{defs: string, content: string}} */
function logoLayer(o, n) {
  if (!o.logo) return { defs: '', content: '' };
  const size = Math.max(1, o.logoSize * n);
  const x = o.quietZone + (n - size) / 2;
  const y = x;
  const pad = (Number(o.logoPadding) || 0) * n;
  const bs = size + pad * 2;
  const id = 'qrLogoClip';
  let defs = '';
  let out = '';
  if (o.logoBg) {
    const rx = o.logoShape === 'circle' ? bs / 2 : o.logoShape === 'square' ? 0 : bs * 0.18;
    out += `<rect x="${f3(x - pad)}" y="${f3(y - pad)}" width="${f3(bs)}" height="${f3(bs)}" rx="${f3(rx)}" fill="${o.logoBgColor}"/>`;
  }
  const clip =
    o.logoShape === 'circle'
      ? `<circle cx="${f3(x + size / 2)}" cy="${f3(y + size / 2)}" r="${f3(size / 2)}"/>`
      : `<rect x="${f3(x)}" y="${f3(y)}" width="${f3(size)}" height="${f3(size)}" rx="${f3(size * 0.18)}"/>`;
  defs += `<clipPath id="${id}">${clip}</clipPath>`;
  // Both href spellings: resvg and browsers differ, and xlink is what many
  // rasterizers still require for embedded images.
  out +=
    `<image xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="${o.logo}" href="${o.logo}" ` +
    `x="${f3(x)}" y="${f3(y)}" width="${f3(size)}" height="${f3(size)}" ` +
    `preserveAspectRatio="xMidYMid slice" clip-path="url(#${id})"/>`;
  return { defs, content: out };
}

/**
 * @returns {{ svg, modules, version, options, dotStyles, eyeStyles }}
 */
function renderQR(text, options = {}) {
  const o = { ...DEFAULTS, ...options };

  if (!DOT_STYLES.includes(o.dotStyle)) {
    throw new Error(`Unknown dotStyle "${o.dotStyle}". Use one of: ${DOT_STYLES.join(', ')}`);
  }
  if (!EYE_STYLES.includes(o.eyeStyle)) {
    throw new Error(`Unknown eyeStyle "${o.eyeStyle}". Use one of: ${EYE_STYLES.join(', ')}`);
  }
  if (!EC_LEVELS.includes(o.ecLevel)) {
    throw new Error(`Unknown ecLevel "${o.ecLevel}". Use one of: ${EC_LEVELS.join(', ')}`);
  }

  // A centre logo occludes modules -> EC H is the safe default.
  const ecLevel = o.logo && options.ecLevel === undefined ? 'H' : o.ecLevel;

  const { dark, modules: n, version } = getMatrix(text, ecLevel);
  const qz = Math.max(0, Number(o.quietZone) || 0);
  const total = n + qz * 2;
  const transparent = String(o.bg).toLowerCase() === 'transparent';
  const gapFill = transparent ? '#ffffff' : o.bg; // keep finder contrast on any backdrop
  const fgFill = o.fg2 ? 'url(#qrGrad)' : o.fg;

  // `crop` magnifies a patch of the grid so a small tile can still show what a
  // shape looks like: viewBox alone changes, the drawing itself is untouched.
  const crop = parseCrop(o.crop, total);
  const vb = crop ? `${crop.x} ${crop.y} ${crop.w} ${crop.w}` : `0 0 ${total} ${total}`;

  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${o.size}" height="${o.size}" viewBox="${vb}" shape-rendering="geometricPrecision">`,
  ];
  if (o.fg2) parts.push(`<defs>${gradientDef(o, 'qrGrad')}</defs>`);
  if (!transparent) parts.push(`<rect width="${total}" height="${total}" fill="${o.bg}"/>`);

  // Data modules — one merged path, plus optional edge bridges.
  const autoScale = DOT_AUTO_SCALE[o.dotStyle] || 1;
  const userScale = o.dotScale == null ? autoScale : Number(o.dotScale);
  const base = DOT_BASE[o.dotStyle] || 1;
  const mr = 0.5 * base * userScale;
  const bridge = o.bridge == null ? BRIDGE_AUTO[o.dotStyle] || 0 : Number(o.bridge);
  const bt = Math.min(0.9, Math.max(0, bridge));

  let body = '';
  let bridges = '';
  const isDark = (r, c) => r >= 0 && c >= 0 && r < n && c < n && dark[r][c] && !inFinder(r, c, n);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!dark[r][c] || inFinder(r, c, n)) continue;
      const x = c + qz;
      const y = r + qz;
      body += dotShape(o.dotStyle, x, y, mr);
      // Connector bars across shared edges of adjacent dark modules: keeps
      // pointy shapes (diamond, star, heart) linked for weaker scanners.
      if (bt > 0) {
        const L = 0.7;
        if (isDark(r, c + 1)) {
          bridges += `M ${f3(x + 1 - L / 2)} ${f3(y + 0.5 - bt / 2)} h${f3(L)} v${f3(bt)} h-${f3(L)} Z `;
        }
        if (isDark(r + 1, c)) {
          bridges += `M ${f3(x + 0.5 - bt / 2)} ${f3(y + 1 - L / 2)} v${f3(L)} h${f3(bt)} v-${f3(L)} Z `;
        }
      }
    }
  }
  // nonzero (not evenodd): scaled-up shapes may overlap neighbours, and evenodd
  // would XOR those overlaps into holes. Shapes that need holes (ring) draw the
  // inner contour in the opposite direction instead.
  parts.push(`<path fill="${fgFill}" fill-rule="nonzero" d="${body}"/>`);
  if (bridges) parts.push(`<path fill="${fgFill}" d="${bridges}"/>`);

  // Finder patterns: ring -> light gap -> centre block.
  const [eyeOuter, eyeGap, eyeCentre] = eyePaths(o.eyeStyle, qz, n);
  parts.push(`<path fill="${fgFill}" d="${eyeOuter}"/>`);
  if (eyeGap) parts.push(`<path fill="${gapFill}" d="${eyeGap}"/>`);
  if (eyeCentre) parts.push(`<path fill="${fgFill}" d="${eyeCentre}"/>`);

  const logo = logoLayer(o, n);
  if (logo.defs) parts.push(`<defs>${logo.defs}</defs>`);
  if (logo.content) parts.push(logo.content);

  parts.push('</svg>');

  return {
    svg: parts.join(''),
    modules: n,
    version,
    options: { ...o, ecLevel },
    dotStyles: DOT_STYLES,
    eyeStyles: EYE_STYLES,
  };
}

module.exports = {
  renderQR,
  getMatrix,
  SHAPES,
  DOT_STYLES,
  EYE_STYLES,
  EC_LEVELS,
  DEFAULTS,
  DOT_AUTO_SCALE,
  BRIDGE_AUTO,
  DOT_SHAPE,
  DOT_BASE,
  EYE_SPEC,
};
