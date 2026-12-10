import { Rng } from '../../core/rng';
import { Layer, bakeGlow } from '../../gfx/glow';
import { makeLayer } from '../../gfx/layer';
import { Parallax, TileLayer } from '../../gfx/parallax';
import { ParticlePool } from '../../gfx/particles';
import { blitImageData, dither, ditherGradient, parseColor, periodicNoise } from '../../gfx/pixels';
import { Animator, SpriteSheet } from '../../gfx/sprites';
import type { Scene, SceneContext, SceneFactory } from '../types';

/* =========================================================================
 * Dolphins: a pod swimming in an underwater cutaway, leaping on the beat,
 * under a striped sunset sun (day) or moon and stars (night).
 * Tweak everything here; per-install overrides: config.scenes.overrides.dolphins
 * ========================================================================= */
// Lengths are "design px" at the 320×100 OEL-density layout and scale with the
// internal height, so other resolutions keep the same composition.
const DEFAULTS = {
  pixelScale: 4,
  fps: 15, // stepped, frame-by-frame OEL feel (every 4th vsync at 60 Hz); 30/60 for smooth motion
  horizonY: 47,
  surfaceY: 60, // near waterline; below is the underwater cutaway
  cameraSpeed: 17, // px/s, foreground scroll
  podSize: 4,
  podSpread: [0.24, 0.78] as [number, number], // fraction of width the pod occupies
  swimDepth: [70, 85] as [number, number],
  leapHeight: [12, 30] as [number, number], // px above the surface at the apex
  gravity: 125, // px/s²
  leapVisualSpeed: 48, // horizontal speed used to derive the body pitch
  leapChanceOnBeat: 0.45,
  globalCooldown: 0.4, // s between any two leaps
  dolphinCooldown: 2.4, // s before the same dolphin leaps again
  maxQuiet: 4.5, // s without a leap → force one (works with silence too)
  pairChance: 0.3, // a second dolphin joins the leap
  bubbleInterval: [0.25, 0.8] as [number, number],
  stars: 48,
  gulls: 2,
  fish: 16,
  sunX: 0.7, // fraction of width
  sky: 'auto' as 'auto' | 'day' | 'night', // auto = follows day/night mode
};
type Opts = typeof DEFAULTS;

const enum DState {
  Swim,
  Air, // ballistic: rising from depth, airborne, and the first part of the dive
  Recover, // back under water, easing to swim depth
}

interface Dolphin {
  homeX: number;
  x: number;
  y: number;
  vy: number;
  state: DState;
  anim: Animator;
  cooldown: number;
  bubbleT: number;
  depth: number;
  phase: number;
  wasAbove: boolean;
}

interface Splash {
  active: boolean;
  x: number;
  anim: Animator;
}

const DROPLET = 0;
const BUBBLE = 1;

class DolphinsScene implements Scene {
  readonly id = 'dolphins';
  readonly title = 'Dolphins';
  readonly nowPlayingStrip = 'none' as const;
  pixelScale = DEFAULTS.pixelScale;
  targetFps = DEFAULTS.fps;

  private o: Opts = DEFAULTS;
  /** design px → internal px */
  private k = 1;
  private rng = new Rng(5);
  private dolphinSheet!: SpriteSheet;
  private splashSheet!: SpriteSheet;
  private gullSheet!: SpriteSheet;
  private W = 640;
  private H = 200;
  private night = false;

  // baked layers
  private sky!: Layer;
  private sunOrMoon!: Layer;
  private farSea!: Layer;
  private underwater!: Layer;
  private px!: Parallax;
  private L: Record<string, TileLayer> = {};
  private particleColors: string[] = [];
  private reflectColor = '';
  private starColors: string[] = [];
  private fishColor = '';

  // dynamic state
  private dolphins: Dolphin[] = [];
  private splashes: Splash[] = [];
  private particles = new ParticlePool(260);
  private stars = new Float32Array(0); // x, y, phase, rate (×4)
  private gulls: { x: number; y: number; vx: number; wait: number; anim: Animator }[] = [];
  private fish = new Float32Array(0); // dx, dy, phase (×3)
  private sinceLeap = 0;
  private globalCd = 0;
  private t = 0;

