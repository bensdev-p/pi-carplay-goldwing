import { AudioFrame, AudioSource } from './audio/AudioSource';
import { LoopbackSource } from './audio/LoopbackSource';
import { ProceduralSource } from './audio/ProceduralSource';
import { WebAudioInput, WebAudioSource } from './audio/WebAudioSource';
import { ConfigStore } from './config/ConfigStore';
import type { AppConfig } from './config/schema';
import { AssetStore } from './core/assets';
import { FrameLoop } from './core/loop';
import { PerfMonitor } from './core/perf';
import { Renderer } from './core/renderer';
import { Rng } from './core/rng';
import type { Palette } from './gfx/palettes';
import { ThemeManager } from './gfx/theme';
import { Action, InputManager } from './input/InputManager';
import { MockProvider } from './meta/MockProvider';
import type { MetadataProvider, NowPlaying } from './meta/NowPlaying';
import { SCENES, findScene } from './scenes/registry';
import type { Scene, SceneContext } from './scenes/types';
import { DebugOverlay } from './ui/debugOverlay';
import { NowPlayingStrip } from './ui/NowPlayingStrip';
import { SettingsMenu } from './ui/SettingsMenu';
import { Transition } from './ui/Transition';
import { makeLayer } from './gfx/layer';
import type { TransitionId } from './config/schema';

export interface IdleDisplayOptions {
  /** Pre-loaded config store (Electron passes its own backend). */
  configStore?: ConfigStore;
  metadata?: MetadataProvider;
  audio?: AudioSource;
  /** Dev harness: shrink the fixed-size stage into small windows. */
  fitToWindow?: boolean;
  /** URL to read ?overrides from (dev / bench). */
  url?: URL | null;
  /** Listen to keyboard on this target (default window). Pass null to drive via action() only. */
  keyTarget?: EventTarget | null;
}

export interface BenchResult {
  id: string;
  title: string;
  targetFps: number;
  internal: string;
  fps: number;
  workAvg: number;
  workP95: number;
  workMax: number;
  intervalAvg: number;
  intervalP95: number;
  dropped: number;
  frames: number;
}

class MutableContext implements SceneContext {
  width = 0;
  height = 0;
  pixelScale = 1;
  audio!: AudioFrame;
  nowPlaying: NowPlaying | null = null;
  palette!: Palette;
  clock = { now: new Date(), t: 0 };
  overrides: Record<string, unknown> = {};
  audioLabel = '';
  constructor(
    public assets: AssetStore,
    public rng: Rng,
    public config: AppConfig,
  ) {}
}

/**
 * The whole idle display: renderer, loop, scenes, audio, theme, input, HUD.
 * Used by the standalone page (main.ts) and the Electron embed (embed.ts).
 */
export class IdleDisplay {
  readonly perf = new PerfMonitor();
  readonly renderer: Renderer;
  readonly theme: ThemeManager;
  private loop: FrameLoop;
  private debug: DebugOverlay;
  private input: InputManager | null = null;
  private ctx: MutableContext;
  private scene: Scene | null = null;
  private sceneId = '';
  private switchToken = 0;
  private audio: AudioSource;
  private t0 = performance.now();
  private lastAction = '';
  private leavingOneShot = false;
  private benching = false;
  private strip = new NowPlayingStrip();
  private transition: Transition | null = null;
  private attractT = 0;
  private transitionIdx = 0;
  readonly menu: SettingsMenu;
  private unsubMeta: (() => void) | null = null;
  private onResize = () => this.renderer.fitToWindow(this.fit);

