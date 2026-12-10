# Gold Wing idle display

A retro head-unit idle screen (VFD / early blue-LCD glow, segmented spectrum
analyzers, dot-matrix text, demo-mode scenes) for a Raspberry Pi 4 driving a
wide bar LCD in the radio opening of a 1984 GL1200 fairing. All artwork and
animation is original: no manufacturer logos, wordmarks or liveries.

**Look:** modeled on the early-2000s *organic EL* head-unit displays:
chunky pixels (640×200 internal on a 1280×400 panel for the illustrated
scenes; the spectrum keeps the coarser 320×100 grid of the classic OEL
bars), one aqua hue on black, heavy ordered dithering instead of
flat fills, a visible dot grid, phosphor bloom, and stepped ~15 fps
frame-by-frame motion for the illustrated scenes. The style is the reference;
no original clips, artwork or brand marks are used or traced.

TypeScript + Vite + Canvas 2D. Runs full-screen in Chromium kiosk mode, and is
built to drop into the Electron CarPlay app later (`src/embed.ts`).
**Deploying to the Pi:** see [docs/DEPLOY_PI.md](docs/DEPLOY_PI.md).

## Scenes

| id | scene | fps | notes |
|---|---|---|---|
| `boot` | Boot sequence | 30 | plays once at power-on: lamp test, typed self-check (real panel size, audio source, time zone), READY |
| `spectrum` | Spectrum analyzer | 60 | segmented bars, ghost segments, peak hold; `o.style=mirror` |
| `clock` | VFD clock | 30 | seven-segment digits, AM/PM, date, seconds bar, dimmer + next sunrise/sunset annunciators |
| `marquee` | Dot-matrix marquee | 30 | now-playing title (wipe-in, scroll), artist (typewriter), progress, beat light, level meter |
| `dolphins` | Dolphins | 15 | stepped frame-by-frame OEL-style ocean scene |
| `drift` | Night drift | 30 | two cars drifting in tandem on a mountain-pass loop, high 3/4 view; smoke, skid marks, beams, rubbered-in racing line, score |
| `baggers` | Bagger race | 30 | pseudo-3D circuit at dusk, chase cam, 8 riders, drifting clouds, cheering fans and marshal flags, floorboard sparks, brake lights, position readout |
| `gp` | Grand Prix night | 30 | floodlit night circuit under a moon: light pools and lamp flares, GP bikes with knee-out lean and knee-slider sparks, tail-light glows, tyre smoke on the brakes, 10 riders |
| `touring` | Touring ride | 30 | the hero scene: a mid-80s full-dress tourer (Aspencade-inspired, rider only) on a mountain highway with two riding buddies; slatted sunset, clouds, birds and a treeline by day; in night mode a moonlit ride with the headlight on (`o.sky=night` to preview) |

Attract mode moves through the playlist (`scenes.order`) every
`attract.intervalSec` seconds with a wipe, segment dissolve or scanline
transition. Scenes that ask for it get the dot-matrix **now-playing strip**
along the top (`nowPlaying.strip`).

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
| `scene=spectrum` | start scene (default `boot`) |
| `debug=1` | show the debug overlay |
| `throttle=soft\|hard` | Pi 4 throttle (see below) |
| `palette=oel\|blue\|cyan\|green\|amber` | theme (default `oel`, aqua) |
| `fx=0` or `fx=glow:0.8,grid:0.3,vignette:0.5` | panel effects (bloom / pixel grid / edge shading) |
| `dim=auto\|day\|night` | day/night mode |
| `attract=0` | stay on one scene |
| `strip=0` | hide the now-playing strip |
| `o.<key>=<value>` | scene option override for the start scene, e.g. `o.style=mirror` |
| `bench=8` | benchmark every scene for 8 s and show the results on screen |
| `kiosk` | hide the cursor and the dev surround |

Drop an audio file onto the page to drive the visuals with real FFT data.

## Keys (`config/keymap.json`)