  async preload(ctx: SceneContext) {
    [this.dolphinSheet, this.splashSheet, this.gullSheet] = await Promise.all([
      ctx.assets.sheet('dolphin'),
      ctx.assets.sheet('splash'),
      ctx.assets.sheet('gull'),
    ]);
  }

  init(ctx: SceneContext) {
    const raw = { ...DEFAULTS, ...(ctx.overrides as Partial<Opts>) };
    this.W = ctx.width;
    this.H = ctx.height;
    // scale every design-px length to this resolution
    const k = (this.k = ctx.height / 100);
    const sc = (v: number) => v * k;
    this.o = {
      ...raw,
      horizonY: Math.round(sc(raw.horizonY)),
      surfaceY: Math.round(sc(raw.surfaceY)),
      cameraSpeed: sc(raw.cameraSpeed),
      swimDepth: [sc(raw.swimDepth[0]), sc(raw.swimDepth[1])],
      leapHeight: [sc(raw.leapHeight[0]), sc(raw.leapHeight[1])],
      gravity: sc(raw.gravity),
      leapVisualSpeed: sc(raw.leapVisualSpeed),
    };
    const o = this.o;
    this.targetFps = raw.fps;
    this.rng = new Rng(ctx.config.audio.seed + 11);
    const r = this.rng;

    // pod
    this.dolphins = [];
    for (let i = 0; i < o.podSize; i++) {
      const f = o.podSpread[0] + ((o.podSpread[1] - o.podSpread[0]) * (i + 0.5)) / o.podSize;
      const depth = r.range(o.swimDepth[0], o.swimDepth[1]);
      this.dolphins.push({
        homeX: f * this.W + r.range(-7, 7) * k,
        x: f * this.W,
        y: depth,
        vy: 0,
        state: DState.Swim,
        anim: new Animator(this.dolphinSheet.anim('swim'), r.range(0, 1)),
        cooldown: r.range(0.5, 2),
        bubbleT: r.range(0, 1),
        depth,
        phase: r.range(0, Math.PI * 2),
        wasAbove: false,
      });
    }
    this.splashes = Array.from({ length: 8 }, () => ({ active: false, x: 0, anim: new Animator(this.splashSheet.anim('burst')) }));

    this.stars = new Float32Array(o.stars * 4);
    for (let i = 0; i < o.stars; i++) {
      this.stars[i * 4] = r.range(0, this.W);
      this.stars[i * 4 + 1] = r.range(2, o.horizonY - 6 * k) * (r.chance(0.6) ? 0.6 : 1);
      this.stars[i * 4 + 2] = r.range(0, 6.28);
      this.stars[i * 4 + 3] = r.range(0.6, 2.5);
    }
    this.gulls = Array.from({ length: o.gulls }, (_, i) => ({
      x: this.W * (0.3 + i * 0.35),
      y: r.range(13, 30) * k,
      vx: -r.range(5, 11) * k,
      wait: 0,
      anim: new Animator(this.gullSheet.anim('flap'), r.range(0, 1)),
    }));
    this.fish = new Float32Array(o.fish * 3);
    for (let i = 0; i < o.fish; i++) {
      this.fish[i * 3] = r.range(-11, 11) * k;
      this.fish[i * 3 + 1] = r.range(-4, 4) * k;
      this.fish[i * 3 + 2] = r.range(0, 6.28);
    }
    this.bake(ctx);
  }

  onPaletteChange(ctx: SceneContext) {
    const camX = this.px?.cameraX ?? 0;
    const time = this.px?.time ?? 0;
    this.bake(ctx);
    this.px.cameraX = camX;
    this.px.time = time;
  }

