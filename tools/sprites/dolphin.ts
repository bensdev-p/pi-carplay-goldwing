/**
 * Dolphin sprite: original side-view design, facing right.
 *  - "swim": 8-frame fluke-beat cycle (level)
 *  - "leap": 11 frames pitched from nose-up to nose-down; the scene picks the
 *    frame from the flight angle (see `angles` in the manifest).
 * Shape is an implicit model in local units (nose at +x), rasterized per frame,
 * so rotated frames stay crisp.
 */
import { Bitmap, R, ditherLevel, frameTransform, inPoly, writeSheet } from './lib/pixel';

// ---- Tweakables --------------------------------------------------------------
// Sized for the 640×200 internal resolution (2× the original 320×100 design).
const FRAME_W = 76;
const FRAME_H = 64;
const MODEL_LEN = 34; // model units (shape tables below)
const LEN = 46; // drawn body length in px
const SCALE = LEN / MODEL_LEN;
const SWIM_FRAMES = 8;
const TAIL_AMP = 3.4; // model units of tail travel
const LEAP_ANGLES = [-60, -48, -36, -24, -12, 0, 12, 24, 36, 48, 60]; // degrees, + = nose down
const COLORS = { outline: R(1), rim: R(6), fin: R(3), eye: R(1) };
/** Shading: back → belly as a continuous ramp level, ordered-dithered. */
const BACK_LEVEL = 2.6;
const BELLY_LEVEL = 6.4;

// Body half-heights (above / below the centerline) sampled along s = 0 (tail) … 1 (nose).
const S = [0, 0.1, 0.3, 0.5, 0.65, 0.78, 0.84, 0.88, 0.9, 1.0];
const TOP = [0.9, 1.5, 3.3, 4.9, 5.2, 4.9, 4.2, 2.8, 1.3, 0.9];
const BOT = [0.9, 1.3, 2.9, 4.5, 4.7, 4.1, 3.4, 2.4, 1.3, 0.8];

const lerpTable = (xs: number[], ys: number[], x: number) => {
  if (x <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++)
    if (x <= xs[i]) {
      const t = (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
      return ys[i - 1] + (ys[i] - ys[i - 1]) * t;
    }
  return ys[ys.length - 1];
};

/** Build the shading function for one pose. `bend` = tail displacement (px), `arch` = whole-body curve. */
function dolphinShader(bend: number, arch = 0) {
  const half = MODEL_LEN / 2;
  const sOf = (lx: number) => (lx + half) / MODEL_LEN;
  const center = (s: number) => bend * Math.pow(1 - s, 2.2) + arch * (s - 0.5) * (s - 0.5) * 4;
  const xOf = (s: number) => s * MODEL_LEN - half;
  const top = (s: number) => center(s) - lerpTable(S, TOP, s);
  const bot = (s: number) => center(s) + lerpTable(S, BOT, s);

  // tail direction for the flukes
  const tailX = xOf(0), tailY = center(0);
  const slope = (center(0.08) - center(0)) / (MODEL_LEN * 0.08);
  const ang = Math.atan(slope);
  const rot = (px: number, py: number): [number, number] => [
    tailX + px * Math.cos(ang) - py * Math.sin(ang),
    tailY + px * Math.sin(ang) + py * Math.cos(ang),
  ];
  const flukes = [rot(1, -1), rot(-5, -3.6), rot(-7.5, -3.2), rot(-3.5, 0), rot(-7.5, 3.2), rot(-5, 3.6), rot(1, 1)];
  const dorsal = [
    [xOf(0.6), top(0.6) + 0.5],
    [xOf(0.55), top(0.55) - 3],
    [xOf(0.48), top(0.48) - 6],
    [xOf(0.4), top(0.4) - 8],
    [xOf(0.37), top(0.37) - 7.4],
    [xOf(0.41), top(0.41) - 4],
    [xOf(0.4), top(0.4) + 0.5],
  ] as [number, number][];
  const pectoral = [
    [xOf(0.73), bot(0.73) - 0.5],
    [xOf(0.6), bot(0.6) + 4.2],
    [xOf(0.58), bot(0.58) + 3.6],
    [xOf(0.64), bot(0.64) - 0.5],
  ] as [number, number][];
  const eye = [xOf(0.83), center(0.83) - 1.0];

  return (lx: number, ly: number, px: number, py: number): number => {
    const s = sOf(lx);
    if (s >= 0 && s <= 1) {
      const t = top(s), b = bot(s);
      if (ly >= t && ly <= b) {
        if (Math.abs(lx - eye[0]) < 0.7 && Math.abs(ly - eye[1]) < 0.7) return lx > eye[0] + 0.2 && ly < eye[1] ? R(7) : COLORS.eye;
        // mouth line from the beak tip back under the eye
        if (s > 0.86 && s < 0.99 && Math.abs(ly - (center(s) + 0.7)) < 0.5) return COLORS.eye;
        const v = (ly - t) / (b - t);
        if (v < 0.08 && s > 0.15 && s < 0.86) return COLORS.rim;
        if (v < 0.16 && s > 0.3 && s < 0.8) return R(5);
        // the light belly patch sweeps up toward the head, like a real dolphin's
        const vv = Math.min(1, v + 0.25 * Math.max(0, s - 0.6));
        return ditherLevel(BACK_LEVEL + (BELLY_LEVEL - BACK_LEVEL) * vv * vv, px, py);
      }
    }
    if (inPoly(lx, ly, dorsal)) return COLORS.fin;
    if (inPoly(lx, ly, pectoral)) return R(4);
    if (inPoly(lx, ly, flukes)) return COLORS.fin;
    return 0;
  };
}

function frame(angleDeg: number, bend: number, arch: number) {
  const bm = new Bitmap(FRAME_W, FRAME_H);
  bm.sample(dolphinShader(bend, arch), frameTransform(FRAME_W / 2, FRAME_H / 2, (angleDeg * Math.PI) / 180, SCALE));
  bm.outline(COLORS.outline);
  return bm;
}

export function buildDolphin(outDir: string) {
  const swim = Array.from({ length: SWIM_FRAMES }, (_, i) => frame(0, TAIL_AMP * Math.sin((i / SWIM_FRAMES) * Math.PI * 2), 0));
  // In flight the body arches slightly and the tail trails the arc.
  const leap = LEAP_ANGLES.map((a) => frame(a, a * 0.03, -0.6));
  return writeSheet(outDir, 'dolphin', FRAME_W, FRAME_H, [FRAME_W / 2, FRAME_H / 2], {
    swim: { frames: swim, fps: 10, loop: true },
    leap: { frames: leap, fps: 0, loop: false, angles: LEAP_ANGLES },
  });
}
