import { AppConfig, DEFAULT_CONFIG, DEFAULT_KEYMAP, KeyMap, deepMerge } from './schema';

/**
 * Where the persisted config.json lives. In the browser we can't write files, so:
 *  - HttpBackend talks to /api/config (Vite dev plugin, or server/serve.mjs on the Pi)
 *  - LocalStorageBackend is the fallback when no server is reachable
 *  - an Electron IPC backend can implement the same interface later
 */
export interface ConfigBackend {
  readonly name: string;
  load(): Promise<Partial<AppConfig> | null>;
  save(cfg: AppConfig): Promise<boolean>;
}

export class HttpBackend implements ConfigBackend {
  readonly name = 'http';
  constructor(private url = '/api/config') {}
  async load() {
    const res = await fetch(this.url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`config GET ${res.status}`);
    const text = await res.text();
    return text.trim() ? (JSON.parse(text) as Partial<AppConfig>) : null;
  }
  async save(cfg: AppConfig) {
    const res = await fetch(this.url, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(cfg, null, 2),
    });
    return res.ok;
  }
}

export class LocalStorageBackend implements ConfigBackend {
  readonly name = 'localStorage';
  constructor(private key = 'goldwing-idle-config') {}
  async load() {
    const raw = localStorage.getItem(this.key);
    return raw ? (JSON.parse(raw) as Partial<AppConfig>) : null;
  }
  async save(cfg: AppConfig) {
    localStorage.setItem(this.key, JSON.stringify(cfg));
    return true;
  }
}

type Listener = (cfg: AppConfig) => void;

export class ConfigStore {
  config: AppConfig = structuredClone(DEFAULT_CONFIG);
  keymap: KeyMap = structuredClone(DEFAULT_KEYMAP);
  backend: ConfigBackend | null = null;
  private listeners = new Set<Listener>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private backends: ConfigBackend[] = [new HttpBackend(), new LocalStorageBackend()]) {}

  /** Load defaults ← persisted file ← URL overrides (?w=1920&h=480&scene=spectrum&debug=1). */
  async load(url: URL | null = null): Promise<AppConfig> {
    for (const b of this.backends) {
      try {
        const persisted = await b.load();
        this.backend = b;
        if (persisted) this.config = deepMerge(this.config, persisted);
        break;
      } catch {
        /* try next backend */
      }
    }
    try {
      const res = await fetch('/config/keymap.json', { cache: 'no-store' });
      if (res.ok) this.keymap = (await res.json()) as KeyMap;
    } catch {
      /* bundled keymap is fine */
    }
    if (url) this.applyUrlOverrides(url);
    return this.config;
  }

  private applyUrlOverrides(url: URL) {
    const p = url.searchParams;
    const num = (k: string) => (p.has(k) ? Number(p.get(k)) : undefined);
    const c = this.config;
    if (num('w')) c.display.width = num('w')!;
    if (num('h')) c.display.height = num('h')!;
    if (num('scale')) c.display.defaultPixelScale = num('scale')!;
    if (p.has('scene')) c.scenes.startScene = p.get('scene')!;
    if (p.has('debug')) c.debug.overlay = p.get('debug') !== '0';
    if (p.has('throttle')) c.debug.throttle = p.get('throttle') as AppConfig['debug']['throttle'];
    if (p.has('palette')) c.theme.palette = p.get('palette')!;
    if (p.has('fx')) {
      // ?fx=0 disables the panel effects; ?fx=glow:0.8,grid:0.3
      const v = p.get('fx')!;
      if (v === '0') c.display.fx = { glow: 0, pixelGrid: 0, vignette: 0 };
      for (const part of v.split(',')) {
        const [k, n] = part.split(':');
        if (n === undefined) continue;
        if (k === 'glow') c.display.fx.glow = +n;
        if (k === 'grid') c.display.fx.pixelGrid = +n;
        if (k === 'vignette') c.display.fx.vignette = +n;
      }
    }
    if (p.has('dim')) c.theme.dimMode = p.get('dim') as AppConfig['theme']['dimMode'];
    if (p.has('attract')) c.attract.enabled = p.get('attract') !== '0';
    if (p.has('strip')) c.nowPlaying.strip = p.get('strip') !== '0';
    if (p.has('audio')) c.audio.source = p.get('audio') as AppConfig['audio']['source'];
    // Scene option overrides: ?o.style=mirror&o.segments=12 apply to the start scene.
    for (const [k, v] of p) {
      if (!k.startsWith('o.')) continue;
      const scene = c.scenes.startScene;
      const o = (c.scenes.overrides[scene] ??= {});
      o[k.slice(2)] = v !== '' && !isNaN(Number(v)) ? Number(v) : v === 'true' ? true : v === 'false' ? false : v;
    }
  }

  onChange(fn: Listener) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Mutate the config, notify listeners, and persist (debounced). */
  update(mutator: (cfg: AppConfig) => void, persist = true) {
    mutator(this.config);
    for (const l of this.listeners) l(this.config);
    if (persist) this.scheduleSave();
  }

  private scheduleSave() {
    if (!this.backend) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.backend?.save(this.config).catch(() => void 0);
    }, 500);
  }
}
