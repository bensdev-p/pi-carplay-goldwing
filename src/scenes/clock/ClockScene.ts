import { sunTimes } from '../../core/sun';
import { prepareText, measure } from '../../gfx/dotfont';
import { DotPanel } from '../../gfx/dotpanel';
import { Layer, bakeGlow } from '../../gfx/glow';
import { makeLayer } from '../../gfx/layer';
import { DigitGeom, SEGMENT_MASK, pathSegments } from '../../gfx/segments';
import type { Scene, SceneContext, SceneFactory } from '../types';

/* =========================================================================
 * VFD clock: big slanted seven-segment digits over their unlit ghosts, a
 * blinking colon, AM/PM, a dot-matrix date line, a 60-tick seconds bar and a
 * row of status annunciators (dim mode, next sunrise/sunset, time zone).
 * Time and date use config.location.timeZone and config.clock.
 * ========================================================================= */
const DEFAULTS = {
  pixelScale: 2,
  fps: 30,
  digitW: 72,
  digitH: 112,
  thickness: 13,
  segGap: 2,
  slant: 0.08,
  digitSpacing: 14,
  colonW: 26,
  glowBlur: 6,
  /** Ramp index for lit segments / dots. */
  litLevel: 6,
  /** Blink the colon once per second. */
  blinkColon: true,
  /** Show the seconds bar under the date. */
  secondsBar: true,
};
type Opts = typeof DEFAULTS;

interface TimeParts {
  h1: string;
  h2: string;
  m1: string;
  m2: string;
  ampm: string;
  sec: number;
  date: string;
  tz: string;
  sun: string;
}

class ClockScene implements Scene {
  readonly id = 'clock';
  readonly title = 'VFD Clock';
  targetFps = DEFAULTS.fps;
  readonly nowPlayingStrip = 'none' as const;
  pixelScale = DEFAULTS.pixelScale;

  private o: Opts = DEFAULTS;
  private geom!: DigitGeom;
  private bg!: Layer;
  private digits: Layer[] = [];
  private colon!: Layer;
  private pad = 0;
  private xs: number[] = []; // digit x positions (4) + colon x at [4]
  private y0 = 0;
  private top!: DotPanel;
  private bottom!: DotPanel;
  private ampmPanel!: DotPanel;
  private fmt!: Intl.DateTimeFormat;
  private hmFmt!: Intl.DateTimeFormat;
  private lastSec = -1;
  private parts: TimeParts = { h1: ' ', h2: '0', m1: '0', m2: '0', ampm: '', sec: 0, date: '', tz: '', sun: '' };

