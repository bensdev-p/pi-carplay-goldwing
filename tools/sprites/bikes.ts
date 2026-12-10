/**
 * Chase-cam motorcycles seen from behind, slightly above. Original designs,
 * no badges, logos, liveries or racing numbers:
 *  - touring: a big six-cylinder-era touring bike in the spirit of a mid-80s
 *    full-dress tourer (wide fairing + tall screen, mirrors on the fairing,
 *    trunk with a full-width tail-light band, saddlebags). Rider only.
 *  - bagger:  a modern racing bagger (low fairing, short screen, long bags).
 *  - gp:      a grand-prix sport bike, rider tucked, knee out when leaning.
 * Each animation = frames at the lean angles listed in `angles` (deg, + = right).
 * Shapes are primitives in model units (x right, y up from the tyre contact),
 * rasterized per lean through a rotation, so every lean is drawn cleanly.
 */
import { ACCENT, Bitmap, R, ditherLevel, writeSheet } from './lib/pixel';

const FW = 50;
const FH = 50;
const ANCHOR: [number, number] = [25, 48];

type Hit = (x: number, y: number) => boolean;
type Col = (x: number, y: number, px: number, py: number) => number;
interface Prim {
  hit: Hit;
  col: Col;
}

const rr = (x0: number, y0: number, x1: number, y1: number, r = 0): Hit => (x, y) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.max(x0 + r, Math.min(x1 - r, x));
  const cy = Math.max(y0 + r, Math.min(y1 - r, y));
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r + 1e-6;
};
const el = (cx: number, cy: number, rx: number, ry: number): Hit => (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
const poly = (pts: [number, number][]): Hit => (x, y) => {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const seg = (x0: number, y0: number, x1: number, y1: number, w: number): Hit => (x, y) => {
  const dx = x1 - x0, dy = y1 - y0;
  const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy)));
  return (x - x0 - dx * t) ** 2 + (y - y0 - dy * t) ** 2 <= (w / 2) ** 2;
};
const and = (a: Hit, b: Hit): Hit => (x, y) => a(x, y) && b(x, y);
const mirror = (h: (s: number) => Hit): Hit => (x, y) => h(-1)(x, y) || h(1)(x, y);

/** Shaded fill: light from the upper left, ordered dither. */
const lit = (base: number, k = 0.06, ky = 0.02): Col => (x, y, px, py) => ditherLevel(Math.max(0.6, Math.min(7, base - x * k + y * ky)), px, py);
const flat = (c: number): Col => () => c;

function touring(): Prim[] {
  const body = lit(4.4);
  return [
    // fairing (wide, behind the rider) with mirrors on its edges
    { hit: rr(-22, 33, 22, 44, 5), col: lit(4.1, 0.05) },
    { hit: mirror((s) => el(s * 22, 47, 3.2, 2.2)), col: flat(R(5)) },
    { hit: mirror((s) => seg(s * 20, 43, s * 22, 46, 1.2)), col: flat(R(3)) },
    // tall screen
    { hit: poly([[-13, 43], [13, 43], [10, 61], [-10, 61]]), col: (_x, y) => (y > 59.6 ? R(4) : R(2)) },
    // rider: torso, arms to the grips, helmet
    { hit: and(el(0, 45, 10.5, 11), (_x, y) => y > 34), col: (x, y, px, py) => (Math.abs(x) < 0.8 ? R(2) : lit(3.1, 0.07)(x, y, px, py)) },
    { hit: mirror((s) => seg(s * 9, 49, s * 17.5, 42, 3)), col: lit(2.8) },
    { hit: el(0, 58, 6.6, 7.2), col: (x, y, px, py) => (x < -2 && y > 60 ? R(7) : lit(5.4, 0.08, 0.05)(x, y, px, py)) },
    // saddlebags low on both sides, reflectors, lid seams
    { hit: mirror((s) => rr(s > 0 ? 6 : -17.5, 6, s > 0 ? 17.5 : -6, 24, 3.4)), col: (x, y, px, py) => (Math.abs(y - 19) < 0.5 ? R(2) : body(x, y, px, py)) },
    { hit: mirror((s) => rr(s > 0 ? 12 : -15.5, 10, s > 0 ? 15.5 : -12, 11.4)), col: flat(ACCENT) },
    // exhausts under the bags
    { hit: mirror((s) => rr(s > 0 ? 10 : -16, 3.5, s > 0 ? 16 : -10, 7, 1.6)), col: lit(5) },
    // tyre + fender
    { hit: rr(-3.6, 0, 3.6, 13, 2.2), col: (x) => (Math.abs(x) < 0.9 ? R(2) : R(1)) },
    { hit: rr(-4.5, 11, 4.5, 19, 1.5), col: lit(3.6) },
    { hit: rr(-4, 18.5, 4, 22.5, 0.5), col: flat(R(6)) },
    // trunk, closest to camera: full-width tail-light band, lid seam, rack
    { hit: rr(-12, 22, 12, 37, 4.2), col: (x, y, px, py) => (Math.abs(y - 32.6) < 0.45 ? R(3) : lit(5.1)(x, y, px, py)) },
    { hit: rr(-11, 25.6, 11, 28.6, 1), col: flat(ACCENT) },
    { hit: rr(-9, 36.6, 9, 38, 0.6), col: flat(R(6)) },
  ];
}

