# Gold Wing idle display

A retro head-unit idle screen (VFD / early blue-LCD glow, segmented spectrum
analyzers, dot-matrix text, demo-mode scenes) for a Raspberry Pi 4 driving a
wide bar LCD in the radio opening of a 1984 GL1200 fairing. All artwork and
animation is original: no manufacturer logos, wordmarks or liveries.

TypeScript + Vite + Canvas 2D. Runs full-screen in Chromium kiosk mode, and is
built to drop into the Electron CarPlay app later (`src/embed.ts`).

## Quick start

```bash
npm install
npm run dev          # http://localhost:5173/
npm test
npm run build && npm run serve   # production build on http://127.0.0.1:8080/?kiosk
```

### URL options (dev and kiosk)

| param | meaning |
|---|---|
| `w`, `h` | display resolution (default 1280×400 from `config/default.json`) |
| `scene=spectrum` | start scene |
| `debug=1` | show the debug overlay |
| `throttle=soft\|hard` | Pi 4 throttle (see below) |
| `palette=blue\|cyan\|green\|amber` | theme |
| `dim=auto\|day\|night` | day/night mode |
| `o.<key>=<value>` | scene option override for the start scene, e.g. `o.style=mirror` |
| `bench=8` | benchmark every scene for 8 s and show the results on screen |
| `kiosk` | hide the cursor and the dev surround |

Drop an audio file onto the page to drive the visuals with real FFT data.

## Keys (`config/keymap.json`)

| key | action | future hardware |
|---|---|---|
| → / ← | next / previous scene | rotary encoder |
| Enter / Space (short) | toggle dim (night) mode | encoder press |
| Enter / Space (hold 0.7 s) | settings overlay *(later milestone)* | encoder long-press |
| D or \` | debug overlay | |
| T | throttle off → soft → hard | |
| S | audio source: procedural ⇄ mic/line-in | |
| A | attract mode on/off *(later milestone)* | |
| F | fullscreen | |

## Performance tooling

- **Debug overlay** shows fps vs. target, frame interval, JS work time
  (avg/p95/max), dropped frames, internal resolution, audio source/BPM, theme,
  and a frame-time graph against the budget line.
- **Pi 4 throttle**:
  - *soft*: multiplies measured work by `debug.throttleFactor` (default 5)
    and turns the HUD red when the estimate would blow 80% of the scene's
    budget.
  - *hard*: really burns that extra time, so you see and feel the stutter.

  Neither mode models the Pi's GPU fill rate, so on-device numbers are the
  ones that count.
- **Bench**: `npm run bench -- --url http://localhost:5173/ --secs 8 [--throttle 6]`
  runs every scene in headless Chromium (optionally with DevTools CPU
  throttling) and prints a markdown table. Results go in `docs/PERF.md`.
  On the Pi, open `/?kiosk&bench=8`.

## Layout

```
config/        default.json (defaults), keymap.json, config.json (persisted, gitignored)
server/        serve.mjs: zero-dependency static + /api/config server for the Pi
src/app.ts     IdleDisplay: loop, renderer, scenes, audio, theme, input, HUD, bench
src/core/      loop (per-scene fps pacing), renderer (internal res → pixelated upscale), perf, rng, sun
src/audio/     AudioSource interface, ProceduralSource (default), WebAudioSource, LoopbackSource (stub)
src/meta/      NowPlaying interface, MockProvider
src/gfx/       palettes/themes, theme manager (auto day/night from the sun), glow baking
src/input/     InputManager (key → action, long-press)
src/scenes/    types.ts (Scene interface), registry.ts (add scenes here), one folder per scene
src/ui/        debug overlay
tools/bench/   headless benchmark runner
```

### Adding a scene

1. Create `src/scenes/<name>/<Name>Scene.ts` implementing `Scene` (see
   `src/scenes/types.ts`). Put tweakables in a `DEFAULTS` object at the top.
2. Add it to `SCENES` in `src/scenes/registry.ts`.
3. Add its id to `scenes.order` / `scenes.enabled` in `config/default.json`.

Pi 4 rules for scenes:
- Bake glow, gradients and backgrounds into offscreen layers in
  `init` / `onPaletteChange`.
- No `shadowBlur`, `filter` or `getImageData` in `render`.
- No allocations per frame.
