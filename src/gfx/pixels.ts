import { makeLayer } from './layer';

/**
 * Helpers for baking pixel-art layers at init time (never per frame).
 */

/** 4×4 Bayer matrix, values 0..15. */
const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** True if pixel (x,y) should take the "second" color at coverage t (0..1). */
export const dither = (x: number, y: number, t: number) => t * 16 > BAYER4[(y & 3) * 4 + (x & 3)] + 0.5;

/** Parse "rgb(r,g,b)" / "#rrggbb" into components. */
export function parseColor(c: string): [number, number, number] {
  if (c.startsWith('#')) {
    const n = parseInt(c.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const m = c.match(/[\d.]+/g) ?? ['0', '0', '0'];
  return [+m[0], +m[1], +m[2]];
}

/**
 * Fill rows [y0, y1) blending colorA (top) → colorB (bottom) with ordered
 * dithering: the banded, dithered gradients of early-90s LCD art.
 * colorA may be null (= leave those pixels untouched). Uses ImageData, so it
 * is fast enough to re-bake on palette changes even on the Pi.
 */
export function ditherGradient(g: CanvasRenderingContext2D, x0: number, w: number, y0: number, y1: number, colorA: string | null, colorB: string, curve = 1) {
  const h = y1 - y0;
  if (h <= 0 || w <= 0) return;
  const img = new ImageData(w, h);
  const d = img.data;
  const a = colorA ? parseColor(colorA) : null;
  const b = parseColor(colorB);
  for (let y = 0; y < h; y++) {
    const t = Math.pow((y + 0.5) / h, curve);
    for (let x = 0; x < w; x++) {
      const c = dither(x0 + x, y0 + y, t) ? b : a;
      if (!c) continue;
      const o = (y * w + x) * 4;
      d[o] = c[0];
      d[o + 1] = c[1];
      d[o + 2] = c[2];
      d[o + 3] = 255;
    }
  }
  blitImageData(g, img, x0, y0);
}

/**
 * Composite an ImageData onto a canvas *with* alpha blending (putImageData
 * would overwrite). Building fresh ImageData and blitting avoids getImageData
 * readbacks, which can push Chromium canvases into slow software mode.
 */
export function blitImageData(g: CanvasRenderingContext2D, img: ImageData, x: number, y: number) {
  const tmp = makeLayer(img.width, img.height);
  tmp.ctx.putImageData(img, 0, 0);
  g.drawImage(tmp.canvas as CanvasImageSource, x, y);
}

/**
 * Seamless 1D noise over a period P: sum of sines whose frequencies are
 * integer multiples of 1/P, so f(x) == f(x + P). Returns roughly -1..1.
 */
export function periodicNoise(P: number, seed: number, octaves: [cycles: number, amp: number][]) {
  const phases = octaves.map((_, i) => ((seed * 9301 + i * 49297) % 233280) / 233280 * Math.PI * 2);
  const norm = octaves.reduce((s, [, a]) => s + a, 0);
  return (x: number) => {
    let v = 0;
    octaves.forEach(([c, a], i) => (v += a * Math.sin((x / P) * Math.PI * 2 * c + phases[i])));
    return v / norm;
  };
}
