# Raspberry Pi 4 deployment

The goal: the Pi boots straight into the idle display, full screen, with no
cursor, no screen blanking and no desktop showing. It also restarts on its own
if anything crashes.

Target: Raspberry Pi 4, **Raspberry Pi OS Bookworm 64-bit (with desktop)**.
Bookworm runs Wayland by default: *labwc* on current images, *wayfire* on
images from before late 2024. Both are covered below. A section near the end
covers the X11 session if you switched to it.

The app has two parts:

| Part | What it does | How it runs |
|---|---|---|
| `server/serve.mjs` | Serves the built app on `127.0.0.1:8080` and saves settings to `config/config.json` | systemd service |
| Chromium in kiosk mode | Shows `http://127.0.0.1:8080/?kiosk` full screen | Compositor autostart |

---

## 1. Install

```bash
sudo apt update && sudo apt full-upgrade -y
sudo apt install -y git nodejs npm chromium-browser   # newer images name the package "chromium"
node --version   # 18+ is fine (Bookworm ships 18.x)
```

Get the code and build it. Building needs the dev dependencies, so run
`npm ci` without `--omit=dev`.

```bash
cd ~
git clone <your fork url> idle-display
cd idle-display
npm ci
npm run build          # outputs dist/
```

You can also build on your desktop and copy over just `dist/`, `config/`,
`server/` and `assets/`. The server has no npm dependencies.

Test it by hand:

```bash
node server/serve.mjs --port 8080
# in another terminal:
chromium-browser --kiosk "http://127.0.0.1:8080/?kiosk"
```

## 2. Server as a systemd service

`/etc/systemd/system/idle-display.service` (replace `pi` with your user name):

```ini
[Unit]
Description=Idle display web server
After=network.target

[Service]
Type=simple
User=pi
WorkingDirectory=/home/pi/idle-display
ExecStart=/usr/bin/node /home/pi/idle-display/server/serve.mjs --port 8080
Restart=always
RestartSec=2
Nice=-5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now idle-display
systemctl status idle-display
```

The server only listens on 127.0.0.1, so nothing outside the Pi can reach it.

## 3. Boot to desktop, auto-login

`sudo raspi-config` →

- **System Options → Boot / Auto Login → Desktop Autologin**
- **Display Options → Screen Blanking → No** (turns off DPMS / blanking in the
  Wayland session)

## 4. Chromium kiosk autostart

Create a launcher script, `~/idle-display/kiosk.sh`:

```bash
#!/bin/sh
# Wait for the server, then start Chromium full screen. Restart it if it exits.
until curl -sf http://127.0.0.1:8080/ >/dev/null; do sleep 0.5; done
while true; do
  chromium-browser \
    --kiosk --noerrdialogs --disable-infobars --no-first-run \
    --disable-session-crashed-bubble --disable-features=Translate,TouchpadOverscrollHistoryNavigation \
    --overscroll-history-navigation=0 --check-for-update-interval=31536000 \
    --ozone-platform=wayland --enable-gpu-rasterization --ignore-gpu-blocklist \
    --autoplay-policy=no-user-gesture-required \
    --password-store=basic \
    "http://127.0.0.1:8080/?kiosk"
  sleep 2
done
```

```bash
chmod +x ~/idle-display/kiosk.sh
```

