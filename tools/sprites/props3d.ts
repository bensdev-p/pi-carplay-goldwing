/**
 * Roadside props for the pseudo-3D road scenes, drawn at their nearest size
 * (2× the original design, for the 640×200 internal resolution) and scaled
 * down by the road renderer. Original, generic designs — the billboard is an
 * abstract pattern, no text or marks; spectators are anonymous silhouettes.
 * One animation "prop"; frames (fps 0): see PROP_FRAMES. Frames that come in
 * pairs (crowd, flag) are animated by the scene flipping between them.
 */
import { Rng } from '../../src/core/rng';
import { ACCENT, Bitmap, HOT, R, ditherLevel, writeSheet } from './lib/pixel';

const W = 96;
const H = 128;
const ANCHOR: [number, number] = [48, 127];

export const PROP_FRAMES = [
  'pine', 'oak', 'chevron', 'post', 'lamp', 'rock', 'stand', 'billboard', 'palm', 'barrier',
  'crowd', 'crowd2', 'flag', 'flag2', 'bush', 'fence', 'stand2', 'lampOff',
] as const;

const clampL = (l: number) => Math.max(0.8, Math.min(7, l));

function pine() {
  const b = new Bitmap(W, H);
  // trunk with bark texture
  for (let y = 104; y < 127; y++) for (let x = 44; x < 52; x++) b.set(x, y, ditherLevel(x < 47 ? 2.6 : 1.6 + ((y * 3) % 7 === 0 ? 0.6 : 0), x, y));
  // five drooping tiers of needles, ragged edges, lit from the left
  const rng = new Rng(11);
  for (let tier = 0; tier < 5; tier++) {
    const top = 6 + tier * 19;
    const hgt = 34;
    for (let y = 0; y < hgt; y++) {
      const t = y / hgt;
      const half = 5 + t * (30 - tier * 2.6);
      for (let x = -Math.ceil(half) - 2; x <= Math.ceil(half) + 2; x++) {
        // ragged hem: each column ends at a slightly different length
        const rag = Math.sin(x * 1.7 + tier * 3) * 2 + Math.sin(x * 0.6) * 1.5;
        if (Math.abs(x) > half + rag * t) continue;
        if (y > hgt - 4 + rag && Math.abs(x) > 4) continue;
        const lv = 2.0 + (x < 0 ? 1.6 * (-x / half) : -0.4 * (x / half)) + (1 - t) * 1.0 + (rng.next() < 0.08 ? 0.8 : 0);
        b.set(48 + x, top + y, ditherLevel(clampL(lv), 48 + x, top + y));
      }
    }
  }
  b.outline(R(0));
  return b;
}

function oak() {
  const b = new Bitmap(W, H);
  // trunk + two branches
  for (let y = 76; y < 127; y++) {
    const w = 6 + Math.max(0, (y - 116) * 0.6);
    for (let x = -w; x <= w; x++) b.set(48 + x, y, ditherLevel(x < -2 ? 3 : 1.8 + ((x + y) % 5 === 0 ? 0.5 : 0), 48 + x, y));
  }
  b.line(46, 86, 34, 66, R(2));
  b.line(47, 86, 35, 66, R(2));
  b.line(50, 84, 62, 64, R(2));
  b.line(51, 84, 63, 64, R(2));
  // canopy: overlapping leaf clumps, each lit from the upper left, with dappled noise
  const rng = new Rng(4);
  const blobs: [number, number, number][] = [[48, 50, 30], [24, 60, 20], [72, 60, 20], [48, 24, 22], [30, 36, 18], [66, 36, 18], [40, 66, 16], [58, 68, 16]];
  for (const [cx, cy, r] of blobs)
    b.ellipse(cx, cy, r, r * 0.88, (x, y, u, v) => {
      const n = rng.next();
      return ditherLevel(clampL(3.8 - u * 1.3 - v * 1.4 + (n < 0.1 ? 1 : n > 0.92 ? -0.9 : 0)), x, y);
    });
  b.outline(R(0));
  return b;
}

function bush() {
  const b = new Bitmap(W, H);
  const blobs: [number, number, number][] = [[48, 112, 22], [28, 116, 14], [68, 116, 14], [42, 100, 12], [58, 102, 12]];
  for (const [cx, cy, r] of blobs)
    b.ellipse(cx, cy, r, r * 0.8, (x, y, u, v) => ditherLevel(clampL(3.2 - u * 1.2 - v * 1.4 + ((x * 7 + y * 5) % 9 < 1 ? 0.8 : 0)), x, y));
  b.outline(R(0));
  return b;
}

