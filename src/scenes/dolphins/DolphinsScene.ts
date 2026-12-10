import { Rng } from '../../core/rng';
import { makeLayer } from '../../gfx/layer';
import { Parallax, TileLayer } from '../../gfx/parallax';
import { ParticlePool } from '../../gfx/particles';
import { periodicNoise } from '../../gfx/pixels';
import { Animator, SpriteSheet } from '../../gfx/sprites';
import { bakeTone } from '../../gfx/toneBake';
import type { Scene, SceneContext, SceneFactory } from '../types';

/* =========================================================================
 * Dolphins: open ocean at sunset (or under the moon), seen from a camera
 * gliding alongside a pod. Classic OEL look: 4 tones, row hatching, dense and
 * bright, with the whole frame moving: the horizon rolls and bobs, every sea
 * row scrolls at its own perspective speed, glitter dances under the sun.
 * Dolphins porpoise constantly and make big leaps on the beat.
 *
 * Lengths are design px at 320×100 and scale with the internal height.
 * Per-install overrides: config.scenes.overrides.dolphins
 * ========================================================================= */
const DEFAULTS = {
  pixelScale: 4,
  fps: 15, // stepped, frame-by-frame OEL feel (every 4th vsync at 60 Hz)
  horizon: 0.42, // fraction of the frame height
  camSpeed: 30, // design px/s of the nearest sea row
  beatSurge: 0.9, // extra camera speed right after a beat
  // Degrees of horizon roll. Off by default: rotating the frame breaks the
  // horizontal line hatching into visible seams. Try 1–2 if you like the sway.
  roll: 0,
  rollPeriod: 11, // s
  bob: 2, // design px of vertical bob (kept to even steps so hatching doesn't strobe)
  bobPeriod: 6.5,
  sunX: 0.66, // fraction of width
  sunR: 15, // design px
  nearPod: 3,
  farPod: 2,
  nearWater: 0.42, // near pod waterline, fraction of the sea height below the horizon
  farWater: 0.12,
  nearLeap: [13, 30] as [number, number], // design px above the waterline
  farLeap: [5, 11] as [number, number],
  porpoise: [3, 6] as [number, number], // small surfacing hops
  gravity: 120, // design px/s² (far pod uses 60%)
  leapChanceOnBeat: 0.55,
  globalCooldown: 0.35,
  dolphinCooldown: 2,
  maxQuiet: 3.5, // s without a big leap → force one (silence still has life)
  glitter: 40,
  gulls: 3,
  sky: 'auto' as 'auto' | 'day' | 'night',
};
type Opts = typeof DEFAULTS;

interface Dolphin {
  far: boolean;
  homeX: number;
  x: number;
  y: number;
  vy: number;
  air: boolean;
  wasAbove: boolean;
  cooldown: number;
  nextHop: number;
  phase: number;
}

interface Splash {
  active: boolean;
  x: number;
  far: boolean;
  anim: Animator;
}

/** Deterministic 0..1 hash of an integer. */
const hash = (n: number) => {
  let x = (n * 374761393 + 668265263) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
};

const NEAR_DROP = 0;
const FAR_DROP = 1;

class DolphinsScene implements Scene {
  readonly id = 'dolphins';
  readonly title = 'Dolphins';
  readonly nowPlayingStrip = 'none' as const;
  pixelScale = DEFAULTS.pixelScale;
  targetFps = DEFAULTS.fps;

  private o: Opts = DEFAULTS;
  private k = 1;
  private rng = new Rng(5);
  private near!: SpriteSheet;
  private farSheet!: SpriteSheet;
  private splashSheet!: SpriteSheet;
  private gullSheet!: SpriteSheet;

  // geometry
  private W = 320;
  private H = 100;
  private WW = 0; // world (pre-rotation) size, larger than the view so roll never shows corners
  private WH = 0;
  private baseHorizon = 0;
  private bobPx = 0;
  private sunX = 0;
  private night = false;

  // baked
  private world!: ReturnType<typeof makeLayer>;
  private sky!: ReturnType<typeof makeLayer>;
  private skyH = 0;
  private sea!: ReturnType<typeof makeLayer>;
  private seaRows = 0;
  private seaTW = 0;
  private rowSpeed = new Float32Array(0);
  private px!: Parallax;
  private clouds: TileLayer[] = [];
  private cloudY: number[] = [];
  private headland!: TileLayer;
  private tones: readonly string[] = [];

