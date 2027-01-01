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

/* Short payload => few modules => a shape tile can actually show the shape. */
const SAMPLE = 'HELLO CARD 0123';

/* Magnified patches: dots take a data-area patch (clear of finders and timing
   rows), eyes take the top-left finder. Links stay uncropped so a click shows
   the whole code. */
const DOT_CROP = '11,11,8';
const EYE_CROP = '2,2,11';

const qs = (o) => {
  const p = new URLSearchParams();
  p.set('payload', SAMPLE);
  p.set('size', '190');
  p.set('quietZone', '3');
  p.set('format', 'svg');
  for (const [k, v] of Object.entries(o)) if (v != null) p.set(k, String(v));
  return p.toString();
};

const tile = (title, sub, o, tier, zoom) => {
  const t = tier && TIER[tier] ? `<span class="badge ${TIER[tier].cls}" title="${TIER[tier].title}">${TIER[tier].label}</span>` : '';
  return `
   <figure>
     <a href="/api/qr?${qs({ ...o, size: 1024 })}" target="_blank" rel="noopener" title="Open the full code">
       <img src="/api/qr?${qs({ ...o, size: 260, ...(zoom || {}) })}" alt="${title}" loading="lazy">
     </a>
     <figcaption><b>${title}</b>${t}${sub ? `<span>${sub}</span>` : ''}</figcaption>
   </figure>`;
};

function galleryHTML() {
  const dots = DOT_STYLES.map((s) => tile(s, '', { dotStyle: s, eyeStyle: 'rounded', fg: '#16213e' }, PROFILES.dot[s], { crop: DOT_CROP })).join('');
  const eyes = EYE_STYLES.map((s) => tile(s, '', { eyeStyle: s, dotStyle: 'rounded', fg: '#16213e' }, PROFILES.eye[s], { crop: EYE_CROP })).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>qrad · style gallery</title>
<style>
 :root { --bg:#0e1116; --card:#fff; --ink:#16213e; --mut:#667; }
 body { margin:0; padding:0 24px 24px; background:#eef1f6; color:var(--ink); font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; }
 .bar { position:sticky; top:0; z-index:5; margin:0 -24px 22px; padding:11px 24px;
        background:linear-gradient(180deg,#0f172a,#16213e); border-bottom:1px solid #0b1220;
        display:flex; align-items:center; gap:12px; }
 .brand { display:flex; align-items:center; gap:10px; color:#fff; text-decoration:none; }
 .mark { width:30px; height:30px; display:block; }
 .bname { font-size:19px; font-weight:750; letter-spacing:-.02em; }
 .btag { font-size:12px; color:#93a3bd; border-left:1px solid #33425c; padding-left:10px; }
 .bar a.back { margin-left:auto; color:#c8d3e5; font-size:13px; padding:7px 12px; border-radius:8px; text-decoration:none; }
 .bar a.back:hover { background:#22304b; color:#fff; }
 .foot { margin:34px -24px 0; padding:18px 24px 26px; background:#fff; border-top:1px solid #e2e8f0; }
 .foot p { margin:0; font-size:12.5px; color:#64748b; }
 .foot .credit { margin-top:6px; font-size:13px; color:#0f172a; }
 .foot .credit b { color:#4f7cff; font-weight:650; }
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
<div class="bar">
 <a class="brand" href="/">
  <svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8.5" fill="#4f7cff"/>
   <rect x="6" y="6" width="9" height="9" rx="2.5" fill="none" stroke="#fff" stroke-width="2.3"/>
   <rect x="9" y="9" width="3" height="3" rx="1" fill="#fff"/><rect x="19" y="6" width="3" height="3" rx="1" fill="#fff"/>
   <rect x="6" y="19" width="3" height="3" rx="1" fill="#fff"/><rect x="19" y="19" width="7" height="7" rx="2" fill="#fff"/></svg>
  <span class="bname">qrad</span><span class="btag">style gallery</span>
 </a>
 <a class="back" href="/">← Card builder</a>
</div>
<h1>All shapes</h1>
<p class="lead">Every option is available in the free backend — <b>${DOT_STYLES.length} dot styles</b> ×
<b>${EYE_STYLES.length} eye styles</b>, plus gradients and logos. Tiles are magnified patches of a real
code (dots: an 8-module data patch, eyes: one finder pattern); click any tile for the full 1024&nbsp;px code.</p>
<div class="tip"><b>safe</b> = decoded by a strict reader (jsQR) at full and reduced size; <b>decorative</b> = that reader rejects the shape, so test with your phone before printing.
Sparse shapes (<b>star, heart, clover, flower, cross, triangle</b>) are auto-enlarged so the code still
scans. Safest picks for print or tiny screens: <b>square / rounded / dots</b> modules with <b>square / rounded / circle</b> eyes.</div>
<h2>Dot styles (${DOT_STYLES.length})</h2><div class="grid">${dots}</div>
<h2>Eye styles (${EYE_STYLES.length})</h2><div class="grid">${eyes}</div>
<h2>Use it</h2>
<p><code>POST /api/qr</code> with <code>{"vcard":{...},"dotStyle":"heart","eyeStyle":"classy","fg":"#b71c1c","fg2":"#f06292","format":"png","size":1024}</code>
— or the <a href="/">demo page</a> to mix any combination.</p>
<footer class="foot">
 <p><b>qrad</b> — every shape is available through the free backend: <code>dotStyle</code> and <code>eyeStyle</code> on <code>/api/qr</code>.</p>
 <p class="credit">This tool is created by <b>inflam3</b> for <b>Ei Myat Phyo</b></p>
</footer>
</body></html>`;
}

module.exports = { galleryHTML };
