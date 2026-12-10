/**
 * Roadside props for the high 3/4 road scenes: trees (round and pine),
 * a street lamp and a tire stack. Original designs; anchor = ground contact.
 * One animation per prop type; frames are variants (fps 0, scene picks).
 */
import { Bitmap, HOT, R, ditherLevel, writeSheet } from './lib/pixel';

const W = 22;
const H = 30;
const ANCHOR: [number, number] = [11, 27];

function roundTree(r: number, seed: number): Bitmap {
  const b = new Bitmap(W, H);
  const cx = 11, base = 27;
  // shadow ellipse
  b.ellipse(cx + 2, base, r * 0.9, r * 0.35, R(0));
  // trunk
  b.rect(cx - 1, base - 6, 2, 6, R(2));
  // canopy: a few overlapping blobs, lit from upper-left
  const cy = base - 6 - r * 0.9;
  const blobs = [
    [0, 0, r],
    [-r * 0.45, r * 0.15, r * 0.7],
    [r * 0.45, r * 0.2, r * 0.7],
    [r * 0.1 * (seed % 3 - 1), -r * 0.45, r * 0.65],
  ];
  for (const [dx, dy, rr] of blobs)
    b.ellipse(cx + dx, cy + dy, rr, rr * 0.85, (x, y, u, v) => {
      const light = 3.4 - u * 1.1 - v * 1.3 + (((x * 7 + y * 13 + seed) % 5) - 2) * 0.12;
      return ditherLevel(Math.max(1, Math.min(5.4, light)), x, y);
    });
  b.outline(R(0));
  return b;
}

function pineTree(h: number): Bitmap {
  const b = new Bitmap(W, H);
  const cx = 11, base = 27;
  b.ellipse(cx + 2, base, 5, 2, R(0));
  b.rect(cx, base - 3, 1, 3, R(2));
  for (let tier = 0; tier < 3; tier++) {
    const ty = base - 3 - tier * (h / 3.4);
    const hw = 7 - tier * 1.8;
    for (let y = 0; y < h / 2.2; y++) {
      const w = hw * (y / (h / 2.2));
      for (let x = -Math.round(w); x <= Math.round(w); x++) {
        const lv = 2.2 + (x < 0 ? 1.4 : 0.4) + (1 - y / (h / 2.2)) * 0.6;
        b.set(cx + x, ty - h / 2.2 + y, ditherLevel(lv, cx + x, y));
      }
    }
  }
  b.outline(R(0));
  return b;
}

function lamp(): Bitmap {
  const b = new Bitmap(W, H);
  const x = 9, base = 27;
  b.rect(x - 1, base - 1, 3, 1, R(2));
  b.rect(x, base - 22, 1, 21, R(3));
  b.rect(x + 1, base - 22, 4, 1, R(3));
  b.rect(x + 3, base - 21, 3, 1, R(5));
  b.set(x + 4, base - 20, HOT);
  b.set(x + 3, base - 20, R(7));
  return b;
}

function tireStack(): Bitmap {
  const b = new Bitmap(W, H);
  const cx = 11, base = 27;
  for (let i = 0; i < 3; i++) {
    const y = base - 2 - i * 2;
    b.ellipse(cx, y, 3.5, 1.6, i === 2 ? R(3) : R(1));
    if (i === 2) b.set(cx, y, R(0));
  }
  b.outline(R(0));
  return b;
}

export function buildRoadside(outDir: string) {
  return writeSheet(outDir, 'roadside', W, H, ANCHOR, {
    tree: { frames: [roundTree(7, 1), roundTree(8.5, 2), roundTree(6, 3), pineTree(18), pineTree(22)], fps: 0, loop: false },
    lamp: { frames: [lamp()], fps: 0, loop: false },
    tires: { frames: [tireStack()], fps: 0, loop: false },
  });
}
