import type { AppConfig } from '../config/schema';
import { measure, prepareText } from '../gfx/dotfont';
import { DotPanel } from '../gfx/dotpanel';
import { THEMES } from '../gfx/palettes';
import type { Palette } from '../gfx/palettes';

/** What the menu needs from the app (kept narrow so it's easy to test / reuse). */
export interface SettingsHost {
  readonly config: AppConfig;
  /** Mutate + persist config. */
  update(mut: (c: AppConfig) => void): void;
  /** Scene ids and titles in the rotation. */
  scenes(): { id: string; title: string }[];
  currentScene(): string;
  /** Called after theme / brightness / dim changes. */
  paletteChanged(): void;
  /** Switch scene after the menu closes. */
  goTo(id: string): void;
  fxChanged(): void;
}

interface Item {
  label: string;
  value(): string;
  /** Encoder press: step the value. */
  press(): void;
}

const INTERVALS = [20, 30, 45, 60, 90, 120, 300];
const BRIGHTNESS = [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
const FX_OFF = { glow: 0, pixelGrid: 0, vignette: 0 };

/**
 * Head-unit style settings menu on a dot-matrix panel. Encoder: rotate =
 * move, press = change value, long-press (or Esc) = close. Every change is
 * applied and persisted immediately; a scene picked here starts on close.
 */
export class SettingsMenu {
  open = false;
  private items: Item[] = [];
  private sel = 0;
  private top = 0;
  private panel: DotPanel | null = null;
  private pw = 0;
  private ph = 0;
  private pver = -1;
  private blink = 0;
  private pendingScene: string | null = null;
  private idle = 0;
  private savedFx: AppConfig['display']['fx'] | null = null;
  private cache: string[] = []; // prepared rows, rebuilt on change only
  private dirty = true;

  constructor(private host: SettingsHost) {
    const h = host;
    const themeIds = Object.keys(THEMES);
    const cycle = <T,>(list: readonly T[], cur: T) => list[(list.indexOf(cur) + 1) % list.length];
    this.items = [
      {
        label: 'SCENE',
        value: () => {
          const id = this.pendingScene ?? h.currentScene();
          return (h.scenes().find((s) => s.id === id)?.title ?? id).toUpperCase();
        },
        press: () => {
          const ids = h.scenes().map((s) => s.id);
          this.pendingScene = cycle(ids, this.pendingScene ?? h.currentScene());
        },
      },
      {
        label: 'ATTRACT',
        value: () => (h.config.attract.enabled ? 'ON' : 'OFF'),
        press: () => h.update((c) => (c.attract.enabled = !c.attract.enabled)),
      },
      {
        label: 'INTERVAL',
        value: () => `${h.config.attract.intervalSec}S`,
        press: () =>
          h.update((c) => {
            const i = INTERVALS.findIndex((v) => v >= c.attract.intervalSec);
            c.attract.intervalSec = INTERVALS[(i + 1) % INTERVALS.length];
          }),
      },
      {
        label: 'DIMMER',
        value: () => h.config.theme.dimMode.toUpperCase(),
        press: () => {
          h.update((c) => (c.theme.dimMode = cycle(['auto', 'day', 'night'] as const, c.theme.dimMode)));
          h.paletteChanged();
        },
      },
      {
        label: 'COLOR',
        value: () => (THEMES[h.config.theme.palette]?.name ?? h.config.theme.palette).toUpperCase(),
        press: () => {
          h.update((c) => (c.theme.palette = cycle(themeIds, c.theme.palette)));
          h.paletteChanged();
        },
      },
      {
        label: 'BRIGHT',
        value: () => `${Math.round(h.config.theme.brightness * 100)}%`,
        press: () => {
          h.update((c) => {
            const i = BRIGHTNESS.findIndex((v) => v >= c.theme.brightness - 0.001);
            c.theme.brightness = BRIGHTNESS[(i + 1) % BRIGHTNESS.length];
          });
          h.paletteChanged();
        },
      },
      {
        label: 'CLOCK',
        value: () => (h.config.clock.hour12 ? '12H' : '24H'),
        press: () => h.update((c) => (c.clock.hour12 = !c.clock.hour12)),
      },
      {
        label: 'TITLE BAR',
        value: () => (h.config.nowPlaying.strip ? 'ON' : 'OFF'),
        press: () => h.update((c) => (c.nowPlaying.strip = !c.nowPlaying.strip)),
      },
      {
        label: 'PANEL FX',
        value: () => {
          const f = h.config.display.fx;
          return f.glow || f.pixelGrid || f.vignette ? 'ON' : 'OFF';
        },
        press: () => {
          h.update((c) => {
            const f = c.display.fx;
            const on = f.glow || f.pixelGrid || f.vignette;
            if (on) {
              this.savedFx = { ...f };
              c.display.fx = { ...FX_OFF };
            } else c.display.fx = this.savedFx ?? { glow: 0.55, pixelGrid: 0.5, vignette: 0.6 };
          });
          h.fxChanged();
        },
      },
      { label: 'EXIT', value: () => '', press: () => this.close() },
    ];
  }

  show() {
    this.open = true;
    this.sel = 0;
    this.top = 0;
    this.idle = 0;
    this.pendingScene = null;
    this.dirty = true;
  }

  /** Returns a scene to switch to, if one was picked. */
  close() {
    this.open = false;
    const s = this.pendingScene;
    this.pendingScene = null;
    if (s && s !== this.host.currentScene()) this.host.goTo(s);
  }

  /** Encoder / keyboard. Returns true if the menu consumed the action. */
  action(a: string): boolean {
    if (!this.open) return false;
    this.idle = 0;
    this.blink = 0;
    this.dirty = true;
    if (a === 'next') this.sel = Math.min(this.items.length - 1, this.sel + 1);
    else if (a === 'prev') this.sel = Math.max(0, this.sel - 1);
    else if (a === 'toggleDim') this.items[this.sel].press();
    else if (a === 'settings' || a === 'back') this.close();
    return true;
  }

  update(dt: number) {
    this.blink += dt;
    this.idle += dt;
    if (this.idle > 30) this.close(); // auto-exit, like a head unit
  }

  render(g: CanvasRenderingContext2D, width: number, height: number, scale: number, pal: Palette) {
    if (!this.panel || this.pw !== width || this.ph !== height) {
      const pitch = Math.max(1, Math.round(6 / scale));
      const dot = pitch >= 3 ? pitch - 1 : pitch;
      this.panel = new DotPanel(Math.floor(width / pitch), Math.floor(height / pitch), pitch, dot);
      this.pw = width;
      this.ph = height;
      this.pver = -1;
      this.dirty = true;
    }
    const p = this.panel;
    if (this.pver !== pal.version) {
      p.setPalette(pal);
      this.pver = pal.version;
    }
    const lineH = 9;
    const visible = Math.max(1, Math.floor((p.rows - 10) / lineH));
    if (this.sel < this.top) this.top = this.sel;
    if (this.sel >= this.top + visible) this.top = this.sel - visible + 1;
    if (this.dirty) {
      this.cache = this.items.map((it) => prepareText(it.label));
      this.cache.push(...this.items.map((it) => prepareText(it.value())));
      this.dirty = false;
    }
    const n = this.items.length;
    p.clear();
    g.fillStyle = '#000';
    g.fillRect(0, 0, width, height);
    p.text('SETTINGS', 2, 1, 6);
    const pos = prepareText(`${this.sel + 1}/${n}`);
    p.text(pos, p.cols - 2 - measure(pos), 1, 3);
    p.fill(0, 9, p.cols, 1, 2);
    for (let r = 0; r < visible && this.top + r < n; r++) {
      const i = this.top + r;
      const y = 11 + r * lineH;
      const on = i === this.sel;
      if (on) {
        p.fill(0, y - 1, p.cols, 9, 2);
        if (this.blink % 1 < 0.6) p.text('▶', 2, y, 7);
      }
      p.text(this.cache[i], 10, y, on ? 7 : 4);
      const v = this.cache[n + i];
      p.text(v, p.cols - 2 - measure(v), y, on ? 7 : 5);
    }
    // scroll hint
    if (this.top > 0) p.text('^', p.cols / 2 - 2, 1, 3);
    p.render(g, 0, 0);
  }
}