  // ------------------------------------------------------------------ baking
  private bake(ctx: SceneContext) {
    const o = this.o;
    const p = ctx.palette;
    const ramp = p.ramp;
    const W = this.W, H = this.H;
    this.night = o.sky === 'night' || (o.sky === 'auto' && p.mode === 'night');
    const night = this.night;
    const rng = new Rng(77);

    this.dolphinSheet.prepare(p, [{ name: 'base' }, { name: 'deep', shift: -1 }]);
    this.splashSheet.prepare(p);
    this.gullSheet.prepare(p);
    this.particleColors = [ramp[7], ramp[6], ramp[5], ramp[4]];
    this.reflectColor = night ? ramp[4] : ramp[6];
    this.starColors = [ramp[3], ramp[5], ramp[7]];
    this.fishColor = ramp[2];

    const k = this.k;
    const u = (v: number) => Math.max(1, Math.round(v * k));

    // Sky: black with dithered glow bands above the horizon.
    this.sky = makeLayer(W, o.horizonY);
    const s = this.sky.ctx;
    s.fillStyle = '#000';
    s.fillRect(0, 0, W, o.horizonY);
    ditherGradient(s, 0, W, o.horizonY - u(24), o.horizonY - u(8), null, ramp[0]);
    ditherGradient(s, 0, W, o.horizonY - u(8), o.horizonY, ramp[0], night ? ramp[1] : ramp[2]);

    // Sun (striped, setting, dithered top→bottom) or moon, with a baked glow.
    if (!night) {
      const R = u(16);
      this.sunOrMoon = bakeGlow(R * 2, R * 2, u(6), (g) => {
        for (let y = 0; y < R * 2; y++) {
          const dy = y + 0.5 - R;
          const half = Math.sqrt(Math.max(0, R * R - dy * dy));
          // horizontal cut-out stripes that thicken toward the bottom
          const kk = (y - R * 0.5) / (R * 1.2);
          if (kk > 0 && y % 4 < 1 + kk * 2.6) continue;
          const lvl = 7 - (y / (R * 2)) * 2.4;
          for (let x = Math.round(R - half); x < Math.round(R + half); x++) {
            g.fillStyle = ramp[dither(x, y, lvl - Math.floor(lvl)) ? Math.ceil(lvl) : Math.floor(lvl)];
            g.fillRect(x, y, 1, 1);
          }
        }
      }, ramp[4], u(5), 0.8);
    } else {
      const R = u(6);
      this.sunOrMoon = bakeGlow(R * 2, R * 2, u(5), (g, pass) => {
        for (let y = 0; y < R * 2; y++) {
          const dy = y + 0.5 - R;
          const half = Math.sqrt(Math.max(0, R * R - dy * dy));
          for (let x = Math.round(R - half); x < Math.round(R + half); x++) {
            // terminator shading + a few dithered maria
            const shade = pass === 'core' ? 6 - Math.max(0, (x - R * 1.2) / R) * 3 - (((x * 7 + y * 13) % 11) < 3 ? 1.2 : 0) : 6;
            g.fillStyle = ramp[Math.max(3, Math.min(7, dither(x, y, shade % 1) ? Math.ceil(shade) : Math.floor(shade)))];
            g.fillRect(x, y, 1, 1);
          }
        }
      }, ramp[3], u(4), 0.7);
    }

    // Parallax tiles
    this.px = new Parallax(W);
    this.L = {};
    // clouds: long horizontal streaks, the 80s/90s way
    {
      const tw = u(480), th = u(32);
      const l = makeLayer(tw, th);
      const n = night ? 6 : 10;
      for (let i = 0; i < n; i++) {
        const cx = rng.range(0, tw), cy = rng.range(2, th - 3), len = rng.range(20, 70) * k;
        for (let kk = 0; kk < 3; kk++) {
          const w = len * (1 - kk * 0.28), y = Math.round(cy + kk * u(2));
          for (const off of [0, -tw, tw]) {
            const x0 = Math.round(cx - w / 2 + kk * u(4) + off);
            for (let x = x0; x < x0 + w; x++) {
              // dithered ends so streaks fade out
              const edge = Math.min(x - x0, x0 + w - x) / (w * 0.25);
              if (!dither(x, y, Math.min(1, edge))) continue;
              l.ctx.fillStyle = night ? ramp[1] : kk === 0 ? ramp[3] : ramp[2];
              l.ctx.fillRect(x, y, 1, 1);
            }
          }
        }
      }
      this.L.clouds = this.px.add({ image: l.canvas as never, y: u(5), factor: 0.05, drift: 1.5 * k });
    }
    // islands on the horizon, dither-shaded
    {
      const tw = u(640), th = u(17);
      const l = makeLayer(tw, th);
      const hill = periodicNoise(tw, 3, [[3, 1], [7, 0.5], [17, 0.25]]);
      for (let x = 0; x < tw; x++) {
        const v = hill(x);
        const h = v > 0.15 ? Math.round((v - 0.15) * 17 * k) : 0;
        for (let y = th - h; y < th; y++) {
          const t = (y - (th - h)) / Math.max(1, h);
          l.ctx.fillStyle = y === th - h && !night ? ramp[2] : dither(x, y, 1 - t) && !night ? ramp[2] : ramp[1];
          l.ctx.fillRect(x, y, 1, 1);
        }
      }
      this.L.islands = this.px.add({ image: l.canvas as never, y: o.horizonY - th, factor: 0.09 });
    }

    // Far sea band (static): perspective wave lines, denser toward the viewer.
    const bandH = o.surfaceY - o.horizonY;
    this.farSea = makeLayer(W, bandH);
    {
      const g = this.farSea.ctx;
      g.fillStyle = '#000';
      g.fillRect(0, 0, W, bandH);
      ditherGradient(g, 0, W, 0, bandH, ramp[0], ramp[1], 1.6);
      g.fillStyle = ramp[2];
      g.fillRect(0, 0, W, 1);
    }
    // shimmering dashes, two speeds
    for (const [i, factor, color] of [[0, 0.22, ramp[2]], [1, 0.4, ramp[4]]] as [number, number, string][]) {
      const tw = u(160);
      const l = makeLayer(tw, bandH);
      for (let n = 0; n < 40; n++) {
        const y = Math.floor(Math.pow(rng.next(), 0.7) * (bandH - 1)) + 1;
        const w = 1 + Math.round((y / bandH) * rng.range(1, 5) * k);
        l.ctx.fillStyle = color;
        const x = Math.round(rng.range(0, tw));
        l.ctx.fillRect(x, y, w, 1);
        if (x + w > tw) l.ctx.fillRect(x - tw, y, w, 1);
      }
      this.L['shimmer' + i] = this.px.add({ image: l.canvas as never, y: o.horizonY, factor });
    }

    // Underwater (static): dithered fade from the surface + faint light shafts.
    const uwH = H - o.surfaceY;
    this.underwater = makeLayer(W, uwH);
    {
      const g = this.underwater.ctx;
      g.fillStyle = '#000';
      g.fillRect(0, 0, W, uwH);
      ditherGradient(g, 0, W, 0, u(8), ramp[1], '#000', 0.8);
      const img = new ImageData(W, uwH);
      const d = img.data;
      const sh = parseColor(ramp[0]);
      const period = 45 * k;
      for (let y = 2; y < uwH; y++)
        for (let x = 0; x < W; x++) {
          const uu = ((x + y * 0.55) % period) / period;
          const inShaft = Math.sin(uu * Math.PI) ** 6 * (1 - y / uwH);
          if (inShaft > 0.05 && dither(x, y, inShaft * 0.9)) {
            const o4 = (y * W + x) * 4;
            d[o4] = sh[0];
            d[o4 + 1] = sh[1];
            d[o4 + 2] = sh[2];
            d[o4 + 3] = 255;
          }
        }
      blitImageData(g, img, 0, 0);
    }
    // seabed far: dithered rocks + kelp
    {
      const tw = u(480), th = u(23);
      const l = makeLayer(tw, th);
      const rock = periodicNoise(tw, 9, [[5, 1], [13, 0.6], [31, 0.3]]);
      for (let x = 0; x < tw; x++) {
        const h = Math.round((4 + rock(x) * 3.5) * k);
        for (let y = th - h; y < th; y++) {
          l.ctx.fillStyle = dither(x, y, 0.35) ? ramp[2] : ramp[1];
          l.ctx.fillRect(x, y, 1, 1);
        }
      }
      for (let n = 0; n < 22; n++) {
        const x0 = rng.range(0, tw), h = rng.range(7, 19) * k, ph = rng.range(0, 6);
        l.ctx.fillStyle = rng.chance(0.5) ? ramp[1] : ramp[2];
        for (let y = 0; y < h; y++) {
          const x = Math.round(x0 + Math.sin(y * 0.5 / k + ph) * k);
          l.ctx.fillRect(((x % tw) + tw) % tw, th - u(3) - y, 1, 1);
        }
      }
      this.L.seabedFar = this.px.add({ image: l.canvas as never, y: H - th, factor: 0.4 });
    }
    // surface strips (back = dim + slower, front = bright crest with foam)
    const strip = (tw: number, th: number, crestY: number, amp: number, seed: number, crest: string, foam: string | null, under: string) => {
      const l = makeLayer(tw, th);
      const wave = periodicNoise(tw, seed, [[4, 1], [9, 0.45], [20, 0.2]]);
      for (let x = 0; x < tw; x++) {
        const y = Math.round(crestY + wave(x) * amp);
        l.ctx.fillStyle = under;
        for (let kk = 1; kk < 4; kk++) if (dither(x, y + kk, 1 - (kk - 1) / 3)) l.ctx.fillRect(x, y + kk, 1, 1);
        l.ctx.fillStyle = crest;
        l.ctx.fillRect(x, y, 1, 1);
        if (foam && wave(x) < -0.5) {
          l.ctx.fillStyle = foam;
          l.ctx.fillRect(x, y - 1, 1, 1);
        }
      }
      return l;
    };
    this.L.surfaceBack = this.px.add({ image: strip(u(160), u(8), u(3), 1.5 * k, 21, ramp[3], null, ramp[1]).canvas as never, y: o.surfaceY - u(4), factor: 0.7, bobAmp: 0.4 * k, bobHz: 0.35 });
    this.L.surfaceFront = this.px.add({ image: strip(u(160), u(8), u(3), 1.8 * k, 33, ramp[5], ramp[7], ramp[2]).canvas as never, y: o.surfaceY - u(3), factor: 1, bobAmp: 0.5 * k, bobHz: 0.27 });
    // near seabed silhouette (foreground)
    {
      const tw = u(640), th = u(10);
      const l = makeLayer(tw, th);
      const rock = periodicNoise(tw, 41, [[6, 1], [19, 0.5], [43, 0.25]]);
      for (let x = 0; x < tw; x++) {
        const h = Math.max(0, Math.round((2.5 + rock(x) * 5) * k));
        l.ctx.fillStyle = ramp[0];
        l.ctx.fillRect(x, th - h, 1, h);
        if (h > 1) {
          l.ctx.fillStyle = ramp[1];
          l.ctx.fillRect(x, th - h, 1, 1);
        }
      }
      this.L.seabedNear = this.px.add({ image: l.canvas as never, y: H - th, factor: 1.15 });
    }
  }

