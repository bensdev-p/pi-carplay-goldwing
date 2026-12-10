import type { TransitionId } from '../config/schema';
import { makeLayer } from '../gfx/layer';
import type { Palette } from '../gfx/palettes';

type Layer = ReturnType<typeof makeLayer>;

/**
 * Scene-to-scene transitions. The outgoing scene's last frame is copied once
 * into an offscreen layer (at the incoming scene's resolution). Each frame the
 * new scene renders normally, then the old layer is drawn over it with one
 * blit, while the transition erases more of it (clearRect on only the newly
 * revealed region). A bright edge sells the head-unit look.
 *
 *  - wipe:     a vertical edge sweeps left → right
 *  - dissolve: blocks (≈ display segments) vanish in a random order
 *  - scanline: rows clear top → bottom, even rows first, then odd (interlaced)
 */
export class Transition {
  private old: Layer;
  private t = 0;
  private done = 0; // units already cleared
  private order: Uint16Array | null = null;
  private cell = 0;
  private cols = 0;
  private rowsN = 0;

  constructor(
    snapshot: CanvasImageSource,
    private readonly w: number,
    private readonly h: number,
    readonly kind: TransitionId,
    private readonly durationMs: number,
    pixelScale: number,
  ) {
    this.old = makeLayer(w, h);
    this.old.ctx.imageSmoothingEnabled = false;
    this.old.ctx.drawImage(snapshot, 0, 0, w, h);
    if (kind === 'dissolve') {
      this.cell = Math.max(2, Math.round(24 / pixelScale));
      this.cols = Math.ceil(w / this.cell);
      this.rowsN = Math.ceil(h / this.cell);
      const n = this.cols * this.rowsN;
      const order = new Uint16Array(n);
      for (let i = 0; i < n; i++) order[i] = i;
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = order[i];
        order[i] = order[j];
        order[j] = tmp;
      }
      this.order = order;
    }
  }

  get finished() {
    return this.t >= this.durationMs / 1000;
  }

  update(dt: number) {
    this.t += dt;
  }

  /** Draw over the freshly rendered new scene. */
  render(g: CanvasRenderingContext2D, pal: Palette) {
    const k = Math.min(1, this.t / (this.durationMs / 1000));
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; // ease in-out
    const o = this.old.ctx;
    const { w, h } = this;
    const hot = pal.ramp[7];
    const mid = pal.ramp[4];

    if (this.kind === 'wipe') {
      const x = Math.round(e * w);
      if (x > this.done) {
        o.clearRect(this.done, 0, x - this.done, h);
        this.done = x;
      }
      g.drawImage(this.old.canvas as CanvasImageSource, 0, 0);
      if (k < 1) {
        g.fillStyle = mid;
        g.fillRect(x - 3, 0, 3, h);
        g.fillStyle = hot;
        g.fillRect(x, 0, Math.max(1, Math.round(w / 320)), h);
      }
      return;
    }

    if (this.kind === 'scanline') {
      // one unit per row: even rows first, then odd rows (interlaced)
      const half = Math.ceil(h / 2);
      const rowOf = (u: number) => (u < half ? u * 2 : (u - half) * 2 + 1);
      const target = Math.min(h, Math.round(e * h));
      for (let u = this.done; u < target; u++) o.clearRect(0, rowOf(u), w, 1);
      this.done = Math.max(this.done, target);
      g.drawImage(this.old.canvas as CanvasImageSource, 0, 0);
      if (target < h) {
        g.fillStyle = hot;
        g.fillRect(0, rowOf(target), w, 1);
      }
      return;
    }

    // dissolve
    const order = this.order!;
    const n = order.length;
    const target = Math.round(e * n);
    const c = this.cell;
    g.drawImage(this.old.canvas as CanvasImageSource, 0, 0);
    g.fillStyle = hot;
    for (let i = this.done; i < target; i++) {
      const id = order[i];
      const cx = (id % this.cols) * c;
      const cy = Math.floor(id / this.cols) * c;
      o.clearRect(cx, cy, c, c);
      // cells cleared this frame flash once
      g.fillRect(cx + 1, cy + 1, c - 2, c - 2);
    }
    this.done = Math.max(this.done, target);
  }
}
