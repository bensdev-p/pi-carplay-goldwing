import { SpriteManifest, SpriteSheet } from '../gfx/sprites';

/**
 * Asset cache: images and sprite sheets (assets/sprites/<name>.png + .json).
 */
export class AssetStore {
  private sheets = new Map<string, Promise<SpriteSheet>>();

  private images = new Map<string, Promise<HTMLImageElement>>();
  constructor(readonly base = import.meta.env?.BASE_URL ?? '/') {}

  image(path: string): Promise<HTMLImageElement> {
    let p = this.images.get(path);
    if (!p) {
      p = new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error(`image failed: ${path}`));
        img.src = this.url(path);
      });
      this.images.set(path, p);
    }
    return p;
  }

  url(path: string) {
    return this.base.replace(/\/$/, '') + '/' + path.replace(/^\//, '');
  }

  /** Load a sprite sheet by name from assets/sprites/. Cached; shared between scenes. */
  sheet(name: string): Promise<SpriteSheet> {
    let p = this.sheets.get(name);
    if (!p) {
      p = (async () => {
        const res = await fetch(this.url(`assets/sprites/${name}.json`));
        if (!res.ok) throw new Error(`sprite manifest ${name}: ${res.status}`);
        const manifest = (await res.json()) as SpriteManifest;
        const img = await this.image(`assets/sprites/${manifest.image}`);
        return new SpriteSheet(name, manifest, img);
      })();
      this.sheets.set(name, p);
    }
    return p;
  }
}

export { makeLayer } from '../gfx/layer';