**labwc** (current Bookworm): add one line to `~/.config/labwc/autostart`
(create the file if it's missing):

```bash
/home/pi/idle-display/kiosk.sh &
```

**wayfire** (older Bookworm): in `~/.config/wayfire.ini`:

```ini
[autostart]
idle = /home/pi/idle-display/kiosk.sh
```

**Hidden cursor.** The page hides the cursor itself (`?kiosk` sets
`cursor: none`). With no mouse attached, the compositor shows none either.

**No desktop flashes.** Optionally set a black wallpaper and auto-hide the
panel. With `--kiosk`, Chromium covers everything anyway.

## 5. GPU and display settings

Bookworm uses the full KMS driver by default. In `/boot/firmware/config.txt`
keep:

```ini
dtoverlay=vc4-kms-v3d
max_framebuffers=2
# Don't set gpu_mem with KMS; the driver uses CMA.
```

**Odd panel resolutions (bar LCDs).** Most HDMI bar panels report their mode
over EDID and just work. If yours doesn't, force the mode on the kernel
command line: append to the single line in `/boot/firmware/cmdline.txt`:

```
video=HDMI-A-1:1280x400@60
```

If the panel is natively *portrait* (many bar LCDs are 400×1280 rotated),
rotate it in the compositor:

- labwc: add `wlr-randr --output HDMI-A-1 --transform 90` before the Chromium
  line in `autostart`. Or set the rotation in *Screen Configuration*, which
  writes a kanshi profile.
- X11: `xrandr --output HDMI-1 --rotate left`.

DSI and SPI panels need the vendor's `dtoverlay`. Follow their instructions,
then check the size with `wlr-randr`.

Then set the app's resolution to match the panel. Put this in
`config/config.json` (or edit `config/default.json` before building):

```json
{ "display": { "width": 1280, "height": 400 } }
```

**Check GPU acceleration.** Open `chrome://gpu` once (temporarily run
Chromium without `--kiosk`). *Canvas* and *Compositing* should say *Hardware
accelerated*.

## 6. Measure on the Pi

1. Open `http://127.0.0.1:8080/?kiosk&bench=8`. Every scene runs for 8 s and
   a results table appears on screen. Copy the numbers into `docs/PERF.md`.
2. Press **`** (backquote) or **D** at any time for the live fps / frame-time
   overlay.
3. On your desktop, set `debug.throttleFactor` to (Pi work p95 ÷ desktop work
   p95). Throttle mode **T** then approximates the Pi.

Scenes that run short of time can be tuned in `config/config.json` →
`scenes.overrides.<id>`:

- lower `fps` (e.g. `{"touring": {"fps": 24}}`)
- fewer `rivals`
- fewer `trees` (drift)
- `pixelScale` 5 (fewer pixels per frame)

Lowering the panel effects also helps a little: `display.fx.glow` 0 removes
two small blits per frame.

## 7. Controls (rotary encoder / keyboard)

The key map is in `config/keymap.json`. A USB rotary encoder or macro pad
that sends key presses works without any code.

| Input | Default key | Action |
|---|---|---|
| Rotate right / left | → / ← | next / previous scene (in Settings: move) |
| Press | Enter / Space | day / night override (in Settings: change value) |
| Long press (0.7 s) | hold Enter | Settings |
| Back | Esc | close Settings |

For a GPIO encoder, use the kernel's `rotary-encoder` and `gpio-keys`
overlays to turn it into key events. Example for `/boot/firmware/config.txt`
(adjust the pins):

```ini
dtoverlay=rotary-encoder,pin_a=17,pin_b=27,relative_axis=1,steps-per-period=2
dtoverlay=gpio-key,gpio=22,keycode=28,label="ENTER"
```

The encoder overlay emits relative-axis events, not key presses, so the
browser won't see them directly. Map them to arrow keys with a remapper such
as `evsieve`. The button overlay already sends Enter. The easiest option is a
cheap USB encoder knob that sends arrow keys and Enter out of the box.

## 8. CarPlay later (Electron)

`src/embed.ts` exports `createIdleDisplay(hostElement, options)`. In the
Electron app:

- mount it in a full-window `<div>` and call `start()`;
- call `stop()` when CarPlay takes the screen (no CPU used while hidden) and
  `start()` when it returns;
- push metadata with a `ManualProvider` (`set({ title, artist, source:
  'carplay', playing: true, durationSec, positionSec })`);
- pass `keyTarget: null` and forward encoder actions with `display.action('next')`
  etc., so CarPlay gets the knob while it's on screen;
- persist settings with a `ConfigStore` backend that uses Electron IPC instead
  of HTTP.

Audio-reactive scenes use the procedural source until the PipeWire loopback
lands. `src/audio/LoopbackSource.ts` describes the plan: tap the Bluetooth
sink monitor and push band levels over a local WebSocket.

## 9. Updating

```bash
cd ~/idle-display && git pull && npm ci && npm run build
sudo systemctl restart idle-display
pkill -f chromium   # kiosk.sh relaunches it
```

## 10. X11 session (optional)

If you switched to X11 (`raspi-config → Advanced → Wayland → X11`), use
`~/.config/lxsession/LXDE-pi/autostart`:

```
@xset s off
@xset -dpms
@xset s noblank
@unclutter -idle 0.1 -root
@/home/pi/idle-display/kiosk.sh
```

Then drop `--ozone-platform=wayland` from `kiosk.sh`, and run
`sudo apt install unclutter`.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Black screen, then Chromium's "can't reach" page | Server not up: `journalctl -u idle-display -e` |
| Blurry instead of chunky pixels | Check `display.smoothScaling` is `false`; make sure the panel runs at its native mode (no compositor scaling) |
| Picture is the wrong size or cut off | `display.width/height` must match the panel's mode exactly |
| Low fps everywhere | `chrome://gpu` shows software rendering → keep `--ignore-gpu-blocklist`, check `vc4-kms-v3d` |
| Screen blanks after 10 min | raspi-config Screen Blanking → No (Wayland), or the `xset` lines (X11) |
| Settings don't stick | The server must be able to write `config/config.json` (owned by the service user) |
