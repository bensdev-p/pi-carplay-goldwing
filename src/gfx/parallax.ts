/**
 * Parallax helper: horizontally tiling layers that scroll at a fraction of the
 * camera speed. Layers are pre-rendered images (bake them once); drawing a
 * layer is 1–3 drawImage calls. Positions are rounded so pixels stay crisp.
 */
export interface TileLayer {
  /** Seamless, horizontally tileable image. */
  image: CanvasImageSource & { width: number; height: number };
  /** Screen y of the image's top edge. */
  y: number;
  /** Scroll factor relative to the camera: 0 = fixed (sky), 1 = moves with the foreground. */
  factor: number;
  /** Extra constant offset (px) so layers don't line up. */
  offsetX?: number;
  /** Optional vertical bob: amplitude (px) and frequency (Hz). */
  bobAmp?: number;
  bobHz?: number;
  /** Optional constant self-motion (px/s) on top of the camera, e.g. drifting clouds. */
  drift?: number;
  alpha?: number;
}

export class Parallax {
  cameraX = 0;
  time = 0;
  readonly layers: TileLayer[] = [];

  constructor(public viewW: number) {}

  add(layer: TileLayer) {
    this.layers.push(layer);
    return layer;
  }

  clear() {
    this.layers.length = 0;
  }

  update(dt: number, cameraSpeed: number) {
    this.cameraX += cameraSpeed * dt;
    this.time += dt;
  }

  /** Left edge (screen x) of the first visible tile of a layer. */
  offsetOf(l: TileLayer) {
    const w = l.image.width;
    const scroll = this.cameraX * l.factor + (l.offsetX ?? 0) + (l.drift ?? 0) * this.time;
    return -(((Math.round(scroll) % w) + w) % w);
  }

  /** Convert a world x on a given layer factor to screen x. */
  toScreen(worldX: number, factor = 1) {
    return worldX - this.cameraX * factor;
  }

  draw(g: CanvasRenderingContext2D, l: TileLayer) {
    const y = Math.round(l.y + (l.bobAmp ? Math.sin(this.time * Math.PI * 2 * (l.bobHz ?? 0.2)) * l.bobAmp : 0));
    const w = l.image.width;
    if (l.alpha !== undefined) g.globalAlpha = l.alpha;
    for (let x = this.offsetOf(l); x < this.viewW; x += w) g.drawImage(l.image, x, y);
    if (l.alpha !== undefined) g.globalAlpha = 1;
  }

  /** Draw layers [from, to) in order. */
  drawRange(g: CanvasRenderingContext2D, from = 0, to = this.layers.length) {
    for (let i = from; i < to; i++) this.draw(g, this.layers[i]);
  }
}
