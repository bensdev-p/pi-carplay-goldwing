# Performance log

Targets: 60 fps for simple scenes, a 30 fps floor for sprite-heavy ones.
"work" = JS time per frame (update + render submit). Canvas raster/composite
happens partly in the GPU process and shows up in "frame p95" instead.

## Desktop / CI container (headless Chromium, software GL)

Not representative of the Pi's GPU. Useful for catching regressions and
CPU-side cost.

### M1: 2026-12-10, 1280×400, 5 s per scene

| scene | target | internal | cpu throttle | fps | work avg | work p95 | frame p95 | dropped |
|---|---|---|---|---|---|---|---|---|
| spectrum | 60 | 640x200 | 1× | 60.0 | 0.23 | 0.30 | 16.8 | 0 |
| spectrum | 60 | 640x200 | 6× | 60.0 | 1.06 | 2.00 | 16.7 | 0 |

### M2 (OEL style): 2026-12-10, 1280×400, 6 s per scene, panel fx on

| scene | target | internal | cpu throttle | fps | work avg | work p95 | frame p95 | dropped |
|---|---|---|---|---|---|---|---|---|
| spectrum | 60 | 320x100 | 1× | 60.0 | 0.51 | 0.70 | 16.8 | 0 |
| dolphins | 15 | 320x100 | 1× | 15.0 | 0.56 | 0.70 | 66.7 | 0 |
| spectrum | 60 | 320x100 | 6× | 60.0 | 3.03 | 4.50 | 16.7 | 0 |
| dolphins | 15 | 320x100 | 6× | 15.2 | 3.77 | 6.10 | 66.7 | 0 |

"work" now includes the bloom downscale (`Renderer.present`). Dolphins draw
about 25 tile blits, ≤8 sprite blits and ≤260 one-pixel particle rects per
frame. All gradients, dithering and glow are baked at init or on a palette
change.

The spectrum scene draws 1 background blit, then ≤64 sub-rect blits (bars +
peaks), all from glow layers baked once. No per-frame blur.

### Restyle (4 tones + row hatching): 2026-12-10, 1280×400, 8 s per scene, panel fx on

| scene | target | internal | cpu throttle | fps | work avg | work p95 | frame p95 | dropped |
|---|---|---|---|---|---|---|---|---|
| spectrum | 60 | 320x100 | 1× | 60.0 | 0.56 | 0.80 | 16.7 | 0 |
| dolphins | 15 | 320x100 | 1× | 15.0 | 0.82 | 1.20 | 66.8 | 0 |
| spectrum | 60 | 320x100 | 6× | 60.0 | 3.32 | 6.30 | 16.7 | 0 |
| dolphins | 15 | 320x100 | 6× | 15.0 | 5.80 | 8.50 | 66.7 | 0 |

The dolphin sea is now one baked 1-px strip per row, scrolled at that row's
perspective speed, so the scene does more blits per frame (about 75 rows plus
clouds and sprites). At 6× throttle it still uses only 13% of its 66 ms
budget. The tone bakes (sky, clouds, sea, spectrum ghost grid) run once at
init or on a theme change. The spectrum scene dropped its baked glow
(`glowBlur: 0`), so it keeps exactly four colors.

## Raspberry Pi 4

_To fill in: open `http://127.0.0.1:8080/?kiosk&bench=8` on the Pi and paste
the on-screen table here._ Then set `debug.throttleFactor` in the config to
(Pi work p95 ÷ desktop work p95) so the desktop throttle mode matches.
