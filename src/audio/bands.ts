/**
 * Band helpers shared by the real-audio sources.
 */

/** Edges (in Hz) for `count` log-spaced bands between fMin and fMax. */
export function logBandEdges(count: number, fMin = 40, fMax = 16000): Float32Array {
  const edges = new Float32Array(count + 1);
  const r = Math.log(fMax / fMin);
  for (let i = 0; i <= count; i++) edges[i] = fMin * Math.exp((r * i) / count);
  return edges;
}

/** For each band, the [start, end) FFT bin range. Every band gets at least one bin. */
export function bandBinRanges(count: number, sampleRate: number, fftSize: number, fMin = 40, fMax = 16000) {
  const edges = logBandEdges(count, fMin, Math.min(fMax, sampleRate / 2));
  const hzPerBin = sampleRate / fftSize;
  const nBins = fftSize / 2;
  const ranges: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    let a = Math.floor(edges[i] / hzPerBin);
    let b = Math.floor(edges[i + 1] / hzPerBin);
    a = Math.min(Math.max(a, 1), nBins - 1);
    b = Math.min(Math.max(b, a + 1), nBins);
    ranges.push([a, b]);
  }
  return ranges;
}

/** Linear resample of a band array to another length (e.g. 32 → 16). */
export function resampleBands(src: Float32Array, dst: Float32Array) {
  if (src.length === dst.length) {
    dst.set(src);
    return dst;
  }
  const k = src.length / dst.length;
  for (let i = 0; i < dst.length; i++) {
    const a = Math.floor(i * k);
    const b = Math.max(a + 1, Math.floor((i + 1) * k));
    let m = 0;
    for (let j = a; j < b && j < src.length; j++) m = Math.max(m, src[j]);
    dst[i] = m;
  }
  return dst;
}

/**
 * Spectral-flux beat detector with an adaptive threshold, on the low bands.
 * Good enough to drive visual "punches"; not a tempo tracker.
 */
export class BeatDetector {
  private prev: Float32Array;
  private hist = new Float32Array(43); // ~0.7 s @ 60 fps
  private hi = 0;
  private lastBeat = -1;
  private intervals: number[] = [];
  bpm: number | null = null;

  constructor(private lowBands: number, private minGapSec = 0.28, private sensitivity = 1.45) {
    this.prev = new Float32Array(lowBands);
  }

  /** Returns true if a beat fires on this frame. */
  push(bands: Float32Array, t: number): boolean {
    let flux = 0;
    const n = Math.min(this.lowBands, bands.length);
    for (let i = 0; i < n; i++) {
      const d = bands[i] - this.prev[i];
      if (d > 0) flux += d;
      this.prev[i] = bands[i];
    }
    let mean = 0;
    for (let i = 0; i < this.hist.length; i++) mean += this.hist[i];
    mean /= this.hist.length;
    this.hist[this.hi] = flux;
    this.hi = (this.hi + 1) % this.hist.length;
    const fire = flux > mean * this.sensitivity && flux > 0.04 && t - this.lastBeat > this.minGapSec;
    if (fire) {
      if (this.lastBeat > 0) {
        const iv = t - this.lastBeat;
        if (iv > 0.25 && iv < 1.5) {
          this.intervals.push(iv);
          if (this.intervals.length > 16) this.intervals.shift();
          const sorted = [...this.intervals].sort((a, b) => a - b);
          this.bpm = Math.round(60 / sorted[sorted.length >> 1]);
        }
      }
      this.lastBeat = t;
    }
    return fire;
  }
}
