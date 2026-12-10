/**
 * Library entry for embedding in the Electron CarPlay app:
 *
 *   import { createIdleDisplay } from 'goldwing-idle-display/embed';
 *   const idle = await createIdleDisplay(document.getElementById('idle')!, { metadata, audio });
 *   idle.start();           // show idle screen
 *   idle.stop();            // CarPlay took over: rAF fully cancelled, zero CPU
 *   idle.action('next');    // forward encoder/buttons if the host owns the keyboard
 */
import { IdleDisplay, IdleDisplayOptions } from './app';

export { IdleDisplay } from './app';
export type { IdleDisplayOptions } from './app';
export type { AudioSource, AudioFrame } from './audio/AudioSource';
export { LoopbackSource } from './audio/LoopbackSource';
export { ProceduralSource } from './audio/ProceduralSource';
export { WebAudioSource } from './audio/WebAudioSource';
export type { MetadataProvider, NowPlaying } from './meta/NowPlaying';
export { ManualProvider } from './meta/NowPlaying';
export { ConfigStore, HttpBackend, LocalStorageBackend } from './config/ConfigStore';
export type { ConfigBackend } from './config/ConfigStore';

export function createIdleDisplay(host: HTMLElement, opts: IdleDisplayOptions = {}) {
  return IdleDisplay.create(host, { keyTarget: null, ...opts });
}
