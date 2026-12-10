/**
 * Tiny pixel-art toolkit for the sprite generator scripts.
 *
 * Sprites are drawn in palette INDICES of the master palette (the blue theme
 * ramp), then written as true-color PNGs. At runtime the sprite loader maps
 * those exact master colors onto whatever theme / day-night palette is active,
 * so one PNG serves every theme. You can redraw any sheet in Aseprite: keep to
 * the master colors (see assets/sprites/master-palette.gpl) for recoloring to
 * work; any other color is kept as-is.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { THEMES, hexToRgb } from '../../../src/gfx/palettes';
import { OEL_TONES, toneLevel } from '../../../src/gfx/tone';

/** Index 0 = transparent; 1..8 = ramp[0..7]; 9 = accent; 10 = hot. */
export const T = 0;
export const R = (i: number) => 1 + Math.max(0, Math.min(7, Math.round(i)));
export const ACCENT = 9;
export const HOT = 10;

/** 11..14 = the four OEL tones: black (opaque), dark, mid, bright. Preferred for new art. */
export const TN = (level: number) => 11 + Math.max(0, Math.min(3, Math.round(level)));
/** Continuous tone (0..1) at pixel (x, y) → hatched tone index. */
export const tone = (t: number, x: number, y: number) => TN(toneLevel(t, x, y));

const MASTER = THEMES.blue;
export const MASTER_RGB: [number, number, number][] = [
  [0, 0, 0],
  ...MASTER.ramp.map(hexToRgb),
  hexToRgb(MASTER.accent),
  hexToRgb(MASTER.hot),
  ...OEL_TONES.map(hexToRgb),
];

export class Bitmap {
  readonly px: Uint8Array;
  constructor(readonly w: number, readonly h: number) {
    this.px = new Uint8Array(w * h);
  }
  get(x: number, y: number) {
    x |= 0;
    y |= 0;
    return x < 0 || y < 0 || x >= this.w || y >= this.h ? 0 : this.px[y * this.w + x];
  }
  set(x: number, y: number, c: number) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    this.px[y * this.w + x] = c;
  }
  rect(x: number, y: number, w: number, h: number, c: number) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, c);
  }
  /** Bresenham line. */
  line(x0: number, y0: number, x1: number, y1: number, c: number) {
    x0 = Math.round(x0);
    y0 = Math.round(y0);
    x1 = Math.round(x1);
    y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
    const dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.set(x0, y0, c);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, c: number | ((x: number, y: number, u: number, v: number) => number)) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const u = (x + 0.5 - cx) / rx, v = (y + 0.5 - cy) / ry;
        if (u * u + v * v <= 1) this.set(x, y, typeof c === 'number' ? c : c(x, y, u, v));
      }
  }
  /**
   * Render an implicit shape: for every pixel, map its center into the
   * shape's local space with `toLocal`, and ask `shade` for a palette index
   * (0 = empty). Rotation/scale live in toLocal, so rotated frames are
   * rasterized cleanly instead of rotating pixels.
   */
  sample(shade: (lx: number, ly: number, x: number, y: number) => number, toLocal: (x: number, y: number) => [number, number]) {
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) {
        const [lx, ly] = toLocal(x + 0.5, y + 0.5);
        const c = shade(lx, ly, x, y);
        if (c) this.px[y * this.w + x] = c;
      }
  }
  /** Add a 1px outline around filled pixels (4-neighborhood) into empty pixels. */
  outline(c: number, diagonal = false) {
    const src = this.px.slice();
    const at = (x: number, y: number) => (x < 0 || y < 0 || x >= this.w || y >= this.h ? 0 : src[y * this.w + x]);
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) {
        if (src[y * this.w + x]) continue;
        let n = at(x - 1, y) || at(x + 1, y) || at(x, y - 1) || at(x, y + 1);
        if (!n && diagonal) n = at(x - 1, y - 1) || at(x + 1, y - 1) || at(x - 1, y + 1) || at(x + 1, y + 1);
        if (n) this.px[y * this.w + x] = c;
      }
  }
  /** Stamp ASCII art: '.'/' ' = skip, '0'-'7' = ramp, 'a' = accent, 'w' = hot. */
  stamp(x: number, y: number, rows: string[]) {
    rows.forEach((row, j) =>
      [...row].forEach((ch, i) => {
        const c = ch >= '0' && ch <= '7' ? R(+ch) : ch === 'a' ? ACCENT : ch === 'w' ? HOT : -1;
        if (c >= 0) this.set(x + i, y + j, c);
      }),
    );
  }
  blit(src: Bitmap, dx: number, dy: number) {
    for (let y = 0; y < src.h; y++) for (let x = 0; x < src.w; x++) {
      const c = src.px[y * src.w + x];
      if (c) this.set(dx + x, dy + y, c);
    }
  }
  /** Mirror horizontally. */
  flipX(): Bitmap {
    const b = new Bitmap(this.w, this.h);
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) b.px[y * this.w + x] = this.px[y * this.w + (this.w - 1 - x)];
    return b;
  }
}

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
/**
 * Ordered-dither a continuous ramp level (e.g. 4.4) to a palette index at
 * pixel (x, y): the textured, dithered shading of OEL-era display art.
 */