  private constructor(
    private host: HTMLElement,
    readonly store: ConfigStore,
    readonly metadata: MetadataProvider,
    audio: AudioSource | undefined,
    private fit: boolean,
    keyTarget: EventTarget | null,
  ) {
    const cfg = store.config;
    this.renderer = new Renderer(host, cfg.display.width, cfg.display.height, cfg.display.smoothScaling);
    this.renderer.applyFx(cfg.display.fx);
    this.theme = new ThemeManager(() => this.store.config);
    this.perf.throttle = cfg.debug.throttle;
    this.perf.throttleFactor = cfg.debug.throttleFactor;
    this.debug = new DebugOverlay(this.renderer.overlay, this.perf);
    this.debug.setVisible(cfg.debug.overlay);
    this.audio = audio ?? this.makeAudio(cfg.audio.source);
    this.ctx = new MutableContext(new AssetStore(), new Rng(cfg.audio.seed), cfg);
    this.ctx.palette = this.theme.palette;
    this.ctx.nowPlaying = metadata.current();
    this.unsubMeta = metadata.subscribe((np) => (this.ctx.nowPlaying = np));
    this.loop = new FrameLoop(this.frame);
    this.menu = new SettingsMenu({
      config: this.store.config,
      update: (mut) => this.store.update(mut),
      scenes: () => this.playlist().map((id) => ({ id, title: findScene(id)!.title })),
      currentScene: () => this.sceneId,
      paletteChanged: () => {
        this.theme.refresh(true);
        this.applyPalette();
      },
      goTo: (id) => void this.setScene(id, 'wipe', 500),
      fxChanged: () => this.renderer.applyFx(this.store.config.display.fx),
    });
    if (keyTarget) {
      this.input = new InputManager(store.keymap, (a) => this.action(a));
      this.input.attach(keyTarget);
    }
    if (fit) {
      window.addEventListener('resize', this.onResize);
      this.renderer.fitToWindow(true);
    }
  }

  static async create(host: HTMLElement, opts: IdleDisplayOptions = {}) {
    const store = opts.configStore ?? new ConfigStore();
    if (!opts.configStore) await store.load(opts.url ?? null);
    let metadata = opts.metadata;
    if (!metadata) {
      const mock = new MockProvider();
      mock.start();
      metadata = mock;
    }
    const d = new IdleDisplay(host, store, metadata, opts.audio, opts.fitToWindow ?? false, opts.keyTarget === undefined ? window : opts.keyTarget);
    await d.audio.start().catch((e) => console.warn('audio start failed', e));
    await d.setScene(store.config.scenes.startScene);
    return d;
  }

  // ---------------------------------------------------------------- lifecycle
  start() {
    this.loop.start();
  }

  /** Fully stop rendering (e.g. while CarPlay is on screen): zero CPU. */
  stop() {
    this.loop.stop();
  }

  get running() {
    return this.loop.isRunning;
  }

  dispose() {
    this.stop();
    this.input?.detach();
    this.unsubMeta?.();
    this.scene?.dispose();
    this.audio.stop();
    window.removeEventListener('resize', this.onResize);
    this.renderer.dispose();
  }

  // ------------------------------------------------------------------- scenes
  get currentSceneId() {
    return this.sceneId;
  }

  /** Enabled scenes in configured order. */
  playlist(): string[] {
    const c = this.store.config.scenes;
    const rotating = (id: string) => {
      const f = findScene(id);
      return !!f && !f.oneShot && c.enabled[id] !== false;
    };
    // Scenes added since the config was saved (an older config.json or browser
    // storage) aren't in its order yet: append them so they still play.
    // Turning a scene off is done with scenes.enabled, not by leaving it out.
    const known = new Set(c.order);
    const order = [...c.order, ...SCENES.map((s) => s.id).filter((id) => !known.has(id))];
    const list = order.filter(rotating);
    return list.length ? list : SCENES.filter((s) => !s.oneShot).map((s) => s.id);
  }

  async setScene(id: string, transition?: TransitionId, transitionMs = this.store.config.attract.transitionMs) {
    const factory = findScene(id) ?? findScene(this.playlist()[0]) ?? SCENES[0];
    const token = ++this.switchToken;
    const next = factory.create();
    const ctx = this.ctx;
    const scale = next.pixelScale || this.store.config.display.defaultPixelScale;
    // Preload while the old scene keeps running.
    ctx.overrides = this.store.config.scenes.overrides[factory.id] ?? {};
    if (next.preload) await next.preload(ctx);
    if (token !== this.switchToken) return; // superseded
    // Copy the outgoing frame before the canvas is resized (which clears it).
    let snap: ReturnType<typeof makeLayer> | null = null;
    if (transition && this.scene) {
      const src = this.renderer.canvas;
      snap = makeLayer(src.width, src.height);
      snap.ctx.drawImage(src, 0, 0);
    }
    this.scene?.dispose();
    this.renderer.setPixelScale(scale);
    ctx.width = this.renderer.width;
    ctx.height = this.renderer.height;
    ctx.pixelScale = scale;
    ctx.palette = this.theme.palette;
    ctx.audio = this.audio.sample(this.now());
    ctx.clock.now = new Date();
    ctx.audioLabel = this.audio.label;
    next.init(ctx);
    this.scene = next;
    this.sceneId = factory.id;
    this.transition = snap
      ? new Transition(snap.canvas as CanvasImageSource, ctx.width, ctx.height, transition!, transitionMs, scale)
      : null;
    this.attractT = 0;
    this.applyFps();
    this.perf.reset();
  }

