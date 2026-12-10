import { makeLayer } from './layer';
import { THEMES, Palette, hexToRgb } from './palettes';
import { OEL_TONES } from './tone';

/** Manifest next to each PNG in assets/sprites/. One animation per row. */
export interface SpriteAnimation {
  row: number;
  frames: number;
  /** Frames per second; 0 = frames are chosen by the scene (e.g. by angle). */
  fps: number;
  loop: boolean;
  /** Optional per-frame angle (degrees) the frame represents. */
  angles?: number[];
}

export interface SpriteManifest {
  image: string;
  frameWidth: number;
  frameHeight: number;
  /** Pivot inside a frame, in px: where (x, y) lands when drawing. */
  anchor: [number, number];
  /** "master" = drawn in the master palette and recolored to the active theme. "none" = used as-is. */
  palette?: 'master' | 'none';
  animations: Record<string, SpriteAnimation>;
}

/** A recolored copy of the sheet: name + ramp shift (negative = darker, e.g. underwater). */
export interface VariantSpec {
  name: string;
  shift?: number;
}

// Master colors → index: 1..8 blue ramp, 9 accent, 10 hot, 20..23 OEL tones (black, dark, mid, bright)
const TONE_BASE = 20;
const MASTER_INDEX = (() => {
  const m = new Map<number, number>();
  const t = THEMES.blue;
  [...t.ramp, t.accent, t.hot].forEach((hex, i) => {
    const [r, g, b] = hexToRgb(hex);
    m.set((r << 16) | (g << 8) | b, i + 1);
  });
  OEL_TONES.forEach((hex, i) => {
    const [r, g, b] = hexToRgb(hex);
    m.set((r << 16) | (g << 8) | b, TONE_BASE + i);
  });
  return m;
})();

type Img = CanvasImageSource & { width: number; height: number };

export class SpriteSheet {
  private src: Uint8ClampedArray | null = null;
  private variants = new Map<string, Img>();
  private preparedVersion = -1;

  constructor(
    readonly name: string,
    readonly manifest: SpriteManifest,
    private image: HTMLImageElement,
  ) {}

  get frameW() {
    return this.manifest.frameWidth;
  }
  get frameH() {
    return this.manifest.frameHeight;
  }
  anim(name: string): SpriteAnimation {
    const a = this.manifest.animations[name];
    if (!a) throw new Error(`${this.name}: no animation "${name}"`);
    return a;
  }

  /**
   * Build recolored variants for a palette. Runs getImageData once per sheet
   * and one putImageData per variant: only at init / palette change.
   */
  prepare(palette: Palette, variants: VariantSpec[] = [{ name: 'base' }]) {
    if (this.preparedVersion === palette.version && variants.every((v) => this.variants.has(v.name))) return;
    this.preparedVersion = palette.version;
    const w = this.image.width;
    const h = this.image.height;
    if (!this.src) {
      // one-off read of the source pixels from a throwaway, CPU-side canvas
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const rc = c.getContext('2d', { willReadFrequently: true })!;
      rc.drawImage(this.image, 0, 0);
      this.src = rc.getImageData(0, 0, w, h).data;
    }
    const src = this.src;
    const recolor = this.manifest.palette !== 'none';
    const colors = [[0, 0, 0], ...palette.rampRGB, hexToRgbCss(palette.accent), hexToRgbCss(palette.hot)];
    for (const v of variants) {
      const shift = v.shift ?? 0;
      const layer = makeLayer(w, h);
      const out = layer.ctx.createImageData(w, h);
      const d = out.data;
      for (let i = 0; i < src.length; i += 4) {
        const a = src[i + 3];
        if (!a) continue;
        let r = src[i], g = src[i + 1], b = src[i + 2];
        const idx = recolor ? MASTER_INDEX.get((r << 16) | (g << 8) | b) : undefined;
        if (idx !== undefined && idx >= TONE_BASE) {
          // tone sprites: a negative shift steps down a level; a dark pixel
          // stepped below 1 becomes line-hatched instead of vanishing
          let lvl = idx - TONE_BASE + (lvlShift(idx, shift));
          const y = ((i >> 2) / w) | 0;
          if (lvl < 1 && idx - TONE_BASE >= 1) lvl = y & 1 ? 0 : 1;
          [r, g, b] = palette.tonesRGB[Math.max(0, Math.min(3, lvl))];
        } else if (idx !== undefined) {
          const target = idx <= 8 ? Math.max(1, Math.min(8, idx + shift)) : shift < 0 ? Math.max(1, 8 + shift) : idx;
          [r, g, b] = colors[target];
        } else {
          const k = palette.brightness * Math.pow(0.7, Math.max(0, -shift));
          r *= k;
          g *= k;
          b *= k;
        }
        d[i] = r;
        d[i + 1] = g;
        d[i + 2] = b;
        d[i + 3] = a;
      }
      layer.ctx.putImageData(out, 0, 0);
      this.variants.set(v.name, layer.canvas as Img);
    }
  }

