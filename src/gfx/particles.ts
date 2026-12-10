/**
 * Fixed-size particle pool (struct of arrays): no allocation after creation.
 * Each particle is a small filled rect in one of a few palette colors.
 */
export interface ParticleSpawn {
  x: number;
  y: number;
  vx?: number;
  vy?: number;
  life?: number; // seconds
  size?: number; // px
  color?: number; // index into the colors array passed to render()
  kind?: number; // free tag for the scene (e.g. 0 = droplet, 1 = bubble)
  gravity?: number; // px/s², per particle
  drag?: number; // 0..1 velocity loss per second
}

export class ParticlePool {
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly life: Float32Array;
  readonly age: Float32Array;
  readonly size: Uint8Array;
  readonly color: Uint8Array;
  readonly kind: Uint8Array;
  readonly gravity: Float32Array;
  readonly drag: Float32Array;
  readonly alive: Uint8Array;
  private cursor = 0;
  count = 0;

  constructor(readonly capacity: number) {
    this.x = new Float32Array(capacity);
    this.y = new Float32Array(capacity);
    this.vx = new Float32Array(capacity);
    this.vy = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.age = new Float32Array(capacity);
    this.size = new Uint8Array(capacity);
    this.color = new Uint8Array(capacity);
    this.kind = new Uint8Array(capacity);
    this.gravity = new Float32Array(capacity);
    this.drag = new Float32Array(capacity);
    this.alive = new Uint8Array(capacity);
  }

  /** Spawn one particle; if full, overwrites the oldest slot (round-robin). Returns its index. */
  spawn(p: ParticleSpawn): number {
    let i = -1;
    for (let k = 0; k < this.capacity; k++) {
      const j = (this.cursor + k) % this.capacity;
      if (!this.alive[j]) {
        i = j;
        break;
      }
    }
    if (i < 0) i = this.cursor;
    else this.count++;
    this.cursor = (i + 1) % this.capacity;
    this.x[i] = p.x;
    this.y[i] = p.y;
    this.vx[i] = p.vx ?? 0;
    this.vy[i] = p.vy ?? 0;
    this.life[i] = p.life ?? 1;
    this.age[i] = 0;
    this.size[i] = p.size ?? 1;
    this.color[i] = p.color ?? 0;
    this.kind[i] = p.kind ?? 0;
    this.gravity[i] = p.gravity ?? 0;
    this.drag[i] = p.drag ?? 0;
    this.alive[i] = 1;
    return i;
  }

  kill(i: number) {
    if (this.alive[i]) {
      this.alive[i] = 0;
      this.count--;
    }
  }

  /** Integrate; `scrollX` shifts everything (camera motion for world-anchored particles). */
  update(dt: number, scrollX = 0) {
    for (let i = 0; i < this.capacity; i++) {
      if (!this.alive[i]) continue;
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) {
        this.alive[i] = 0;
        this.count--;
        continue;
      }
      const d = this.drag[i] ? Math.pow(1 - this.drag[i], dt) : 1;
      this.vx[i] *= d;
      this.vy[i] = this.vy[i] * d + this.gravity[i] * dt;
      this.x[i] += this.vx[i] * dt - scrollX;
      this.y[i] += this.vy[i] * dt;
    }
  }

  render(g: CanvasRenderingContext2D, colors: readonly string[], kind = -1) {
    let last = -1;
    for (let i = 0; i < this.capacity; i++) {
      if (!this.alive[i] || (kind >= 0 && this.kind[i] !== kind)) continue;
      const c = this.color[i];
      if (c !== last) {
        g.fillStyle = colors[c];
        last = c;
      }
      const s = this.size[i];
      g.fillRect(Math.round(this.x[i]), Math.round(this.y[i]), s, s);
    }
  }
}