  // ------------------------------------------------------------------ update
  private startLeap(d: Dolphin) {
    const o = this.o;
    const apex = o.surfaceY - this.rng.range(o.leapHeight[0], o.leapHeight[1]);
    d.vy = -Math.sqrt(2 * o.gravity * Math.max(10, d.y - apex));
    d.state = DState.Air;
    d.cooldown = o.dolphinCooldown + this.rng.range(0, 1.5);
    d.wasAbove = false;
    this.sinceLeap = 0;
    this.globalCd = o.globalCooldown;
  }

  private tryLeap(force: boolean) {
    const ready = this.dolphins.filter((d) => d.state === DState.Swim && d.cooldown <= 0);
    if (!ready.length) return;
    const a = this.rng.pick(ready);
    this.startLeap(a);
    if (ready.length > 1 && (force || this.rng.chance(this.o.pairChance))) {
      const b = ready.filter((d) => d !== a).sort((p, q) => Math.abs(p.homeX - a.homeX) - Math.abs(q.homeX - a.homeX))[0];
      b.y = Math.max(b.y, a.y); // fly in formation
      this.startLeap(b);
      b.vy = a.vy * this.rng.range(0.94, 1.02);
    }
  }

  private splashAt(x: number, big: boolean) {
    const r = this.rng;
    const n = big ? 16 : 7;
    for (let i = 0; i < n; i++) {
      this.particles.spawn({
        x: x + r.range(-3, 3) * this.k,
        y: this.o.surfaceY - 1,
        vx: r.range(-20, 20) * this.k,
        vy: -r.range(big ? 30 : 15, big ? 75 : 45) * this.k,
        gravity: this.o.gravity * 1.2,
        life: 1.5,
        size: 1,
        color: r.int(0, 2),
        kind: DROPLET,
      });
    }
    if (big) {
      const s = this.splashes.find((q) => !q.active);
      if (s) {
        s.active = true;
        s.x = x;
        s.anim.time = 0;
      }
      for (let i = 0; i < 8; i++) this.spawnBubble(x + r.range(-4, 4) * this.k, this.o.surfaceY + r.range(2, 10) * this.k, true);
    }
  }

