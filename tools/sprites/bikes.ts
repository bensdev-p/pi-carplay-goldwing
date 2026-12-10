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
import { ACCENT, Bitmap, HOT, R, ditherLevel, writeSheet } from './lib/pixel';

// Drawn at 2× the original 50 px frame for the 640×200 internal resolution.
const FW = 100;
const FH = 100;
const ANCHOR: [number, number] = [50, 96];
const UP = 2;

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

/** Shaded fill: light from the upper left with a soft specular band, ordered dither. */
const lit = (base: number, k = 0.06, ky = 0.02, spec = 0): Col => (x, y, px, py) => {
  let l = base - x * k + y * ky;
  if (spec) l += spec * Math.max(0, 1 - Math.abs(x + 3) / 3);
  return ditherLevel(Math.max(0.6, Math.min(7, l)), px, py);
};
const flat = (c: number): Col => () => c;
/** Chrome: hard bright highlight band on a dark body, like a polished rail. */
const chrome = (axis: 'x' | 'y', at: number): Col => (x, y) => {
  const d = Math.abs((axis === 'y' ? y : x) - at);
  return d < 0.35 ? R(7) : d < 0.8 ? R(5) : R(3);
};
/** Tyre seen from behind: dark, a faint tread line in the middle. */
const tyre: Col = (x, y, px, py) => (Math.abs(x) < 0.5 ? R(2) : Math.abs(x) > 2.6 ? R(0) : ditherLevel(1.3 + (y % 2.2 < 1.1 ? 0.3 : 0), px, py));
/** Tail lamp lens: segmented, brighter core. `on` = braking. */
const lamp = (on: boolean, cx = 0): Col => (x, y) => {
  void y;
  if (((((x - cx) % 3) + 3) % 3) < 0.4) return on ? ACCENT : R(2);
  return on ? HOT : ACCENT;
};

/** Helmet from behind: shell lit upper left, a visor-edge glint, a centre stripe. */
const helmet = (base: number): Col => (x, y, px, py) => {
  if (x < -2.2 && y > 2.2 + Math.abs(x) * 0.1 + HELMET_Y && y < HELMET_Y + 4.5) return R(7);
  if (Math.abs(x) < 0.6) return R(Math.round(base + 0.6));
  return lit(base, 0.09, 0.06)(x, y - HELMET_Y, px, py);
};
let HELMET_Y = 0;

function touring(brake: boolean): Prim[] {
  const body = lit(4.4, 0.06, 0.02, 0.9);
  HELMET_Y = 58;
  return [
    // fairing (wide, behind the rider) with mirrors, vents and turn-signal pods
    { hit: rr(-22, 33, 22, 44, 5), col: (x, y, px, py) => (Math.abs(y - 39) < 0.35 && Math.abs(x) > 14 ? R(2) : lit(4.1, 0.05, 0.03)(x, y, px, py)) },
    { hit: mirror((s) => rr(s > 0 ? 18.5 : -21.5, 34.5, s > 0 ? 21.5 : -18.5, 36.5, 0.8)), col: flat(ACCENT) },
    { hit: mirror((s) => el(s * 22, 47, 3.4, 2.3)), col: (x, y) => (y > 47.4 && Math.abs(Math.abs(x) - 22) < 2 ? R(6) : R(4)) },
    { hit: mirror((s) => seg(s * 20, 43, s * 22, 46, 1.1)), col: flat(R(3)) },
    // tall screen with a bright top edge and a faint reflection streak
    { hit: poly([[-13, 43], [13, 43], [10, 61], [-10, 61]]), col: (x, y) => (y > 60 ? R(5) : Math.abs(x + y * 0.35 - 12) < 1 ? R(3) : R(2)) },
    // rider: torso with shoulder seams, arms to gloves on the grips, helmet
    {
      hit: and(el(0, 45, 10.5, 11), (_x, y) => y > 34),
      col: (x, y, px, py) => (Math.abs(x) < 0.5 ? R(2) : Math.abs(y - 50 + Math.abs(x) * 0.35) < 0.35 ? R(2) : lit(3.1, 0.07, 0.03)(x, y, px, py)),
    },
    { hit: mirror((s) => seg(s * 9, 49, s * 17.5, 42, 3)), col: lit(2.8) },
    { hit: mirror((s) => el(s * 17.8, 41.8, 1.7, 1.5)), col: flat(R(1)) },
    { hit: el(0, 58, 6.6, 7.2), col: helmet(5.4) },
    // saddlebags low on both sides: lid seam, chrome rail, reflectors
    { hit: mirror((s) => rr(s > 0 ? 6 : -17.5, 6, s > 0 ? 17.5 : -6, 24, 3.4)), col: (x, y, px, py) => (Math.abs(y - 19) < 0.4 ? R(1) : body(x, y, px, py)) },
    { hit: mirror((s) => rr(s > 0 ? 8 : -16.5, 20, s > 0 ? 16.5 : -8, 21.2, 0.5)), col: chrome('y', 20.8) },
    { hit: mirror((s) => rr(s > 0 ? 12 : -15.5, 10, s > 0 ? 15.5 : -12, 11.6, 0.4)), col: flat(ACCENT) },
    // twin exhausts under the bags with bright tips
    { hit: mirror((s) => rr(s > 0 ? 10 : -16, 3.5, s > 0 ? 16 : -10, 7, 1.6)), col: chrome('y', 6) },
    { hit: mirror((s) => el(s * 13, 5.2, 1.3, 1)), col: flat(R(0)) },
    // tyre + fender + plate with a frame
    { hit: rr(-3.6, 0, 3.6, 13, 2.2), col: tyre },
    { hit: rr(-4.5, 11, 4.5, 19, 1.5), col: lit(3.6) },
    { hit: rr(-4.2, 15, 4.2, 20, 0.5), col: (x, y) => (Math.abs(x) > 3.6 || Math.abs(y - 17.5) > 2 ? R(5) : R(3)) },
    // trunk, closest to camera: lid seam, full-width segmented tail band, luggage rack, antenna
    { hit: rr(-12, 22, 12, 37, 4.2), col: (x, y, px, py) => (Math.abs(y - 32.6) < 0.35 ? R(2) : body(x, y, px, py)) },
    { hit: rr(-11.2, 25.4, 11.2, 28.8, 1), col: lamp(brake) },
    { hit: rr(-2, 22.6, 2, 24.4, 0.4), col: chrome('y', 23.6) },
    { hit: rr(-9, 36.6, 9, 38.2, 0.6), col: chrome('y', 37.6) },
    { hit: mirror((s) => rr(s > 0 ? 8 : -9, 36.6, s > 0 ? 9 : -8, 40, 0.3)), col: flat(R(5)) },
    { hit: seg(9.5, 37, 11.5, 56, 0.55), col: flat(R(4)) },
  ];
}