| key | action | future hardware |
|---|---|---|
| → / ← | next / previous scene | rotary encoder |
| Enter / Space (short) | toggle dim (night) mode | encoder press |
| Enter / Space (hold 0.7 s) | settings menu (rotate = move, press = change, long-press / Esc = close) | encoder long-press |
| D or \` | debug overlay | |
| T | throttle off → soft → hard | |
| S | audio source: procedural ⇄ mic/line-in | |
| A | attract mode on/off | |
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

## Panel effects (`display.fx` in the config)

- **glow:** each frame is downscaled twice into a tiny canvas, which CSS scales
  up smoothly and screen-blends over the image. It costs two small
  `drawImage` calls per frame and uses no blur filters.
- **pixelGrid:** dark gaps between pixels, the OEL dot look. Static CSS, no
  per-frame cost.
- **vignette:** inner edge shading. Static CSS.

All three are 0..1. Lower `pixelGrid` if sunlight readability suffers.

## Sprites

Sprites are PNG sheets in `assets/sprites/`, one animation per row, each with
a JSON manifest:

```json
{ "image": "dolphin.png", "frameWidth": 76, "frameHeight": 64, "anchor": [38, 32], "palette": "master",
  "animations": { "swim": { "row": 0, "frames": 8, "fps": 10, "loop": true },
                  "leap": { "row": 1, "frames": 11, "fps": 0, "loop": false, "angles": [-60, -48, "…"] } } }
```

- `npm run sprites` regenerates them from the scripts in `tools/sprites/`
  (dolphin, gull, splash, car + beam, roadside, bikes, props3d). 4× previews
  go to `tools/sprites/preview/`. Cars are height fields ray-cast at 32
  headings; bikes are 2D primitives rasterized at each lean angle, so every
  frame is drawn cleanly instead of rotating pixels. Sheets are drawn for the
  640×200 internal resolution (bikes 100×100, props 96×128).
- Sprites drawn smaller than 1:1 (the road scenes' distant props and riders)
  use mip levels built once per palette: each frame pre-shrunk by halves with
  a smooth filter, then filtered the rest of the way, so distant scenery
  stays clean instead of sparkling.
- Sheets marked `"palette": "master"` use the colors in
  `assets/sprites/master-palette.gpl` (load it in Aseprite). At runtime those
  exact colors are remapped to the active theme and day/night brightness, and
  to darker "underwater" variants. Any other color is kept as drawn.
- `angles` lets a scene pick a frame by direction or pitch instead of by
  time.
- Redraw a sheet in Aseprite, keep the frame grid and the manifest, and no
  code changes are needed.

Shared helpers: `src/gfx/parallax.ts` (tiling layers at fractions of the
camera speed), `src/gfx/particles.ts` (allocation-free pool),
`src/gfx/pixels.ts` (dithered gradients, seamless noise for tiles),
`src/gfx/dotfont.ts` + `dotpanel.ts` (original 5×7 font; a dot-matrix panel
that costs three blits per frame), `src/gfx/segments.ts` (seven-segment
digits), `src/gfx/road3d.ts` (pseudo-3D segment road with curves, hills and
scaled props).

## Layout

```
config/        default.json (defaults), keymap.json, config.json (persisted, gitignored)
server/        serve.mjs: zero-dependency static + /api/config server for the Pi
src/app.ts     IdleDisplay: loop, renderer, scenes, audio, theme, input, HUD, bench
src/core/      loop (per-scene fps pacing), renderer (internal res → pixelated upscale), perf, rng, sun
src/audio/     AudioSource interface, ProceduralSource (default), WebAudioSource, LoopbackSource (stub)
src/meta/      NowPlaying interface, MockProvider
src/gfx/       themes, day/night manager, glow baking, sprites, parallax, particles, dither helpers
src/input/     InputManager (key → action, long-press)
src/scenes/    types.ts (Scene interface), registry.ts (add scenes here), one folder per scene
src/ui/        debug overlay, settings menu, transitions, now-playing strip
tools/sprites/ sprite generator scripts (npm run sprites)
tools/bench/   headless benchmark runner
docs/          PERF.md (measurements), DEPLOY_PI.md (kiosk setup), screenshots/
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