  // state
  private dolphins: Dolphin[] = [];
  private splashes: Splash[] = [];
  private particles = new ParticlePool(220);
  private gulls: { x: number; y: number; vx: number; anim: Animator }[] = [];
  private camX = 0;
  private surge = 0;
  private sinceLeap = 0;
  private globalCd = 0;
  private t = 0;
  private horizonY = 0;
  private seed = 1;

  async preload(ctx: SceneContext) {
    [this.near, this.farSheet, this.splashSheet, this.gullSheet] = await Promise.all([
      ctx.assets.sheet('dolphin'),
      ctx.assets.sheet('dolphin_far'),
      ctx.assets.sheet('splash'),
      ctx.assets.sheet('gull'),
    ]);
  }

  init(ctx: SceneContext) {
    this.o = { ...DEFAULTS, ...(ctx.overrides as Partial<Opts>) };
    const o = this.o;
    this.targetFps = o.fps;
    const k = (this.k = ctx.height / 100);
    this.W = ctx.width;
    this.H = ctx.height;
    this.bobPx = Math.round(o.bob * k);
    // margins: enough for the roll (±roll°) and the bob
    const mx = Math.ceil(this.H * Math.sin((o.roll * Math.PI) / 180)) + 2;
    const my = Math.ceil(this.W * 0.5 * Math.sin((o.roll * Math.PI) / 180)) + this.bobPx + 2;
    this.WW = this.W + mx * 2;
    this.WH = this.H + my * 2;
    this.world = makeLayer(this.WW, this.WH);
    this.baseHorizon = Math.round(my + this.H * o.horizon);
    this.baseHorizon -= this.baseHorizon & 1; // even, so row hatching stays in phase
    this.sunX = Math.round(mx + this.W * o.sunX);
    this.rng = new Rng(ctx.config.audio.seed + 11);
    const r = this.rng;

    this.dolphins = [];
    const add = (far: boolean, f: number) =>
      this.dolphins.push({
        far,
        homeX: mx + f * this.W + r.range(-6, 6) * k,
        x: mx + f * this.W,
        y: 0,
        vy: 0,
        air: false,
        wasAbove: false,
        cooldown: r.range(0.3, 2),
        nextHop: r.range(0.5, 3),
        phase: r.range(0, 6.28),
      });
    for (let i = 0; i < o.farPod; i++) add(true, 0.3 + (i * 0.4) / Math.max(1, o.farPod - 1) + r.range(-0.05, 0.05));
    for (let i = 0; i < o.nearPod; i++) add(false, 0.2 + (i * 0.45) / Math.max(1, o.nearPod - 1) + r.range(-0.04, 0.04));
    for (const d of this.dolphins) d.y = this.waterline(d.far, this.baseHorizon) + 6 * k;

    this.splashes = Array.from({ length: 6 }, () => ({ active: false, x: 0, far: false, anim: new Animator(this.splashSheet.anim('burst')) }));
    this.gulls = Array.from({ length: o.gulls }, (_, i) => ({
      x: mx + this.W * (0.15 + i * 0.3),
      y: 0,
      vx: r.range(4, 9) * k * (r.chance(0.5) ? 1 : -1),
      anim: new Animator(this.gullSheet.anim('flap'), r.range(0, 1)),
    }));
    this.gulls.forEach((g) => (g.y = r.range(10, 30) * k));
    this.bake(ctx);
  }

  onPaletteChange(ctx: SceneContext) {
    this.bake(ctx);
  }

  private waterline(far: boolean, horizonY: number) {
    const seaH = this.WH - horizonY;
    return Math.round(horizonY + seaH * (far ? this.o.farWater : this.o.nearWater));
  }