function bagger(brake: boolean): Prim[] {
  HELMET_Y = 44.5;
  return [
    // low fairing and a short smoked screen
    { hit: and(el(0, 34, 18, 9), (_x, y) => y > 28), col: lit(4.3, 0.05, 0.03, 0.6) },
    { hit: mirror((s) => el(s * 17, 38, 2.6, 1.8)), col: (_x, y) => (y > 38.3 ? R(6) : R(4)) },
    { hit: poly([[-8, 40], [8, 40], [6, 47.5], [-6, 47.5]]), col: (_x, y) => (y > 46.8 ? R(5) : R(1)) },
    // seat, hips and legs joining rider to bike
    { hit: rr(-8.5, 16, 8.5, 30, 3.5), col: lit(3.3, 0.07) },
    { hit: mirror((s) => seg(s * 7, 22, s * 11, 12, 3.2)), col: lit(2.7) },
    { hit: mirror((s) => el(s * 11.4, 11.2, 1.9, 1.3)), col: flat(R(1)) },
    // rider tucked low with a back-protector hump
    { hit: and(el(0, 34, 9.5, 9.5), (_x, y) => y > 26), col: (x, y, px, py) => (Math.abs(x) < 0.5 && y > 30 ? R(4) : lit(3.1, 0.07)(x, y, px, py)) },
    { hit: mirror((s) => seg(s * 8, 38, s * 15, 34, 2.8)), col: lit(2.8) },
    { hit: el(0, 44.5, 6, 6.6), col: helmet(5.6) },
    // long low bags with a race stripe, chrome lower edge
    { hit: mirror((s) => rr(s > 0 ? 5 : -15, 5, s > 0 ? 15 : -5, 18, 3)), col: (x, y, px, py) => (Math.abs(y - 13) < 0.7 ? R(6) : Math.abs(y - 13) < 1.1 ? R(2) : lit(4.6, 0.06, 0.02, 0.8)(x, y, px, py)) },
    { hit: mirror((s) => rr(s > 0 ? 6 : -14, 5, s > 0 ? 14 : -6, 6, 0.4)), col: chrome('y', 5.5) },
    { hit: mirror((s) => rr(s > 0 ? 11 : -17, 2.5, s > 0 ? 17 : -11, 5.5, 1.5)), col: chrome('y', 4.6) },
    { hit: rr(-3.6, 0, 3.6, 12, 2.2), col: tyre },
    // tail section with a slim LED bar
    { hit: rr(-5.5, 13, 5.5, 23, 2.4), col: lit(4.8, 0.06, 0.02, 0.6) },
    { hit: rr(-5, 17.4, 5, 19.4, 0.6), col: lamp(brake) },
  ];
}

