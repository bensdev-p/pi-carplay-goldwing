import type { KeyBinding, KeyMap } from '../config/schema';

export type Action =
  | 'next'
  | 'prev'
  | 'toggleDim'
  | 'settings'
  | 'back'
  | 'debug'
  | 'throttle'
  | 'attractToggle'
  | 'audioSource'
  | 'fullscreen';

const DEFAULT_LONG_MS = 700;

/**
 * Keyboard → actions. Everything goes through here so a GPIO encoder/button
 * daemon only has to emit key events (see config/keymap.json).
 * Keys with a long-press binding fire `press` on release (if short) and
 * `long` as soon as the hold time passes. OS auto-repeat is ignored, except
 * for plain rotary actions (next/prev) where repeat is useful.
 */
export class InputManager {
  private held = new Map<string, { timer: ReturnType<typeof setTimeout> | null; longFired: boolean }>();
  private target: EventTarget | null = null;

  constructor(private keymap: KeyMap, private onAction: (a: Action) => void) {}

  attach(target: EventTarget = window) {
    this.target = target;
    target.addEventListener('keydown', this.down as EventListener);
    target.addEventListener('keyup', this.up as EventListener);
    window.addEventListener('blur', this.cancelAll);
  }

  detach() {
    this.target?.removeEventListener('keydown', this.down as EventListener);
    this.target?.removeEventListener('keyup', this.up as EventListener);
    window.removeEventListener('blur', this.cancelAll);
    this.cancelAll();
  }

  setKeymap(km: KeyMap) {
    this.keymap = km;
  }

  private binding(code: string): KeyBinding | undefined {
    return this.keymap[code];
  }

  private down = (e: KeyboardEvent) => {
    const b = this.binding(e.code);
    if (!b || e.code.startsWith('_')) return;
    e.preventDefault();
    if (typeof b === 'string') {
      if (e.repeat && b !== 'next' && b !== 'prev') return;
      this.onAction(b as Action);
      return;
    }
    if (e.repeat || this.held.has(e.code)) return;
    if (!b.long) {
      if (b.press) this.onAction(b.press as Action);
      return;
    }
    const state = { timer: null as ReturnType<typeof setTimeout> | null, longFired: false };
    state.timer = setTimeout(() => {
      state.longFired = true;
      this.onAction(b.long as Action);
    }, b.longMs ?? DEFAULT_LONG_MS);
    this.held.set(e.code, state);
  };

  private up = (e: KeyboardEvent) => {
    const st = this.held.get(e.code);
    if (!st) return;
    this.held.delete(e.code);
    if (st.timer) clearTimeout(st.timer);
    const b = this.binding(e.code);
    if (!st.longFired && b && typeof b !== 'string' && b.press) this.onAction(b.press as Action);
  };

  private cancelAll = () => {
    for (const st of this.held.values()) if (st.timer) clearTimeout(st.timer);
    this.held.clear();
  };
}