  private img(variant: string): Img {
    return this.variants.get(variant) ?? this.variants.get('base') ?? (this.image as Img);
  }

  /** Draw frame `frame` of `anim` with its anchor at (x, y). Coordinates are rounded for crisp pixels. */
  draw(g: CanvasRenderingContext2D, anim: SpriteAnimation, frame: number, x: number, y: number, variant = 'base', flipX = false) {
    const { frameWidth: fw, frameHeight: fh, anchor } = this.manifest;
    const f = Math.min(anim.frames - 1, Math.max(0, frame | 0));
    const sx = f * fw;
    const sy = anim.row * fh;
    const img = this.img(variant);
    if (!flipX) {
      g.drawImage(img, sx, sy, fw, fh, Math.round(x - anchor[0]), Math.round(y - anchor[1]), fw, fh);
    } else {
      g.save();
      g.translate(Math.round(x), Math.round(y));
      g.scale(-1, 1);
      g.drawImage(img, sx, sy, fw, fh, -anchor[0], -anchor[1], fw, fh);
      g.restore();
    }
  }

  /**
   * Draw a frame split horizontally at screen row `splitY`: the part above uses
   * `above`, the part below uses `below` (e.g. a dolphin half out of the water).
   */
  drawSplit(g: CanvasRenderingContext2D, anim: SpriteAnimation, frame: number, x: number, y: number, splitY: number, above: string, below: string) {
    const { frameWidth: fw, frameHeight: fh, anchor } = this.manifest;
    const f = Math.min(anim.frames - 1, Math.max(0, frame | 0));
    const dx = Math.round(x - anchor[0]);
    const dy = Math.round(y - anchor[1]);
    const cut = Math.max(0, Math.min(fh, Math.round(splitY) - dy));
    const sx = f * fw;
    const sy = anim.row * fh;
    if (cut > 0) g.drawImage(this.img(above), sx, sy, fw, cut, dx, dy, fw, cut);
    if (cut < fh) g.drawImage(this.img(below), sx, sy + cut, fw, fh - cut, dx, dy + cut, fw, fh - cut);
  }

  /** Draw only the part of a frame above screen row `cutY` (e.g. a dolphin breaking the surface). */
  drawAbove(g: CanvasRenderingContext2D, anim: SpriteAnimation, frame: number, x: number, y: number, cutY: number, variant = 'base') {
    const { frameWidth: fw, frameHeight: fh, anchor } = this.manifest;
    const f = Math.min(anim.frames - 1, Math.max(0, frame | 0));
    const dx = Math.round(x - anchor[0]);
    const dy = Math.round(y - anchor[1]);
    const h = Math.min(fh, Math.round(cutY) - dy);
    if (h <= 0) return;
    g.drawImage(this.img(variant), f * fw, anim.row * fh, fw, h, dx, dy, fw, h);
  }

  /** Index of the frame whose angle is closest to `deg` (for angle-indexed animations). */
  frameForAngle(anim: SpriteAnimation, deg: number) {
    const a = anim.angles;
    if (!a?.length) return 0;
    let best = 0;
    for (let i = 1; i < a.length; i++) if (Math.abs(a[i] - deg) < Math.abs(a[best] - deg)) best = i;
    return best;
  }
}

function lvlShift(idx: number, shift: number) {
  return idx === TONE_BASE ? 0 : shift; // black stays black
}

function hexToRgbCss(css: string): [number, number, number] {
  const m = css.match(/\d+(\.\d+)?/g);
  return m ? [+m[0], +m[1], +m[2]] : [255, 255, 255];
}

/** Time-based frame stepping for fps-driven animations. */
export class Animator {
  time = 0;
  speed = 1;
  constructor(public anim: SpriteAnimation, phase = 0) {
    this.time = phase;
  }
  play(anim: SpriteAnimation, restart = true) {
    if (this.anim === anim && !restart) return;
    this.anim = anim;
    this.time = 0;
  }
  update(dt: number) {
    this.time += dt * this.speed;
  }
  get frame() {
    const a = this.anim;
    if (!a.fps) return 0;
    const f = Math.floor(this.time * a.fps);
    return a.loop ? f % a.frames : Math.min(a.frames - 1, f);
  }
  get done() {
    return !this.anim.loop && this.time * this.anim.fps >= this.anim.frames;
  }
}
