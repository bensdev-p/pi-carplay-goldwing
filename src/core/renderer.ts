export interface PanelFx {
  /** 0..1 phosphor bloom (screen-blended, blurred copy). */
  glow: number;
  /** 0..1 darkness of the gaps between pixels (OEL dot grid). */
  pixelGrid: number;
  /** 0..1 inner edge shading. */
  vignette: number;
}

/**
 * Owns the stage element and the canvases.
 *
 *  main canvas   scenes draw here at internal res; CSS scales it up with
 *                nearest-neighbor (free on the compositor) → chunky pixels.
 *  glow canvas   a 1/4-res copy of each frame, scaled up *smoothly* by CSS and
 *                screen-blended on top: a cheap phosphor bloom (two tiny
 *                drawImage calls per frame, no blur filters).
 *  fx layer      static CSS: dark pixel-grid gaps + vignette. Zero per-frame cost.
 *  overlay       debug HUD at full display resolution.
 */
export class Renderer {
  readonly stage: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  readonly overlay: HTMLCanvasElement;
  private glow: HTMLCanvasElement;
  private glowCtx: CanvasRenderingContext2D;
  private half: HTMLCanvasElement;
  private halfCtx: CanvasRenderingContext2D;
  private fxLayer: HTMLDivElement;
  ctx!: CanvasRenderingContext2D;
  width = 0; // internal
  height = 0;
  pixelScale = 1;
  fx: PanelFx = { glow: 0, pixelGrid: 0, vignette: 0 };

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
      isolation: 'isolate',
    } satisfies Partial<CSSStyleDeclaration>);

    const layer = <T extends HTMLElement>(el: T, rendering: string) => {
      Object.assign(el.style, {
        position: 'absolute',
        left: '0',
        top: '0',
        width: `${displayW}px`,
        height: `${displayH}px`,
        imageRendering: rendering,
        pointerEvents: 'none',
      } satisfies Partial<CSSStyleDeclaration>);
      this.stage.appendChild(el);
      return el;
    };
    this.canvas = layer(document.createElement('canvas'), smooth ? 'auto' : 'pixelated');
    this.glow = layer(document.createElement('canvas'), 'auto');
    this.glow.style.mixBlendMode = 'screen';
    this.glowCtx = this.glow.getContext('2d', { alpha: false })!;
    this.half = document.createElement('canvas');
    this.halfCtx = this.half.getContext('2d', { alpha: false })!;
    this.fxLayer = layer(document.createElement('div'), 'auto');
    this.overlay = layer(document.createElement('canvas'), 'auto');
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
    this.half.width = Math.max(1, Math.round(w / 2));
    this.half.height = Math.max(1, Math.round(h / 2));
    this.glow.width = Math.max(1, Math.round(w / 4));
    this.glow.height = Math.max(1, Math.round(h / 4));
    for (const c of [this.halfCtx, this.glowCtx]) {
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = 'low';
    }
    this.applyFx(this.fx);
  }

  /** Update the panel look. Only the bloom has a per-frame cost. */
  applyFx(fx: PanelFx) {
    this.fx = { ...fx };
    this.glow.style.display = fx.glow > 0 ? '' : 'none';
    this.glow.style.opacity = String(Math.min(1, fx.glow));
    const pitchX = this.displayW / this.width;
    const pitchY = this.displayH / this.height;
    const s = this.fxLayer.style;
    const bg: string[] = [];
    if (fx.pixelGrid > 0 && pitchX >= 3) {
      const gap = Math.max(1, Math.round(Math.min(pitchX, pitchY) * 0.22));
      const a = Math.min(1, fx.pixelGrid);
      bg.push(
        `linear-gradient(to bottom, rgba(0,0,0,${a}) ${gap}px, transparent ${gap}px)`,
        `linear-gradient(to right, rgba(0,0,0,${a * 0.8}) ${gap}px, transparent ${gap}px)`,
      );
      s.backgroundSize = `${pitchX}px ${pitchY}px, ${pitchX}px ${pitchY}px`;
    }
    s.backgroundImage = bg.join(', ');
    s.boxShadow = fx.vignette > 0 ? `inset 0 0 ${Math.round(this.displayH * 0.06)}px rgba(0,0,0,${Math.min(1, fx.vignette)})` : '';
  }

  /** Call after the scene rendered. Two tiny smoothed downscales feed the bloom layer. */
  present() {
    if (this.fx.glow <= 0) return;
    this.halfCtx.drawImage(this.canvas, 0, 0, this.half.width, this.half.height);
    this.glowCtx.drawImage(this.half, 0, 0, this.glow.width, this.glow.height);
  }

  /** Dev harness: shrink the stage to fit a small browser window (never enlarge). */
  fitToWindow(enabled: boolean) {
    if (!enabled) {
      this.stage.style.transform = '';
      return;
    }
    const host = this.stage.parentElement;
    const aw = host?.clientWidth || window.innerWidth;
    const ah = host?.clientHeight || window.innerHeight;
    const k = Math.min(1, aw / this.displayW, ah / this.displayH);
    const x = Math.max(0, (aw - this.displayW * k) / 2);
    const y = Math.max(0, (ah - this.displayH * k) / 2);
    this.stage.style.transform = `translate(${x}px, ${y}px) scale(${k})`;
  }

  dispose() {
    this.stage.remove();
  }
}
