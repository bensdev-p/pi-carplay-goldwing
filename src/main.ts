import { IdleDisplay } from './app';
import { WebAudioSource } from './audio/WebAudioSource';
import { THEMES } from './gfx/palettes';
import type { Action } from './input/InputManager';

/**
 * Standalone entry (dev browser + Pi kiosk).
 * URL params: ?w=1920&h=480 &scene=spectrum &debug=1 &throttle=soft|hard
 *             &palette=blue|cyan|green|amber &dim=day|night|auto &bench=8
 */
async function boot() {
  const url = new URL(location.href);
  const host = document.getElementById('app')!;
  const display = await IdleDisplay.create(host, { url, fitToWindow: true });
  display.start();
  (window as unknown as { idle: IdleDisplay }).idle = display;
  wireDevBar(display);

  // Dev: drop an audio file anywhere to analyze it with real FFT data.
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f) void display.setAudioSource(new WebAudioSource({ kind: 'file', file: f }));
  });

  if (url.searchParams.has('bench')) {
    const secs = Number(url.searchParams.get('bench')) || 8;
    const only = url.searchParams.get('scenes')?.split(',');
    const results = await display.bench(secs, 1.5, only);
    console.table(results);
    drawBenchTable(display.renderer.overlay, results);
    display.stop();
    (window as unknown as { __bench: unknown }).__bench = results;
  }
}

boot().catch((e) => {
  console.error(e);
  document.body.insertAdjacentHTML('beforeend', `<pre style="color:#f55;font-size:20px">${String(e)}</pre>`);
});

/** On-device bench: draw results big enough to read on the bar display. */
function drawBenchTable(canvas: HTMLCanvasElement, rows: Awaited<ReturnType<IdleDisplay['bench']>>) {
  const g = canvas.getContext('2d')!;
  const fontPx = Math.max(14, Math.min(22, Math.floor((canvas.height - 20) / (rows.length + 2))));
  g.fillStyle = '#000';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.font = `bold ${fontPx}px ui-monospace, monospace`;
  g.textBaseline = 'top';
  const lines = [
    'scene        tgt  fps   work avg/p95/max ms   frame p95  drop',
    ...rows.map(
      (r) =>
        `${r.id.padEnd(12)} ${String(r.targetFps).padEnd(4)} ${r.fps.toFixed(1).padStart(5)}  ${r.workAvg.toFixed(2).padStart(6)} ${r.workP95.toFixed(2).padStart(6)} ${r.workMax.toFixed(1).padStart(6)}    ${r.intervalP95.toFixed(1).padStart(6)}  ${String(r.dropped).padStart(4)}`,
    ),
  ];
  lines.forEach((l, i) => {
    const bad = i > 0 && rows[i - 1].fps < rows[i - 1].targetFps * 0.95;
    g.fillStyle = i === 0 ? '#ffffff' : bad ? '#ff5b5b' : '#7dffb0';
    g.fillText(l, 12, 10 + i * fontPx * 1.2);
  });
}

/** Desktop / preview control bar (hidden in ?kiosk). Mirrors the hardware keys for touch screens. */
function wireDevBar(display: IdleDisplay) {
  const bar = document.getElementById('bar');
  if (!bar) return;
  const name = document.getElementById('sceneName')!;
  const palettes = Object.keys(THEMES);
  let fxOn = true;
  const savedFx = { ...display.store.config.display.fx };
  bar.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    if (b.dataset.a) display.action(b.dataset.a as Action);
    if (b.dataset.x === 'palette') {
      display.store.update((c) => {
        c.theme.palette = palettes[(palettes.indexOf(c.theme.palette) + 1) % palettes.length];
      });
      display.theme.refresh(true);
      display.refreshPalette();
    }
    if (b.dataset.x === 'fx') {
      fxOn = !fxOn;
      display.renderer.applyFx(fxOn ? savedFx : { glow: 0, pixelGrid: 0, vignette: 0 });
    }
  });
  setInterval(() => {
    const id = display.currentSceneId;
    name.textContent = `${id} · ${display.store.config.theme.palette} · ${display.theme.mode}`;
  }, 250);
}
