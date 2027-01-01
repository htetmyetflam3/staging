'use strict';

/**
 * Named style presets.
 *
 * One id = a complete look (shapes + colours + gradient), so callers only need
 *
 *   GET /api/qr?fn=Jane+Doe&tel=%2B81...&preset=corporate-blue
 *
 * instead of assembling dot style, eye style, fg, fg2, angle... by hand.
 * Any explicit option still overrides the preset (see server.js pickStyle).
 *
 * `tier` is derived from lib/scan-profiles.json (measured with `npm run verify`):
 * safe      -> decoded by a strict reader at full and reduced size
 * decorative-> that reader rejects the shape; phones usually still scan it
 */

let PROFILES = { dot: {}, eye: {} };
try {
  PROFILES = require('./scan-profiles.json');
} catch (_) { /* tiers unknown until npm run verify has been run */ }

const tierOf = (a, b) => {
  const ta = PROFILES.dot[a];
  const tb = PROFILES.eye[b];
  if (!ta || !tb) return 'unmeasured';
  return ta === 'safe' && tb === 'safe' ? 'safe' : 'decorative';
};

const P = (id, name, group, dotStyle, eyeStyle, colors, extra = {}) => ({
  id,
  name,
  group,
  dotStyle,
  eyeStyle,
  tier: tierOf(dotStyle, eyeStyle),
  options: {
    dotStyle,
    eyeStyle,
    fg: colors.fg,
    fg2: colors.fg2 || null,
    gradientAngle: colors.angle != null ? colors.angle : 45,
    bg: colors.bg || '#ffffff',
    ...extra,
  },
});

/*
 * Every entry below was validated by decoding its output with jsQR at 1200 px and
 * downscaled to 420 px, against both a dense 10-field vCard and a short URL
 * (scripts/verify.js -> "presets" section). Shapes that could not pass were swapped
 * or given an explicit dotScale — exotic shapes are still available in the full
 * option panel, they are just not the default for a one-tap preset.
 */
const PRESETS = [
  // ------------------------------------------------------------ minimal
  P('classic', 'Classic ink', 'Minimal', 'square', 'square', { fg: '#111111' }),
  P('soft', 'Soft grey', 'Minimal', 'rounded', 'square', { fg: '#2f3640' }),
  P('pin-dot', 'Pin dots', 'Minimal', 'dots', 'circle', { fg: '#0f0f0f' }),
  P('squircle-mono', 'Mono squircle', 'Minimal', 'squircle', 'extra-rounded', { fg: '#37474f' }),
  P('quiet-ring', 'Quiet ring', 'Minimal', 'rounded', 'ring', { fg: '#263238' }),

  // ----------------------------------------------------------- corporate
  P('corporate-blue', 'Corporate blue', 'Corporate', 'rounded', 'classy-rounded', { fg: '#16213e' }),
  P('navy-cyan', 'Navy → cyan', 'Corporate', 'dots', 'circle', { fg: '#0d47a1', fg2: '#00acc1', angle: 45 }),
  P('exec-purple', 'Executive purple', 'Corporate', 'extra-rounded', 'classy', { fg: '#4a148c', fg2: '#7c4dff', angle: 60 }),
  P('slate-steel', 'Slate steel', 'Corporate', 'octagon', 'circle', { fg: '#37474f', fg2: '#90a4ae', angle: 135 }, { dotScale: 1.3 }),
  P('tech-teal', 'Tech teal', 'Corporate', 'rounded', 'dot', { fg: '#00695c', fg2: '#26a69a', angle: 90 }),

  // ------------------------------------------------------------ creative
  P('sunset-heart', 'Sunset heart', 'Creative', 'heart', 'circle', { fg: '#c2185b', fg2: '#ff7043', angle: 60 }, { dotScale: 1.45 }),
  P('berry-petal', 'Berry petal', 'Creative', 'flower', 'square', { fg: '#880e4f', fg2: '#ec407a', angle: 45 }, { dotScale: 1.3 }),
  P('ocean-drop', 'Ocean drop', 'Creative', 'drop', 'drop', { fg: '#01579b', angle: 90 }, { dotScale: 1.15 }),
  P('forest-hex', 'Forest hex', 'Creative', 'hexagon', 'circle', { fg: '#1b5e20', angle: 45 }, { dotScale: 1.3 }),
  P('bloom', 'Bloom', 'Creative', 'flower', 'clover', { fg: '#ad1457', fg2: '#f48fb1', angle: 120 }, { dotScale: 1.3 }),
  P('terracotta', 'Terracotta', 'Creative', 'bars', 'notch', { fg: '#bf360c', angle: 45 }, { dotScale: 1.15 }),

  // ---------------------------------------------------------------- bold
  P('crimson', 'Crimson bold', 'Bold', 'rounded', 'classy', { fg: '#b71c1c' }),
  P('midnight', 'Midnight (inverted)', 'Bold', 'extra-rounded', 'dot', { fg: '#e8eaf6', bg: '#0e1116' }),
  P('gold-lux', 'Gold luxe', 'Bold', 'octagon', 'square', { fg: '#4e342e', fg2: '#d7a86e', angle: 45 }, { dotScale: 1.6 }),
  P('indigo-neon', 'Indigo neon', 'Bold', 'hexagon', 'classy', { fg: '#1a237e', fg2: '#536dfe', angle: 45 }, { dotScale: 1.3 }),
  P('leaf-green', 'Leaf green', 'Bold', 'leaf', 'circle', { fg: '#1b5e20', fg2: '#8bc34a', angle: 90 }, { dotScale: 1.3 }),

  // ------------------------------------------------------------ seasonal
  P('sakura', 'Sakura', 'Seasonal', 'heart', 'dot', { fg: '#d81b60', fg2: '#f48fb1', angle: 120 }, { dotScale: 1.45 }),
  P('matcha', 'Matcha', 'Seasonal', 'plus', 'rounded', { fg: '#33691e', angle: 45 }, { dotScale: 1.3 }),
  P('sparkle', 'Sparkle', 'Seasonal', 'plus', 'square', { fg: '#0b3d91', fg2: '#e91e63', angle: 135 }, { dotScale: 1.3 }),
];

const BY_ID = new Map(PRESETS.map((p) => [p.id, p]));

/** Grouped for UI rendering: [{ group, presets: [...] }] */
function groups() {
  const order = ['Minimal', 'Corporate', 'Creative', 'Bold', 'Seasonal'];
  return order
    .map((group) => ({ group, presets: PRESETS.filter((p) => p.group === group) }))
    .filter((g) => g.presets.length);
}

module.exports = { PRESETS, BY_ID, groups, tierOf };
