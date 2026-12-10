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

### All scenes: 2026-12-10, 1280×400, 6 s per scene, panel fx on (production build)

| scene | target | internal | 1×: fps / work p95 (ms) | 6× throttle: fps / work p95 / max (ms) | dropped (6×) |
|---|---|---|---|---|---|
| spectrum | 60 | 320x100 | 60.0 / 0.80 | 60.0 / 5.0 / 8.2 | 0 |
| clock | 30 | 640x200 | 30.0 / 1.10 | 30.0 / 7.7 / 11.1 | 0 |
| marquee | 30 | 640x200 | 30.0 / 1.20 | 30.0 / 7.2 / 16.3 | 0 |
| dolphins | 15 | 320x100 | 15.0 / 1.10 | 15.0 / 8.6 / 13.6 | 0 |
| drift | 30 | 320x100 | 30.0 / 1.10 | 30.0 / 8.6 / 18.9 | 0 |
| baggers | 30 | 320x100 | 30.0 / 1.60 | 30.0 / 14.8 / 19.9 | 0 |
| gp | 30 | 320x100 | 30.0 / 1.90 | 29.2 / 17.2 / 26.8 | 1 |
| touring | 30 | 320x100 | 30.0 / 1.60 | 30.0 / 13.4 / 15.6 | 0 |

### Quality pass (2× sprites, 640×200 road/drift/dolphins): 2026-12-10, 1280×400, 6 s per scene, panel fx on

| scene | target | internal | 1×: fps / work p95 (ms) | 6× throttle: fps / work p95 / max (ms) | dropped (6×) |
|---|---|---|---|---|---|
| spectrum | 60 | 320x100 | 59.8 / 0.50 | 60.0 / 4.30 / 10.5 | 0 |
| clock | 30 | 640x200 | 30.0 / 0.70 | 30.0 / 6.70 / 8.0 | 0 |
| marquee | 30 | 640x200 | 30.0 / 0.70 | 30.0 / 6.50 / 7.9 | 0 |
| dolphins | 15 | 640x200 | 15.0 / 1.10 | 15.0 / 12.70 / 16.8 | 0 |
| drift | 30 | 640x200 | 30.0 / 1.40 | 29.8 / 12.60 / 59.1 | 1 |
| baggers | 30 | 640x200 | 30.0 / 3.20 | 30.0 / 22.50 / 33.2 | 0 |
| gp | 30 | 640x200 | 30.0 / 3.40 | 30.2 / 25.10 / 29.5 | 0 |
| touring | 30 | 640x200 | 30.0 / 2.60 | 29.8 / 20.30 / 28.3 | 1 |

The road scenes doubled their pixel count and gained clouds, glows, sparks and
animated crowds; at 6× they now use about 60–75 % of the 33 ms budget at p95
(this container renders with software GL, so blits cost CPU here that the
Pi's GPU takes over). If a Pi 4 drops frames, lower `drawDistance` in
`RoadScene.init` or set `o.fps=24` for that scene.

Budgets are 16.7 ms (60 fps), 33.3 ms (30) and 66.7 ms (15). Worst case
at 6× is the GP scene at about half its budget at p95. What each scene does
per frame:

- **clock / marquee / boot:** a `DotPanel` is a byte buffer of dot levels →
  one `putImageData` of cols×rows pixels → one scaled blit → one mask blit.
  Clock digits are glow-baked layers, one blit each.
- **drift:** the track, kerbs, grass and lamp pools are baked once into a
  world layer (≈2860×1530 at 640×200). A frame is one sub-rect blit of it, one blit of
  the skid layer, two beam sprites, ≈20 depth-sorted sprites and ≤320 smoke
  rects. Skid marks fade with one `destination-out` fill every 2.5 s.
- **road scenes:** the segment road fills one grass rect per segment and
  about 5 rects per visible row (≈115 rows) from pre-mixed fog/light colour
  tables, then ≈60–120 mip-filtered prop blits (far props thinned out), the
  riders, and all additive lights in one blend-mode switch. Sky, clouds, hill
  layers, light sprites and the headlight cone are baked.

## Raspberry Pi 4

_To fill in: open `http://127.0.0.1:8080/?kiosk&bench=8` on the Pi and paste
the on-screen table here._ Then set `debug.throttleFactor` in the config to
(Pi work p95 ÷ desktop work p95) so the desktop throttle mode matches.
