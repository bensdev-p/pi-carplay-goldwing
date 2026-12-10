/** Seabird: small, original, 6-frame flap cycle, facing right. Sized for 320×100. */
import { Bitmap, R, writeSheet } from './lib/pixel';

const W = 16;
const H = 11;
// wing-tip height relative to the body for each frame (negative = up)
const TIPS = [-4, -3, 0, 3, 1, -2];

export function buildGull(outDir: string) {
  const frames = TIPS.map((tip) => {
    const b = new Bitmap(W, H);
    const cx = 8, cy = 5;
    const elbow = Math.round(tip * 0.45) - 1;
    for (const side of [-1, 1]) {
      const ex = cx + side * 3, tx = cx + side * 7;
      b.line(cx, cy, ex, cy + elbow, R(6));
      b.line(ex, cy + elbow, tx, cy + tip, R(5));
    }
    b.rect(cx - 2, cy, 5, 1, R(7)); // body
    b.set(cx + 3, cy - 1, R(7)); // head
    b.set(cx + 4, cy - 1, R(5)); // beak
    return b;
  });
  return writeSheet(outDir, 'gull', W, H, [8, 5], { flap: { frames, fps: 9, loop: true } });
}
