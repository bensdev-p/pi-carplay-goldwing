import { resampleBands } from '../../audio/bands';
import { makeLayer } from '../../gfx/layer';
import { Layer, bakeGlow, flipV } from '../../gfx/glow';
import type { Scene, SceneContext, SceneFactory } from '../types';

/* =========================================================================
 * Segmented spectrum analyzer: classic head-unit bar graph with unlit
 * "ghost" segments, color zones, peak-hold dots and gravity falloff.
 * All tweakables are here; per-install overrides go in
 * config.scenes.overrides.spectrum (same keys, camelCase).
 * ========================================================================= */
const DEFAULTS = {
  style: 'bottom' as 'bottom' | 'mirror', // mirror = bars grow up and down from the center line
  bands: 32,
  segments: 12, // per bar
  mirrorSegments: 7, // per half, used when style = mirror
  pixelScale: 4, // 1280×400 → 320×100 internal (OEL-like chunky pixels)
  marginX: 6, // internal px
  marginTop: 5,
  marginBottom: 5,
  barFill: 0.7, // bar width as a fraction of band pitch
  segGap: 1, // px between segments
  barFallRate: 20, // segments / s
  peakHold: 0.55, // s before a peak dot starts falling
  peakGravity: 36, // segments / s²
  glowBlur: 2, // px (internal), baked once; the panel bloom adds the rest
  /** Color zones: [fraction of height where zone starts, ramp index]. */
  zones: [
    [0.0, 4],
    [0.5, 5],
    [0.74, 6],
    [0.9, 7],
  ] as [number, number][],
  peakColor: 'accent' as 'accent' | 'hot' | number,
};
type Opts = typeof DEFAULTS;

class SpectrumScene implements Scene {
  readonly id = 'spectrum';
  readonly title = 'Spectrum Analyzer';
  readonly targetFps = 60 as const;
  readonly nowPlayingStrip = 'none' as const;
  pixelScale = DEFAULTS.pixelScale;

  private o: Opts = DEFAULTS;
  private bg!: Layer;
  private strip!: Layer;
  private stripDown: Layer | null = null;
  private peak!: Layer;
  private pad = 0;

  // geometry
  private pitchX = 0;
  private barW = 0;
  private x0 = 0;
  private segPitch = 0;
  private segH = 0;
  private baseY = 0; // y of the bottom edge of segment 0 (bottom style) / center line (mirror)

  // state (no allocation per frame)
  private levels = new Float32Array(0);
  private shown = new Float32Array(0);
  private peaks = new Float32Array(0);
  private peakHold = new Float32Array(0);
  private peakVel = new Float32Array(0);

  init(ctx: SceneContext) {
    this.o = { ...DEFAULTS, ...(ctx.overrides as Partial<Opts>) };
    const o = this.o;
    if (o.style === 'mirror' && !('segments' in ctx.overrides)) o.segments = o.mirrorSegments;
    const n = o.bands;
    this.levels = new Float32Array(n);
    this.shown = new Float32Array(n);
    this.peaks = new Float32Array(n);
    this.peakHold = new Float32Array(n);
    this.peakVel = new Float32Array(n);
    this.layout(ctx);
    this.bake(ctx);
  }

  private layout(ctx: SceneContext) {
    const o = this.o;
    const usableW = ctx.width - o.marginX * 2;
    this.pitchX = usableW / o.bands;
    this.barW = Math.max(2, Math.round(this.pitchX * o.barFill));
    this.x0 = o.marginX + (this.pitchX - this.barW) / 2;
    const usableH = ctx.height - o.marginTop - o.marginBottom;
    const segs = o.style === 'mirror' ? o.segments * 2 : o.segments;
    this.segPitch = Math.floor((usableH + o.segGap) / segs);
    this.segH = this.segPitch - o.segGap;
    const used = this.segPitch * segs - o.segGap;
    const top = o.marginTop + Math.floor((usableH - used) / 2);
    this.baseY = o.style === 'mirror' ? top + this.segPitch * o.segments - o.segGap / 2 : top + used;
  }

  private zoneColor(ctx: SceneContext, seg: number): string {
    const f = seg / this.o.segments;
    let idx = this.o.zones[0][1];
    for (const [start, ramp] of this.o.zones) if (f >= start) idx = ramp;
    return ctx.palette.ramp[idx];
  }