function bagger(): Prim[] {
  return [
    // low fairing and a short screen
    { hit: and(el(0, 34, 18, 9), (_x, y) => y > 28), col: lit(4.3, 0.05) },
    { hit: mirror((s) => el(s * 17, 38, 2.6, 1.8)), col: flat(R(5)) },
    { hit: poly([[-8, 40], [8, 40], [6, 47.5], [-6, 47.5]]), col: (_x, y) => (y > 46.5 ? R(4) : R(2)) },
    // seat, hips and legs joining rider to bike
    { hit: rr(-8.5, 16, 8.5, 30, 3.5), col: lit(3.3, 0.07) },
    { hit: mirror((s) => seg(s * 7, 22, s * 11, 12, 3.2)), col: lit(2.7) },
    // rider tucked low
    { hit: and(el(0, 34, 9.5, 9.5), (_x, y) => y > 26), col: lit(3.1, 0.07) },
    { hit: mirror((s) => seg(s * 8, 38, s * 15, 34, 2.8)), col: lit(2.8) },
    { hit: el(0, 44.5, 6, 6.6), col: (x, y, px, py) => (x < -2 && y > 47 ? R(7) : lit(5.6, 0.08, 0.05)(x, y, px, py)) },
    // long low bags with a stripe, tail and pipes
    { hit: mirror((s) => rr(s > 0 ? 5 : -15, 5, s > 0 ? 15 : -5, 18, 3)), col: (x, y, px, py) => (Math.abs(y - 13) < 0.6 ? R(6) : lit(4.6)(x, y, px, py)) },
    { hit: mirror((s) => rr(s > 0 ? 11 : -17, 2.5, s > 0 ? 17 : -11, 5.5, 1.5)), col: lit(5) },
    { hit: rr(-3.6, 0, 3.6, 12, 2.2), col: (x) => (Math.abs(x) < 0.9 ? R(2) : R(1)) },
    { hit: rr(-5.5, 13, 5.5, 23, 2.4), col: lit(4.8) },
    { hit: rr(-5, 17.4, 5, 19.2, 0.6), col: flat(ACCENT) },
  ];
}

function gp(knee: number): Prim[] {
  const prims: Prim[] = [
    // bodywork either side of the tyre
    { hit: rr(-11, 13, 11, 29, 4.5), col: lit(4.2, 0.07) },
    // rider: hips, back hump, helmet, arms
    { hit: el(0, 33, 9.5, 6.5), col: lit(3.3, 0.07) },
    { hit: el(0, 39.5, 8.2, 7), col: (x, y, px, py) => (Math.abs(x) < 0.7 && y > 37 ? R(5) : lit(3.7, 0.08)(x, y, px, py)) },
    { hit: mirror((s) => seg(s * 7, 40, s * 9.5, 33, 2.6)), col: lit(3) },
    { hit: el(0, 46.5, 5.6, 6.2), col: (x, y, px, py) => (x < -1.8 && y > 48.5 ? R(7) : lit(5.8, 0.08, 0.05)(x, y, px, py)) },
  ];
  // legs: inside knee out when leaning, outside foot tucked
  if (knee !== 0) {
    prims.push({ hit: seg(knee * 6, 24, knee * 13, 16, 4), col: lit(3) });
    prims.push({ hit: el(knee * 13.5, 15, 2.2, 2), col: flat(R(6)) }); // knee slider
    prims.push({ hit: seg(-knee * 6, 24, -knee * 7.5, 12, 3.4), col: lit(2.6) });
  } else {
    prims.push({ hit: mirror((s) => seg(s * 6, 24, s * 8.5, 12, 3.4)), col: lit(2.8) });
  }
  prims.push(
    // tall tail cowl + light, tyre
    { hit: poly([[-6.5, 21], [6.5, 21], [3.4, 36], [-3.4, 36]]), col: lit(5.2) },
    { hit: rr(-4.5, 23, 4.5, 25, 0.6), col: flat(ACCENT) },
    { hit: rr(-3.2, 0, 3.2, 14, 2.4), col: (x) => (Math.abs(x) < 0.8 ? R(2) : R(1)) },
  );
  return prims;
}

function render(prims: Prim[], leanDeg: number, scale: number): Bitmap {
  const b = new Bitmap(FW, FH);
  const a = (leanDeg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  for (let py = 0; py < FH; py++)
    for (let px = 0; px < FW; px++) {
      const sx = (px + 0.5 - ANCHOR[0]) / scale;
      const sy = (ANCHOR[1] - (py + 0.5)) / scale;
      // inverse of: screen = rotate(local) with "up" tilting toward +x
      const lx = sx * c - sy * s;
      const ly = sx * s + sy * c;
      let col = 0;
      for (const p of prims) if (p.hit(lx, ly)) col = p.col(lx, ly, px, py);
      if (col) b.set(px, py, col);
    }
  b.outline(R(0));
  // contact shadow
  for (let x = -5; x <= 5; x++) if (!b.get(ANCHOR[0] + x, ANCHOR[1] + 1)) b.set(ANCHOR[0] + x, ANCHOR[1] + 1, R(0));
  return b;
}

export const BIKE_LEANS = {
  touring: [-24, -20, -16, -12, -8, -4, 0, 4, 8, 12, 16, 20, 24],
  bagger: [-36, -30, -24, -18, -12, -6, 0, 6, 12, 18, 24, 30, 36],
  gp: [-54, -48, -42, -36, -30, -24, -18, -12, -6, 0, 6, 12, 18, 24, 30, 36, 42, 48, 54],
};

export function buildBikes(outDir: string) {
  const mk = (angles: number[], f: (a: number) => Prim[], scale: number) => ({
    frames: angles.map((a) => render(f(a), a, scale)),
    fps: 0,
    loop: false,
    angles,
  });
  return writeSheet(outDir, 'bikes', FW, FH, ANCHOR, {
    touring: mk(BIKE_LEANS.touring, () => touring(), 0.7),
    bagger: mk(BIKE_LEANS.bagger, () => bagger(), 0.74),
    gp: mk(BIKE_LEANS.gp, (a) => gp(Math.abs(a) >= 12 ? Math.sign(a) : 0), 0.72),
  });
}
