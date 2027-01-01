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
  });
  return Buffer.from(resvg.render().asPng());
}

module.exports = { svgToPng, hasPngSupport: () => Resvg !== null };
