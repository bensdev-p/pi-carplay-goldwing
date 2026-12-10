#!/usr/bin/env node
/**
 * Runs every scene in headless Chromium and prints a perf table.
 *   npm run dev            (in another terminal)  or  npm run build && npm run serve
 *   npm run bench -- --url http://localhost:5173/ --secs 8 [--throttle 4] [--scenes spectrum]
 * --throttle N uses Chrome DevTools CPU throttling (N× slower), a rough Pi 4 stand-in.
 * On the Pi itself just open  /?kiosk&bench=8  — results are drawn on screen.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const base = arg('url', 'http://localhost:5173/');
const secs = Number(arg('secs', 8));
const throttle = Number(arg('throttle', 1));
const scenes = arg('scenes', '');
const w = Number(arg('w', 1280));
const h = Number(arg('h', 400));

const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-gpu-rasterization'] });
const page = await browser.newPage({ viewport: { width: w, height: h } });
page.on('pageerror', (e) => console.error('PAGE ERROR', e.message));
if (throttle > 1) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
}
const url = `${base}${base.includes('?') ? '&' : '?'}kiosk&attract=0&w=${w}&h=${h}&bench=${secs}${scenes ? `&scenes=${scenes}` : ''}`;
await page.goto(url);
const results = await page.waitForFunction(() => window.__bench, null, { timeout: 0, polling: 500 }).then((h) => h.jsonValue());
await browser.close();

const f = (n, d = 2) => Number(n).toFixed(d);
const rows = [
  `| scene | target | internal | fps | work avg | work p95 | work max | frame p95 | dropped |`,
  `|---|---|---|---|---|---|---|---|---|`,
  ...results.map(
    (r) =>
      `| ${r.id} | ${r.targetFps} | ${r.internal} | ${f(r.fps, 1)} | ${f(r.workAvg)} | ${f(r.workP95)} | ${f(r.workMax, 1)} | ${f(r.intervalP95, 1)} | ${r.dropped} |`,
  ),
];
const label = `${new Date().toISOString().slice(0, 16)} · ${w}x${h} · ${secs}s · cpu throttle ${throttle}x`;
console.log(`\n${label}\n${rows.join('\n')}\n`);
const outDir = path.join(path.dirname(new URL(import.meta.url).pathname), 'out');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, `bench-${Date.now()}.json`), JSON.stringify({ label, results }, null, 2));
