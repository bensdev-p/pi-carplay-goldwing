/**
 * Dolphin sprites in the OEL tone style: original side-view design facing
 * right, posterized 4-tone shading with row hatching, sun-lit back rim and a
 * black outline for separation (no colored outlines on these panels).
 *  - "swim": 8-frame fluke-beat cycle
 *  - "leap": 11 frames pitched nose-up → nose-down; `angles` in the manifest
 * Two sizes: dolphin (near) and dolphin_far.
 */
import { Bitmap, TN, frameTransform, inPoly, tone, writeSheet } from './lib/pixel';

const MODEL_LEN = 34; // model units (shape tables below)
const SWIM_FRAMES = 8;
const TAIL_AMP = 3.4;
const LEAP_ANGLES = [-60, -48, -36, -24, -12, 0, 12, 24, 36, 48, 60];
/** Tone (0..1) of the back → belly, and the lit rim on top. */
const BACK_TONE = 0.78;
const BELLY_TONE = 1.0;
const RIM_TONE = 1.0;
const FIN_TONE = 0.62;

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

function dolphinShader(bend: number, arch: number, rimPx: number) {
  const half = MODEL_LEN / 2;
  const sOf = (lx: number) => (lx + half) / MODEL_LEN;
  const center = (s: number) => bend * Math.pow(1 - s, 2.2) + arch * (s - 0.5) * (s - 0.5) * 4;
  const xOf = (s: number) => s * MODEL_LEN - half;
  const top = (s: number) => center(s) - lerpTable(S, TOP, s);
  const bot = (s: number) => center(s) + lerpTable(S, BOT, s);

  const tailX = xOf(0), tailY = center(0);
  const ang = Math.atan((center(0.08) - center(0)) / (MODEL_LEN * 0.08));
  const rot = (px: number, py: number): [number, number] => [
    tailX + px * Math.cos(ang) - py * Math.sin(ang),
    tailY + px * Math.sin(ang) + py * Math.cos(ang),
  ];
  const flukes = [rot(1, -1), rot(-5, -3.6), rot(-7.5, -3.2), rot(-3.5, 0), rot(-7.5, 3.2), rot(-5, 3.6), rot(1, 1)];
  const dorsal = [
    [xOf(0.6), top(0.6) + 0.5], [xOf(0.55), top(0.55) - 3], [xOf(0.48), top(0.48) - 6],
    [xOf(0.4), top(0.4) - 8], [xOf(0.37), top(0.37) - 7.4], [xOf(0.41), top(0.41) - 4], [xOf(0.4), top(0.4) + 0.5],
  ] as [number, number][];
  const pectoral = [
    [xOf(0.73), bot(0.73) - 0.5], [xOf(0.6), bot(0.6) + 4.2], [xOf(0.58), bot(0.58) + 3.6], [xOf(0.64), bot(0.64) - 0.5],
  ] as [number, number][];
  const eye = [xOf(0.83), center(0.83) - 1.0];

  return (lx: number, ly: number, px: number, py: number): number => {
    const s = sOf(lx);
    if (s >= 0 && s <= 1) {
      const t = top(s), b = bot(s);
      if (ly >= t && ly <= b) {
        if (Math.abs(lx - eye[0]) < 0.9 && Math.abs(ly - eye[1]) < 0.9) return TN(0);
        if (s > 0.86 && s < 0.99 && Math.abs(ly - (center(s) + 0.7)) < 0.5) return TN(0); // mouth line
        if (ly - t < rimPx && s > 0.15 && s < 0.88) return tone(RIM_TONE, px, py);
        const v = (ly - t) / (b - t);
        const vv = Math.min(1, v + 0.25 * Math.max(0, s - 0.6));
        return tone(BACK_TONE + (BELLY_TONE - BACK_TONE) * vv * vv, px, py);
      }
    }
    if (inPoly(lx, ly, dorsal)) return tone(FIN_TONE, px, py);
    if (inPoly(lx, ly, pectoral)) return tone(0.5, px, py);
    if (inPoly(lx, ly, flukes)) return tone(FIN_TONE, px, py);
    return 0;
  };
}

function buildSize(outDir: string, name: string, len: number, frameW: number, frameH: number) {
  const scale = len / MODEL_LEN;
  const rim = 1.2 / scale; // ~1 px lit rim in model units
  const frame = (angleDeg: number, bend: number, arch: number) => {
    const bm = new Bitmap(frameW, frameH);
    bm.sample(dolphinShader(bend, arch, rim), frameTransform(frameW / 2, frameH / 2, (angleDeg * Math.PI) / 180, scale));
    bm.outline(TN(0));
    return bm;
  };
  const swim = Array.from({ length: SWIM_FRAMES }, (_, i) => frame(0, TAIL_AMP * Math.sin((i / SWIM_FRAMES) * Math.PI * 2), 0));
  const leap = LEAP_ANGLES.map((a) => frame(a, a * 0.03, -0.6));
  return writeSheet(outDir, name, frameW, frameH, [frameW / 2, frameH / 2], {
    swim: { frames: swim, fps: 10, loop: true },
    leap: { frames: leap, fps: 0, loop: false, angles: LEAP_ANGLES },
  });
}

export function buildDolphin(outDir: string) {
  buildSize(outDir, 'dolphin_far', 19, 32, 28);
  return buildSize(outDir, 'dolphin', 38, 62, 54);
}