  private spawnBubble(x: number, y: number, big = false) {
    const r = this.rng;
    this.particles.spawn({
      x,
      y,
      vx: r.range(-3, 3) * this.k,
      vy: -r.range(7, 15) * this.k,
      drag: 0.3,
      life: 4,
      size: 1,
      color: big ? 2 : 3,
      kind: BUBBLE,
    });
  }

  update(dt: number, ctx: SceneContext) {
    const o = this.o;
    const r = this.rng;
    this.t += dt;
    const scroll = o.cameraSpeed * dt;
    this.px.update(dt, o.cameraSpeed);

    // leap triggers: on the beat, plus a fallback so silence still has life
    this.sinceLeap += dt;
    this.globalCd -= dt;
    if (this.globalCd <= 0) {
      if (ctx.audio.beat && r.chance(o.leapChanceOnBeat * (0.6 + ctx.audio.beatStrength))) this.tryLeap(false);
      else if (this.sinceLeap > o.maxQuiet) this.tryLeap(true);
    }

    for (const d of this.dolphins) {
      d.cooldown -= dt;
      const wasAbove = d.y < o.surfaceY;
      switch (d.state) {
        case DState.Swim: {
          const target = d.depth + Math.sin(this.t * 0.8 + d.phase) * 2 * this.k;
          d.y += (target - d.y) * Math.min(1, dt * 2);
          d.x += (d.homeX + Math.sin(this.t * 0.21 + d.phase) * 9 * this.k - d.x) * Math.min(1, dt * 1.5);
          d.anim.update(dt);
          break;
        }
        case DState.Air:
          d.vy += o.gravity * dt;
          d.y += d.vy * dt;
          d.x += 5 * this.k * dt;
          if (d.vy > 0 && d.y > o.surfaceY + 3 * this.k) d.state = DState.Recover;
          break;
        case DState.Recover: {
          // water drag + buoyancy spring back to cruising depth
          d.vy *= Math.exp(-dt * 3.2);
          d.vy += (d.depth - d.y) * 5 * dt;
          d.y += d.vy * dt;
          d.x += (d.homeX - d.x) * Math.min(1, dt * 0.8);
          if (Math.abs(d.vy) < 7 * this.k && Math.abs(d.y - d.depth) < 2.5 * this.k) {
            d.state = DState.Swim;
            d.anim.play(this.dolphinSheet.anim('swim'));
          }
          break;
        }
      }
      const above = d.y < o.surfaceY;
      if (above !== wasAbove) this.splashAt(d.x + (above ? 3 : -2) * this.k, !above);
      if (!above && (d.bubbleT -= dt) <= 0) {
        d.bubbleT = r.range(o.bubbleInterval[0], o.bubbleInterval[1]);
        this.spawnBubble(d.x + 2 * this.k, d.y - 2 * this.k);
      }
    }

    // particles: droplets die in the water, bubbles pop at the surface
    const P = this.particles;
    P.update(dt, scroll);
    for (let i = 0; i < P.capacity; i++) {
      if (!P.alive[i]) continue;
      if (P.kind[i] === DROPLET && P.vy[i] > 0 && P.y[i] > o.surfaceY) P.kill(i);
      else if (P.kind[i] === BUBBLE) {
        P.x[i] += Math.sin(P.age[i] * 7 + i) * 0.12 * this.k;
        if (P.y[i] < o.surfaceY + 1) P.kill(i);
      }
    }
    for (const s of this.splashes) {
      if (!s.active) continue;
      s.x -= scroll;
      s.anim.update(dt);
      if (s.anim.done) s.active = false;
    }
    if (!this.night) {
      for (const gl of this.gulls) {
        gl.anim.update(dt);
        if (gl.wait > 0) {
          gl.wait -= dt;
          continue;
        }
        gl.x += gl.vx * dt;
        if (gl.x < -10 * this.k) {
          gl.x = this.W + 10 * this.k;
          gl.y = r.range(12, 32) * this.k;
          gl.vx = -r.range(5, 12) * this.k;
          gl.wait = r.range(2, 10);
        }
      }
    }
  }