  /** Bake: full background with ghost segments, one lit column strip, one peak dot. */
  private bake(ctx: SceneContext) {
    const o = this.o;
    const pal = ctx.palette;
    this.pad = Math.ceil(o.glowBlur * 1.5);
    const pad = this.pad;
    const stripH = this.segPitch * o.segments;

    // Lit column: segment 0 at the bottom.
    this.strip = bakeGlow(
      this.barW,
      stripH,
      pad,
      (g) => {
        for (let s = 0; s < o.segments; s++) {
          g.fillStyle = this.zoneColor(ctx, s);
          g.fillRect(0, stripH - (s + 1) * this.segPitch + o.segGap, this.barW, this.segH);
        }
      },
      pal.ramp[5],
      o.glowBlur,
    );
    this.stripDown = o.style === 'mirror' ? flipV(this.strip) : null;

    const peakFill = o.peakColor === 'accent' ? pal.accent : o.peakColor === 'hot' ? pal.hot : pal.ramp[o.peakColor];
    this.peak = bakeGlow(this.barW, this.segH, pad, (g) => {
      g.fillStyle = peakFill;
      g.fillRect(0, 0, this.barW, this.segH);
    }, peakFill, o.glowBlur);

    // Background: true black + every segment in its unlit ghost color.
    this.bg = makeLayer(ctx.width, ctx.height);
    const b = this.bg.ctx;
    b.fillStyle = '#000';
    b.fillRect(0, 0, ctx.width, ctx.height);
    b.fillStyle = pal.ghost;
    for (let i = 0; i < o.bands; i++) {
      const x = Math.round(this.x0 + i * this.pitchX);
      for (let s = 0; s < o.segments; s++) {
        b.fillRect(x, this.segTop(s, true), this.barW, this.segH);
        if (o.style === 'mirror') b.fillRect(x, this.segTop(s, false), this.barW, this.segH);
      }
    }
  }

  /** Top y of segment s, going up (or down for the lower half in mirror style). */
  private segTop(s: number, up: boolean) {
    const g = this.o.segGap;
    return up ? this.baseY - (s + 1) * this.segPitch + g : this.baseY + s * this.segPitch + (this.o.style === 'mirror' ? g : 0);
  }

  onPaletteChange(ctx: SceneContext) {
    this.bake(ctx);
  }

  update(dt: number, ctx: SceneContext) {
    const o = this.o;
    resampleBands(ctx.audio.bands as Float32Array, this.levels);
    for (let i = 0; i < o.bands; i++) {
      const target = this.levels[i] * o.segments;
      // instant attack, constant-rate fall (the classic analyzer look)
      this.shown[i] = target > this.shown[i] ? target : Math.max(target, this.shown[i] - o.barFallRate * dt);
      if (this.shown[i] >= this.peaks[i]) {
        this.peaks[i] = this.shown[i];
        this.peakHold[i] = o.peakHold;
        this.peakVel[i] = 0;
      } else if (this.peakHold[i] > 0) {
        this.peakHold[i] -= dt;
      } else {
        this.peakVel[i] += o.peakGravity * dt;
        this.peaks[i] = Math.max(this.shown[i], this.peaks[i] - this.peakVel[i] * dt);
      }
    }
  }

  render(g: CanvasRenderingContext2D) {
    const o = this.o;
    const pad = this.pad;
    const strip = this.strip.canvas as CanvasImageSource;
    const stripH = this.segPitch * o.segments;
    const peak = this.peak.canvas as CanvasImageSource;
    g.drawImage(this.bg.canvas as CanvasImageSource, 0, 0);

    for (let i = 0; i < o.bands; i++) {
      const x = Math.round(this.x0 + i * this.pitchX);
      const lit = Math.min(o.segments, Math.round(this.shown[i]));
      if (lit > 0) {
        // Copy the bottom `lit` segments (plus glow padding) out of the baked strip.
        const h = lit * this.segPitch + pad;
        const sy = pad + stripH - lit * this.segPitch;
        g.drawImage(strip, 0, sy, this.barW + pad * 2, h, x - pad, this.baseY - lit * this.segPitch, this.barW + pad * 2, h);
        if (this.stripDown) {
          g.drawImage(this.stripDown.canvas as CanvasImageSource, 0, 0, this.barW + pad * 2, h, x - pad, this.baseY + o.segGap - pad, this.barW + pad * 2, h);
        }
      }
      const p = Math.min(o.segments - 1, Math.floor(this.peaks[i]));
      if (p >= 1 && this.peaks[i] > 0.5) {
        g.drawImage(peak, x - pad, this.segTop(p, true) - pad);
        if (o.style === 'mirror') g.drawImage(peak, x - pad, this.segTop(p, false) - pad);
      }
    }
  }

  dispose() {
    /* layers are GC'd; nothing external to release */
  }
}

export const spectrumScene: SceneFactory = {
  id: 'spectrum',
  title: 'Spectrum Analyzer',
  create: () => new SpectrumScene(),
};
