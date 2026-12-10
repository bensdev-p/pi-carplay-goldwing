import type { PerfMonitor } from '../core/perf';

export interface DebugInfo {
  scene: string;
  internal: string;
  display: string;
  audio: string;
  mode: string;
  throttle: string;
  extra?: string;
}

const GRAPH_N = 120;

/**
 * Debug HUD drawn on the separate full-res overlay canvas, refreshed ~8×/s
 * (not every frame) so it barely affects the numbers it shows.
 */
export class DebugOverlay {
  visible = false;
  private ctx: CanvasRenderingContext2D;
  private lastDraw = 0;
  private hist = new Float32Array(GRAPH_N);

  constructor(private canvas: HTMLCanvasElement, private perf: PerfMonitor) {
    this.ctx = canvas.getContext('2d')!;
  }

  setVisible(v: boolean) {
    this.visible = v;
    if (!v) this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.lastDraw = 0;
  }

  draw(now: number, info: DebugInfo) {
    if (!this.visible || now - this.lastDraw < 125) return;
    this.lastDraw = now;
    const g = this.ctx;
    const s = this.perf.stats();
    const W = this.canvas.width;
    const fontPx = Math.max(16, Math.round(this.canvas.height / 22));
    const lineH = Math.round(fontPx * 1.2);
    const lines = [
      `${info.scene}`,
      `FPS ${s.fps} / ${s.targetFps}   frame ${s.intervalAvg.toFixed(1)}ms p95 ${s.intervalP95.toFixed(1)}`,
      `work avg ${s.workAvg.toFixed(2)}  p95 ${s.workP95.toFixed(2)}  max ${s.workMax.toFixed(1)} ms   drop ${s.dropped}`,
      `internal ${info.internal}  display ${info.display}`,
      `audio ${info.audio}   ${info.mode}`,
      `throttle ${info.throttle}${info.throttle !== 'off' ? `  → est. Pi p95 ${s.projectedP95.toFixed(1)}ms / ${s.budgetMs.toFixed(1)}` : ''}`,
    ];
    if (info.extra) lines.push(info.extra);
    const boxW = Math.min(W - 16, Math.round(fontPx * 30));
    const boxH = lines.length * lineH + 16 + 60;
    g.clearRect(0, 0, W, this.canvas.height);
    g.fillStyle = 'rgba(0,0,0,0.78)';
    g.fillRect(8, 8, boxW, boxH);
    g.strokeStyle = s.overBudget && info.throttle !== 'off' ? '#ff3b3b' : '#3cff8a';
    g.lineWidth = 3;
    g.strokeRect(8, 8, boxW, boxH);
    g.font = `bold ${fontPx}px ui-monospace, Menlo, Consolas, monospace`;
    g.textBaseline = 'top';
    lines.forEach((l, i) => {
      g.fillStyle = i === 0 ? '#ffffff' : i === 5 && s.overBudget && info.throttle !== 'off' ? '#ff6b6b' : '#b8ffd8';
      g.fillText(l, 18, 16 + i * lineH);
    });
    // frame-interval graph with budget line
    const gx = 18;
    const gy = 16 + lines.length * lineH + 4;
    const gw = boxW - 20;
    const gh = 48;
    const n = this.perf.history(this.hist, 'interval');
    const budget = s.budgetMs;
    const maxMs = budget * 3;
    g.fillStyle = 'rgba(255,255,255,0.08)';
    g.fillRect(gx, gy, gw, gh);
    const by = gy + gh - (budget / maxMs) * gh;
    g.fillStyle = '#ffd23c';
    g.fillRect(gx, by, gw, 2);
    const bw = gw / GRAPH_N;
    for (let i = 0; i < n; i++) {
      const v = Math.min(maxMs, this.hist[i]);
      const h = (v / maxMs) * gh;
      g.fillStyle = this.hist[i] > budget * 1.5 ? '#ff4b4b' : '#3cff8a';
      g.fillRect(gx + i * bw, gy + gh - h, Math.max(1, bw - 1), h);
    }
  }
}