  // ------------------------------------------------------------------ render
  render(g: CanvasRenderingContext2D) {
    const o = this.o;
    const W = this.W;
    const t = this.t;
    const px = this.px;
    const L = this.L;

    g.drawImage(this.sky.canvas as CanvasImageSource, 0, 0);
    if (this.night) this.renderStars(g);
    const sm = this.sunOrMoon.canvas as CanvasImageSource & { width: number; height: number };
    const sunX = Math.round(W * o.sunX - sm.width / 2);
    const sunY = this.night ? 6 * this.k : o.horizonY - sm.height / 2 - 2 * this.k; // partly set below the horizon
    g.drawImage(sm, sunX, Math.round(sunY));
    px.draw(g, L.clouds);
    px.draw(g, L.islands);
    g.drawImage(this.farSea.canvas as CanvasImageSource, 0, o.horizonY);
    px.draw(g, L.shimmer0);
    px.draw(g, L.shimmer1);
    // sun/moon reflection column
    g.fillStyle = this.reflectColor;
    const cx = W * o.sunX;
    const bandH = o.surfaceY - o.horizonY;
    for (let y = 2; y < bandH - 1; y += 2) {
      const w = (2 + y * 0.9) * (0.55 + 0.45 * Math.sin(t * 2.3 + y * 1.7));
      g.fillRect(Math.round(cx - w / 2 + Math.sin(t * 1.1 + y)), o.horizonY + y, Math.round(w), 1);
    }
    g.drawImage(this.underwater.canvas as CanvasImageSource, 0, o.surfaceY);
    px.draw(g, L.seabedFar);
    this.renderFish(g);
    px.draw(g, L.surfaceBack);
    this.particles.render(g, this.particleColors, BUBBLE);

    const sheet = this.dolphinSheet;
    const swim = sheet.anim('swim');
    const leap = sheet.anim('leap');
    for (const d of this.dolphins) {
      let anim = swim;
      let frame = d.anim.frame;
      if (d.state !== DState.Swim) {
        anim = leap;
        const deg = (Math.atan2(d.vy, o.leapVisualSpeed) * 180) / Math.PI;
        frame = sheet.frameForAngle(leap, Math.max(-60, Math.min(60, deg)));
      }
      const top = d.y - sheet.manifest.anchor[1];
      if (top >= o.surfaceY) sheet.draw(g, anim, frame, d.x, d.y, 'deep');
      else if (top + sheet.frameH <= o.surfaceY) sheet.draw(g, anim, frame, d.x, d.y, 'base');
      else sheet.drawSplit(g, anim, frame, d.x, d.y, o.surfaceY, 'base', 'deep');
    }

    px.draw(g, L.surfaceFront);
    px.draw(g, L.seabedNear);
    const burst = this.splashSheet.anim('burst');
    for (const s of this.splashes) if (s.active) this.splashSheet.draw(g, burst, s.anim.frame, s.x, o.surfaceY);
    this.particles.render(g, this.particleColors, DROPLET);
    if (!this.night) {
      const flap = this.gullSheet.anim('flap');
      for (const gl of this.gulls) if (gl.wait <= 0) this.gullSheet.draw(g, flap, gl.anim.frame, gl.x, gl.y + Math.sin(t * 1.3 + gl.y) * 1.5 * this.k, 'base', true);
    }
  }

  private renderStars(g: CanvasRenderingContext2D) {
    const s = this.stars;
    const t = this.t;
    for (let i = 0; i < s.length; i += 4) {
      const tw = Math.sin(t * s[i + 3] + s[i + 2]);
      g.fillStyle = this.starColors[tw > 0.8 ? 2 : tw > -0.2 ? 1 : 0];
      g.fillRect(s[i] | 0, s[i + 1] | 0, 1, 1);
    }
  }

  private renderFish(g: CanvasRenderingContext2D) {
    const t = this.t;
    const span = this.W + 160;
    const cx = this.W + 80 - ((t * 8 * this.k) % span);
    const cy = this.H * 0.76 + Math.sin(t * 0.4) * 5 * this.k;
    g.fillStyle = this.fishColor;
    const f = this.fish;
    for (let i = 0; i < f.length; i += 3) {
      const x = cx + f[i] + Math.sin(t * 1.7 + f[i + 2]) * this.k;
      const y = cy + f[i + 1] + Math.sin(t * 2.3 + f[i + 2]) * 0.7 * this.k;
      g.fillRect(Math.round(x), Math.round(y), 1, 1);
    }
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
