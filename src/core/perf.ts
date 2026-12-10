import type { ThrottleMode } from '../config/schema';

const N = 240; // ~4–8 s of history

export interface PerfStats {
  fps: number;
  targetFps: number;
  /** JS work per frame (update + render submit), ms. */
  workAvg: number;
  workP95: number;
  workMax: number;
  /** Frame-to-frame interval, ms. */
  intervalAvg: number;
  intervalP95: number;
  dropped: number;
  frames: number;
  /** workP95 × throttle factor, i.e. an estimate of the Pi 4 cost. */
  projectedP95: number;
  budgetMs: number;
  overBudget: boolean;
}

/**
 * Per-frame timing. Note: Canvas 2D work is partly deferred to the GPU
 * process, so "work" is the JS/submit side; frame interval catches the rest.
 */
export class PerfMonitor {
  private work = new Float32Array(N);
  private interval = new Float32Array(N);
  private i = 0;
  private count = 0;
  private droppedFrames = 0;
  private frameTimes: number[] = [];
  targetFps = 60;
  throttle: ThrottleMode = 'off';
  throttleFactor = 5;

  reset() {
    this.i = 0;
    this.count = 0;
    this.droppedFrames = 0;
    this.frameTimes.length = 0;
  }

  record(now: number, workMs: number, intervalMs: number) {
    this.work[this.i] = workMs;
    this.interval[this.i] = intervalMs;
    this.i = (this.i + 1) % N;
    this.count++;
    if (intervalMs > (1000 / this.targetFps) * 1.5) this.droppedFrames++;
    this.frameTimes.push(now);
    while (this.frameTimes.length && now - this.frameTimes[0] > 1000) this.frameTimes.shift();
  }

  /**
   * Hard throttle: burn (factor-1)× the real work so the desktop feels like the
   * Pi. Call after the frame's real work.
   */
  applyHardThrottle(workMs: number) {
    if (this.throttle !== 'hard') return;
    const extra = Math.min(200, workMs * (this.throttleFactor - 1));
    const end = performance.now() + extra;
    while (performance.now() < end) {
      /* spin */
    }
  }

  /** Ring-buffer view, oldest → newest, for the graph. */
  history(out: Float32Array, which: 'work' | 'interval' = 'interval') {
    const src = which === 'work' ? this.work : this.interval;
    const n = Math.min(this.count, N, out.length);
    for (let k = 0; k < n; k++) out[k] = src[(this.i - n + k + N) % N];
    return n;
  }

  stats(): PerfStats {
    const n = Math.min(this.count, N);
    const w = Array.from(this.work.subarray(0, n)).sort((a, b) => a - b);
    const iv = Array.from(this.interval.subarray(0, n)).sort((a, b) => a - b);
    const avg = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
    const p = (a: number[], q: number) => (a.length ? a[Math.min(a.length - 1, Math.floor(a.length * q))] : 0);
    const budget = 1000 / this.targetFps;
    const factor = this.throttle === 'off' ? 1 : this.throttleFactor;
    const projected = p(w, 0.95) * factor;
    return {
      fps: this.frameTimes.length,
      targetFps: this.targetFps,
      workAvg: avg(w),
      workP95: p(w, 0.95),
      workMax: w.length ? w[w.length - 1] : 0,
      intervalAvg: avg(iv),
      intervalP95: p(iv, 0.95),
      dropped: this.droppedFrames,
      frames: this.count,
      projectedP95: projected,
      budgetMs: budget,
      overBudget: projected > budget * 0.8, // leave 20% headroom for GPU/compositor
    };
  }
}