export function ditherLevel(level: number, x: number, y: number) {
  const lo = Math.floor(level);
  const t = level - lo;
  return R(t * 16 > BAYER4[(y & 3) * 4 + (x & 3)] + 0.5 ? lo + 1 : lo);
}

/** Point-in-polygon (even-odd), for fins, fairings, etc. */
export function inPoly(x: number, y: number, pts: readonly (readonly [number, number])[]) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** toLocal for a frame of size w×h: local origin at (cx, cy), rotated by `angle` radians, scaled by `scale`. */
export function frameTransform(cx: number, cy: number, angle = 0, scale = 1, flip = false) {
  const c = Math.cos(-angle), s = Math.sin(-angle);
  return (x: number, y: number): [number, number] => {
    const dx = (x - cx) / scale, dy = (y - cy) / scale;
    const lx = dx * c - dy * s, ly = dx * s + dy * c;
    return [flip ? -lx : lx, ly];
  };
}

export interface AnimSpec {
  frames: Bitmap[];
  fps: number;
  loop: boolean;
  /** Optional per-frame metadata, e.g. the pitch angle each frame represents. */
  angles?: number[];
}

/**
 * Lay animations out one per row and write `<name>.png` + `<name>.json`.
 */
export function writeSheet(
  outDir: string,
  name: string,
  frameW: number,
  frameH: number,
  anchor: [number, number],
  anims: Record<string, AnimSpec>,
  extra: Record<string, unknown> = {},
) {
  const entries = Object.entries(anims);
  const cols = Math.max(...entries.map(([, a]) => a.frames.length));
  const png = new PNG({ width: cols * frameW, height: entries.length * frameH });
  png.data.fill(0);
  const manifestAnims: Record<string, unknown> = {};
  entries.forEach(([animName, a], row) => {
    a.frames.forEach((bm, col) => {
      for (let y = 0; y < frameH; y++)
        for (let x = 0; x < frameW; x++) {
          const c = bm.get(x, y);
          if (!c) continue;
          const o = ((row * frameH + y) * png.width + col * frameW + x) * 4;
          const [r, g, b] = MASTER_RGB[c];
          png.data[o] = r;
          png.data[o + 1] = g;
          png.data[o + 2] = b;
          png.data[o + 3] = 255;
        }
    });
    manifestAnims[animName] = { row, frames: a.frames.length, fps: a.fps, loop: a.loop, ...(a.angles ? { angles: a.angles } : {}) };
  });
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `${name}.png`), PNG.sync.write(png));
  const manifest = { image: `${name}.png`, frameWidth: frameW, frameHeight: frameH, anchor, palette: 'master', animations: manifestAnims, ...extra };
  fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

/** GIMP/Aseprite palette file of the master colors, for hand-editing sprites. */
export function writeMasterPalette(outDir: string) {
  const names = ['ramp0 (ghost)', 'ramp1', 'ramp2', 'ramp3', 'ramp4', 'ramp5', 'ramp6', 'ramp7 (brightest)', 'accent', 'hot', 'tone 0 black', 'tone 1 dark', 'tone 2 mid', 'tone 3 bright'];
  const lines = ['GIMP Palette', 'Name: Idle Display Master', 'Columns: 4', '# Use the last four (OEL tones) for new art; the others are legacy ramp colors.', '#'];
  MASTER_RGB.slice(1).forEach(([r, g, b], i) => lines.push(`${String(r).padStart(3)} ${String(g).padStart(3)} ${String(b).padStart(3)}\t${names[i]}`));
  fs.writeFileSync(path.join(outDir, 'master-palette.gpl'), lines.join('\n') + '\n');
}

/** Upscaled contact sheet of a PNG, for eyeballing generator output. */
export function writePreview(srcPng: string, outPng: string, scale = 4) {
  const src = PNG.sync.read(fs.readFileSync(srcPng));
  const out = new PNG({ width: src.width * scale, height: src.height * scale });
  for (let y = 0; y < out.height; y++)
    for (let x = 0; x < out.width; x++) {
      const si = (Math.floor(y / scale) * src.width + Math.floor(x / scale)) * 4;
      const o = (y * out.width + x) * 4;
      const a = src.data[si + 3];
      const checker = ((x >> 4) + (y >> 4)) & 1 ? 18 : 10;
      for (let k = 0; k < 3; k++) out.data[o + k] = a ? src.data[si + k] : checker;
      out.data[o + 3] = 255;
    }
  fs.writeFileSync(outPng, PNG.sync.write(out));
}
