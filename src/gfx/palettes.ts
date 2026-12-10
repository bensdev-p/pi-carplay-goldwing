/**
 * Display themes. Every theme is an 8-step "phosphor ramp" from barely-lit to
 * hot white-ish, plus an accent. Scenes draw with ramp indices, so switching
 * theme (blue / amber / green / cyan) or day/night just re-resolves colors and
 * scenes re-bake their cached layers once.
 *
 * All values are original picks tuned for contrast on true black in sunlight.
 */
export type RGB = [number, number, number];

export interface ThemeDef {
  id: string;
  name: string;
  /** 8 entries, darkest (unlit "ghost" segment) → brightest. */
  ramp: string[];
  /** Secondary color used sparingly (peak dots, highlights). */
  accent: string;
  /** Hottest highlight (clip / sparkle). */
  hot: string;
  /** The 4 display tones: black, dark, mid, bright. Default: black + ramp[3], ramp[5], ramp[7]. */
  tones?: [string, string, string, string];
}

export const THEMES: Record<string, ThemeDef> = {
  oel: {
    id: 'oel',
    name: 'Aqua OEL',
    // Only 4 real colors on this panel; the ramp maps onto them for older code paths.
    ramp: ['#000000', '#079eaf', '#079eaf', '#079eaf', '#05c7dc', '#05c7dc', '#00ffff', '#00ffff'],
    accent: '#00ffff',
    hot: '#00ffff',
    tones: ['#000000', '#079eaf', '#05c7dc', '#00ffff'],
  },
  blue: {
    id: 'blue',
    name: 'Blue Glow',
    ramp: ['#020b2e', '#06185c', '#0b2c9e', '#1650ee', '#2f78ff', '#5ea4ff', '#a2d4ff', '#e8f7ff'],
    accent: '#3fe6ff',
    hot: '#ffffff',
  },
  cyan: {
    id: 'cyan',
    name: 'Cyan VFD',
    ramp: ['#00161c', '#003844', '#00707e', '#00b0c0', '#10e6f6', '#66f8ff', '#b4fdff', '#f0ffff'],
    accent: '#7dff9e',
    hot: '#ffffff',
  },
  green: {
    id: 'green',
    name: 'Green VFD',
    ramp: ['#00170a', '#00381a', '#00703a', '#00ac5c', '#16e07e', '#5cffaa', '#a8ffd0', '#eafff4'],
    accent: '#d6ff5a',
    hot: '#ffffff',
  },
  amber: {
    id: 'amber',
    name: 'Amber',
    ramp: ['#180800', '#3a1400', '#782a00', '#be4800', '#ff7000', '#ff9a2a', '#ffc46e', '#fff0c8'],
    accent: '#ff3c28',
    hot: '#fffbe8',
  },
};

export type DisplayMode = 'day' | 'night';

export interface Palette {
  readonly id: string;
  readonly mode: DisplayMode;
  readonly brightness: number;
  readonly bg: string;
  readonly ramp: readonly string[];
  readonly rampRGB: readonly RGB[];
  readonly ghost: string;
  /** 4 tones (black, dark, mid, bright) used by the OEL tone renderer. */
  readonly tones: readonly string[];
  readonly tonesRGB: readonly RGB[];
  readonly accent: string;
  readonly hot: string;
  /** Monotonic id, bumps on every change, so scenes can cheaply detect "re-bake needed". */
  readonly version: number;
}

export function hexToRgb(hex: string): RGB {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/./g, (c) => c + c) : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgbToCss = ([r, g, b]: RGB, a = 1) =>
  a >= 1 ? `rgb(${r | 0},${g | 0},${b | 0})` : `rgba(${r | 0},${g | 0},${b | 0},${a})`;
export const scaleRgb = ([r, g, b]: RGB, k: number): RGB => [r * k, g * k, b * k];
export const mixRgb = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

let paletteVersion = 0;

/**
 * Resolve a theme for a mode/brightness. Night mode dims the whole ramp and
 * drops the unlit-segment ghost further, so the display doesn't light up the
 * cockpit at night.
 */
export function resolvePalette(themeId: string, mode: DisplayMode, brightness: number): Palette {
  const t = THEMES[themeId] ?? THEMES.oel;
  const k = Math.max(0.05, Math.min(1, brightness));
  const rampRGB = t.ramp.map((c) => scaleRgb(hexToRgb(c), k));
  const ghostK = mode === 'night' ? 0.55 : 1;
  const toneHex = t.tones ?? ['#000000', t.ramp[3], t.ramp[5], t.ramp[7]];
  const tonesRGB = toneHex.map((c) => scaleRgb(hexToRgb(c), k));
  return {
    tones: tonesRGB.map((c) => rgbToCss(c)),
    tonesRGB,
    id: t.id,
    mode,
    brightness: k,
    bg: '#000000',
    ramp: rampRGB.map((c) => rgbToCss(c)),
    rampRGB,
    ghost: rgbToCss(scaleRgb(rampRGB[0], ghostK)),
    accent: rgbToCss(scaleRgb(hexToRgb(t.accent), k)),
    hot: rgbToCss(scaleRgb(hexToRgb(t.hot), k)),
    version: ++paletteVersion,
  };
}
