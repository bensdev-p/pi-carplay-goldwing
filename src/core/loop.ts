/**
 * requestAnimationFrame loop with per-scene frame-rate pacing.
 * A 30 fps scene on a 60 Hz panel renders every other vsync; the 0.9 slack
 * keeps us from skipping a vsync because of rAF timestamp jitter.
 */
export class FrameLoop {
  private raf = 0;
  private last = 0;
  private running = false;
  targetFps = 60;

  constructor(private onFrame: (now: number, dtSec: number, intervalMs: number) => void) {}

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  get isRunning() {
    return this.running;
  }

  private tick = (now: number) => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.tick);
    const interval = 1000 / this.targetFps;
    const elapsed = now - this.last;
    if (elapsed < interval * 0.9) return;
    this.last = now;
    // Clamp dt so a stall (tab hidden, GC, CarPlay grabbing the CPU) doesn't teleport sprites.
    this.onFrame(now, Math.min(elapsed, 100) / 1000, elapsed);
  };
}