  // ------------------------------------------------------------------ baking
  private bake(ctx: SceneContext) {
    const o = this.o;
    const p = ctx.palette;
    const k = this.k;
    const WW = this.WW;
    const night = (this.night = o.sky === 'night' || (o.sky === 'auto' && p.mode === 'night'));
    this.tones = p.tones;
    const rng = new Rng(77);
    for (const sh of [this.near, this.farSheet, this.splashSheet, this.gullSheet]) sh.prepare(p);

    // --- sky: gradient + sun (striped) or moon + stars, all in tones
    const skyH = (this.skyH = this.baseHorizon + this.bobPx + 2);
    const sunCY = skyH - Math.round(o.sunR * k * 0.55); // sun sits low, partly set
    const sunR = o.sunR * k;
    const moonR = 7 * k, moonCY = skyH * 0.32;
    const stars = new Set<number>();
    if (night) for (let i = 0; i < 90; i++) stars.add(Math.floor(rng.range(0, WW)) + Math.floor(rng.range(0, skyH * 0.8)) * WW);
    this.sky = bakeTone(WW, skyH, p, (x, y) => {
      const d = (skyH - y) / skyH; // 0 at the horizon … 1 at the top
      const dx = x - this.sunX;
      if (!night) {
        const dy = y - sunCY;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < sunR) {
          // horizontal slits in the lower half, thickening downward
          const kk = (dy + sunR * 0.15) / sunR;
          if (kk > 0 && y % 4 < 1 + kk * 2.4) return 0.45;
          return 1;
        }
        const glow = 0.45 * Math.exp(-(dist * dist) / (2 * (22 * k) ** 2));
        return Math.min(0.97, 0.88 * Math.pow(1 - d, 3.6) + glow);
      }
      const dy = y - moonCY;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < moonR) return (x * 7 + y * 13) % 11 < 3 ? 0.62 : 1;
      if (stars.has(x + y * WW)) return rng.next() < 0.5 ? 1 : 0.7;
      const glow = 0.28 * Math.exp(-(dist * dist) / (2 * (16 * k) ** 2));
      return 0.36 * Math.pow(1 - d, 2.4) + glow;
    });

    // --- cloud bands (two depths), lit from the sun side
    this.px = new Parallax(WW);
    this.clouds = [];
    this.cloudY = [];
    for (const [layer, factor, bands, yFrac] of [
      [0, 0.03, 3, 0.18],
      [1, 0.07, 3, 0.48],
    ] as [number, number, number, number][]) {
      const tw = WW * 2, th = Math.round(skyH * 0.42);
      const thick = periodicNoise(tw, 11 + layer * 7, [[5, 1], [11, 0.6], [23, 0.35]]);
      const wob = periodicNoise(tw, 3 + layer, [[3, 1], [7, 0.4]]);
      const rows = Array.from({ length: bands }, (_, b) => (th * (b + 0.7)) / (bands + 0.6));
      const l = bakeTone(tw, th, p, (x, y) => {
        for (let b = 0; b < bands; b++) {
          const half = (thick((x + b * 97) % tw) * 0.5 + 0.35) * (4 + layer * 3) * k;
          if (half <= 0.6) continue;
          const cy = rows[b] + wob(x) * 3 * k;
          const v = (y - cy) / half; // -1 top … 1 bottom
          if (Math.abs(v) <= 1) {
            if (night) return v < -0.5 ? 0.38 : 0.12;
            const sunward = 1 - Math.min(1, Math.abs(x % WW - this.sunX) / (WW * 0.6));
            return v < -0.5 ? 0.88 : v < 0.1 ? 0.3 + 0.3 * sunward : 0.04;
          }
        }
        return -1;
      });
      this.clouds.push(this.px.add({ image: l.canvas as never, y: 0, factor, drift: (layer + 1) * 1.2 * k }));
      this.cloudY.push(Math.round(skyH * yFrac - th / 2));
    }

    // --- headland + islands on the horizon (dark silhouettes, lit rim)
    {
      const tw = WW * 3, th = Math.round(16 * k);
      const hill = periodicNoise(tw, 5, [[2, 1], [5, 0.5], [13, 0.25], [29, 0.12]]);
      const heights = new Float32Array(tw);
      for (let x = 0; x < tw; x++) heights[x] = Math.max(0, (hill(x) - 0.2) * 1.4) * th;
      const l = bakeTone(tw, th, p, (x, y) => {
        const h = heights[x];
        const top = th - h;
        if (h < 1 || y < top) return -1;
        if (y - top < 1.2) return night ? 0.4 : 0.75; // lit ridge line
        return night ? 0.05 : 0.18;
      });
      this.headland = this.px.add({ image: l.canvas as never, y: 0, factor: 0.025 });
    }

    // --- sea: one pre-baked strip per row below the horizon; rows scroll at
    //     perspective speeds at draw time (row-scroll, no per-frame pixels)
    const rows = (this.seaRows = this.WH - (this.baseHorizon - this.bobPx));
    const tw = (this.seaTW = WW * 2);
    this.rowSpeed = new Float32Array(rows);
    const rowWave: { cyc: number; ph: number; cyc2: number; ph2: number; j: number; h: number }[] = [];
    // Rows are grouped into perspective bands (taller up close). A band shares
    // wavelength, phase and scroll speed, so crests read as flat horizontal
    // streaks instead of moiré ribs from neighbouring rows drifting apart.
    let band = 0;
    let bandStart = 0;
    let bandH = 1;
    for (let rr = 0; rr < rows; rr++) {
      if (rr - bandStart >= bandH) {
        band++;
        bandStart = rr;
        bandH = Math.max(1, Math.round((1 + 7 * Math.pow(rr / rows, 1.3)) * (0.7 + 0.6 * hash(band + 77))));
      }
      const pb = (bandStart + bandH / 2) / rows; // band depth 0 far … 1 near
      const wavelength = (16 + 80 * Math.pow(pb, 1.4)) * k * (0.8 + 0.4 * hash(band + 313));
      rowWave.push({
        cyc: Math.max(2, Math.round(tw / wavelength)),
        ph: hash(band) * Math.PI * 2,
        cyc2: Math.max(3, Math.round((tw / wavelength) * 2.7)),
        ph2: hash(band + 991) * Math.PI * 2,
        j: rr - bandStart,
        h: bandH,
      });
      this.rowSpeed[rr] = 0.04 + 0.96 * Math.pow(pb, 1.1);
    }
    this.sea = bakeTone(tw, rows, p, (x, y) => {
      const pz = y / rows;
      const wv = rowWave[y];
      const a = (x / tw) * Math.PI * 2;
      const w = 0.75 * Math.sin(a * wv.cyc + wv.ph) + 0.25 * Math.sin(a * wv.cyc2 + wv.ph2);
      // Each band is one swell: a lit dash along its top row where the crest
      // catches the sky, a black shadow line under it, flat water elsewhere.
      const top = wv.j === 0;
      const under = wv.j === Math.min(wv.h - 1, 1 + Math.floor(wv.h * 0.4));
      if (night) {
        const base = 0.2 - 0.12 * pz;
        if (top && w > 0.55) return 0.6;
        if (under && w > 0.35) return 0;
        return base;
      }
      // reflects the bright sky near the horizon, darker up close
      const base = 0.55 - 0.5 * Math.pow(pz, 0.45);
      if (top && w > 0.45 - 0.2 * pz) return w > 0.75 ? 1 : 0.8;
      if (under && w > 0.2) return 0;
      if (wv.j === wv.h - 1 && w < -0.5) return Math.max(0, base - 0.3);
      return base;
    });
  }

  // ------------------------------------------------------------------ update
  private leap(d: Dolphin, big: boolean) {
    const o = this.o;
    const k = this.k;
    const r = this.rng;
    const g = o.gravity * k * (d.far ? 0.6 : 1);
    const range = big ? (d.far ? o.farLeap : o.nearLeap) : o.porpoise;
    const h = r.range(range[0], range[1]) * k * (d.far && !big ? 0.6 : 1);
    const water = this.waterline(d.far, this.horizonY);
    d.y = water + (d.far ? 3 : 6) * k;
    d.vy = -Math.sqrt(2 * g * (h + (d.y - water)));
    d.air = true;
    d.wasAbove = false;
    d.cooldown = big ? o.dolphinCooldown + r.range(0, 1.5) : 0.6;
    if (big) {
      this.sinceLeap = 0;
      this.globalCd = o.globalCooldown;
    }
  }

  private tryBigLeap(pair: boolean) {
    const ready = this.dolphins.filter((d) => !d.air && d.cooldown <= 0);
    if (!ready.length) return;
    const a = this.rng.pick(ready);
    this.leap(a, true);
    if (pair) {
      const b = ready.find((d) => d !== a && d.far === a.far);
      if (b) {
        this.leap(b, true);
        b.vy = a.vy * this.rng.range(0.95, 1.02);
      }
    }
  }

  private splash(x: number, far: boolean, big: boolean) {
    const r = this.rng;
    const k = this.k * (far ? 0.55 : 1);
    const water = this.waterline(far, this.horizonY);
    const n = big ? 16 : 6;
    for (let i = 0; i < n; i++)
      this.particles.spawn({
        x: x + r.range(-4, 4) * k,
        y: water - 1,
        vx: r.range(-22, 22) * k,
        vy: -r.range(big ? 30 : 12, big ? 80 : 40) * k,
        gravity: this.o.gravity * k * 1.3,
        life: 1.6,
        size: 1,
        color: r.chance(0.7) ? 3 : 2,
        kind: far ? FAR_DROP : NEAR_DROP,
      });
    if (big && !far) {
      const s = this.splashes.find((q) => !q.active);
      if (s) {
        s.active = true;
        s.x = x;
        s.far = far;
        s.anim.time = 0;
      }
    }
  }

  update(dt: number, ctx: SceneContext) {
    const o = this.o;
    const k = this.k;
    const r = this.rng;
    this.t += dt;
    const t = this.t;

    // camera: travel, beat surge, bob (even px steps), roll (in render)
    if (ctx.audio.beat) this.surge = Math.max(this.surge, 0.5 + ctx.audio.beatStrength * 0.5);
    this.surge *= Math.exp(-dt / 0.6);
    const speed = o.camSpeed * k * (1 + this.surge * o.beatSurge);
    this.camX += speed * dt;
    this.px.update(dt, speed);
    const bob = Math.round((Math.sin((t * Math.PI * 2) / o.bobPeriod) * this.bobPx) / 2) * 2;
    this.horizonY = this.baseHorizon + bob;

    // big leaps on the beat; porpoising all the time
    this.sinceLeap += dt;
    this.globalCd -= dt;
    if (this.globalCd <= 0) {
      if (ctx.audio.beat && r.chance(o.leapChanceOnBeat * (0.6 + ctx.audio.beatStrength))) this.tryBigLeap(r.chance(0.35));
      else if (this.sinceLeap > o.maxQuiet) this.tryBigLeap(true);
    }

    for (const d of this.dolphins) {
      d.cooldown -= dt;
      const water = this.waterline(d.far, this.horizonY);
      if (!d.air) {
        // under water: drift around home, wait for the next surfacing
        d.x += (d.homeX + Math.sin(t * 0.25 + d.phase) * 14 * k - d.x) * Math.min(1, dt * 0.8);
        d.y = water + 8 * k;
        if ((d.nextHop -= dt) <= 0 && d.cooldown <= 0) {
          this.leap(d, false);
          d.nextHop = r.range(1.2, 3.5);
        }
        continue;
      }
      const g = o.gravity * k * (d.far ? 0.6 : 1);
      d.vy += g * dt;
      d.y += d.vy * dt;
      d.x += (d.far ? 7 : 14) * k * dt;
      const above = d.y < water;
      if (above !== d.wasAbove) {
        const big = Math.abs(d.vy) > 40 * k * (d.far ? 0.6 : 1);
        this.splash(d.x + (above ? 2 : -3) * k * (d.far ? 0.5 : 1), d.far, !above && big);
        d.wasAbove = above;
      }
      if (d.vy > 0 && d.y > water + (d.far ? 4 : 9) * k) d.air = false;
    }

    // droplets fall back into their own waterline; everything rides the swell
    const P = this.particles;
    P.update(dt, 0);
    const nearW = this.waterline(false, this.horizonY);
    const farW = this.waterline(true, this.horizonY);
    for (let i = 0; i < P.capacity; i++) {
      if (!P.alive[i] || P.vy[i] <= 0) continue;
      if (P.y[i] > (P.kind[i] === FAR_DROP ? farW : nearW)) P.kill(i);
    }
    for (const s of this.splashes) {
      if (!s.active) continue;
      s.anim.update(dt);
      if (s.anim.done) s.active = false;
    }
    if (!this.night) {
      for (const g of this.gulls) {
        g.anim.update(dt);
        g.x += g.vx * dt;
        if (g.x < -10 * k) g.x = this.WW + 8 * k;
        if (g.x > this.WW + 10 * k) g.x = -8 * k;
      }
    }
  }

  // ------------------------------------------------------------------ render
  render(g: CanvasRenderingContext2D) {
    const o = this.o;
    const k = this.k;
    const w = this.world.ctx;
    const WW = this.WW;
    const hy = this.horizonY;
    const t = this.t;

    // 1. sky (horizon-anchored), clouds, headland
    w.drawImage(this.sky.canvas as CanvasImageSource, 0, hy - this.skyH);
    if (hy - this.skyH > 0) {
      w.fillStyle = '#000';
      w.fillRect(0, 0, WW, hy - this.skyH);
    }
    for (let i = 0; i < this.clouds.length; i++) {
      this.clouds[i].y = hy - this.skyH + this.cloudY[i];
      this.px.draw(w, this.clouds[i]);
    }
    if (!this.night) {
      const flap = this.gullSheet.anim('flap');
      for (const gl of this.gulls)
        this.gullSheet.draw(w, flap, gl.anim.frame, gl.x, hy - this.skyH + gl.y + Math.sin(t * 1.4 + gl.x * 0.05) * 1.5 * k, 'base', gl.vx < 0);
    }
    this.headland.y = hy - this.headland.image.height;
    this.px.draw(w, this.headland);

    // 2. sea: row-scroll at perspective speeds
    const sea = this.sea.canvas as CanvasImageSource;
    const tw = this.seaTW;
    const rows = Math.min(this.seaRows, this.WH - hy);
    for (let rr = 0; rr < rows; rr++) {
      const off = (((this.camX * this.rowSpeed[rr]) % tw) + tw) % tw | 0;
      const y = hy + rr;
      const first = tw - off;
      w.drawImage(sea, off, rr, Math.min(first, WW), 1, 0, y, Math.min(first, WW), 1);
      if (first < WW) w.drawImage(sea, 0, rr, WW - first, 1, first, y, WW - first, 1);
    }

    // 3. sun/moon glitter column: fresh random dashes every frame
    let s = (this.seed = (this.seed * 1103515245 + 12345) >>> 0);
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const glitterRows = (this.WH - hy) * (this.night ? 0.45 : 0.62);
    for (let i = 0; i < o.glitter; i++) {
      const rr = Math.floor(Math.pow(rnd(), 1.4) * glitterRows) + 1;
      const pz = rr / (this.WH - hy);
      const spread = (4 + 40 * pz) * k * (this.night ? 0.6 : 1);
      const x = this.sunX + (rnd() - 0.5) * 2 * spread * (0.4 + 0.6 * rnd());
      const len = 1 + Math.floor(rnd() * (1 + 5 * pz) * k);
      w.fillStyle = this.tones[rnd() < 0.7 ? 3 : 2];
      w.fillRect(Math.round(x), hy + rr, len, 1);
    }

    // 4. dolphins (far, then near), clipped at their waterline
    for (const far of [true, false]) {
      const sheet = far ? this.farSheet : this.near;
      const leap = sheet.anim('leap');
      const water = this.waterline(far, hy);
      for (const d of this.dolphins) {
        if (d.far !== far || !d.air) continue;
        const deg = (Math.atan2(d.vy, (far ? 30 : 52) * k) * 180) / Math.PI;
        const frame = sheet.frameForAngle(leap, Math.max(-60, Math.min(60, deg)));
        sheet.drawAbove(w, leap, frame, d.x, d.y, water);
      }
      this.particles.render(w, this.tones, far ? FAR_DROP : NEAR_DROP);
    }
    const burst = this.splashSheet.anim('burst');
    const nearW = this.waterline(false, hy);
    for (const sp of this.splashes) if (sp.active) this.splashSheet.draw(w, burst, sp.anim.frame, sp.x, nearW);

    // 5. camera roll: one rotated nearest-neighbor blit of the world
    const roll = (o.roll * Math.sin((t * Math.PI * 2) / o.rollPeriod) + o.roll * 0.25 * Math.sin(t * 1.7)) * (Math.PI / 180);
    const q = Math.round(roll / 0.004) * 0.004; // tiny steps keep frames stable
    if (q === 0) {
      g.drawImage(this.world.canvas as CanvasImageSource, Math.round((this.W - WW) / 2), Math.round((this.H - this.WH) / 2));
      return;
    }
    g.save();
    g.imageSmoothingEnabled = false;
    g.translate(this.W / 2, this.H / 2);
    g.rotate(q);
    g.drawImage(this.world.canvas as CanvasImageSource, -WW / 2, -this.WH / 2);
    g.restore();
  }

  dispose() {
    this.dolphins = [];
  }
}

export const dolphinsScene: SceneFactory = {
  id: 'dolphins',
  title: 'Dolphins',
  create: () => new DolphinsScene(),
};
