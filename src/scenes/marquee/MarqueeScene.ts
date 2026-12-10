import { measure, prepareText } from '../../gfx/dotfont';
import { DotPanel } from '../../gfx/dotpanel';
import type { NowPlaying } from '../../meta/NowPlaying';
import type { Scene, SceneContext, SceneFactory } from '../types';

/* =========================================================================
 * Dot-matrix marquee: a full-screen character display showing now-playing
 * metadata. Big double-size title (scrolls when too long), artist line with
 * a typewriter reveal, elapsed / total time with a progress bar, a beat
 * light and a small level meter. A new track plays a wipe-in intro.
 * The whole screen is one DotPanel: three blits per frame.
 * ========================================================================= */
const DEFAULTS = {
  pixelScale: 2,
  fps: 30,
  /** Dot pitch and lit dot size, in internal pixels. */
  pitch: 5,
  dot: 4,
  scrollSpeed: 26, // dots / s
  scrollHold: 1.6, // s at the start before scrolling
  revealSpeed: 160, // dots / s for the title wipe
  typeRate: 22, // characters / s for the artist line
  /** Text shown when nothing is playing. */
  idleTitle: 'TOURING AUDIO',
  idleArtist: 'NO SOURCE',
};
type Opts = typeof DEFAULTS;

const SOURCE_LABEL: Record<NowPlaying['source'], string> = {
  carplay: 'PHONE',
  bluetooth: 'BT AUDIO',
  radio: 'TUNER',
  mock: 'DEMO',
};

class MarqueeScene implements Scene {
  readonly id = 'marquee';
  readonly title = 'Dot-Matrix Marquee';
  targetFps = DEFAULTS.fps;
  readonly nowPlayingStrip = 'none' as const;
  pixelScale = DEFAULTS.pixelScale;

  private o: Opts = DEFAULTS;
  private panel!: DotPanel;
  private ox = 0;
  private oy = 0;

  // current track (prepared strings, rebuilt only on change)
  private key = '';
  private titleS = '';
  private artistS = '';
  private sourceS = '';
  private titleW = 0;
  private artistW = 0;
  private sinceChange = 0;
  private scrollT = 0;
  private artistScrollT = 0;
  private lastSec = -1;
  private elapsedS = '0:00';
  private totalS = '';
  private progress = 0;
  private beatGlow = 0;
  private meter = 0;

  init(ctx: SceneContext) {
    const o = (this.o = { ...DEFAULTS, ...(ctx.overrides as Partial<Opts>) });
    this.targetFps = o.fps;
    const cols = Math.floor(ctx.width / o.pitch);
    const rows = Math.floor(ctx.height / o.pitch);
    this.panel = new DotPanel(cols, rows, o.pitch, o.dot);
    this.ox = Math.floor((ctx.width - this.panel.width) / 2);
    this.oy = Math.floor((ctx.height - this.panel.height) / 2);
    this.panel.setPalette(ctx.palette);
    this.key = '';
  }

  onPaletteChange(ctx: SceneContext) {
    this.panel.setPalette(ctx.palette);
  }

  private load(np: Readonly<NowPlaying> | null) {
    this.titleS = prepareText(np ? np.title : this.o.idleTitle);
    this.artistS = prepareText(np ? np.artist : this.o.idleArtist);
    this.sourceS = prepareText(np ? SOURCE_LABEL[np.source] ?? '' : 'STANDBY');
    this.titleW = measure(this.titleS, 2);
    this.artistW = measure(this.artistS);
    this.sinceChange = 0;
    this.scrollT = 0;
    this.artistScrollT = 0;
    this.lastSec = -1;
  }

