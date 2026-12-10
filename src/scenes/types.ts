import type { AudioFrame } from '../audio/AudioSource';
import type { AssetStore } from '../core/assets';
import type { Rng } from '../core/rng';
import type { Palette } from '../gfx/palettes';
import type { NowPlaying } from '../meta/NowPlaying';
import type { AppConfig } from '../config/schema';

export interface SceneContext {
  /** Internal (pre-upscale) resolution. */
  readonly width: number;
  readonly height: number;
  readonly pixelScale: number;
  readonly audio: Readonly<AudioFrame>;
  readonly nowPlaying: Readonly<NowPlaying> | null;
  readonly palette: Palette;
  /** Wall clock (for clocks / time of day) and monotonic seconds since app start. */
  readonly clock: { now: Date; t: number };
  readonly assets: AssetStore;
  readonly rng: Rng;
  readonly config: Readonly<AppConfig>;
  /** Short description of the active audio source (e.g. "procedural"). */
  readonly audioLabel: string;
  /** This scene's entry from config.scenes.overrides, merged over its own defaults by the scene. */
  readonly overrides: Readonly<Record<string, unknown>>;
}

/**
 * A self-contained animation. Lifecycle: preload → init → (update, render)* → dispose.
 * Rules for the Pi 4:
 *  - bake anything expensive (glow, gradients, backgrounds) in init/onPaletteChange
 *  - no shadowBlur / filter / getImageData in render
 *  - no allocations in update/render (reuse arrays, pool particles)
 */
export interface Scene {
  readonly id: string;
  readonly title: string;
  /** Frames per second this scene renders at (e.g. 60 smooth, 30, or 16 for stepped OEL-style animation). */
  readonly targetFps: number;
  /** Internal resolution = display / pixelScale. */
  readonly pixelScale: number;
  readonly nowPlayingStrip?: 'top' | 'bottom' | 'none';
  /** Plays once (e.g. the boot sequence): skipped by next/prev and attract mode. */
  readonly oneShot?: boolean;
  /** Set true when a one-shot scene is done; the app then moves to the first playlist scene. */
  readonly finished?: boolean;
  preload?(ctx: SceneContext): Promise<void>;
  init(ctx: SceneContext): void;
  update(dt: number, ctx: SceneContext): void;
  render(g: CanvasRenderingContext2D, ctx: SceneContext): void;
  /** Theme or day/night changed: re-bake cached layers. Defaults to calling init again. */
  onPaletteChange?(ctx: SceneContext): void;
  dispose(): void;
}

export interface SceneFactory {
  readonly id: string;
  readonly title: string;
  /** Plays once (boot sequence): not part of next/prev or attract rotation. */
  readonly oneShot?: boolean;
  create(): Scene;
}
