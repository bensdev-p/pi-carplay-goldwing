import { describe, expect, it } from 'vitest';
import { ProceduralSource } from '../src/audio/ProceduralSource';
import { BeatDetector, bandBinRanges, resampleBands } from '../src/audio/bands';

describe('ProceduralSource', () => {
  it('produces normalized bands and regular beats', () => {
    const s = new ProceduralSource(32, 42);
    let beats = 0;
    for (let i = 0; i < 60 * 60; i++) {
      const f = s.sample(i / 60);
      for (const v of f.bands) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
      if (f.beat) beats++;
    }
    expect(beats).toBeGreaterThan(20);
    expect(beats).toBeLessThan(300);
  });

  it('is deterministic for a seed', () => {
    const a = new ProceduralSource(16, 7);
    const b = new ProceduralSource(16, 7);
    for (let i = 0; i < 500; i++) {
      expect(Array.from(a.sample(i / 60).bands)).toEqual(Array.from(b.sample(i / 60).bands));
    }
  });

  it('supports changing band count', () => {
    const s = new ProceduralSource(32, 1);
    s.setBandCount(16);
    expect(s.sample(0.5).bands.length).toBe(16);
  });
});

describe('band helpers', () => {
  it('resamples by max-pooling', () => {
    const src = new Float32Array([0.1, 0.9, 0.2, 0.3]);
    expect(Array.from(resampleBands(src, new Float32Array(2)))).toEqual([expect.closeTo(0.9), expect.closeTo(0.3)]);
  });

  it('gives every band at least one FFT bin, increasing', () => {
    const r = bandBinRanges(32, 48000, 2048);
    expect(r).toHaveLength(32);
    for (const [a, b] of r) expect(b).toBeGreaterThan(a);
    for (let i = 1; i < r.length; i++) expect(r[i][0]).toBeGreaterThanOrEqual(r[i - 1][0]);
  });

  it('beat detector fires on kicks', () => {
    const d = new BeatDetector(4);
    const bands = new Float32Array(32);
    let fired = 0;
    for (let i = 0; i < 600; i++) {
      const t = i / 60;
      const kick = i % 30 < 3 ? 0.9 : 0.1; // 120 bpm
      bands.fill(kick, 0, 4);
      if (d.push(bands, t)) fired++;
    }
    expect(fired).toBeGreaterThan(15);
    expect(d.bpm).toBe(120);
  });
});