  /** Menu closed: re-init the scene so changed settings (12/24 h, etc.) apply. */
  private afterMenu() {
    if (this.scene) this.scene.init(this.ctx);
    this.applyFps();
  }

  /** Loop rate: the scene's own, raised to 30 while a transition or the menu animates. */
  private applyFps() {
    const base = this.scene?.targetFps ?? 30;
    const fps = this.transition || this.menu.open ? Math.max(30, base) : base;
    this.loop.targetFps = fps;
    this.perf.targetFps = fps;
  }

  /** Next attract transition (cycles the configured list). */
  private nextTransition(): TransitionId {
    const list = this.store.config.attract.transitions;
    if (!list.length) return 'wipe';
    return list[this.transitionIdx++ % list.length];
  }

  step(dir: 1 | -1, transition?: TransitionId, ms?: number) {
    const list = this.playlist();
    const i = list.indexOf(this.sceneId);
    return this.setScene(list[(i + dir + list.length) % list.length], transition, ms);
  }

  // -------------------------------------------------------------------- audio
  private makeAudio(id: AppConfig['audio']['source'], input?: WebAudioInput): AudioSource {
    const bands = this.store.config.audio.bands;
    switch (id) {
      case 'webaudio':
        return new WebAudioSource(input ?? { kind: 'mic' }, bands);
      case 'loopback':
        return new LoopbackSource(null, bands);
      default:
        return new ProceduralSource(bands, this.store.config.audio.seed);
    }
  }

  async setAudioSource(src: AudioSource) {
    this.audio.stop();
    this.audio = src;
    try {
      await src.start();
    } catch (e) {
      console.warn('audio source failed, falling back to procedural', e);
      this.audio = this.makeAudio('procedural');
      await this.audio.start();
    }
    this.ctx.audioLabel = this.audio.label;
  }

  get audioLabel() {
    return this.audio.label;
  }

  /** Dev helper: analyze an audio file (drag & drop on the page). */
  playFile(file: File) {
    return this.setAudioSource(new WebAudioSource({ kind: 'file', file }, this.store.config.audio.bands));
  }

  // ------------------------------------------------------------------- input
  action(a: Action) {
    this.lastAction = a;
    this.attractT = 0;
    if (this.menu.open) {
      this.menu.action(a);
      if (!this.menu.open) this.afterMenu();
      return;
    }
    switch (a) {
      case 'next':
        void this.step(1, 'wipe', 450);
        break;
      case 'prev':
        void this.step(-1, 'wipe', 450);
        break;
      case 'toggleDim':
        this.theme.toggle();
        this.applyPalette();
        break;
      case 'debug':
        this.debug.setVisible(!this.debug.visible);
        this.store.update((c) => (c.debug.overlay = this.debug.visible), false);
        break;
      case 'throttle': {
        const order = ['off', 'soft', 'hard'] as const;
        const next = order[(order.indexOf(this.perf.throttle) + 1) % order.length];
        this.perf.throttle = next;
        this.perf.reset();
        this.store.update((c) => (c.debug.throttle = next), false);
        break;
      }
      case 'audioSource': {
        const next = this.audio.id === 'procedural' ? 'webaudio' : 'procedural';
        void this.setAudioSource(this.makeAudio(next));
        break;
      }
      case 'fullscreen':
        if (document.fullscreenElement) void document.exitFullscreen();
        else void this.host.requestFullscreen?.();
        break;
      case 'settings':
        this.menu.show();
        this.applyFps();
        break;
      case 'attractToggle':
        this.store.update((c) => (c.attract.enabled = !c.attract.enabled));
        break;
      case 'back':
        break;
    }
  }

  /** Re-resolve colors after a theme change from outside (settings, preview bar). */
  refreshPalette() {
    this.applyPalette();
  }

  private applyPalette() {
    this.ctx.palette = this.theme.palette;
    if (!this.scene) return;
    if (this.scene.onPaletteChange) this.scene.onPaletteChange(this.ctx);
    else this.scene.init(this.ctx);
  }

