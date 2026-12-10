import defaults from '../../config/default.json';
import defaultKeymap from '../../config/keymap.json';

export type DimMode = 'auto' | 'day' | 'night';
export type ThrottleMode = 'off' | 'soft' | 'hard';
export type AudioSourceId = 'procedural' | 'webaudio' | 'loopback';
export type TransitionId = 'wipe' | 'dissolve' | 'scanline';

export interface AppConfig {
  display: {
    width: number;
    height: number;
    /** Physical size of the visible area, if known: [w, h] in mm. Informational for now. */
    physicalMm: [number, number] | null;
    /** Pixel scale used by scenes that don't declare their own. */
    defaultPixelScale: number;
    /** false = nearest-neighbor upscale (chunky pixels). */
    smoothScaling: boolean;
    /** OEL panel look, each 0..1 (0 = off): phosphor bloom, dark gaps between pixels, edge shading. */
    fx: { glow: number; pixelGrid: number; vignette: number };
  };
  theme: {
    palette: string;
    /** 0..1 overall brightness in day mode. */
    brightness: number;
    /** 0..1 brightness used in night mode. */
    nightBrightness: number;
    /** auto = follow sunrise/sunset at location; the dim button overrides until the next sun event. */
    dimMode: DimMode;
  };
  location: { timeZone: string; lat: number; lon: number };
  clock: { hour12: boolean; dateFormat: 'us' | 'iso' | 'eu' };
  /** Dot-matrix now-playing strip over scenes that ask for one. */
  nowPlaying: { strip: boolean };
  audio: { source: AudioSourceId; bands: number; seed: number };
  scenes: {
    order: string[];
    enabled: Record<string, boolean>;
    startScene: string;
    /** Per-scene free-form overrides, e.g. { "spectrum": { "style": "mirror" } }. */
    overrides: Record<string, Record<string, unknown>>;
  };
  attract: { enabled: boolean; intervalSec: number; transitions: TransitionId[]; transitionMs: number };
  debug: { overlay: boolean; throttle: ThrottleMode; throttleFactor: number };
}

export type KeyBinding = string | { press?: string; long?: string; longMs?: number };
export type KeyMap = Record<string, KeyBinding>;

export const DEFAULT_CONFIG = defaults as unknown as AppConfig;
export const DEFAULT_KEYMAP = defaultKeymap as unknown as KeyMap;

type Plain = Record<string, unknown>;
const isPlain = (v: unknown): v is Plain => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Deep merge: objects merge recursively, arrays and scalars from `over` replace. */
export function deepMerge<T>(base: T, over: unknown): T {
  if (!isPlain(base) || !isPlain(over)) return (over === undefined ? base : (over as T));
  const out: Plain = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) continue;
    out[k] = isPlain(out[k]) && isPlain(v) ? deepMerge(out[k], v) : v;
  }
  return out as T;
}
