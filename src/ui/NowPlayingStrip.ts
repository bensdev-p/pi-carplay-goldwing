import { measure, prepareText } from '../gfx/dotfont';
import { DotPanel } from '../gfx/dotpanel';
import type { Palette } from '../gfx/palettes';
import type { NowPlaying } from '../meta/NowPlaying';

/**
 * Optional dot-matrix "now playing" strip drawn by the app over scenes that
 * ask for one (Scene.nowPlayingStrip = 'top' | 'bottom'). About 36 display
 * pixels tall at any scene pixel scale; scrolls "♪ title — artist" in a loop.
 * Enable / disable with config.nowPlaying.strip.
 */
export class NowPlayingStrip {
  private panel: DotPanel | null = null;
  private w = 0;
  private h = 0;
  private paletteVersion = -1;
  private key = '';
  private text = '';
  private textW = 0;
  private x = 0;
  private shown = 0; // slide-in 0..1
  private hold = 0; // s before scrolling starts

  /** Display pixels the strip covers (for scenes that want to avoid it). */
  static readonly DISPLAY_HEIGHT = 36;

  private ensure(width: number, height: number, scale: number, pal: Palette) {
    if (!this.panel || width !== this.w || height !== this.h) {
      const pitch = Math.max(1, Math.round(4 / scale));
      const dot = pitch >= 3 ? pitch - 1 : pitch;
      this.panel = new DotPanel(Math.ceil(width / pitch), 9, pitch, dot);
      this.w = width;
      this.h = height;
      this.paletteVersion = -1;
    }
    if (pal.version !== this.paletteVersion) {
      this.panel.setPalette(pal);
      this.paletteVersion = pal.version;
    }
    return this.panel;
  }

  update(dt: number, np: Readonly<NowPlaying> | null) {
    const key = np && np.playing ? `${np.title}\u0000${np.artist}` : '';
    if (key !== this.key) {
      this.key = key;
      if (np && key) {
        this.text = prepareText(`♪ ${np.title}  —  ${np.artist}`);
        this.textW = measure(this.text);
        this.x = 4;
        this.hold = 2.5;
      }
    }
    this.shown = Math.max(0, Math.min(1, this.shown + (key ? dt : -dt) * 3));
    if (this.hold > 0) this.hold -= dt;
    else this.x -= dt * 22;
    const loop = this.textW + 40;
    if (this.panel && this.x < -this.textW) this.x += loop;
  }

  render(g: CanvasRenderingContext2D, where: 'top' | 'bottom', width: number, height: number, scale: number, pal: Palette) {
    if (this.shown <= 0) return;
    const p = this.ensure(width, height, scale, pal);
    p.clear();
    const loop = this.textW + 40;
    for (let x = this.x; x < p.cols; x += loop) p.text(this.text, x, 1, 6);
    const ph = p.height;
    const off = Math.round((1 - this.shown) * (ph + 1));
    const y = where === 'top' ? -off : height - ph + off;
    g.fillStyle = '#000';
    g.fillRect(0, where === 'top' ? y + ph : y - 1, width, 1); // hairline separator
    p.render(g, 0, y);
  }
}
