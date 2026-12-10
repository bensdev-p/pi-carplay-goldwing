import { makeLayer } from './layer';
import { THEMES, Palette, hexToRgb } from './palettes';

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

// Master colors → index (1..8 ramp, 9 accent, 10 hot)
const MASTER_INDEX = (() => {
  const m = new Map<number, number>();
  const t = THEMES.blue;
  [...t.ramp, t.accent, t.hot].forEach((hex, i) => {
    const [r, g, b] = hexToRgb(hex);
    m.set((r << 16) | (g << 8) | b, i + 1);
  });
  return m;
})();

type Img = CanvasImageSource & { width: number; height: number };

/**
 * One mip level of a variant: every frame downscaled by 2^level with a smooth
 * filter, each in its own cell with a 1 px transparent border so filtered
 * draws never bleed into the neighbouring frame.
 */
interface Mip {
  img: Img;
  fw: number;
  fh: number;
  cw: number; // cell size incl. border
  ch: number;
}

export class SpriteSheet {
  private src: Uint8ClampedArray | null = null;
  private variants = new Map<string, Img>();
  private mips = new Map<string, Mip[]>();
  private mipLevels = 0;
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
  prepare(palette: Palette, variants: VariantSpec[] = [{ name: 'base' }], mipLevels = 0) {
    if (this.preparedVersion === palette.version && this.mipLevels >= mipLevels && variants.every((v) => this.variants.has(v.name))) return;
    this.preparedVersion = palette.version;
    this.mipLevels = mipLevels;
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
        if (idx !== undefined) {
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
      if (mipLevels > 0) this.mips.set(v.name, this.buildMips(layer.canvas as Img, mipLevels));
    }
  }

  /** Level 0 = full size (padded copy for filtered draws), then halves. Built once per palette. */
  private buildMips(src: Img, levels: number): Mip[] {
    const { frameWidth: fw, frameHeight: fh } = this.manifest;
    const cols = Math.round(src.width / fw);
    const rows = Math.round(src.height / fh);
    const out: Mip[] = [];
    let prev: { img: Img; fw: number; fh: number; cw: number; ch: number; pad: number } = { img: src, fw, fh, cw: fw, ch: fh, pad: 0 };
    for (let L = 0; L <= levels; L++) {
      const w = Math.max(1, Math.round(fw / 2 ** L));
      const h = Math.max(1, Math.round(fh / 2 ** L));
      const cw = w + 2, ch = h + 2;
      const layer = makeLayer(cols * cw, rows * ch);
      const g = layer.ctx;
      g.imageSmoothingEnabled = L > 0;
      g.imageSmoothingQuality = 'high';
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++)
          g.drawImage(prev.img, c * prev.cw + prev.pad, r * prev.ch + prev.pad, prev.fw, prev.fh, c * cw + 1, r * ch + 1, w, h);
      const m = { img: layer.canvas as Img, fw: w, fh: h, cw, ch };
      out.push(m);
      prev = { ...m, pad: 1 };
    }
    return out;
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

  /**
   * Draw a frame scaled (nearest-neighbour), anchored at (x, y). Rows below
   * `clipY` are cut off (for things hidden behind a hill crest). For the
   * pseudo-3D road: sprites shrink with distance.
   */
  drawScaled(
    g: CanvasRenderingContext2D,
    anim: SpriteAnimation,
    frame: number,
    x: number,
    y: number,
    scale: number,
    clipY = Infinity,
    flipX = false,
    variant = 'base',
  ) {
    const { frameWidth: fw, frameHeight: fh, anchor } = this.manifest;
    const dw = fw * scale;
    const dh = fh * scale;
    if (dw < 1 || dh < 1) return;
    const dx = x - anchor[0] * scale;
    const dy = y - anchor[1] * scale;
    let sh = fh;
    let h = dh;
    if (dy + dh > clipY) {
      h = clipY - dy;
      if (h <= 0) return;
      sh = Math.max(1, Math.round((h / dh) * fh));
    }
    const f = Math.min(anim.frames - 1, Math.max(0, frame | 0));
    const mips = scale < 0.98 ? this.mips.get(variant) ?? this.mips.get('base') : undefined;
    if (mips) {
      // pick the level that is just larger than the target, filter the rest of the way down
      const L = Math.min(mips.length - 1, Math.max(0, Math.floor(Math.log2(1 / scale))));
      const m = mips[L];
      const sx = f * m.cw + 1, sy = anim.row * m.ch + 1;
      const shL = Math.max(0.5, (h / dh) * m.fh);
      g.imageSmoothingEnabled = true;
      if (!flipX) g.drawImage(m.img, sx, sy, m.fw, shL, dx, dy, dw, h);
      else {
        g.save();
        g.translate(x, 0);
        g.scale(-1, 1);
        g.drawImage(m.img, sx, sy, m.fw, shL, -anchor[0] * scale, dy, dw, h);
        g.restore();
      }
      g.imageSmoothingEnabled = false;
      return;
    }
    const img = this.img(variant);
    if (!flipX) {
      g.drawImage(img, f * fw, anim.row * fh, fw, sh, Math.round(dx), Math.round(dy), Math.round(dw), Math.round(h));
    } else {
      g.save();
      g.translate(Math.round(x), 0);
      g.scale(-1, 1);
      g.drawImage(img, f * fw, anim.row * fh, fw, sh, Math.round(-anchor[0] * scale), Math.round(dy), Math.round(dw), Math.round(h));
      g.restore();
    }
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
