import type { SceneFactory } from './types';
import { spectrumScene } from './spectrum/SpectrumScene';
import { dolphinsScene } from './dolphins/DolphinsScene';
import { clockScene } from './clock/ClockScene';
import { marqueeScene } from './marquee/MarqueeScene';
import { bootScene } from './boot/BootScene';
import { driftScene } from './drift/DriftScene';
import { baggerScene, gpScene, touringScene } from './road/roadScenes';

/**
 * Every scene, in default order. Adding a scene = import it and add one line.
 * Order/enabled state at runtime come from config.scenes.
 */
export const SCENES: SceneFactory[] = [bootScene, spectrumScene, clockScene, marqueeScene, dolphinsScene, driftScene, baggerScene, gpScene, touringScene];

export const findScene = (id: string) => SCENES.find((s) => s.id === id);