function chevron() {
  const b = new Bitmap(W, H);
  b.rect(44, 80, 8, 46, R(3));
  b.rect(44, 80, 3, 46, R(4));
  b.rect(20, 36, 56, 44, R(6));
  b.rect(22, 38, 52, 40, R(5));
  b.rect(24, 40, 48, 36, R(1));
  // arrows pointing left (scene flips for right-handers), retro-reflective: bright core
  for (let i = 0; i < 3; i++)
    for (let y = 0; y < 20; y++) {
      const x = 30 + i * 14 + Math.abs(y - 9.5) * 0.9;
      b.rect(Math.round(x), 48 + y, 6, 1, HOT);
      b.rect(Math.round(x) + 5, 48 + y, 1, 1, R(6));
    }
  b.outline(R(0));
  return b;
}

function post() {
  const b = new Bitmap(W, H);
  b.rect(44, 60, 8, 67, R(6));
  b.rect(48, 60, 4, 67, R(4));
  b.rect(44, 60, 8, 2, R(7));
  b.rect(44, 68, 8, 8, ACCENT);
  b.rect(44, 70, 8, 2, HOT);
  b.outline(R(0));
  return b;
}

/** Floodlight mast: lit (HOT lamp, bright housing) or the dark variant for daytime. */
function lamp(on = true) {
  const b = new Bitmap(W, H);
  // tapered mast
  for (let y = 8; y < 127; y++) {
    const w = 2 + (y / 127) * 2;
    for (let x = 0; x < w * 2; x++) b.set(60 + x, y, x < w ? R(4) : R(2));
  }
  b.rect(24, 8, 40, 3, R(3));
  b.rect(24, 8, 40, 1, R(5));
  // twin lamp heads with louvres
  for (const hx of [18, 36]) {
    b.rect(hx, 11, 18, 6, R(5));
    b.rect(hx + 1, 17, 16, 3, on ? HOT : R(2));
    if (on) for (let x = hx + 3; x < hx + 16; x += 4) b.rect(x, 17, 1, 3, R(7));
  }
  b.outline(R(0));
  return b;
}

function rock() {
  const b = new Bitmap(W, H);
  b.ellipse(48, 104, 36, 22, (x, y, u, v) => (v > 0.72 ? R(1) : ditherLevel(clampL(3.4 - u * 1.4 - v * 1.6 + ((x * 3 + y * 7) % 11 === 0 ? -1 : 0)), x, y)));
  b.ellipse(26, 110, 16, 12, (x, y, u, v) => ditherLevel(clampL(3 - u - v * 1.2), x, y));
  b.line(40, 90, 52, 108, R(1));
  b.outline(R(0));
  return b;
}

/** Grandstand: roof on columns, tiered rows of seated spectators. `alt` changes who's standing. */
function stand(alt = false) {
  const b = new Bitmap(W, H);
  const rng = new Rng(23);
  b.rect(0, 26, W, 6, R(5));
  b.rect(0, 26, W, 1, R(7));
  b.rect(0, 32, W, 4, R(2));
  for (let row = 0; row < 9; row++) {
    const y = 42 + row * 9;
    b.rect(0, y, W, 9, R(1));
    b.rect(0, y + 8, W, 1, R(3));
    for (let x = 1 + (row % 2) * 2; x < W - 2; x += 4) {
      const empty = rng.next() < 0.12;
      const up = rng.next() < 0.22;
      const lv = 3 + rng.next() * 3;
      const arm = rng.next();
      if (empty) continue;
      const standing = up && alt;
      const top = y + (standing ? 0 : 2);
      b.rect(x, top + 2, 3, standing ? 6 : 4, ditherLevel(lv - 1, x, top));
      b.rect(x + 1, top, 2, 2, R(Math.round(lv))); // head
      if (standing && arm < 0.6) b.set(x + (arm < 0.3 ? 0 : 3), top - 1, R(6)); // raised arm
    }
  }
  b.rect(0, 122, W, 5, R(4));
  b.rect(4, 32, 4, 90, R(3));
  b.rect(W - 8, 32, 4, 90, R(3));
  return b;
}

/** Trackside spectators behind a low fence; two frames (arms up / down). */
function crowd(frame: number) {
  const b = new Bitmap(W, H);
  const rng = new Rng(77);
  for (let i = 0; i < 22; i++) {
    const x = 2 + i * 4.2 + rng.range(-1, 1);
    const h = rng.range(26, 34);
    const lv = rng.range(2.5, 5.5);
    const wave = rng.next() < 0.45;
    const scarf = rng.next() < 0.4;
    const y0 = Math.round(118 - h);
    const bob = frame && wave ? -2 : 0;
    const xi = Math.round(x);
    b.ellipse(x + 2, y0 + 3 + bob, 2.6, 3, R(Math.round(lv + 1))); // head
    b.rect(xi, y0 + 6 + bob, 5, h - 6 - bob, ditherLevel(lv, xi, y0));
    if (wave) {
      const up = frame ? -9 : -5;
      b.line(x + 4, y0 + 8 + bob, x + 6, y0 + 8 + up + bob, R(Math.round(lv + 1)));
      if (scarf) b.rect(xi + 5, y0 + 8 + up + bob - 2, 4, 3, i % 3 ? R(7) : ACCENT);
    }
  }
  // fence
  b.rect(0, 108, W, 2, R(5));
  b.rect(0, 118, W, 2, R(5));
  for (let x = 0; x < W; x += 8) b.rect(x, 106, 2, 21, R(4));
  for (let y = 110; y < 118; y++) for (let x = 0; x < W; x++) if ((x + y) % 4 === 0) b.set(x, y, R(3));
  b.rect(0, 120, W, 7, R(1));
  return b;
}

