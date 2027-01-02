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

/**
 * Snap a pixel size up to a whole number of modules, read from the SVG viewBox.
 * A QR rasterized at fractional module widths (e.g. 1024 px for a 37-module grid)
 * gets uneven, half-pixel module edges — which is exactly what makes thin shape
 * features (heart/diamond notches) drop out on some sizes and not others.
 * Returns the input size unchanged when it is already crisp or cannot be determined.
 */
function crispSize(svg, size) {
  const vb = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  if (!vb) return size;
  const total = Math.round(Number(vb[1]));
  if (!Number.isFinite(total) || total <= 0 || size < total) return size;
  return Math.ceil(size / total) * total;
}

/**
 * Snap an SVG's *own* declared pixel size to a whole number of pixels per module.
 *
 * A file that says width="900" over a 41-module viewBox rasterises at 21.95 px
 * per module: module edges land on fractions, and whether a strict scanner still
 * reads the code then depends on the data bits — the same payload length can scan
 * at one size and fail at another. crispSize() solves this for PNG output; this
 * solves it for the vector, so the delivered file is honest about the size it is
 * crisp at. Any size the caller picks later still works — this only changes what
 * the file declares.
 */
function crispSvg(svg, size) {
  const target = crispSize(svg, size);
  if (target === size) return svg;
  const close = svg.indexOf('>');
  if (close === -1) return svg;
  const head = svg.slice(0, close)
    .replace(/\bwidth="[\d.]+"/, `width="${target}"`)
    .replace(/\bheight="[\d.]+"/, `height="${target}"`);
  return head + svg.slice(close);
}

function svgToPng(svg, size) {
  if (!Resvg) {
    throw new Error(
      'PNG export needs the optional @resvg/resvg-js package. Run: npm install @resvg/resvg-js (SVG export works without it).'
    );
  }
  // resvg does not reliably honour fitTo for upscales, so bake the crisp
  // module-aligned size into the SVG's own width/height as well.
  const target = crispSize(svg, size);
  if (target !== size) {
    svg = svg
      .replace(/(<svg\b[^>]*\bwidth=")[\d.]+(")/, `$1${target}$2`)
      .replace(/(<svg\b[^>]*\bheight=")[\d.]+(")/, `$1${target}$2`);
  }
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: target },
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

module.exports = { svgToPng, svgToPngNative, crispSize, crispSvg, hasPngSupport: () => Resvg !== null };
