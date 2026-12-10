/**
 * Drift cars, seen from a high 3/4 camera. Two original body styles (a
 * long-hood coupe with a rear wing, and a boxy hatchback); no real models,
 * badges or liveries. Each is a small height field over its footprint,
 * rendered by casting rays down through the foreshortened ground plane, so
 * every one of the 32 headings is drawn cleanly (not rotated pixels).
 *
 * Rows: coupe, coupe_brake, hatch, hatch_brake. 32 frames each; frame i =
 * heading i·(360/32)° with 0° = nose pointing right, angles increasing
 * clockwise on screen. Anchor = the car's ground center.
 *
 * Also writes "beam": a dithered headlight cone on the ground per heading.
 */
import { ACCENT, Bitmap, HOT, R, ditherLevel, writeSheet } from './lib/pixel';

// ---- Tweakables (internal px at 320×100) -------------------------------------
export const FORESHORTEN = 0.72; // ground y → screen y (must match the scene)
const HEADINGS = 32;
// Frames are drawn at 2× (640×200 internal); body dimensions stay in the original units.
const UP = 2;
const FW = 64;
const FH = 60;
const ANCHOR: [number, number] = [32, 36];

interface Body {
  L: number; // length
  W: number; // width
  belt: number; // body height
  roof: number; // roof height
  cabin: [number, number]; // cabin span along u (fraction of L, rear → front)
  glassFront: number; // windscreen depth (fraction of L)
  glassRear: number;
  wing: boolean;
  corner: number; // corner rounding radius
}

const COUPE: Body = { L: 23, W: 11, belt: 3.2, roof: 6.2, cabin: [-0.28, 0.1], glassFront: 0.09, glassRear: 0.08, wing: true, corner: 2.2 };
const HATCH: Body = { L: 20, W: 11, belt: 3.6, roof: 7, cabin: [-0.42, 0.12], glassFront: 0.1, glassRear: 0.05, wing: false, corner: 2 };

type Part = 'none' | 'body' | 'hood' | 'roof' | 'glass' | 'wing' | 'wheel';

/** Height and part at car-local (u forward, v right). */
function heightAt(b: Body, u: number, v: number): [number, Part] {
  const hl = b.L / 2;
  const hw = b.W / 2;
  // wheels peek out past the body sides
  for (const wu of [hl * 0.62, -hl * 0.62])
    if (Math.abs(u - wu) < 2.4 && Math.abs(v) > hw - 1.2 && Math.abs(v) < hw + 0.7) return [2.6, 'wheel'];
  if (Math.abs(u) > hl || Math.abs(v) > hw) return [0, 'none'];
  // rounded footprint corners
  const cu = Math.abs(u) - (hl - b.corner);
  const cv = Math.abs(v) - (hw - b.corner);
  if (cu > 0 && cv > 0 && cu * cu + cv * cv > b.corner * b.corner) return [0, 'none'];
  const [c0, c1] = b.cabin;
  const un = u / b.L;
  const inset = 1.3;
  if (un > c0 && un < c1 && Math.abs(v) < hw - inset) {
    // cabin: glass slopes front and rear, flat roof between
    if (un > c1 - b.glassFront) {
      const k = (c1 - un) / b.glassFront;
      return [b.belt + (b.roof - b.belt) * k, 'glass'];
    }
    if (un < c0 + b.glassRear) {
      const k = (un - c0) / b.glassRear;
      return [b.belt + (b.roof - b.belt) * k, 'glass'];
    }
    return [b.roof, 'roof'];
  }
  if (b.wing && un < -0.42 && un > -0.5 && Math.abs(v) < hw - 0.4) return [b.belt + 1.6, 'wing'];
  // hood slopes down a touch toward the nose
  const h = un > 0 ? b.belt - un * 1.2 : b.belt;
  return [h, un > c1 ? 'hood' : 'body'];
}

