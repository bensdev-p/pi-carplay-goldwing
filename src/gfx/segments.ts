/**
 * Seven-segment digit geometry (original drawing), for VFD-style clocks.
 * Segments: a top, b upper-right, c lower-right, d bottom, e lower-left,
 * f upper-left, g middle. Digits lean by `slant` (x shift per unit of height).
 */
export const SEGMENT_MASK: Record<string, number> = {
  //        gfedcba
  '0': 0b0111111,
  '1': 0b0000110,
  '2': 0b1011011,
  '3': 0b1001111,
  '4': 0b1100110,
  '5': 0b1101101,
  '6': 0b1111101,
  '7': 0b0000111,
  '8': 0b1111111,
  '9': 0b1101111,
  '-': 0b1000000,
  ' ': 0,
};

export interface DigitGeom {
  w: number;
  h: number;
  /** Segment thickness. */
  t: number;
  /** Gap between neighbouring segments. */
  gap: number;
  slant: number;
}

/** Path every segment set in `mask` into ctx (caller fills). Origin = digit's top-left. */
export function pathSegments(ctx: CanvasRenderingContext2D, x: number, y: number, mask: number, d: DigitGeom) {
  const { w, h, t, gap, slant } = d;
  const ht = t / 2;
  const mid = h / 2;
  const sk = (px: number, py: number): [number, number] => [x + px + (h - py) * slant, y + py];
  const poly = (pts: [number, number][]) => {
    const [x0, y0] = sk(pts[0][0], pts[0][1]);
    ctx.moveTo(x0, y0);
    for (let i = 1; i < pts.length; i++) {
      const [xx, yy] = sk(pts[i][0], pts[i][1]);
      ctx.lineTo(xx, yy);
    }
    ctx.closePath();
  };
  const horiz = (yc: number) => {
    const x0 = ht + gap;
    const x1 = w - ht - gap;
    poly([
      [x0, yc],
      [x0 + ht, yc - ht],
      [x1 - ht, yc - ht],
      [x1, yc],
      [x1 - ht, yc + ht],
      [x0 + ht, yc + ht],
    ]);
  };
  const vert = (xc: number, ya: number, yb: number) => {
    const y0 = ya + gap;
    const y1 = yb - gap;
    poly([
      [xc, y0],
      [xc + ht, y0 + ht],
      [xc + ht, y1 - ht],
      [xc, y1],
      [xc - ht, y1 - ht],
      [xc - ht, y0 + ht],
    ]);
  };
  if (mask & 1) horiz(ht); // a
  if (mask & 2) vert(w - ht, ht, mid); // b
  if (mask & 4) vert(w - ht, mid, h - ht); // c
  if (mask & 8) horiz(h - ht); // d
  if (mask & 16) vert(ht, mid, h - ht); // e
  if (mask & 32) vert(ht, ht, mid); // f
  if (mask & 64) horiz(mid); // g
}
