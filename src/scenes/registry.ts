import type { SceneFactory } from './types';
import { spectrumScene } from './spectrum/SpectrumScene';
import { dolphinsScene } from './dolphins/DolphinsScene';

/**
 * Every scene, in default order. Adding a scene = import it and add one line.
 * Order/enabled state at runtime come from config.scenes.
 */
export const SCENES: SceneFactory[] = [spectrumScene, dolphinsScene];

export const findScene = (id: string) => SCENES.find((s) => s.id === id);
