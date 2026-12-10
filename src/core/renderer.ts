/**
 * Owns the stage element and the main canvas.
 * Scenes draw at an internal resolution (display / pixelScale); CSS scales the
 * canvas to the display with nearest-neighbor, which the compositor does for
 * free, so chunky pixels cost nothing.
 */
export class Renderer {
  readonly stage: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  readonly overlay: HTMLCanvasElement;
  ctx!: CanvasRenderingContext2D;
  width = 0; // internal
  height = 0;
  pixelScale = 1;

  constructor(
    host: HTMLElement,
    public displayW: number,
    public displayH: number,
    private smooth = false,
  ) {
    this.stage = document.createElement('div');
    this.stage.className = 'idle-stage';
    Object.assign(this.stage.style, {
      position: 'relative',
      width: `${displayW}px`,
      height: `${displayH}px`,
      background: '#000',
      overflow: 'hidden',
      transformOrigin: '0 0',
    } satisfies Partial<CSSStyleDeclaration>);

    this.canvas = document.createElement('canvas');
    this.overlay = document.createElement('canvas');
    for (const c of [this.canvas, this.overlay]) {
      Object.assign(c.style, {
        position: 'absolute',
        left: '0',
        top: '0',
        width: `${displayW}px`,
        height: `${displayH}px`,
        imageRendering: smooth ? 'auto' : 'pixelated',
      } satisfies Partial<CSSStyleDeclaration>);
      this.stage.appendChild(c);
    }
    this.overlay.style.pointerEvents = 'none';
    this.overlay.style.imageRendering = 'auto';
    this.overlay.width = displayW;
    this.overlay.height = displayH;
    host.appendChild(this.stage);
    this.setPixelScale(1);
  }

  /** Changing the canvas size resets the context, so only do this on scene switch. */
  setPixelScale(scale: number) {
    const w = Math.round(this.displayW / scale);
    const h = Math.round(this.displayH / scale);
    if (w === this.width && h === this.height && this.ctx) return;
    this.pixelScale = scale;
    this.width = this.canvas.width = w;
    this.height = this.canvas.height = h;
    const ctx = this.canvas.getContext('2d', { alpha: false, desynchronized: true });
    if (!ctx) throw new Error('Canvas 2D unavailable');
    this.ctx = ctx;
    ctx.imageSmoothingEnabled = this.smooth;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
  }

  /** Dev harness: shrink the stage to fit a small browser window (never enlarge). */
  fitToWindow(enabled: boolean) {
    if (!enabled) {
      this.stage.style.transform = '';
      return;
    }
    const k = Math.min(1, window.innerWidth / this.displayW, window.innerHeight / this.displayH);
    const x = Math.max(0, (window.innerWidth - this.displayW * k) / 2);
    const y = Math.max(0, (window.innerHeight - this.displayH * k) / 2);
    this.stage.style.transform = `translate(${x}px, ${y}px) scale(${k})`;
  }

  dispose() {
    this.stage.remove();
  }
}
