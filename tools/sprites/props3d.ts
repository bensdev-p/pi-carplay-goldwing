/**
 * Roadside props for the pseudo-3D road scenes, drawn at their nearest size
 * and scaled down by the road renderer. Original, generic designs — the
 * billboard is an abstract pattern, no text or marks.
 * One animation "prop"; frames (fps 0): see PROP_FRAMES.
 */
import { ACCENT, Bitmap, HOT, R, ditherLevel, writeSheet } from './lib/pixel';

const W = 48;
const H = 64;
const ANCHOR: [number, number] = [24, 63];

export const PROP_FRAMES = ['pine', 'oak', 'chevron', 'post', 'lamp', 'rock', 'stand', 'billboard', 'palm', 'barrier'] as const;

function pine() {
  const b = new Bitmap(W, H);
  b.rect(23, 54, 3, 9, R(2));
  for (let tier = 0; tier < 4; tier++) {
    const top = 4 + tier * 12;
    const hgt = 20;
    for (let y = 0; y < hgt; y++) {
      const half = 3 + (y / hgt) * (14 - tier * 1.5);
      for (let x = -Math.round(half); x <= Math.round(half); x++) {
        const lv = 2.2 + (x < 0 ? 1.4 : 0.2) + (1 - y / hgt) * 0.8;
        b.set(24 + x, top + y, ditherLevel(lv, 24 + x, top + y));
      }
    }
  }
  b.outline(R(0));
  return b;
}

function oak() {
  const b = new Bitmap(W, H);
  b.rect(21, 40, 6, 23, R(2));
  b.rect(22, 40, 2, 23, R(3));
  const blobs: [number, number, number][] = [[24, 24, 16], [13, 30, 10], [35, 30, 10], [24, 12, 11], [16, 18, 9], [32, 18, 9]];
  for (const [cx, cy, r] of blobs)
    b.ellipse(cx, cy, r, r * 0.9, (x, y, u, v) => ditherLevel(Math.max(1, 3.6 - u * 1.2 - v * 1.2 + ((x * 7 + y * 3) % 5) * 0.08), x, y));
  b.outline(R(0));
  return b;
}

function chevron() {
  const b = new Bitmap(W, H);
  b.rect(22, 40, 4, 23, R(3));
  b.rect(10, 18, 28, 22, R(6));
  b.rect(12, 20, 24, 18, R(1));
  // arrow pointing left (scene flips for right-handers)
  for (let i = 0; i < 3; i++)
    for (let y = 0; y < 9; y++) {
      const x = 15 + i * 7 + Math.abs(y - 4);
      b.rect(x, 24 + y, 3, 1, HOT);
    }
  b.outline(R(0));
  return b;
}

function post() {
  const b = new Bitmap(W, H);
  b.rect(22, 30, 4, 33, R(6));
  b.rect(22, 34, 4, 4, ACCENT);
  b.rect(24, 30, 2, 33, R(4));
  b.outline(R(0));
  return b;
}

function lamp() {
  const b = new Bitmap(W, H);
  b.rect(30, 4, 2, 59, R(3));
  b.rect(12, 4, 20, 2, R(3));
  b.rect(10, 6, 8, 2, R(5));
  b.rect(11, 8, 6, 1, HOT);
  b.outline(R(0));
  return b;
}

function rock() {
  const b = new Bitmap(W, H);
  b.ellipse(24, 52, 18, 11, (x, y, u, v) => (v > 0.7 ? R(1) : ditherLevel(3.2 - u * 1.3 - v * 1.5, x, y)));
  b.ellipse(14, 55, 8, 6, (x, y, u, v) => ditherLevel(2.8 - u - v, x, y));
  b.outline(R(0));
  return b;
}

function stand() {
  // grandstand section: stepped roof, rows of spectators as dots
  const b = new Bitmap(W, H);
  b.rect(0, 14, W, 4, R(5));
  b.rect(0, 18, W, 2, R(2));
  for (let row = 0; row < 8; row++) {
    const y = 22 + row * 5;
    b.rect(0, y, W, 4, R(1));
    for (let x = 1; x < W; x += 3) b.set(x + (row % 2), y + 1, (x * 13 + row * 7) % 5 === 0 ? R(6) : R(3));
  }
  b.rect(0, 62, W, 2, R(4));
  b.rect(2, 18, 2, 44, R(3));
  b.rect(W - 4, 18, 2, 44, R(3));
  return b;
}

function billboard() {
  const b = new Bitmap(W, H);
  b.rect(8, 40, 3, 23, R(3));
  b.rect(37, 40, 3, 23, R(3));
  b.rect(2, 8, 44, 32, R(6));
  b.rect(4, 10, 40, 28, R(1));
  // abstract sunset-and-lines pattern
  b.ellipse(16, 30, 8, 8, (_x, y) => (y % 3 === 0 ? R(1) : R(5)));
  for (let i = 0; i < 4; i++) b.rect(28, 15 + i * 5, 13 - i * 2, 2, R(4 + (i % 2)));
  b.outline(R(0));
  return b;
}

function palm() {
  const b = new Bitmap(W, H);
  for (let y = 18; y < 63; y++) {
    const x = 24 + Math.round(Math.sin((y - 18) / 14) * 3);
    b.rect(x - 1, y, 3, 1, y % 4 === 0 ? R(2) : R(3));
  }
  const cx = 26, cy = 16;
  for (let f = 0; f < 7; f++) {
    const a = -Math.PI + (f / 6) * Math.PI;
    for (let t = 0; t < 18; t++) {
      const x = cx + Math.cos(a) * t;
      const y = cy + Math.sin(a) * t * 0.5 + (t * t) / 40;
      b.rect(x, y, 2, 2, ditherLevel(3.6 - t * 0.08, Math.round(x), Math.round(y)));
    }
  }
  b.outline(R(0));
  return b;
}

function barrier() {
  const b = new Bitmap(W, H);
  for (let y = 46; y < 63; y++) for (let x = 0; x < W; x++) b.set(x, y, ((x + y) >> 3) % 2 === 0 ? R(6) : R(1));
  b.rect(0, 46, W, 1, R(7));
  return b;
}

export function buildProps3d(outDir: string) {
  const frames = [pine(), oak(), chevron(), post(), lamp(), rock(), stand(), billboard(), palm(), barrier()];
  return writeSheet(outDir, 'props3d', W, H, ANCHOR, { prop: { frames, fps: 0, loop: false } }, { names: PROP_FRAMES });
}
