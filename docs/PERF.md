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

The spectrum scene draws 1 background blit, then ≤64 sub-rect blits (bars +
peaks), all from glow layers baked once. No per-frame blur.

## Raspberry Pi 4

_To fill in: open `http://127.0.0.1:8080/?kiosk&bench=8` on the Pi and paste
the on-screen table here._ Then set `debug.throttleFactor` in the config to
(Pi work p95 ÷ desktop work p95) so the desktop throttle mode matches.
