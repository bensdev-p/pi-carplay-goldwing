/**
 * Asset cache. M1 only needs images; sprite sheets + manifests arrive in M2.
 */
export class AssetStore {
  private images = new Map<string, Promise<HTMLImageElement>>();
  constructor(readonly base = import.meta.env?.BASE_URL ?? '/') {}

  image(path: string): Promise<HTMLImageElement> {
    let p = this.images.get(path);
    if (!p) {
      p = new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error(`image failed: ${path}`));
        img.src = this.base.replace(/\/$/, '') + '/' + path.replace(/^\//, '');
      });
      this.images.set(path, p);
    }
    return p;
  }
}

/** Offscreen canvas helper: OffscreenCanvas where available, else a detached <canvas>. */
export function makeLayer(w: number, h: number): { canvas: HTMLCanvasElement | OffscreenCanvas; ctx: CanvasRenderingContext2D } {
  const W = Math.max(1, Math.ceil(w));
  const H = Math.max(1, Math.ceil(h));
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(W, H);
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
    ctx.imageSmoothingEnabled = false;
    return { canvas, ctx };
  }
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  return { canvas, ctx };
}
