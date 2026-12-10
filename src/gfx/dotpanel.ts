import { ADVANCE, GLYPH_H, GLYPH_W, glyph } from './dotfont';
import { makeLayer } from './layer';
import type { Palette, RGB } from './palettes';

export type Layer = ReturnType<typeof makeLayer>;

/**
 * A dot-matrix display: a grid of `cols × rows` dots, each with a brightness
 * level 0..7 (0 = unlit "ghost" dot, 1..7 = palette ramp). Scenes write levels
 * into a byte buffer; render() turns it into pixels cheaply:
 *   1. one putImageData of cols×rows pixels (one pixel per dot),
 *   2. one nearest-neighbor drawImage scaled up by `pitch`,
 *   3. one drawImage of a pre-baked mask that cuts the gaps between dots.
 * So a 128×40 panel costs three blits per frame regardless of content.
 */
export class DotPanel {
  readonly levels: Uint8Array;
  private img: ImageData;
  private small: Layer;
  private mask: Layer;
  private lut: RGB[] = [];
  /** Unlit dots are fully transparent (for HUDs drawn over a scene). */
  private transparent = false;

  constructor(
    readonly cols: number,
    readonly rows: number,
    readonly pitch: number,
    /** Lit dot size in pixels (≤ pitch). pitch - dot = gap. */
    readonly dot: number = Math.max(1, pitch - 1),
    /** Round the dot corners (needs dot ≥ 3). */
    readonly round = dot >= 3,
  ) {
    this.levels = new Uint8Array(cols * rows);
    this.img = new ImageData(cols, rows);
    this.small = makeLayer(cols, rows);
    this.mask = makeLayer(cols * pitch, rows * pitch);
    this.bakeMask();
  }

  get width() {
    return this.cols * this.pitch;
  }
  get height() {
    return this.rows * this.pitch;
  }

  private bakeMask() {
    const { pitch, dot } = this;
    if (dot >= pitch && !this.round) return; // nothing to cut
    const g = this.mask.ctx;
    // One cell, then tile it.
    const cell = makeLayer(pitch, pitch);
    const c = cell.ctx;
    c.fillStyle = '#000';
    c.fillRect(0, 0, pitch, pitch);
    c.clearRect(0, 0, dot, dot);
    if (this.round) {
      c.fillRect(0, 0, 1, 1);
      c.fillRect(dot - 1, 0, 1, 1);
      c.fillRect(0, dot - 1, 1, 1);
      c.fillRect(dot - 1, dot - 1, 1, 1);
    }
    const pat = g.createPattern(cell.canvas as CanvasImageSource, 'repeat')!;
    g.fillStyle = pat;
    g.fillRect(0, 0, this.width, this.height);
  }

  /** Map levels to colors: 0 = ghost (unlit dot), 1..7 = ramp[1..7]. */
  setPalette(pal: Palette, ghost = true, transparent = false) {
    this.transparent = transparent;
    const r0 = pal.rampRGB[0];
    const k = pal.mode === 'night' ? 0.55 : 1;
    const off: RGB = ghost ? [r0[0] * k, r0[1] * k, r0[2] * k] : [0, 0, 0];
    this.lut = [off];
    for (let i = 1; i < 8; i++) this.lut.push(pal.rampRGB[i] as RGB);
  }

  clear(level = 0) {
    this.levels.fill(level);
  }

  set(x: number, y: number, level: number) {
    if (x < 0 || y < 0 || x >= this.cols || y >= this.rows) return;
    const i = y * this.cols + x;
    if (level > this.levels[i]) this.levels[i] = level;
  }

  /** Fill a rectangle of dots (overwrites). */
  fill(x: number, y: number, w: number, h: number, level: number) {
    const x0 = Math.max(0, x | 0);
    const x1 = Math.min(this.cols, (x + w) | 0);
    for (let yy = Math.max(0, y | 0); yy < Math.min(this.rows, (y + h) | 0); yy++)
      if (x1 > x0) this.levels.fill(level, yy * this.cols + x0, yy * this.cols + x1);
  }

  /**
   * Draw text (prepared with prepareText) at dot position x, y, scaled by an
   * integer. Clips to the panel and to [clipX0, clipX1). No allocations.
   */
  text(s: string, x: number, y: number, level: number, scale = 1, clipX0 = 0, clipX1 = this.cols) {
    const adv = ADVANCE * scale;
    const cols = this.cols;
    const lv = this.levels;
    x = Math.round(x);
    for (let c = 0; c < s.length; c++) {
      const cx = x + c * adv;
      if (cx >= clipX1) break;
      if (cx + GLYPH_W * scale <= clipX0) continue;
      const g = glyph(s[c]);
      for (let gy = 0; gy < GLYPH_H; gy++)
        for (let gx = 0; gx < GLYPH_W; gx++) {
          if (!g[gy * GLYPH_W + gx]) continue;
          for (let sy = 0; sy < scale; sy++) {
            const py = y + gy * scale + sy;
            if (py < 0 || py >= this.rows) continue;
            for (let sx = 0; sx < scale; sx++) {
              const px = cx + gx * scale + sx;
              if (px < clipX0 || px >= clipX1 || px < 0 || px >= cols) continue;
              const i = py * cols + px;
              if (level > lv[i]) lv[i] = level;
            }
          }
        }
    }
  }

  render(g: CanvasRenderingContext2D, x: number, y: number) {
    const d = this.img.data;
    const lv = this.levels;
    const lut = this.lut;
    for (let i = 0, o = 0; i < lv.length; i++, o += 4) {
      const c = lut[lv[i]];
      d[o] = c[0];
      d[o + 1] = c[1];
      d[o + 2] = c[2];
      d[o + 3] = this.transparent && lv[i] === 0 ? 0 : 255;
    }
    this.small.ctx.putImageData(this.img, 0, 0);
    const smooth = g.imageSmoothingEnabled;
    g.imageSmoothingEnabled = false;
    g.drawImage(this.small.canvas as CanvasImageSource, x, y, this.width, this.height);
    g.imageSmoothingEnabled = smooth;
    if (!this.transparent && (this.dot < this.pitch || this.round)) g.drawImage(this.mask.canvas as CanvasImageSource, x, y);
  }
}