  // -------------------------------------------------------------------- frame
  private now() {
    return (performance.now() - this.t0) / 1000;
  }

  private frame = (nowMs: number, dt: number, intervalMs: number) => {
    const scene = this.scene;
    if (!scene) return;
    const t0 = performance.now();
    const ctx = this.ctx;
    ctx.clock.t = (nowMs - this.t0) / 1000;
    ctx.clock.now = new Date();
    if (this.theme.refresh()) this.applyPalette();
    ctx.audio = this.audio.sample(ctx.clock.t);
    if (this.menu.open) {
      this.menu.update(dt);
      if (this.menu.open) this.menu.render(this.renderer.ctx, ctx.width, ctx.height, ctx.pixelScale, ctx.palette);
      else this.afterMenu();
      this.renderer.present();
      this.perf.record(nowMs, performance.now() - t0, intervalMs);
      return;
    }
    scene.update(dt, ctx);
    scene.render(this.renderer.ctx, ctx);
    const where = scene.nowPlayingStrip;
    if (this.store.config.nowPlaying.strip && (where === 'top' || where === 'bottom')) {
      this.strip.update(dt, ctx.nowPlaying);
      this.strip.render(this.renderer.ctx, where, ctx.width, ctx.height, ctx.pixelScale, ctx.palette);
    }
    if (this.transition) {
      this.transition.update(dt);
      this.transition.render(this.renderer.ctx, ctx.palette);
      if (this.transition.finished) {
        this.transition = null;
        this.applyFps();
      }
    }
    this.renderer.present();
    if (scene.finished && !this.leavingOneShot) {
      this.leavingOneShot = true;
      void this.setScene(this.playlist()[0], 'dissolve', 1100).finally(() => (this.leavingOneShot = false));
    }
    // Attract mode: advance through the playlist on a timer.
    const at = this.store.config.attract;
    if (at.enabled && !scene.oneShot && !this.transition && !this.benching) {
      this.attractT += dt;
      if (this.attractT >= at.intervalSec) {
        this.attractT = 0;
        void this.step(1, this.nextTransition());
      }
    }
    const work = performance.now() - t0;
    this.perf.applyHardThrottle(work);
    this.perf.record(nowMs, work, intervalMs);
    if (this.debug.visible) {
      this.debug.draw(nowMs, {
        scene: `${scene.title} [${this.sceneId}]  ${this.playlist().indexOf(this.sceneId) + 1}/${this.playlist().length}`,
        internal: `${ctx.width}×${ctx.height} (×${ctx.pixelScale})`,
        display: `${this.renderer.displayW}×${this.renderer.displayH}`,
        audio: `${this.audio.label}${ctx.audio.bpm ? ` ${ctx.audio.bpm}bpm` : ''}${ctx.audio.sinceBeat < 0.1 ? ' ●' : ''}`,
        mode: `${this.theme.palette.id}/${this.theme.mode}${this.theme.isOverridden ? ' (manual)' : ''}`,
        throttle: this.perf.throttle === 'off' ? 'off' : `${this.perf.throttle} ×${this.perf.throttleFactor}`,
        extra: this.lastAction ? `last input: ${this.lastAction}` : undefined,
      });
    }
  };

  // -------------------------------------------------------------------- bench
  /**
   * Run every registered scene for `secs` after a warm-up and collect stats.
   * Exposed in the page as window.__bench (see tools/bench/run.mjs).
   */
  async bench(secs = 8, warmup = 1.5, ids: string[] = SCENES.filter((s) => !s.oneShot).map((s) => s.id)): Promise<BenchResult[]> {
    const out: BenchResult[] = [];
    const wait = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
    if (!this.running) this.start();
    this.benching = true;
    for (const id of ids) {
      await this.setScene(id);
      await wait(warmup);
      this.perf.reset();
      await wait(secs);
      const s = this.perf.stats();
      out.push({
        id,
        title: this.scene!.title,
        targetFps: this.scene!.targetFps,
        internal: `${this.ctx.width}x${this.ctx.height}`,
        fps: Math.round((s.frames / secs) * 10) / 10,
        workAvg: s.workAvg,
        workP95: s.workP95,
        workMax: s.workMax,
        intervalAvg: s.intervalAvg,
        intervalP95: s.intervalP95,
        dropped: s.dropped,
        frames: s.frames,
      });
    }
    this.benching = false;
    return out;
  }
}