/** Marshal post: a flag on a pole, two flutter frames. */
function flag(frame: number) {
  const b = new Bitmap(W, H);
  b.rect(30, 40, 3, 87, R(4));
  b.rect(30, 38, 3, 2, R(7));
  for (let x = 0; x < 34; x++) {
    const wav = Math.sin(x * 0.28 + frame * 2.2) * 3 * (x / 34);
    for (let y = 0; y < 20; y++) {
      const ck = ((x >> 3) + (y >> 3)) & 1; // check pattern
      b.set(33 + x, Math.round(42 + y + wav), ck ? R(7) : R(1));
    }
  }
  // marshal's hut
  b.rect(46, 98, 36, 29, R(2));
  b.rect(44, 94, 40, 4, R(5));
  b.rect(52, 104, 12, 8, R(6));
  b.outline(R(0));
  return b;
}

function billboard() {
  const b = new Bitmap(W, H);
  b.rect(16, 80, 6, 46, R(3));
  b.rect(74, 80, 6, 46, R(3));
  b.rect(4, 16, 88, 64, R(6));
  b.rect(8, 20, 80, 56, R(1));
  // abstract pattern: a striped sun over horizon lines
  b.ellipse(32, 56, 16, 16, (_x, y) => (y % 5 < 2 && y > 52 ? R(1) : R(5)));
  for (let i = 0; i < 5; i++) b.rect(54, 28 + i * 9, 28 - i * 4, 4, R(4 + (i % 3)));
  b.rect(8, 70, 80, 2, R(3));
  // floodlights on top
  for (const x of [20, 46, 72]) {
    b.rect(x, 10, 6, 4, R(4));
    b.line(x + 3, 14, x + 3, 16, R(3));
  }
  b.outline(R(0));
  return b;
}

function palm() {
  const b = new Bitmap(W, H);
  // ringed, curving trunk
  for (let y = 36; y < 127; y++) {
    const x = 48 + Math.round(Math.sin((y - 36) / 28) * 6);
    const w = Math.round(3 + (y / 127) * 2);
    for (let k = -w; k <= w; k++) b.set(x + k, y, y % 6 < 2 ? R(1) : k < 0 ? R(4) : R(2));
  }
  const cx = 52, cy = 32;
  for (let f = 0; f < 9; f++) {
    const a = -Math.PI - 0.2 + (f / 8) * (Math.PI + 0.4);
    for (let t = 0; t < 38; t++) {
      const x = cx + Math.cos(a) * t;
      const y = cy + Math.sin(a) * t * 0.5 + (t * t) / 70;
      const lv = 3.8 - t * 0.05;
      b.rect(Math.round(x), Math.round(y), 2, 3, ditherLevel(lv, Math.round(x), Math.round(y)));
      // leaflets hanging off each frond
      if (t > 6 && t % 3 === 0) b.line(x, y + 2, x + Math.cos(a) * 2, y + 6 + t * 0.06, ditherLevel(lv - 0.8, Math.round(x), Math.round(y)));
    }
  }
  b.ellipse(cx, cy + 2, 4, 3, R(2)); // coconuts
  b.outline(R(0));
  return b;
}

function barrier() {
  const b = new Bitmap(W, H);
  for (let y = 92; y < 126; y++) for (let x = 0; x < W; x++) b.set(x, y, ((x + y) >> 4) % 2 === 0 ? R(6) : R(1));
  b.rect(0, 92, W, 2, R(7));
  b.rect(0, 108, W, 1, R(3));
  b.rect(0, 124, W, 3, R(0));
  return b;
}

function fence() {
  const b = new Bitmap(W, H);
  for (let x = 0; x < W; x += 24) b.rect(x, 70, 3, 57, R(4));
  b.rect(0, 70, W, 2, R(5));
  for (let y = 72; y < 124; y++) for (let x = 0; x < W; x++) if ((x + y) % 6 === 0 || (x - y + 600) % 6 === 0) b.set(x, y, R(2));
  return b;
}

export function buildProps3d(outDir: string) {
  const frames = [
    pine(), oak(), chevron(), post(), lamp(true), rock(), stand(false), billboard(), palm(), barrier(),
    crowd(0), crowd(1), flag(0), flag(1), bush(), fence(), stand(true), lamp(false),
  ];
  return writeSheet(outDir, 'props3d', W, H, ANCHOR, { prop: { frames, fps: 0, loop: false } }, { names: PROP_FRAMES });
}
