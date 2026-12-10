import { makeLayer } from './layer';
import type { Palette } from './palettes';
import { toneLevel } from './tone';

/**
 * Bake a layer pixel-by-pixel from a tone function: (x, y) → tone 0..1, or
 * -1 for transparent. Output uses only the palette's 4 tones with the OEL
 * row hatching. Builds fresh ImageData (no canvas readback). Init-time only.
 */
export function bakeTone(w: number, h: number, pal: Palette, toneAt: (x: number, y: number) => number) {
  const layer = makeLayer(w, h);
  const img = new ImageData(Math.max(1, w), Math.max(1, h));
  const d = img.data;
  const c = pal.tonesRGB;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const t = toneAt(x, y);
      if (t < 0) continue;
      const rgb = c[toneLevel(t, x, y)];
      const o = (y * w + x) * 4;
      d[o] = rgb[0];
      d[o + 1] = rgb[1];
      d[o + 2] = rgb[2];
      d[o + 3] = 255;
    }
  layer.ctx.putImageData(img, 0, 0);
  return layer;
}
