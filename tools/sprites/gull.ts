/** Seabird: small, original, 6-frame flap cycle, facing right. Sized for 640×200. */
import { Bitmap, R, writeSheet } from './lib/pixel';

const W = 32;
const H = 22;
// wing-tip height relative to the body for each frame (negative = up), in px
const TIPS = [-8, -6, 0, 6, 2, -4];

export function buildGull(outDir: string) {
  const frames = TIPS.map((tip) => {
    const b = new Bitmap(W, H);
    const cx = 16, cy = 10;
    const elbow = Math.round(tip * 0.45) - 2;
    for (const side of [-1, 1]) {
      const ex = cx + side * 6, tx = cx + side * 14;
      // inner wing: two px thick, bright leading edge
      b.line(cx, cy, ex, cy + elbow, R(6));
      b.line(cx, cy + 1, ex, cy + elbow + 1, R(4));
      b.line(ex, cy + elbow, tx, cy + tip, R(5));
      b.set(tx, cy + tip, R(2)); // dark wing tip
      b.set(tx - side, cy + tip + (tip > 0 ? -1 : 1) * 0, R(3));
    }
    b.rect(cx - 4, cy, 9, 2, R(7)); // body
    b.rect(cx - 4, cy + 2, 7, 1, R(5)); // belly shade
    b.rect(cx - 6, cy, 2, 1, R(5)); // tail
    b.rect(cx + 5, cy - 2, 3, 3, R(7)); // head
    b.set(cx + 6, cy - 1, R(1)); // eye
    b.rect(cx + 8, cy - 1, 2, 1, R(5)); // beak
    return b;
  });
  return writeSheet(outDir, 'gull', W, H, [16, 10], { flap: { frames, fps: 9, loop: true } });
}
