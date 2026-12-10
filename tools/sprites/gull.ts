/** Seabird silhouette (black, for bright sunset skies), 6-frame flap, facing right. */
import { Bitmap, TN, writeSheet } from './lib/pixel';

const W = 16;
const H = 11;
const TIPS = [-4, -3, 0, 3, 1, -2];

export function buildGull(outDir: string) {
  const ink = TN(0);
  const frames = TIPS.map((tip) => {
    const b = new Bitmap(W, H);
    const cx = 8, cy = 5;
    const elbow = Math.round(tip * 0.45) - 1;
    for (const side of [-1, 1]) {
      const ex = cx + side * 3, tx = cx + side * 7;
      b.line(cx, cy, ex, cy + elbow, ink);
      b.line(cx, cy + 1, ex, cy + elbow + 1, ink);
      b.line(ex, cy + elbow, tx, cy + tip, ink);
    }
    b.rect(cx - 2, cy, 5, 2, ink);
    b.set(cx + 3, cy - 1, ink);
    b.set(cx + 4, cy - 1, ink);
    return b;
  });
  return writeSheet(outDir, 'gull', W, H, [8, 5], { flap: { frames, fps: 9, loop: true } });
}