  init(ctx: SceneContext) {
    const o = (this.o = { ...DEFAULTS, ...(ctx.overrides as Partial<Opts>) });
    this.targetFps = o.fps;
    const scaleK = ctx.height / 200; // geometry is designed for 640×200
    this.geom = {
      w: Math.round(o.digitW * scaleK),
      h: Math.round(o.digitH * scaleK),
      t: Math.max(3, Math.round(o.thickness * scaleK)),
      gap: Math.max(1, Math.round(o.segGap * scaleK)),
      slant: o.slant,
    };
    const tz = ctx.config.location.timeZone;
    const hour12 = ctx.config.clock.hour12;
    this.fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour12,
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZoneName: 'short',
    });
    this.hmFmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour12, hour: 'numeric', minute: '2-digit' });
    this.layout(ctx);
    this.bake(ctx);
    this.lastSec = -1;
  }

  private layout(ctx: SceneContext) {
    const o = this.o;
    const { w, h } = this.geom;
    const k = ctx.height / 200;
    const sp = Math.round(o.digitSpacing * k);
    const colonW = Math.round(o.colonW * k);
    const pitch = Math.max(2, Math.round(3 * k));
    // AM/PM block: two 2-letter words stacked, dot-matrix.
    this.ampmPanel = new DotPanel(11, 16, pitch);
    const slantShift = Math.round(h * o.slant);
    const total = 4 * w + 2 * sp + colonW + sp + (ctx.config.clock.hour12 ? this.ampmPanel.width + sp : 0) + slantShift;
    let x = Math.round((ctx.width - total) / 2);
    this.y0 = Math.round(ctx.height * 0.17);
    const xs: number[] = [];
    xs.push(x);
    x += w + sp;
    xs.push(x);
    x += w;
    const colonX = x;
    x += colonW;
    xs.push(x);
    x += w + sp;
    xs.push(x);
    x += w + sp;
    xs.push(colonX);
    xs.push(x + slantShift / 2); // AM/PM x
    this.xs = xs;
    this.pad = Math.ceil(o.glowBlur * 1.5);
    const cols = Math.floor(ctx.width / pitch);
    this.top = new DotPanel(cols, 7, pitch);
    this.bottom = new DotPanel(cols, 12, pitch);
  }

  private bake(ctx: SceneContext) {
    const o = this.o;
    const pal = ctx.palette;
    const g = this.geom;
    const pad = this.pad;
    const lit = pal.ramp[o.litLevel];
    const glow = pal.ramp[Math.max(1, o.litLevel - 2)];
    const W = g.w + Math.ceil(g.h * g.slant);
    this.digits = [];
    for (let d = 0; d <= 9; d++) {
      const mask = SEGMENT_MASK[String(d)];
      this.digits.push(
        bakeGlow(W, g.h, pad, (c) => {
          c.fillStyle = lit;
          c.beginPath();
          pathSegments(c, 0, 0, mask, g);
          c.fill();
        }, glow, o.glowBlur),
      );
    }
    const dotR = Math.max(2, Math.round(g.t * 0.55));
    const colonPath = (c: CanvasRenderingContext2D) => {
      const cx = this.colonCenterX();
      for (const fy of [0.32, 0.68]) {
        const yy = g.h * fy;
        const xx = cx + (g.h - yy) * g.slant;
        c.rect(Math.round(xx - dotR), Math.round(yy - dotR), dotR * 2, dotR * 2);
      }
    };
    const colonW = Math.round(this.o.colonW * (ctx.height / 200)) + Math.ceil(g.h * g.slant);
    this.colon = bakeGlow(colonW, g.h, pad, (c) => {
      c.fillStyle = lit;
      c.beginPath();
      colonPath(c);
      c.fill();
    }, glow, o.glowBlur);

    // Background: black + ghost "88:88".
    this.bg = makeLayer(ctx.width, ctx.height);
    const b = this.bg.ctx;
    b.fillStyle = '#000';
    b.fillRect(0, 0, ctx.width, ctx.height);
    b.fillStyle = pal.ghost;
    b.beginPath();
    for (let i = 0; i < 4; i++) pathSegments(b, this.xs[i], this.y0, SEGMENT_MASK['8'], g);
    b.save();
    b.translate(this.xs[4], this.y0);
    colonPath(b);
    b.restore();
    b.fill();

    for (const p of [this.top, this.bottom, this.ampmPanel]) p.setPalette(pal);
    this.lastSec = -1;
  }

  private colonCenterX() {
    return Math.round((this.o.colonW * (this.geom.h / 112)) / 2);
  }

  onPaletteChange(ctx: SceneContext) {
    this.bake(ctx);
  }

  /** Once per second: format time/date (allocates a little, 1 Hz is fine). */
  private refreshParts(now: Date, ctx: SceneContext) {
    const p: Record<string, string> = {};
    for (const part of this.fmt.formatToParts(now)) p[part.type] = part.value;
    const hh = p.hour.padStart(2, ctx.config.clock.hour12 ? ' ' : '0');
    const t = this.parts;
    t.h1 = hh[0];
    t.h2 = hh[1];
    t.m1 = p.minute[0];
    t.m2 = p.minute[1];
    t.ampm = (p.dayPeriod ?? '').toUpperCase();
    t.sec = Number(p.second) % 60;
    t.tz = prepareText(p.timeZoneName ?? '');
    const wd = p.weekday.toUpperCase();
    const mon = p.month.toUpperCase();
    const f = ctx.config.clock.dateFormat;
    const date =
      f === 'iso'
        ? `${p.year}-${String(now.getMonth() + 1).padStart(2, '0')}-${p.day.padStart(2, '0')}  ${wd}`
        : f === 'eu'
          ? `${wd}  ${p.day} ${mon} ${p.year}`
          : `${wd}  ${mon} ${p.day}, ${p.year}`;
    t.date = prepareText(date);
    // Next sun event, shown in the status row.
    const { lat, lon } = ctx.config.location;
    const ms = now.getTime();
    let st = sunTimes(ms, lat, lon);
    let label = '';
    if (Number.isFinite(st.sunrise) && ms < st.sunrise) label = `SUNRISE ${this.short(st.sunrise)}`;
    else if (Number.isFinite(st.sunset) && ms < st.sunset) label = `SUNSET ${this.short(st.sunset)}`;
    else {
      st = sunTimes(ms + 86400000, lat, lon);
      if (Number.isFinite(st.sunrise)) label = `SUNRISE ${this.short(st.sunrise)}`;
    }
    t.sun = prepareText(label);
  }

  private short(ms: number) {
    const parts = this.hmFmt.formatToParts(new Date(ms));
    let s = '';
    for (const p of parts) if (p.type === 'hour' || p.type === 'minute' || p.type === 'literal') s += p.value;
    const dp = parts.find((p) => p.type === 'dayPeriod');
    return s.trim() + (dp ? dp.value[0] : '');
  }

  update(_dt: number, ctx: SceneContext) {
    const now = ctx.clock.now;
    const sec = Math.floor(now.getTime() / 1000);
    if (sec !== this.lastSec) {
      this.lastSec = sec;
      this.refreshParts(now, ctx);
    }
  }

  render(g: CanvasRenderingContext2D, ctx: SceneContext) {
    const o = this.o;
    const t = this.parts;
    const pad = this.pad;
    g.drawImage(this.bg.canvas as CanvasImageSource, 0, 0);
    const ds = [t.h1, t.h2, t.m1, t.m2];
    for (let i = 0; i < 4; i++) {
      const ch = ds[i];
      if (ch === ' ') continue;
      g.drawImage(this.digits[ch.charCodeAt(0) - 48].canvas as CanvasImageSource, this.xs[i] - pad, this.y0 - pad);
    }
    const ms = ctx.clock.now.getMilliseconds();
    if (!o.blinkColon || ms < 500) g.drawImage(this.colon.canvas as CanvasImageSource, this.xs[4] - pad, this.y0 - pad);

    const lit = o.litLevel;
    const dim = Math.max(1, lit - 4);

    // AM / PM, stacked; the active one lit, the other dim.
    if (ctx.config.clock.hour12) {
      const ap = this.ampmPanel;
      ap.clear();
      ap.text('AM', 0, 0, t.ampm === 'AM' ? lit : dim);
      ap.text('PM', 0, 9, t.ampm === 'PM' ? lit : dim);
      ap.render(g, this.xs[5], this.y0 + this.geom.h - ap.height);
    }

    // Status row.
    const top = this.top;
    top.clear();
    const auto = ctx.config.theme.dimMode === 'auto';
    let x = 2;
    top.text('AUTO', x, 0, auto ? lit - 1 : dim);
    x += measure('AUTO ') + 4;
    const night = ctx.palette.mode === 'night';
    top.text('DAY', x, 0, night ? dim : lit - 1);
    x += measure('DAY ') + 2;
    top.text('NIGHT', x, 0, night ? lit - 1 : dim);
    const tzW = measure(t.tz);
    top.text(t.tz, top.cols - 2 - tzW, 0, lit - 1);
    top.text(t.sun, top.cols - 2 - tzW - 10 - measure(t.sun), 0, dim + 1);
    top.render(g, 0, Math.round(ctx.height * 0.04));

    // Date + seconds bar.
    const b = this.bottom;
    b.clear();
    const dw = measure(t.date);
    b.text(t.date, Math.round((b.cols - dw) / 2), 0, lit);
    if (o.secondsBar) {
      const tick = 3;
      const barW = 60 * tick - 1;
      const bx = Math.round((b.cols - barW) / 2);
      for (let s = 0; s < 60; s++) {
        const lv = s < t.sec ? dim + 1 : s === t.sec ? lit : 0;
        b.fill(bx + s * tick, 10, tick - 1, 2, lv);
        if (s % 15 === 0) b.set(bx + s * tick, 9, s <= t.sec ? dim + 1 : 0);
      }
    }
    b.render(g, 0, this.y0 + this.geom.h + Math.round(ctx.height * 0.03));
  }

  dispose() {}
}

export const clockScene: SceneFactory = {
  id: 'clock',
  title: 'VFD Clock',
  create: () => new ClockScene(),
};