function gp(knee: number, brake: boolean): Prim[] {
  HELMET_Y = 46.5;
  const prims: Prim[] = [
    // bodywork either side of the tyre, with a panel line
    { hit: rr(-11, 13, 11, 29, 4.5), col: (x, y, px, py) => (Math.abs(Math.abs(x) - 7) < 0.3 && y < 26 ? R(2) : lit(4.2, 0.07, 0.02, 0.8)(x, y, px, py)) },
    // rider: hips, back hump, arms
    { hit: el(0, 33, 9.5, 6.5), col: lit(3.3, 0.07) },
    { hit: el(0, 39.5, 8.2, 7), col: (x, y, px, py) => (Math.abs(x) < 0.6 && y > 37 ? R(5) : lit(3.7, 0.08, 0.02, 0.6)(x, y, px, py)) },
    { hit: mirror((s) => seg(s * 7, 40, s * 9.5, 33, 2.6)), col: lit(3) },
    { hit: el(0, 46.5, 5.6, 6.2), col: helmet(5.8) },
  ];
  // legs: inside knee out when leaning, outside foot tucked
  if (knee !== 0) {
    prims.push({ hit: seg(knee * 6, 24, knee * 13, 16, 4), col: lit(3) });
    prims.push({ hit: el(knee * 13.5, 15, 2.2, 2), col: flat(R(6)) }); // knee slider
    prims.push({ hit: seg(-knee * 6, 24, -knee * 7.5, 12, 3.4), col: lit(2.6) });
    prims.push({ hit: el(-knee * 7.6, 11.5, 1.6, 1.2), col: flat(R(1)) });
  } else {
    prims.push({ hit: mirror((s) => seg(s * 6, 24, s * 8.5, 12, 3.4)), col: lit(2.8) });
    prims.push({ hit: mirror((s) => el(s * 8.6, 11.5, 1.6, 1.2)), col: flat(R(1)) });
  }
  prims.push(
    // tall tail cowl + light, exhaust can, tyre
    { hit: poly([[-6.5, 21], [6.5, 21], [3.4, 36], [-3.4, 36]]), col: lit(5.2, 0.06, 0.02, 0.8) },
    { hit: rr(-4.5, 23, 4.5, 25.4, 0.6), col: lamp(brake) },
    { hit: rr(5, 9, 9.5, 14, 2), col: chrome('x', 7) },
    { hit: el(7.2, 11.5, 1.3, 1.3), col: flat(R(0)) },
    { hit: rr(-3.2, 0, 3.2, 14, 2.4), col: tyre },
  );
  return prims;
}

function render(prims: Prim[], leanDeg: number, scale: number): Bitmap {
  const b = new Bitmap(FW, FH);
  const a = (leanDeg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const sc = scale * UP;
  for (let py = 0; py < FH; py++)
    for (let px = 0; px < FW; px++) {
      const sx = (px + 0.5 - ANCHOR[0]) / sc;
      const sy = (ANCHOR[1] - (py + 0.5)) / sc;
      // inverse of: screen = rotate(local) with "up" tilting toward +x
      const lx = sx * c - sy * s;
      const ly = sx * s + sy * c;
      let col = 0;
      for (const p of prims) if (p.hit(lx, ly)) col = p.col(lx, ly, px, py);
      if (col) b.set(px, py, col);
    }
  b.outline(R(0));
  // soft contact shadow under the tyre
  for (let x = -12; x <= 12; x++)
    for (let y = 1; y <= 3; y++) {
      const px = ANCHOR[0] + x + Math.round(s * 8), py = ANCHOR[1] + y - 1;
      if (Math.abs(x) <= 12 - y * 2 && !b.get(px, py)) b.set(px, py, R(0));
    }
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
  const knee = (a: number) => (Math.abs(a) >= 12 ? Math.sign(a) : 0);
  return writeSheet(outDir, 'bikes', FW, FH, ANCHOR, {
    touring: mk(BIKE_LEANS.touring, () => touring(false), 0.7),
    touring_brake: mk(BIKE_LEANS.touring, () => touring(true), 0.7),
    bagger: mk(BIKE_LEANS.bagger, () => bagger(false), 0.74),
    bagger_brake: mk(BIKE_LEANS.bagger, () => bagger(true), 0.74),
    gp: mk(BIKE_LEANS.gp, (a) => gp(knee(a), false), 0.72),
    gp_brake: mk(BIKE_LEANS.gp, (a) => gp(knee(a), true), 0.72),
  });
}
