'use strict';

/**
 * SVG -> PNG conversion via resvg (optional dependency).
 * If @resvg/resvg-js is not installed, svgToPng() throws a clear
 * error and the API can still serve SVG.
 */

let Resvg = null;
try {
  ({ Resvg } = require('@resvg/resvg-js'));
} catch (_) {
  Resvg = null;
}

function svgToPng(svg, size) {
  if (!Resvg) {
    throw new Error(
      'PNG export needs the optional @resvg/resvg-js package. Run: npm install @resvg/resvg-js (SVG export works without it).'
    );
  }
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: size },
    background: 'rgba(0,0,0,0)',
    loadSystemFonts: true,
  });
  return Buffer.from(resvg.render().asPng());
}

/** Render at native SVG size (no scaling), for compositing tiles. */
function svgToPngNative(svg) {
  if (!Resvg) throw new Error('PNG export needs @resvg/resvg-js');
  return Buffer.from(new Resvg(svg, { loadSystemFonts: true }).render().asPng());
}

module.exports = { svgToPng, svgToPngNative, hasPngSupport: () => Resvg !== null };
