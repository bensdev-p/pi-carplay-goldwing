import type { AppConfig } from '../config/schema';
import { isNight } from '../core/sun';
import { DisplayMode, Palette, resolvePalette } from './palettes';

/**
 * Decides day/night and owns the current Palette.
 * dimMode "auto" follows the sun; pressing the dim button sets a manual
 * override that lasts until the sun-based value next changes (so you're
 * never stuck in the wrong mode the next day).
 */
export class ThemeManager {
  palette: Palette;
  private override: DisplayMode | null = null;
  private overrideAgainst: DisplayMode | null = null;
  private lastCheck = -Infinity;
  private lastKey = '';

  constructor(private cfg: () => AppConfig, private now: () => number = () => Date.now()) {
    this.palette = this.resolve();
  }

  private autoMode(): DisplayMode {
    const c = this.cfg();
    if (c.theme.dimMode === 'day' || c.theme.dimMode === 'night') return c.theme.dimMode;
    return isNight(this.now(), c.location.lat, c.location.lon) ? 'night' : 'day';
  }

  get mode(): DisplayMode {
    const auto = this.autoMode();
    if (this.override && this.overrideAgainst !== auto) this.override = null; // sun event passed
    return this.override ?? auto;
  }

  get isOverridden() {
    return this.override !== null;
  }

  toggle() {
    const auto = this.autoMode();
    const next: DisplayMode = this.mode === 'day' ? 'night' : 'day';
    if (next === auto) {
      this.override = null;
    } else {
      this.override = next;
      this.overrideAgainst = auto;
    }
    return this.refresh(true);
  }

  private resolve(): Palette {
    const c = this.cfg();
    const mode = this.mode;
    const b = mode === 'night' ? c.theme.brightness * c.theme.nightBrightness : c.theme.brightness;
    this.lastKey = `${c.theme.palette}|${mode}|${b}`;
    return resolvePalette(c.theme.palette, mode, b);
  }

  /** Call every frame; cheap. Returns true when the palette changed. */
  refresh(force = false): boolean {
    const t = this.now();
    if (!force && t - this.lastCheck < 1000) return false;
    this.lastCheck = t;
    const c = this.cfg();
    const mode = this.mode;
    const b = mode === 'night' ? c.theme.brightness * c.theme.nightBrightness : c.theme.brightness;
    const key = `${c.theme.palette}|${mode}|${b}`;
    if (!force && key === this.lastKey) return false;
    this.palette = this.resolve();
    return true;
  }
}
