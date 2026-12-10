import { describe, expect, it } from 'vitest';
import { deepMerge, DEFAULT_CONFIG } from '../src/config/schema';
import { sunTimes, isNight } from '../src/core/sun';
import { resolvePalette } from '../src/gfx/palettes';

describe('config', () => {
  it('deep-merges persisted values over defaults', () => {
    const m = deepMerge(DEFAULT_CONFIG, { display: { width: 1920 }, scenes: { order: ['x'] } });
    expect(m.display.width).toBe(1920);
    expect(m.display.height).toBe(DEFAULT_CONFIG.display.height);
    expect(m.scenes.order).toEqual(['x']);
    expect(DEFAULT_CONFIG.display.width).toBe(1280); // not mutated
  });
});

describe('sun', () => {
  // St. Louis-ish, 2026-06-21: sunrise ≈ 10:35 UTC, sunset ≈ 01:29 UTC (+1 day)
  const lat = 38.6, lon = -90.2;
  it('computes plausible sunrise/sunset', () => {
    const t = sunTimes(Date.UTC(2026, 5, 21, 18), lat, lon);
    const rise = new Date(t.sunrise), set = new Date(t.sunset);
    expect(rise.getUTCHours() * 60 + rise.getUTCMinutes()).toBeGreaterThan(10 * 60 + 20);
    expect(rise.getUTCHours() * 60 + rise.getUTCMinutes()).toBeLessThan(10 * 60 + 50);
    expect((t.sunset - t.sunrise) / 3.6e6).toBeGreaterThan(14.6);
    expect((t.sunset - t.sunrise) / 3.6e6).toBeLessThan(15.0);
    expect(set.getTime()).toBeGreaterThan(rise.getTime());
  });
  it('knows day from night', () => {
    expect(isNight(Date.UTC(2026, 0, 15, 18), lat, lon)).toBe(false); // local noon
    expect(isNight(Date.UTC(2026, 0, 15, 6), lat, lon)).toBe(true); // local midnight
  });
});

describe('palettes', () => {
  it('night mode is darker than day', () => {
    const d = resolvePalette('blue', 'day', 1);
    const n = resolvePalette('blue', 'night', 0.45);
    expect(n.rampRGB[7][2]).toBeLessThan(d.rampRGB[7][2]);
    expect(n.version).toBeGreaterThan(d.version);
  });
});