function renderCar(b: Body, headingDeg: number, brake: boolean): Bitmap {
  const bm = new Bitmap(FW, FH);
  const th = (headingDeg * Math.PI) / 180;
  const c = Math.cos(th), s = Math.sin(th);
  const toCar = (gx: number, gy: number): [number, number] => [gx * c + gy * s, -gx * s + gy * c];
  const zMax = 9;
  for (let py = 0; py < FH; py++)
    for (let px = 0; px < FW; px++) {
      const sx = (px + 0.5 - ANCHOR[0]) / UP;
      const sy = (py + 0.5 - ANCHOR[1]) / UP;
      let col = 0;
      for (let z = zMax; z >= 0; z -= 0.1) {
        const gx = sx;
        const gy = (sy + z) / FORESHORTEN;
        const [u, v] = toCar(gx, gy);
        const [h, part] = heightAt(b, u, v);
        if (part === 'none' || h < z) continue;
        const top = h - z < 0.35;
        const hl = b.L / 2;
        const hw = b.W / 2;
        if (part === 'wheel') {
          col = R(top ? 2 : 1);
        } else if (!top) {
          // side faces: lights at the nose / tail, glass above the belt
          if (u > hl - 0.7 && z > 1.2 && z < b.belt - 0.2 && Math.abs(v) > hw - 3.4) col = HOT;
          else if (u < -hl + 0.7 && z > 1.2 && z < b.belt - 0.2 && Math.abs(v) > hw - 3.2) col = brake ? HOT : ACCENT;
          else if (z > b.belt + 0.3) col = R(z > b.roof - 0.8 ? 3 : 2); // side windows + pillar tops
          else if (Math.abs(z - 1.9) < 0.12) col = R(5); // side crease catching the light
          else if (Math.abs(u - b.L * 0.02) < 0.15 && z > 1.2) col = R(1); // door shut line
          else col = z < 1.2 ? R(1) : ditherLevel(3.4 - z * 0.1, px, py);
        } else {
          switch (part) {
            case 'roof':
              col = Math.abs(v) > hw - 1.6 ? R(6) : ditherLevel(5.4 + (v / hw) * 0.6, px, py);
              break;
            case 'glass':
              // dark glass with a diagonal reflection streak
              col = Math.abs(u * 0.6 + v - 1) < 0.5 ? R(4) : R(2);
              break;
            case 'wing':
              col = R(5);
              break;
            case 'hood':
              col = Math.abs(v) < 0.35 ? R(6) : ditherLevel(5.2 - (u / hl) * 0.6, px, py);
              break;
            default:
              col = ditherLevel(4.6, px, py);
          }
        }
        break;
      }
      if (col) bm.set(px, py, col);
    }
  // ground shadow under the car (drawn first = behind)
  const out = new Bitmap(FW, FH);
  for (let py = 0; py < FH; py++)
    for (let px = 0; px < FW; px++) {
      const gx = (px + 0.5 - ANCHOR[0]) / UP - 1;
      const gy = ((py + 0.5 - ANCHOR[1]) / UP - 1) / FORESHORTEN;
      const [u, v] = toCar(gx, gy);
      if (Math.abs(u) < b.L / 2 + 0.5 && Math.abs(v) < b.W / 2 + 0.8) out.set(px, py, R(0));
    }
  out.blit(bm, 0, 0);
  return out;
}

/** Dithered headlight cone on the ground, from the nose outwards. */
function renderBeam(headingDeg: number, w: number, h: number, ax: number, ay: number, noseDist: number): Bitmap {
  const bm = new Bitmap(w, h);
  const th = (headingDeg * Math.PI) / 180;
  const c = Math.cos(th), s = Math.sin(th);
  const len = 46;
  const spread = 0.42; // half-angle, rad
  for (let py = 0; py < h; py++)
    for (let px = 0; px < w; px++) {
      const gx = (px + 0.5 - ax) / UP;
      const gy = (py + 0.5 - ay) / UP / FORESHORTEN;
      const u = gx * c + gy * s - noseDist;
      const v = -gx * s + gy * c;
      if (u <= 0 || u > len) continue;
      const a = Math.abs(Math.atan2(v, u + 6));
      if (a > spread) continue;
      const k = (1 - u / len) * (1 - (a / spread) ** 2);
      const lvl = 0.6 + k * 2.4; // ramp 0.6 … 3
      if (lvl < 1) continue;
      const col = ditherLevel(lvl, px, py);
      if (col > R(1)) bm.set(px, py, col);
    }
  return bm;
}

export function buildCar(outDir: string) {
  const angles = Array.from({ length: HEADINGS }, (_, i) => (i * 360) / HEADINGS);
  const anim = (b: Body, brake: boolean) => ({ frames: angles.map((a) => renderCar(b, a, brake)), fps: 0, loop: false, angles });
  writeSheet(outDir, 'car', FW, FH, ANCHOR, {
    coupe: anim(COUPE, false),
    coupe_brake: anim(COUPE, true),
    hatch: anim(HATCH, false),
    hatch_brake: anim(HATCH, true),
  });
  const BW = 208, BH = 152;
  return writeSheet(outDir, 'beam', BW, BH, [104, 76], {
    beam: { frames: angles.map((a) => renderBeam(a, BW, BH, 104, 76, 10)), fps: 0, loop: false, angles },
  });
}
