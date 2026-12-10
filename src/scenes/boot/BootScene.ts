import { measure, prepareText } from '../../gfx/dotfont';
import { DotPanel } from '../../gfx/dotpanel';
import type { Scene, SceneContext, SceneFactory } from '../types';

/* =========================================================================
 * Power-on sequence (plays once, then hands over to the first playlist
 * scene): lamp test, scan sweep, a typed self-check that reports the real
 * panel size / audio source / time zone, a progress bar and a big READY.
 * ========================================================================= */
const DEFAULTS = {
  pixelScale: 2,
  fps: 30,
  pitch: 4,
  dot: 3,
  typeRate: 46, // characters / s
  lineGap: 0.12, // s between lines
  heading: 'TOURING AUDIO SYSTEM',
  version: 'V1.84',
};
type Opts = typeof DEFAULTS;

// timeline (seconds)
const LAMP_START = 0.3;
const LAMP_END = 0.95;
const SWEEP_END = 1.4;

class BootScene implements Scene {
  readonly id = 'boot';
  readonly title = 'Boot Sequence';
  targetFps = DEFAULTS.fps;
  readonly nowPlayingStrip = 'none' as const;
  readonly oneShot = true;
  pixelScale = DEFAULTS.pixelScale;
  finished = false;

  private o: Opts = DEFAULTS;
  private panel!: DotPanel;
  private ox = 0;
  private oy = 0;
  private t = 0;
  private lines: { label: string; result: string; start: number; end: number }[] = [];
  private linesEnd = 0;
  private chars = 0;
  private ready = prepareText('READY');

  init(ctx: SceneContext) {
    const o = (this.o = { ...DEFAULTS, ...(ctx.overrides as Partial<Opts>) });
    this.targetFps = o.fps;
    const cols = Math.floor(ctx.width / o.pitch);
    const rows = Math.floor(ctx.height / o.pitch);
    this.panel = new DotPanel(cols, rows, o.pitch, o.dot);
    this.panel.setPalette(ctx.palette);
    this.ox = Math.floor((ctx.width - this.panel.width) / 2);
    this.oy = Math.floor((ctx.height - this.panel.height) / 2);
    this.t = 0;
    this.finished = false;

    const chars = (this.chars = Math.floor((cols + 1) / 6));
    const c = ctx.config;
    const tz =
      new Intl.DateTimeFormat('en-US', { timeZone: c.location.timeZone, timeZoneName: 'short' })
        .formatToParts(new Date())
        .find((p) => p.type === 'timeZoneName')?.value ?? c.location.timeZone;
    const scenes = c.scenes.order.filter((id) => c.scenes.enabled[id] !== false && id !== 'boot').length;
    const rows5: [string, string][] = [
      [`PANEL ${c.display.width}x${c.display.height}`, 'OK'],
      [`AUDIO ${ctx.audioLabel.toUpperCase()}`, 'OK'],
      [`CLOCK ${tz}`, 'OK'],
      [`SCENES ${scenes}`, 'OK'],
    ];
    let t = SWEEP_END;
    const head = `${o.heading} ${o.version}`;
    this.lines = [];
    const push = (label: string, result: string) => {
      let s = label;
      if (result) {
        const dots = Math.max(1, chars - label.length - result.length - 2);
        s = `${label} ${'.'.repeat(dots)} `;
      }
      s = prepareText(s.slice(0, chars));
      const end = t + s.length / o.typeRate;
      this.lines.push({ label: s, result: prepareText(result), start: t, end });
      t = end + o.lineGap + (result ? 0.18 : 0.25);
    };
    push(head.slice(0, chars), '');
    for (const [l, r] of rows5) push(l, r);
    this.linesEnd = t;
  }

  onPaletteChange(ctx: SceneContext) {
    this.panel.setPalette(ctx.palette);
  }

  update(dt: number) {
    this.t += dt;
    if (this.t > this.linesEnd + 2.4) this.finished = true;
  }

  render(g: CanvasRenderingContext2D) {
    const p = this.panel;
    const t = this.t;
    const { cols, rows } = p;
    g.fillStyle = '#000';
    g.fillRect(0, 0, g.canvas.width, g.canvas.height);

    if (t < LAMP_START) {
      p.clear(0);
      p.render(g, this.ox, this.oy);
      // fully dark before the lamp test: hide even the ghost dots
      g.fillRect(0, 0, g.canvas.width, g.canvas.height);
      return;
    }
    if (t < LAMP_END) {
      // lamp test: every dot ramps up, then a hot flash
      const k = (t - LAMP_START) / (LAMP_END - LAMP_START);
      p.clear(Math.min(7, 1 + Math.floor(k * 7)));
      p.render(g, this.ox, this.oy);
      return;
    }
    p.clear(0);
    if (t < SWEEP_END) {
      const x = Math.floor(((t - LAMP_END) / (SWEEP_END - LAMP_END)) * cols);
      p.fill(x, 0, 2, rows, 7);
      p.fill(x - 6, 0, 6, rows, 2);
      p.render(g, this.ox, this.oy);
      return;
    }

    if (t < this.linesEnd + 0.5) {
      // typed self-check
      for (let i = 0; i < this.lines.length; i++) {
        const L = this.lines[i];
        if (t < L.start) break;
        const y = 2 + i * 9;
        const n = Math.min(L.label.length, Math.floor((t - L.start) * this.o.typeRate));
        const lv = i === 0 ? 7 : 5;
        const lx = Math.floor((cols + 1 - this.chars * 6) / 2);
        for (let c = 0; c < n; c++) p.text(L.label[c], lx + c * 6, y, lv);
        if (n < L.label.length) p.fill(lx + n * 6, y, 5, 7, 6);
        else if (L.result && t > L.end + 0.12) p.text(L.result, lx + n * 6, y, 7);
      }
      // progress bar
      const k = Math.min(1, (t - SWEEP_END) / (this.linesEnd - SWEEP_END));
      const by = rows - 4;
      p.fill(0, by, cols, 3, 1);
      p.fill(0, by, Math.round(cols * k), 3, 6);
    } else {
      // READY: wipe in from the centre, then hold
      const k = Math.min(1, (t - this.linesEnd - 0.5) / 0.35);
      const w = measure(this.ready, 3);
      const x = Math.round((cols - w) / 2);
      const y = Math.round((rows - 21) / 2);
      const half = Math.round((w / 2 + 2) * k);
      const cx = Math.round(cols / 2);
      p.text(this.ready, x, y, 7, 3, cx - half, cx + half);
      if (k < 1) {
        p.fill(cx - half - 1, y - 2, 1, 25, 7);
        p.fill(cx + half, y - 2, 1, 25, 7);
      }
    }
    p.render(g, this.ox, this.oy);
  }

  dispose() {}
}

export const bootScene: SceneFactory = {
  id: 'boot',
  title: 'Boot Sequence',
  oneShot: true,
  create: () => new BootScene(),
};
