import { makeLayer } from '../core/assets';

export type Layer = ReturnType<typeof makeLayer>;

/**
 * Bake a glowing shape ONCE into a padded offscreen layer.
 * shadowBlur is expensive (especially on the Pi 4), so it only ever runs here,
 * never per frame. The crisp core is drawn a second time on top of its own halo.
 *
 * `draw` paints at (0,0) in the un-padded coordinate space.
 */
export function bakeGlow(
  w: number,
  h: number,
  pad: number,
  draw: (ctx: CanvasRenderingContext2D, pass: 'glow' | 'core') => void,
  glowColor: string,
  blur: number,
  glowAlpha = 0.9,
): Layer {
  const layer = makeLayer(w + pad * 2, h + pad * 2);
  const { ctx } = layer;
  ctx.save();
  ctx.translate(pad, pad);
  if (blur > 0) {
    ctx.save();
    ctx.globalAlpha = glowAlpha;
    ctx.shadowColor = glowColor;
    ctx.shadowBlur = blur;
    draw(ctx, 'glow');
    ctx.restore();
  }
  draw(ctx, 'core');
  ctx.restore();
  return layer;
}

/** Vertically flip a layer (for mirrored layouts). */
export function flipV(src: Layer): Layer {
  const w = src.canvas.width;
  const h = src.canvas.height;
  const out = makeLayer(w, h);
  out.ctx.translate(0, h);
  out.ctx.scale(1, -1);
  out.ctx.drawImage(src.canvas as CanvasImageSource, 0, 0);
  return out;
}