  private static fmt(sec: number) {
    const s = Math.max(0, Math.floor(sec));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  update(dt: number, ctx: SceneContext) {
    const np = ctx.nowPlaying;
    const key = np ? `${np.title}\u0000${np.artist}` : '';
    if (key !== this.key || !this.titleS) {
      this.key = key;
      this.load(np);
    }
    this.sinceChange += dt;
    this.scrollT += dt;
    this.artistScrollT += dt;
    const pos = np?.positionSec ?? 0;
    const sec = Math.floor(pos);
    if (sec !== this.lastSec) {
      this.lastSec = sec;
      this.elapsedS = prepareText(MarqueeScene.fmt(pos));
      this.totalS = np?.durationSec ? prepareText(MarqueeScene.fmt(np.durationSec)) : '';
    }
    // smooth the progress between the provider's 1 Hz updates
    const target = np?.durationSec ? Math.min(1, pos / np.durationSec) : 0;
    this.progress += (target - this.progress) * Math.min(1, dt * 4);
    const a = ctx.audio;
    this.beatGlow = a.beat ? 1 : Math.max(0, this.beatGlow - dt * 4);
    this.meter += (a.level - this.meter) * Math.min(1, dt * (a.level > this.meter ? 20 : 5));
  }

  /** x of a scrolling line: hold, then loop leftwards with a gap. */
  private scrollX(t: number, w: number, avail: number, x0: number) {
    if (w <= avail) return x0 + Math.round((avail - w) / 2);
    const o = this.o;
    const loop = w + 24;
    const run = Math.max(0, t - o.scrollHold) * o.scrollSpeed;
    return x0 - Math.round(run % loop);
  }

  render(g: CanvasRenderingContext2D) {
    const o = this.o;
    const p = this.panel;
    const cols = p.cols;
    p.clear();
    if (this.ox || this.oy) {
      g.fillStyle = '#000';
      g.fillRect(0, 0, g.canvas.width, g.canvas.height);
    }

    // --- header: play state, source, beat light, level meter
    const hy = 1;
    p.text(this.key ? '▶' : '·', 2, hy, 5);
    p.text(this.sourceS, 10, hy, 4);
    const beatLv = this.beatGlow > 0.5 ? 7 : this.beatGlow > 0 ? 5 : 2;
    const mx = cols - 2 - 16 * 2;
    p.text('♪', mx - 9, hy, beatLv);
    const lit = Math.round(Math.min(1, this.meter * 1.3) * 16);
    for (let i = 0; i < 16; i++) p.fill(mx + i * 2, hy + 1, 1, 5, i < lit ? (i > 12 ? 7 : i > 8 ? 6 : 4) : 0);

    // --- title, double size, wipe-in on change
    const ty = 9;
    const avail = cols - 4;
    const tx = this.scrollX(this.scrollT, this.titleW, avail, 2);
    const reveal = Math.round(this.sinceChange * o.revealSpeed);
    const clipR = Math.min(cols, reveal);
    p.text(this.titleS, tx, ty, 7, 2, 0, clipR);
    if (this.titleW > avail && tx + this.titleW + 24 < cols) p.text(this.titleS, tx + this.titleW + 24, ty, 7, 2, 0, clipR);
    if (reveal < cols) p.fill(reveal, ty - 1, 1, 16, 7); // scanning edge

    // --- artist: typewriter, then scroll if long
    const ay = 24;
    const typed = Math.max(0, Math.floor((this.sinceChange - 0.5) * o.typeRate));
    if (typed > 0) {
      const n = Math.min(this.artistS.length, typed);
      const full = n >= this.artistS.length;
      const t = full ? this.artistScrollT - (0.5 + this.artistS.length / o.typeRate) : 0;
      const ax = full ? this.scrollX(t, this.artistW, avail, 2) : Math.round((cols - this.artistW) / 2);
      if (full) {
        p.text(this.artistS, ax, ay, 5);
        if (this.artistW > avail && ax + this.artistW + 24 < cols) p.text(this.artistS, ax + this.artistW + 24, ay, 5);
      } else {
        // draw the first n characters only; cursor block after them
        for (let i = 0; i < n; i++) p.text(this.artistS[i], ax + i * 6, ay, 5);
        if ((this.sinceChange * 6) % 2 < 1.3) p.fill(ax + n * 6, ay, 5, 7, 6);
      }
    }

    // --- progress
    const py = p.rows - 8;
    if (this.totalS) {
      p.text(this.elapsedS, 2, py, 5);
      const tw = measure(this.totalS);
      p.text(this.totalS, cols - 2 - tw, py, 4);
      const bx = 2 + measure('00:00') + 4;
      const bw = cols - 2 - tw - 4 - bx;
      const filled = Math.round(bw * this.progress);
      p.fill(bx, py + 2, bw, 3, 1);
      p.fill(bx, py + 2, filled, 3, 5);
      p.fill(bx + filled, py + 1, 1, 5, 7);
    }

    p.render(g, this.ox, this.oy);
  }

  dispose() {}
}

export const marqueeScene: SceneFactory = {
  id: 'marquee',
  title: 'Dot-Matrix Marquee',
  create: () => new MarqueeScene(),
};
