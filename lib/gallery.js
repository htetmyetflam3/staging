'use strict';

/**
 * Live style gallery — renders a browsable HTML page of every dot and eye
 * style straight from the QR renderer (no screenshots needed).
 * Served at GET /gallery.
 */

const { DOT_STYLES, EYE_STYLES } = require('./qr');

// Measured by `node scripts/verify.js` (jsQR decode at 1200 px + 420 px).
let PROFILES = { dot: {}, eye: {} };
try {
  PROFILES = require('./scan-profiles.json');
} catch (_) { /* no measurement yet -> no badges */ }

const TIER = {
  safe: { label: 'safe', cls: 'ok', title: 'Decoded by jsQR at full and reduced size' },
  ok: { label: 'ok', cls: 'mid', title: 'Decoded at full size only — render large' },
  decorative: { label: 'decorative', cls: 'warn', title: 'Strict decoders reject this shape; test on your phone before shipping' },
};

const SAMPLE =
  'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Style Gallery\r\nORG:QR Studio\r\n' +
  'TEL;TYPE=CELL:+81-90-0000-0000\r\nEMAIL;TYPE=INTERNET:hello@example.com\r\nEND:VCARD';

const PRESETS = [
  { name: 'Classic ink', o: { dotStyle: 'square', eyeStyle: 'square', fg: '#111111' } },
  { name: 'Soft corporate', o: { dotStyle: 'rounded', eyeStyle: 'classy-rounded', fg: '#16213e' } },
  { name: 'Blue → cyan dots', o: { dotStyle: 'dots', eyeStyle: 'circle', fg: '#0d47a1', fg2: '#00acc1', gradientAngle: 45 } },
  { name: 'Leaf & petal', o: { dotStyle: 'leaf', eyeStyle: 'leaf', fg: '#1b5e20', fg2: '#8bc34a', gradientAngle: 90 } },
  { name: 'Heart card', o: { dotStyle: 'heart', eyeStyle: 'heart', fg: '#b71c1c', fg2: '#f06292', gradientAngle: 60 } },
  { name: 'Night gradient', o: { dotStyle: 'extra-rounded', eyeStyle: 'dot', fg: '#7c4dff', fg2: '#00e5ff', bg: '#0e1116', gradientAngle: 120 } },
  { name: 'Diamond luxe', o: { dotStyle: 'diamond', eyeStyle: 'diamond', fg: '#8d6e63', fg2: '#d7a86e', gradientAngle: 45 } },
  { name: 'Sparkle', o: { dotStyle: 'star4', eyeStyle: 'star4', fg: '#0b3d91', fg2: '#e91e63', gradientAngle: 135 } },
];

const qs = (o) => {
  const p = new URLSearchParams();
  p.set('payload', SAMPLE);
  p.set('size', '190');
  p.set('quietZone', '3');
  p.set('format', 'svg');
  for (const [k, v] of Object.entries(o)) if (v != null) p.set(k, String(v));
  return p.toString();
};

const tile = (title, sub, o, tier) => {
  const t = tier && TIER[tier] ? `<span class="badge ${TIER[tier].cls}" title="${TIER[tier].title}">${TIER[tier].label}</span>` : '';
  return `
   <figure>
     <a href="/api/qr?${qs({ ...o, size: 1024 })}" target="_blank" rel="noopener" title="Open full size">
       <img src="/api/qr?${qs(o)}" alt="${title}" loading="lazy">
     </a>
     <figcaption><b>${title}</b>${t}${sub ? `<span>${sub}</span>` : ''}</figcaption>
   </figure>`;
};

function galleryHTML() {
  const dots = DOT_STYLES.map((s) => tile(s, '', { dotStyle: s, eyeStyle: 'rounded', fg: '#16213e' }, PROFILES.dot[s])).join('');
  const eyes = EYE_STYLES.map((s) => tile(s, '', { eyeStyle: s, dotStyle: 'rounded', fg: '#16213e' }, PROFILES.eye[s])).join('');
  const presets = PRESETS.map((p) => tile(p.name, '', p.o)).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>QR style gallery</title>
<style>
 :root { --bg:#0e1116; --card:#fff; --ink:#16213e; --mut:#667; }
 body { margin:0; padding:24px; background:#f4f5f7; color:var(--ink); font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; }
 h1 { margin:0 0 4px; font-size:26px; }
 .lead { color:var(--mut); margin:0 0 22px; }
 h2 { font-size:18px; margin:30px 0 12px; border-bottom:2px solid #e3e6ea; padding-bottom:6px; }
 .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(190px,1fr)); gap:16px; }
 figure { margin:0; background:var(--card); border:1px solid #e3e6ea; border-radius:10px; padding:10px; text-align:center; }
 img { width:100%; height:auto; aspect-ratio:1/1; image-rendering:auto; }
 figcaption b { display:block; font-size:13px; margin-top:8px; }
 figcaption span { display:block; font-size:11px; color:var(--mut); }
 a:hover img { outline:2px solid #4f7cff; outline-offset:2px; border-radius:6px; }
 .tip { background:#fff8e1; border:1px solid #ffe082; border-radius:8px; padding:10px 12px; font-size:13px; margin:18px 0; }
 code { background:#eceff3; padding:1px 5px; border-radius:4px; font-size:12.5px; }
 .badge { display:inline-block; font-size:10px; text-transform:uppercase; letter-spacing:.04em; padding:1px 6px; border-radius:20px; margin-top:3px; }
 .badge.ok { background:#e6f4ea; color:#137333; }
 .badge.mid { background:#e8f0fe; color:#1a56b0; }
 .badge.warn { background:#fdecea; color:#c5221f; }
</style></head><body>
<h1>QR style gallery</h1>
<p class="lead">Every option is available in the free backend — <b>${DOT_STYLES.length} dot styles</b> ×
<b>${EYE_STYLES.length} eye styles</b>, plus gradients and logos. Click any tile for the 1024&nbsp;px version.</p>
<div class="tip"><b>safe</b> = decoded by a strict reader (jsQR) at full and reduced size; <b>decorative</b> = that reader rejects the shape, so test with your phone before printing.
Sparse shapes (<b>star, heart, clover, flower, cross, triangle</b>) are auto-enlarged so the code still
scans. Safest picks for print or tiny screens: <b>square / rounded / dots</b> modules with <b>square / rounded / circle</b> eyes.</div>
<h2>Presets</h2><div class="grid">${presets}</div>
<h2>Dot styles (${DOT_STYLES.length})</h2><div class="grid">${dots}</div>
<h2>Eye styles (${EYE_STYLES.length})</h2><div class="grid">${eyes}</div>
<h2>Use it</h2>
<p><code>POST /api/qr</code> with <code>{"vcard":{...},"dotStyle":"heart","eyeStyle":"classy","fg":"#b71c1c","fg2":"#f06292","format":"png","size":1024}</code>
— or the <a href="/">demo page</a> to mix any combination.</p>
</body></html>`;
}

module.exports = { galleryHTML, PRESETS };
