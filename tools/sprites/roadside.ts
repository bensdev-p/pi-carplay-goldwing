/**
 * Roadside props for the high 3/4 road scenes: trees (round and pine),
 * a street lamp and a tire stack. Original designs; anchor = ground contact.
 * One animation per prop type; frames are variants (fps 0, scene picks).
 */
import { Bitmap, HOT, R, ditherLevel, writeSheet } from './lib/pixel';

// 2× the original 22×30 design, for the 640×200 internal resolution.
const W = 44;
const H = 60;
const ANCHOR: [number, number] = [22, 55];

function roundTree(r0: number, seed: number): Bitmap {
  const b = new Bitmap(W, H);
  const r = r0 * 2;
  const cx = 22, base = 55;
  // shadow ellipse
  b.ellipse(cx + 4, base, r * 0.9, r * 0.35, R(0));
  // trunk
  b.rect(cx - 2, base - 12, 4, 12, R(2));
  b.rect(cx - 2, base - 12, 1, 12, R(3));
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
      const n = ((x * 7 + y * 13 + seed * 5) % 11) / 11;
      const light = 3.4 - u * 1.1 - v * 1.3 + (n < 0.12 ? 0.9 : n > 0.9 ? -0.7 : 0);
      return ditherLevel(Math.max(1, Math.min(5.4, light)), x, y);
    });
  b.outline(R(0));
  return b;
}

function pineTree(h0: number): Bitmap {
  const b = new Bitmap(W, H);
  const h = h0 * 2;
  const cx = 22, base = 55;
  b.ellipse(cx + 4, base, 10, 4, R(0));
  b.rect(cx - 1, base - 6, 3, 6, R(2));
  for (let tier = 0; tier < 3; tier++) {
    const ty = base - 6 - tier * (h / 3.4);
    const hw = 14 - tier * 3.6;
    for (let y = 0; y < h / 2.2; y++) {
      const w = hw * (y / (h / 2.2));
      for (let x = -Math.round(w); x <= Math.round(w); x++) {
        if (Math.abs(x) > w - 2 && (x * 5 + y) % 3 === 0) continue; // ragged edge
        const lv = 2.2 + (x < 0 ? 1.4 * Math.min(1, -x / 4) : 0.2) + (1 - y / (h / 2.2)) * 0.6;
        b.set(cx + x, ty - h / 2.2 + y, ditherLevel(lv, cx + x, Math.round(ty + y)));
      }
    }
  }
  b.outline(R(0));
  return b;
}

function lamp(): Bitmap {
  const b = new Bitmap(W, H);
  const x = 18, base = 55;
  b.rect(x - 3, base - 2, 7, 2, R(2));
  b.rect(x - 1, base - 44, 3, 42, R(3));
  b.rect(x - 1, base - 44, 1, 42, R(5));
  b.rect(x + 1, base - 44, 9, 2, R(3));
  b.rect(x + 6, base - 42, 7, 2, R(5));
  b.rect(x + 7, base - 40, 5, 2, HOT);
  b.rect(x + 6, base - 40, 1, 2, R(7));
  return b;
}

function tireStack(): Bitmap {
  const b = new Bitmap(W, H);
  const cx = 22, base = 55;
  for (let i = 0; i < 4; i++) {
    const y = base - 3 - i * 3.6;
    b.ellipse(cx, y, 7, 3.2, (_x, _y, u, v) => (i === 3 && u * u + v * v < 0.3 ? R(0) : v < -0.3 ? R(i === 3 ? 4 : 3) : R(1)));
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
