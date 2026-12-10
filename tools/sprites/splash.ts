/**
 * Water splash (re-entry crown + droplets), 7 frames, anchored at the
 * waterline (bottom center).
 */
import { Bitmap, R, writeSheet } from './lib/pixel';
import { Rng } from '../../src/core/rng';

// Sized for 640×200.
const W = 52;
const H = 40;
const K = 1.24; // scale vs. the original 40×32 design
const FRAMES = 7;

export function buildSplash(outDir: string) {
  const rng = new Rng(7);
  // fixed set of droplets, each with a launch angle and speed
  const drops = Array.from({ length: 40 }, () => ({
    a: -Math.PI / 2 + rng.range(-0.95, 0.95),
    v: rng.range(14, 30) * K,
    size: rng.next() < 0.3 ? 2 : 1,
  }));
  const frames: Bitmap[] = [];
  for (let f = 0; f < FRAMES; f++) {
    const t = (f + 1) / FRAMES; // 0..1
    const b = new Bitmap(W, H);
    const base = H - 2;
    // crown walls: rise then collapse
    const crownH = Math.sin(Math.min(1, t * 1.6) * Math.PI) * 13 * K;
    const crownW = (5 + t * 9) * K;
    for (const side of [-1, 1]) {
      for (let k = 0; k < crownH; k++) {
        const x = W / 2 + side * (crownW - k * 0.25);
        b.rect(Math.round(x) - (side < 0 ? 1 : 0), base - k, 2, 1, k > crownH - 4 ? R(7) : k % 3 === 0 ? R(6) : R(5));
      }
    }
    // center column early on
    if (t < 0.6) {
      const ch = Math.sin((t / 0.6) * Math.PI) * 18 * K;
      for (let k = 0; k < ch; k++) b.rect(W / 2 - 1, base - k, 3 - (k > ch * 0.7 ? 1 : 0), 1, k > ch - 4 ? R(7) : R(6));
    }
    // droplets (ballistic)
    const tt = t * 1.1;
    for (const d of drops) {
      const x = W / 2 + Math.cos(d.a) * d.v * tt;
      const y = base + Math.sin(d.a) * d.v * tt + 28 * K * tt * tt;
      if (y < base) b.rect(Math.round(x), Math.round(y), d.size, d.size, d.size > 1 ? R(6) : R(7));
    }
    // foam patch on the surface, spreading and fading
    const foamW = (6 + t * 14) * K;
    for (let x = -foamW; x <= foamW; x++) {
      if ((x + f) % 3 === 0 && t > 0.5) continue;
      b.set(W / 2 + x, base + 1, t < 0.75 ? R(6) : R(4));
      if (Math.abs(x) < foamW * 0.6) b.set(W / 2 + x, base, R(5));
    }
    frames.push(b);
  }
  return writeSheet(outDir, 'splash', W, H, [W / 2, H - 2], { burst: { frames, fps: 14, loop: false } });
}
