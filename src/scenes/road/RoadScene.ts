import { Rng } from '../../core/rng';
import { measure, prepareText } from '../../gfx/dotfont';
import { DotPanel } from '../../gfx/dotpanel';
import { makeLayer } from '../../gfx/layer';
import { Palette, RGB, mixRgb, rgbToCss } from '../../gfx/palettes';
import { RoadColors, RoadRenderer, RoadStyle, RoadTrack, SEG } from '../../gfx/road3d';
import { SpriteAnimation, SpriteSheet, VariantSpec } from '../../gfx/sprites';
import type { Scene, SceneContext } from '../types';

type Layer = ReturnType<typeof makeLayer>;

/** Prop frame indices in props3d.png (see tools/sprites/props3d.ts). */
export const PROP = {
  pine: 0, oak: 1, chevron: 2, post: 3, lamp: 4, rock: 5, stand: 6, billboard: 7, palm: 8, barrier: 9,
  crowd: 10, crowd2: 11, flag: 12, flag2: 13, bush: 14, fence: 15, stand2: 16, lampOff: 17,
} as const;
/** Props with a second frame the scene flips to (cheering crowds, fluttering flags). */
const ALT_FRAME: Record<number, number> = { [PROP.stand]: PROP.stand2, [PROP.crowd]: PROP.crowd2, [PROP.flag]: PROP.flag2 };
const ALT_RATE: Record<number, number> = { [PROP.stand]: 2.2, [PROP.crowd]: 3.4, [PROP.flag]: 6 };

type Sky = 'sunset' | 'dusk' | 'night';

export interface RoadSceneConfig {
  id: string;
  title: string;
  bike: 'touring' | 'bagger' | 'gp';
  fps: number;
  /** Speed range, world units / s (1 segment = 200). */
  speed: [number, number];
  /** How much curves slow you down (0..1). */
  cornerBrake: number;
  /** Lean per unit of curve × speed. */
  leanGain: number;
  style: RoadStyle;
  /** Lateral line: 'racing' swings outside-inside-outside; a number = hold that lane offset. */
  line: 'racing' | number;
  rivals: number;
  /** Rival pace relative to the player (spread). */
  rivalPace: [number, number];
  sky: Sky;
  /** Follow the display's day/night mode: `sky` by day, a moonlit night (headlight on) by night. */
  autoNight?: boolean;
  mountains: { height: number; roughness: number; layers: number };
  /** A dark band of treetops just behind the road edge. */
  treeline?: boolean;
  /** Drifting cloud bands. */
  clouds?: number;
  /** Seabirds crossing the sky. */
  birds?: number;
  /** Rumble strip colours: kerb-style (bright / dark) or subtle shoulder. */
  kerbs: boolean;
  /** Sparks when leaned over hard: 'boards' (bagger floorboards), 'knee' (GP knee slider / peg). */
  sparks?: 'boards' | 'knee';
  /** How far the racing line swings across the road (1 = full width of the line). */
  lineSwing?: number;
  hud: 'race' | 'touring';
  mphPerUnit: number;
  build(track: RoadTrack, rng: Rng): void;
}

interface Rider {
  z: number;
  x: number;
  xOff: number;
  v: number;
  pace: number;
  phase: number;
  lean: number;
  brake: number;
  variant: string;
}

const SPARKS = 160;
const GLOWS = 96;
const PUFFS = 24;

/**
 * A chase-cam ride on the pseudo-3D road. Subclassed only through config
 * (see roadScenes.ts): touring ride, bagger race, GP race.
 */
export class RoadScene implements Scene {
  readonly id: string;
  readonly title: string;
  targetFps: number;
  readonly nowPlayingStrip = 'top' as const;
  pixelScale = 2;

  private W = 640;
  private H = 200;
  private road!: RoadRenderer;
  private track!: RoadTrack;
  private bikeSheet!: SpriteSheet;
  private propSheet!: SpriteSheet;
  private gullSheet!: SpriteSheet;
  private bikeAnim!: SpriteAnimation;
  private brakeAnim!: SpriteAnimation;
  private propAnim!: SpriteAnimation;
  private gullAnim!: SpriteAnimation;
  private sky!: Layer;
  private clouds: Layer | null = null;
  private hills: Layer[] = [];
  private beam: Layer | null = null;
  private glow!: Layer; // soft round light, accent colour (tail lights)
  private flare!: Layer; // soft round light, hot colour (floodlights)
  private puff!: Layer;
  private rng = new Rng(3);
  private skyKind: Sky = 'sunset';
  private night = false;
  private stars: Float32Array = new Float32Array(0); // x, y, phase triples (twinklers)
  private starColor = '';
  private sparkColors: string[] = [];

  private camZ = 0;
  private v = 0;
  private px = 0; // player lateral (road half-widths)
  private lean = 0;
  private braking = 0;
  private bgX = 0;
  private t = 0;
  private sPlayer = 0.01;
  /** World distance from the camera to the player's bike (the bike is drawn at a fixed screen spot). */
  private zP = 900;
  /** Low-passed curvature, so the skyline and racing line move smoothly instead of segment by segment. */
  private curveSm = 0;
  private near: Rider[] = [];
  private riders: Rider[] = [];
  private tmp = { x: 0, y: 0, s: 0 };
  private hud: DotPanel | null = null;
  private hudL = '';
  private hudR = '';
  private hudKey = '';
  private trip = 0;

  // sparks + smoke (struct of arrays, no allocation per frame)
  private sx = new Float32Array(SPARKS);
  private sy = new Float32Array(SPARKS);
  private svx = new Float32Array(SPARKS);
  private svy = new Float32Array(SPARKS);
  private sl = new Float32Array(SPARKS);
  private sNext = 0;
  private sparkAcc = 0;
  private fx = new Float32Array(PUFFS);
  private fy = new Float32Array(PUFFS);
  private fl = new Float32Array(PUFFS);
  private fNext = 0;
  private puffAcc = 0;
  // additive lights queued during the sprite pass, drawn in one blend-mode switch
  private gx = new Float32Array(GLOWS);
  private gy = new Float32Array(GLOWS);
  private gs = new Float32Array(GLOWS);
  private ga = new Float32Array(GLOWS);
  private gk = new Uint8Array(GLOWS); // 0 = tail light, 1 = floodlight
  private gn = 0;

  constructor(private cfg: RoadSceneConfig) {
    this.id = cfg.id;
    this.title = cfg.title;
    this.targetFps = cfg.fps;
  }

  async preload(ctx: SceneContext) {
    [this.bikeSheet, this.propSheet, this.gullSheet] = await Promise.all([ctx.assets.sheet('bikes'), ctx.assets.sheet('props3d'), ctx.assets.sheet('gull')]);
  }

  init(ctx: SceneContext) {
    const cfg = this.cfg;
    const ov = ctx.overrides as { fps?: number; rivals?: number };
    this.targetFps = ov.fps ?? cfg.fps;
    this.W = ctx.width;
    this.H = ctx.height;
    this.rng = new Rng(ctx.config.audio.seed + cfg.id.length * 31);
    this.track = new RoadTrack();
    cfg.build(this.track, new Rng(cfg.id.length * 977));
    this.track.finish();
    this.bikeAnim = this.bikeSheet.anim(cfg.bike);
    this.brakeAnim = this.bikeSheet.anim(`${cfg.bike}_brake`);
    this.propAnim = this.propSheet.anim('prop');
    this.gullAnim = this.gullSheet.anim('flap');
    this.road = new RoadRenderer(this.W, this.H, cfg.style, this.colors(ctx.palette));
    this.road.horizon = Math.round(this.H * 0.42);
    this.road.drawDistance = 135;
    // scale at which a bike sprite is drawn 1:1: the road row just above the bottom
    this.sPlayer = (this.H - 5 - this.road.horizon) / (this.road.camHeight * (this.W / 2));
    this.zP = this.road.camDepth / this.sPlayer;
    this.bake(ctx);
    this.v = (cfg.speed[0] + cfg.speed[1]) / 2;
    this.camZ = 0;
    this.px = typeof cfg.line === 'number' ? cfg.line : 0;
    this.riders = [];
    this.sl.fill(0);
    this.fl.fill(0);
    const n = ov.rivals ?? cfg.rivals;
    for (let i = 0; i < n; i++) {
      this.riders.push({
        z: typeof cfg.line === "number" ? SEG * (12 + i * 7 + this.rng.next() * 5) : this.zP + SEG * ((i - n * 0.45) * 7 + 4),
        x: 0,
        xOff: (this.rng.next() - 0.5) * (typeof cfg.line === 'number' ? 0.3 : 0.7),
        v: this.v,
        pace: cfg.rivalPace[0] + this.rng.next() * (cfg.rivalPace[1] - cfg.rivalPace[0]),
        phase: this.rng.next() * 10,
        lean: 0,
        brake: 0,
        variant: i % 2 ? 'dark' : 'base',
      });
    }
  }

  /** Sky to draw: the config's, or night when following day/night; `o.sky` overrides. */
  private resolveSky(ctx: SceneContext): Sky {
    const forced = (ctx.overrides as { sky?: Sky }).sky;
    if (forced) return forced;
    if (this.cfg.autoNight && ctx.palette.mode === 'night') return 'night';
    return this.cfg.sky;
  }

  /** Sky colour right at the horizon: what distant road and hills fade into. */
  private horizonRGB(p: Palette, sky: Sky): RGB {
    const r = p.rampRGB;
    if (sky === 'sunset') return mixRgb(r[3], r[4], 0.4);
    if (sky === 'dusk') return mixRgb(r[1], r[2], 0.6);
    return mixRgb([0, 0, 0], r[1], 0.5);
  }

  private colors(p: Palette, sky: Sky = this.cfg.sky): RoadColors {
    const r = p.rampRGB;
    const kerb = this.cfg.kerbs;
    const K: RGB = [0, 0, 0];
    const dark = sky === 'night';
    return {
      grass: dark ? [mixRgb(K, r[0], 0.7), K] : [r[0], mixRgb(K, r[0], 0.35)],
      road: dark ? [mixRgb(K, r[1], 0.8), mixRgb(K, r[1], 0.65)] : [r[1], mixRgb(r[1], r[0], 0.4)],
      rumble: kerb ? [r[6], r[2]] : [r[2], r[1]],
      lane: r[5],
      edge: r[4],
      fog: this.horizonRGB(p, sky),
      fogStart: sky === 'night' ? 0.25 : 0.35,
      lit: r[5],
    };
  }

  private bake(ctx: SceneContext) {
    const pal = ctx.palette;
    const { W, H } = this;
    const hz = this.road.horizon;
    const cfg = this.cfg;
    const rgb = pal.rampRGB;
    const sky = (this.skyKind = this.resolveSky(ctx));
    this.night = sky === 'night';
    const horizon = this.horizonRGB(pal, sky);

    // ---- sky: dithered gradient to the horizon, sun / moon, stars
    const L = makeLayer(W, H);
    const img = new ImageData(W, H);
    const d = img.data;
    const top = sky === 'night' ? 0.35 : sky === 'dusk' ? 1.9 : 3.6;
    const sunX = W * 0.6, sunY = hz - H * 0.17, sunR = H * 0.2;
    const moonX = W * 0.22, moonY = hz * 0.42, moonR = H * 0.07;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const k = Math.min(1, y / (hz + 6));
        let lvl = Math.pow(k, 2.0) * top;
        if (sky === 'sunset') {
          // sun: a big disc on the horizon, cut by slats that thicken toward the bottom
          const dd = Math.hypot(x - sunX, (y - sunY) * 1.04);
          if (dd < sunR) {
            const vt = (y - (sunY - sunR)) / (2 * sunR); // 0 at the top … 1 at the bottom
            const v = 1 - vt;
            const gap = 1 + Math.round(Math.max(0, vt - 0.45) * 9);
            const slat = vt > 0.45 && (y - Math.floor(sunY) + 800) % 8 < gap;
            lvl = slat ? lvl * 0.9 : 7.2 - (dd / sunR) * 1.4 - (1 - v) * 0.4;
          } else {
            // halo + a warm band along the horizon
            lvl += Math.max(0, 1.6 - dd / sunR) * 1.5 + Math.max(0, 1 - Math.abs(y - hz) / 16) * 0.6;
          }
        } else if (sky === 'night') {
          // moon with a soft halo and a few maria
          const dd = Math.hypot(x - moonX, y - moonY);
          if (dd < moonR) {
            const mx = (x - moonX) / moonR, my = (y - moonY) / moonR;
            const mare = Math.hypot(mx + 0.25, my - 0.1) < 0.28 || Math.hypot(mx - 0.3, my + 0.3) < 0.18 || Math.hypot(mx - 0.1, my - 0.45) < 0.14;
            lvl = (mare ? 5.4 : 6.6) - (mx + my) * 0.4;
          } else lvl += Math.max(0, 1 - dd / (moonR * 3.5)) * 1.6;
        } else {
          lvl += Math.max(0, 1 - Math.abs(y - hz) / 30) * 0.8;
        }
        const lo = Math.max(0, Math.min(7, Math.floor(lvl)));
        const up = (lvl - lo) * 64 > BAYER8[(y & 7) * 8 + (x & 7)] + 0.5 ? 1 : 0;
        const li = Math.min(7, lo + up);
        const c = li === 0 ? ZERO : rgb[li];
        const o = (y * W + x) * 4;
        d[o] = c[0];
        d[o + 1] = c[1];
        d[o + 2] = c[2];
        d[o + 3] = 255;
      }
    const r = new Rng(5);
    if (sky !== 'sunset') {
      for (let i = 0; i < (sky === 'night' ? 220 : 90); i++) {
        const x = Math.floor(r.next() * W), y = Math.floor(r.next() * hz * 0.85);
        if (sky === 'night' && Math.hypot(x - moonX, y - moonY) < moonR * 1.6) continue;
        const c = rgb[r.next() < 0.15 ? 6 : r.next() < 0.5 ? 4 : 3];
        const o = (y * W + x) * 4;
        d[o] = c[0];
        d[o + 1] = c[1];
        d[o + 2] = c[2];
      }
    }
    L.ctx.putImageData(img, 0, 0);
    this.sky = L;
    // twinkling stars drawn live
    const nTw = sky === 'sunset' ? 0 : sky === 'dusk' ? 10 : 26;
    this.stars = new Float32Array(nTw * 3);
    for (let i = 0; i < nTw; i++) {
      this.stars[i * 3] = Math.floor(r.next() * W);
      this.stars[i * 3 + 1] = Math.floor(r.next() * hz * 0.7);
      this.stars[i * 3 + 2] = r.next() * 10;
    }
    this.starColor = pal.ramp[7];

    // ---- clouds: soft horizontal streaks, tileable (period 2W), drifting
    this.clouds = null;
    if (cfg.clouds && sky !== 'night') {
      const P = W * 2;
      const CH = hz;
      const C = makeLayer(P, CH);
      const id = new ImageData(P, CH);
      const cd = id.data;
      const cr = new Rng(91);
      for (let i = 0; i < cfg.clouds; i++) {
        const cx = cr.next() * P, cy = CH * (0.18 + cr.next() * 0.62);
        const len = W * (0.2 + cr.next() * 0.35), th = 2 + cr.next() * 5;
        const lit = sky === 'sunset' ? (cy > sunY - sunR ? 5.2 : 4.4) : 2.6;
        for (let y = Math.floor(cy - th * 2); y < cy + th * 2; y++)
          for (let dx = -len; dx < len; dx++) {
            const x = Math.floor((((cx + dx) % P) + P) % P);
            const u = dx / len, v = (y - cy) / th;
            const f = 1 - u * u - v * v * (0.6 + 0.4 * Math.sin(dx * 0.05 + i));
            if (f <= 0 || y < 0 || y >= CH) continue;
            // underside darker (backlit by the low sun), top edge bright
            const lvl = sky === 'sunset' ? (v > 0.2 ? 1.6 + f : lit * Math.min(1, f * 1.6)) : lit * f + 0.6;
            if (f < 0.25 && ((x + y) & 1)) continue; // feathered edge
            const li = Math.max(1, Math.min(7, Math.round(lvl + (BAYER8[(y & 7) * 8 + (x & 7)] / 64 - 0.5))));
            const c = rgb[li];
            const o = (y * P + x) * 4;
            cd[o] = c[0];
            cd[o + 1] = c[1];
            cd[o + 2] = c[2];
            cd[o + 3] = 255;
          }
      }
      C.ctx.putImageData(id, 0, 0);
      this.clouds = C;
    }

    // ---- mountain / hill silhouettes (+ optional treeline), horizontally tileable (period 2W)
    this.hills = [];
    const P = W * 2;
    const m = cfg.mountains;
    const layers = m.layers + (cfg.treeline ? 1 : 0);
    for (let layer = 0; layer < layers; layer++) {
      const trees = cfg.treeline && layer === layers - 1;
      const far = layer === 0 && !trees;
      const hMax = trees ? Math.round(H * 0.09) : Math.round(H * m.height * (far ? 1 : 0.6));
      const Lh = makeLayer(P, hMax + 2);
      const id = new ImageData(P, hMax + 2);
      const dd = id.data;
      const rr = new Rng(40 + layer);
      const waves: [number, number, number][] = [];
      for (let k = 0; k < 6; k++) waves.push([1 + Math.floor(rr.next() * (2 + k * 3 * m.roughness)), rr.next() * Math.PI * 2, 1 / (k + 1.2)]);
      const norm = waves.reduce((a, w) => a + w[2], 0);
      // haze: farther layers are mixed toward the horizon colour
      const haze = far ? 0.55 : trees ? 0 : 0.25;
      const fogC = (c: RGB) => mixRgb(c, horizon, haze);
      for (let x = 0; x < P; x++) {
        let h = 0;
        for (const [f, ph, a] of waves) h += Math.sin((x / P) * Math.PI * 2 * f + ph) * a;
        let topH: number;
        if (trees) {
          // pine tips: a sawtooth of varying height on a rolling base
          const pitch = 7 + ((x * 13) % 5);
          const tip = 1 - Math.abs(((x % pitch) / pitch) * 2 - 1);
          topH = Math.round(hMax * (0.35 + 0.2 * (h / norm) + 0.45 * tip * (0.6 + 0.4 * Math.sin(x * 0.37))));
        } else topH = Math.round(hMax * (0.55 + 0.45 * (h / norm)));
        for (let y = hMax + 1 - topH; y < hMax + 2; y++) {
          const depth = y - (hMax + 1 - topH);
          let c: RGB;
          if (trees) c = depth === 0 ? (this.night ? rgb[1] : rgb[2]) : ZERO;
          else if (depth === 0) c = fogC(rgb[far ? 3 : 4]);
          else {
            // lit faces: ridges catch the light on the left slope
            const slope = Math.sin((x / P) * Math.PI * 2 * waves[1][0] + waves[1][1]);
            const lvl = (far ? 1.6 : 0.9) + (slope > 0.3 && depth < 10 ? 0.8 : 0) - depth * 0.03;
            const li = Math.max(0, Math.min(7, Math.round(lvl + BAYER8[(y & 7) * 8 + (x & 7)] / 64 - 0.5)));
            c = fogC(li === 0 ? ZERO : rgb[li]);
          }
          const o = (y * P + x) * 4;
          dd[o] = c[0];
          dd[o + 1] = c[1];
          dd[o + 2] = c[2];
          dd[o + 3] = 255;
        }
      }
      Lh.ctx.putImageData(id, 0, 0);
      this.hills.push(Lh);
    }

    // ---- lights: soft round glows (tail lights, floodlights), smoke puff
    this.glow = radial(32, rgbFromCss(pal.accent), 1);
    this.flare = radial(64, rgbFromCss(pal.hot), 0.9);
    this.puff = radial(24, rgb[3], 0.8);
    // headlight beam on the road (night): a dithered cone, drawn additively
    this.beam = null;
    if (this.night && cfg.bike === 'touring') {
      const B = makeLayer(W * 2, H);
      const bimg = new ImageData(W * 2, H);
      const bd = bimg.data;
      const bx = W, y0 = H - 46, y1 = hz + 10;
      for (let y = y1; y < H; y++) {
        const t = (y - y1) / (y0 - y1); // 0 far … 1 at the bike
        const half = W * (0.06 + 0.34 * (1 - t)) * (0.4 + 0.6 * Math.min(1, t * 3 + 0.2));
        for (let x = Math.floor(bx - half); x < bx + half; x++) {
          const u = (x - bx) / half;
          let k = (1 - u * u) * Math.min(1, t * 1.6) * (t > 1 ? Math.max(0, 1 - (y - y0) / 30) : 1);
          k *= 0.55 + 0.45 * (1 - Math.abs(t - 0.55));
          if (k <= 0) continue;
          const lvl = k * 4.2;
          const li = Math.min(7, Math.floor(lvl + BAYER8[(y & 7) * 8 + (x & 7)] / 64));
          if (li <= 0) continue;
          const c = rgb[li];
          const o = (y * W * 2 + x) * 4;
          bd[o] = c[0];
          bd[o + 1] = c[1];
          bd[o + 2] = c[2];
          bd[o + 3] = 255;
        }
      }
      B.ctx.putImageData(bimg, 0, 0);
      this.beam = B;
    }

    const variants: VariantSpec[] = [{ name: 'base' }, { name: 'dark', shift: -1 }];
    this.bikeSheet.prepare(pal, variants, 3);
    this.propSheet.prepare(pal, this.night ? [{ name: 'base' }, { name: 'dark', shift: -2 }] : [{ name: 'base' }], 4);
    this.gullSheet.prepare(pal, [{ name: 'base' }], 2);
    this.road.colors = this.colors(pal, sky);
    this.sparkColors = [pal.hot, pal.accent, pal.ramp[7], pal.ramp[5]];
    // HUD: dot-matrix text at 2 px per dot
    this.hud = new DotPanel(Math.floor(this.W / 2), 7, 2, 2, false);
    this.hud.setPalette(pal, false, true);
    this.hudKey = '';
  }

  onPaletteChange(ctx: SceneContext) {
    this.bake(ctx);
  }

  // ---------------------------------------------------------------- update
  update(dt: number, ctx: SceneContext) {
    const cfg = this.cfg;
    const a = ctx.audio;
    this.t += dt;
    const len = this.track.worldLength;
    const zP = this.zP;
    const ahead = this.track.curveAt(this.camZ + zP + SEG * 6);
    const here = this.track.curveAt(this.camZ + zP + SEG * 1);
    this.curveSm += (here - this.curveSm) * Math.min(1, dt * 2.5);
    const energy = Math.min(1, a.level * 1.5);
    const vmax = cfg.speed[0] + (cfg.speed[1] - cfg.speed[0]) * (0.55 + 0.45 * energy);
    const target = vmax * (1 - Math.min(0.6, Math.abs(ahead) * cfg.cornerBrake));
    // brake lights while slowing noticeably
    this.braking = target < this.v * 0.97 ? Math.min(1, this.braking + dt * 4) : Math.max(0, this.braking - dt * 3);
    this.v += (target - this.v) * Math.min(1, dt * (target < this.v ? 1.6 : 0.6));
    this.camZ = (this.camZ + this.v * dt) % len;
    this.trip += (this.v * dt * cfg.mphPerUnit) / 3600;

    // lateral line
    const pz = this.camZ + zP;
    const lineTarget = cfg.line === 'racing' ? this.racingLine(pz) : cfg.line;
    this.px += (lineTarget - this.px) * Math.min(1, dt * 0.7);
    // lean into the curve, stronger with speed
    const maxLean = Math.abs(this.bikeAnim.angles![0]);
    // lean follows the bend the bike is in right now (the track already eases
    // curves in and out), quick to pick up and quick to stand back up
    const leanT = Math.max(-maxLean, Math.min(maxLean, this.track.curveAvg(pz - SEG, 3) * this.v * cfg.leanGain));
    this.lean += (leanT - this.lean) * Math.min(1, dt * 6);
    // background pans against the curve: the bike's heading turning, so the
    // rate is curve × speed, scaled to a gentle pan, from the smoothed curve
    this.bgX += this.curveSm * this.v * dt * 0.00003;

    // rivals: breathe around the player's pace, follow their own line, overtake
    for (let ri = 0; ri < this.riders.length; ri++) {
      const r = this.riders[ri];
      const rAhead = this.track.curveAt(r.z + SEG * 6);
      const vBefore = r.v;
      if (typeof cfg.line === 'number') {
        // group ride: hold a loose staggered formation up the road
        let dz0 = r.z - this.camZ;
        if (dz0 < -len / 2) dz0 += len;
        if (dz0 > len / 2) dz0 -= len;
        const want = SEG * (11 + ri * 6 + 1.5 * Math.sin(this.t * 0.21 + r.phase));
        r.v = this.v + (want - dz0) * 0.6;
      } else {
        // same physics as the player, from the rider's own spot on the track:
        // everyone slows for the same corners, so nobody surges back and forth
        // rubber band around a slot in the pack (some ahead of the player, some
        // behind), plus a slow drift, so riders trade places with the player
        let dzP = r.z - (this.camZ + this.zP);
        if (dzP < -len / 2) dzP += len;
        if (dzP > len / 2) dzP -= len;
        const slot = SEG * ((ri - this.riders.length * 0.45) * 6 + 22 * Math.sin(this.t * (0.07 + ri * 0.011) + r.phase));
        const band = Math.max(-0.12, Math.min(0.12, (slot - dzP) / (SEG * 40)));
        const pace = 1 + (r.pace - 1) * 0.3 + band;
        const rTarget = vmax * pace * (1 - Math.min(0.6, Math.abs(rAhead) * cfg.cornerBrake));
        r.v += (rTarget - r.v) * Math.min(1, dt * (rTarget < r.v ? 1.6 : 0.6));
      }
      r.brake = r.v < vBefore - 30 * dt ? Math.min(1, r.brake + dt * 5) : Math.max(0, r.brake - dt * 2);
      r.z += r.v * dt;
      const line = cfg.line === 'racing' ? this.racingLine(r.z) : (cfg.line as number);
      r.x += (line + r.xOff - r.x) * Math.min(1, dt * 0.7);
      const rLean = this.track.curveAvg(r.z - SEG, 3) * r.v * cfg.leanGain;
      r.lean += (Math.max(-maxLean, Math.min(maxLean, rLean)) - r.lean) * Math.min(1, dt * 6);
      // keep the pack in view: respawn ahead when dropped, behind when far gone
      let dz = r.z - this.camZ;
      if (dz < -len / 2) dz += len;
      if (dz > len / 2) dz -= len;
      if (typeof cfg.line === 'number') {
        if (dz < -SEG * 3) r.z = this.camZ + SEG * (40 + this.rng.next() * 30);
        else if (dz > SEG * (this.road.drawDistance - 5)) r.z = this.camZ - SEG * 2;
      }
    }
    this.avoid(dt);

    // sparks from the player's bike when scraping (floorboards / knee slider)
    const { W, H } = this;
    if (cfg.sparks) {
      const lean = Math.abs(this.lean) / maxLean;
      const thresh = cfg.sparks === 'boards' ? 0.32 : 0.36;
      if (lean > thresh) {
        this.sparkAcc += dt * (cfg.sparks === 'boards' ? 420 : 300) * (lean - thresh) / (1 - thresh) + dt * 40;
        const side = Math.sign(this.lean);
        const bx = this.playerX() + side * (cfg.sparks === 'boards' ? 22 : 26);
        const by = H - 8 - (cfg.sparks === 'boards' ? 0 : 6);
        while (this.sparkAcc >= 1) {
          this.sparkAcc -= 1;
          const i = this.sNext++ % SPARKS;
          this.sx[i] = bx + (this.rng.next() - 0.5) * 6;
          this.sy[i] = by + (this.rng.next() - 0.5) * 3;
          this.svx[i] = side * (30 + this.rng.next() * 90) + (this.rng.next() - 0.5) * 40;
          this.svy[i] = -40 - this.rng.next() * 70;
          this.sl[i] = 0.25 + this.rng.next() * 0.35;
        }
      }
    }
    for (let i = 0; i < SPARKS; i++) {
      if (this.sl[i] <= 0) continue;
      this.sl[i] -= dt;
      this.svy[i] += 320 * dt;
      this.sx[i] += this.svx[i] * dt;
      this.sy[i] += this.svy[i] * dt;
      if (this.sy[i] > H - 2 && this.svy[i] > 0) this.svy[i] *= -0.35; // bounce off the tarmac
    }
    // tyre smoke under hard braking (race bikes)
    if (cfg.hud === 'race' && this.braking > 0.6 && this.v > cfg.speed[0]) {
      this.puffAcc += dt * 14;
      while (this.puffAcc >= 1) {
        this.puffAcc -= 1;
        const i = this.fNext++ % PUFFS;
        this.fx[i] = this.playerX() + (this.rng.next() - 0.5) * 10;
        this.fy[i] = H - 6;
        this.fl[i] = 0.7;
      }
    }
    for (let i = 0; i < PUFFS; i++) {
      if (this.fl[i] <= 0) continue;
      this.fl[i] -= dt;
      this.fy[i] += 30 * dt; // smoke streams back toward the camera
      this.fx[i] += (this.fx[i] - W / 2) * dt * 0.4;
    }
  }

  /**
   * Keep bikes from riding through each other: anyone alongside or about to
   * pass another bike (the player included) is pushed out to its side.
   */
  private avoid(dt: number) {
    const len = this.track.worldLength;
    const SEP = 0.4; // road half-widths between bike centres
    const WIN = SEG * 2.2; // how far ahead / behind counts as alongside
    const pz = this.camZ + this.zP;
    const rs = this.riders;
    for (let i = 0; i < rs.length; i++) {
      const r = rs[i];
      let push = 0;
      const test = (oz: number, ox: number, tie: number) => {
        let dz = r.z - oz;
        dz = ((dz % len) + len * 1.5) % len - len / 2;
        if (Math.abs(dz) > WIN) return;
        const dx = r.x - ox;
        if (Math.abs(dx) >= SEP) return;
        const side = Math.abs(dx) > 0.02 ? Math.sign(dx) : tie;
        push += side * (SEP - Math.abs(dx)) * (1 - Math.abs(dz) / WIN);
      };
      // the player's bike: also clear the stretch just ahead of it, where a
      // rider would sit on top of the sprite
      test(pz + SEG * 1.6, this.px, r.x > 0 ? 1 : -1);
      test(pz - SEG * 2, this.px, r.x > 0 ? 1 : -1); // coming past from behind, drawn big
      for (let j = 0; j < rs.length; j++) if (j !== i) test(rs[j].z, rs[j].x, i < j ? -1 : 1);
      r.x = Math.max(-0.88, Math.min(0.88, r.x + push * Math.min(1, dt * 8)));
    }
  }

  /**
   * Lateral racing line at world z (road half-widths): wide before a bend,
   * tight through it. Uses curves averaged over several segments, so a
   * chicane or a run of S-bends gives a straight-ish line instead of a
   * weave, scaled by the scene's lineSwing.
   */
  private racingLine(z: number) {
    const ahead = this.track.curveAvg(z + SEG * 4, 8);
    const here = this.track.curveAvg(z - SEG, 5);
    const swing = this.cfg.lineSwing ?? 1;
    return Math.max(-0.6, Math.min(0.6, (-ahead * 0.02 + here * 0.035) * swing));
  }

  private playerX() {
    const half = this.W / 2;
    const camX = this.px * 0.8;
    return half + (this.px - camX) * this.sPlayer * this.road.roadWidth * half;
  }

  // ---------------------------------------------------------------- render
  render(g: CanvasRenderingContext2D) {
    const { W, H } = this;
    const road = this.road;
    const camX = this.px * 0.8;
    g.drawImage(this.sky.canvas as CanvasImageSource, 0, 0);
    // twinkling stars
    if (this.stars.length) {
      g.fillStyle = this.starColor;
      for (let i = 0; i < this.stars.length; i += 3) {
        const tw = Math.sin(this.t * 2.3 + this.stars[i + 2]);
        if (tw > 0.2) g.fillRect(this.stars[i], this.stars[i + 1], tw > 0.85 ? 2 : 1, 1);
      }
    }
    // clouds drift slowly on their own and with the curves
    if (this.clouds) {
      const C = this.clouds;
      const P = C.canvas.width;
      const off = Math.round((((this.bgX * W * 0.3 + this.t * 3) % P) + P) % P);
      g.drawImage(C.canvas as CanvasImageSource, -off, 0);
      g.drawImage(C.canvas as CanvasImageSource, P - off, 0);
    }
    this.drawBirds(g);
    // hills sit on the horizon; nearer layers scroll faster
    for (let i = 0; i < this.hills.length; i++) {
      const L = this.hills[i];
      const P = L.canvas.width;
      const off = Math.round((((this.bgX * W * (0.5 + i * 0.6)) % P) + P) % P);
      const y = road.horizon - L.canvas.height + 1 + i * 2;
      g.drawImage(L.canvas as CanvasImageSource, -off, y);
      g.drawImage(L.canvas as CanvasImageSource, P - off, y);
    }
    road.render(g, this.track, this.camZ, camX);

    // headlight on the road ahead (night touring)
    const pX = this.playerX();
    if (this.beam) {
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = 0.55;
      g.drawImage(this.beam.canvas as CanvasImageSource, Math.round(pX - W + this.lean * 2), 0);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }

    // sprites far → near
    const tr = this.track;
    const half = W / 2;
    const len = tr.worldLength;
    const pf = this.propAnim;
    const fh = this.propSheet.frameH;
    const out = this.tmp;
    const night = this.night || this.skyKind === 'dusk';
    const propVariant = this.night ? 'dark' : 'base';
    this.gn = 0;
    for (let i = road.count - 1; i > 0; i--) {
      const p = road.proj[i];
      if (p.y1 < p.clip - 800 || p.s1 <= 0) continue;
      const props = tr.propsAt(p.seg);
      // level of detail: far away, keep only every other / every fourth segment's props
      const lod = i > 90 ? 3 : i > 50 ? 1 : 0;
      for (let q = 0; q < props.length; q++) {
        const j = props[q];
        if (lod && p.seg & lod && tr.propSize[j] < 700) continue;
        road.place(p, 0, tr.propOffset[j], out);
        const sc = (out.s * half * tr.propSize[j]) / fh;
        if (sc * fh < 3 || out.x < -W * 0.3 || out.x > W * 1.3) continue;
        let frame = tr.propFrame[j];
        const alt = ALT_FRAME[frame];
        if (alt !== undefined && Math.floor(this.t * ALT_RATE[frame] + p.seg * 0.37) & 1) frame = alt;
        const flip = tr.propFlip[j] === 1;
        // lamps stay bright at night; the rest of the scenery darkens
        const lampLike = frame === PROP.lamp || frame === PROP.chevron || frame === PROP.post;
        this.propSheet.drawScaled(g, pf, frame, out.x, out.y, sc, p.clip, flip, lampLike ? 'base' : propVariant);
        if (frame === PROP.lamp && night) {
          // floodlight flare at each lamp head
          const fs = Math.max(4, 56 * sc);
          for (const hx of [27, 45]) {
            const lx = out.x + (flip ? -1 : 1) * (hx - 48) * sc;
            const ly = out.y - (127 - 18) * sc;
            if (ly < p.clip) this.queueGlow(1, lx, ly, fs, 0.65);
          }
        }
      }
      // riders on this segment
      for (const r of this.riders) {
        let dz = r.z - this.camZ;
        dz = ((dz % len) + len) % len;
        const segI = Math.floor(((this.camZ % SEG) + dz) / SEG);
        if (segI !== i || dz < this.zP) continue; // between camera and player: drawn after the player
        const t = ((this.camZ % SEG) + dz) / SEG - segI;
        road.place(p, t, r.x, out);
        const sc = out.s / this.sPlayer;
        if (sc > 1.4) continue;
        const anim = r.brake > 0.5 ? this.brakeAnim : this.bikeAnim;
        const f = this.bikeSheet.frameForAngle(anim, r.lean);
        this.bikeSheet.drawScaled(g, anim, f, out.x, out.y, sc, p.clip, false, r.variant);
        if (night && out.y - 46 * sc < p.clip) this.queueGlow(0, out.x, out.y - 46 * sc, Math.max(3, (r.brake > 0.5 ? 34 : 22) * sc), r.brake > 0.5 ? 0.9 : 0.5);
      }
    }

    // queued lights, one blend-mode switch for all of them
    if (this.gn) {
      g.globalCompositeOperation = 'lighter';
      g.imageSmoothingEnabled = true;
      for (let i = 0; i < this.gn; i++) {
        const L = this.gk[i] ? this.flare : this.glow;
        const sz = this.gs[i];
        g.globalAlpha = this.ga[i];
        g.drawImage(L.canvas as CanvasImageSource, this.gx[i] - sz / 2, this.gy[i] - sz / 2, sz, sz);
      }
      g.imageSmoothingEnabled = false;
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }

    // smoke behind the player
    for (let i = 0; i < PUFFS; i++) {
      const l = this.fl[i];
      if (l <= 0) continue;
      const s = 16 + (0.7 - l) * 60;
      g.globalAlpha = Math.min(0.5, l * 0.8);
      g.drawImage(this.puff.canvas as CanvasImageSource, this.fx[i] - s / 2, this.fy[i] - s / 2, s, s);
    }
    g.globalAlpha = 1;

    // player, 1:1, bottom centre, a touch of road buzz
    const buzz = Math.floor(this.t * 24) & 1 && this.v > this.cfg.speed[1] * 0.7 ? 1 : 0;
    const anim = this.braking > 0.5 ? this.brakeAnim : this.bikeAnim;
    const f = this.bikeSheet.frameForAngle(anim, this.lean);
    this.bikeSheet.drawScaled(g, anim, f, Math.round(pX), H - 4 - buzz, 1);
    if (night) this.additive(g, this.glow, pX + this.lean * 0.6, H - 4 - buzz - 40, this.braking > 0.5 ? 48 : 30, this.braking > 0.5 ? 0.7 : 0.35);

    // riders between the camera and the player (passing alongside): in front of the player, far → near
    const near = this.near;
    near.length = 0;
    for (const r of this.riders) {
      const dz = (((r.z - this.camZ) % len) + len) % len;
      if (dz < this.zP && dz > SEG * 0.8) near.push(r);
    }
    near.sort((a, b) => ((((b.z - this.camZ) % len) + len) % len) - ((((a.z - this.camZ) % len) + len) % len));
    for (const r of near) {
      const dz = (((r.z - this.camZ) % len) + len) % len;
      const segI = Math.floor(((this.camZ % SEG) + dz) / SEG);
      if (segI <= 0 || segI >= road.count) continue;
      const p = road.proj[segI];
      road.place(p, ((this.camZ % SEG) + dz) / SEG - segI, r.x, out);
      const sc = out.s / this.sPlayer;
      if (sc > 1.7) continue;
      const anim = r.brake > 0.5 ? this.brakeAnim : this.bikeAnim;
      this.bikeSheet.drawScaled(g, anim, this.bikeSheet.frameForAngle(anim, r.lean), out.x, out.y, sc, H, false, r.variant);
    }

    // sparks: short bright streaks along their velocity
    for (let i = 0; i < SPARKS; i++) {
      const l = this.sl[i];
      if (l <= 0) continue;
      g.fillStyle = this.sparkColors[l > 0.35 ? 0 : l > 0.2 ? 1 : l > 0.1 ? 2 : 3];
      const x = this.sx[i], y = this.sy[i];
      // streak: bright head, trail back along the velocity
      g.fillRect(x - 1, y - 1, 3, 2);
      const tx = this.svx[i] * 0.01, ty = this.svy[i] * 0.01;
      g.fillRect(x - tx, y - ty, 2, 1);
      g.fillRect(x - tx * 2, y - ty * 2, 1, 1);
      g.fillRect(x - tx * 3, y - ty * 3, 1, 1);
    }

    this.drawHud(g);
  }

  private drawBirds(g: CanvasRenderingContext2D) {
    const n = this.cfg.birds ?? 0;
    if (!n || this.night) return;
    const { W } = this;
    const hz = this.road.horizon;
    // a loose V crossing every ~40 s
    const cycle = 40;
    const ph = (this.t % cycle) / cycle;
    const x0 = -60 + ph * (W + 160);
    const y0 = hz * 0.35 + Math.sin(this.t * 0.3) * 6;
    for (let i = 0; i < n; i++) {
      const row = Math.ceil(i / 2), side = i % 2 ? 1 : -1;
      const x = x0 - row * 14;
      const y = y0 + side * row * 6 + Math.sin(this.t * 1.7 + i) * 1.5;
      const frame = Math.floor(this.t * 9 + i * 1.3) % this.gullAnim.frames;
      this.gullSheet.drawScaled(g, this.gullAnim, frame, x, y, 0.55 - row * 0.03);
    }
  }

  private queueGlow(kind: number, x: number, y: number, size: number, alpha: number) {
    if (this.gn >= GLOWS) return;
    const i = this.gn++;
    this.gk[i] = kind;
    this.gx[i] = x;
    this.gy[i] = y;
    this.gs[i] = size;
    this.ga[i] = alpha;
  }

  private additive(g: CanvasRenderingContext2D, L: Layer, x: number, y: number, size: number, alpha: number) {
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = alpha;
    g.imageSmoothingEnabled = true;
    g.drawImage(L.canvas as CanvasImageSource, x - size / 2, y - size / 2, size, size);
    g.imageSmoothingEnabled = false;
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }

  private drawHud(g: CanvasRenderingContext2D) {
    const hud = this.hud;
    if (!hud) return;
    const mph = Math.round(this.v * this.cfg.mphPerUnit);
    let left: string;
    if (this.cfg.hud === 'race') {
      let ahead = 0;
      const len = this.track.worldLength;
      for (const r of this.riders) {
        let dz = r.z - this.camZ - this.zP;
        if (dz < -len / 2) dz += len;
        if (dz > len / 2) dz -= len;
        if (dz > 0) ahead++;
      }
      left = `P${ahead + 1}/${this.riders.length + 1}`;
    } else {
      left = `TRIP ${this.trip.toFixed(1)}`;
    }
    const key = `${left}|${mph}`;
    if (key !== this.hudKey) {
      this.hudKey = key;
      this.hudL = prepareText(left);
      this.hudR = prepareText(`${mph} MPH`);
    }
    hud.clear();
    hud.text(this.hudL, 2, 0, 6);
    const rw = measure(this.hudR);
    hud.text(this.hudR, hud.cols - 2 - rw, 0, 6);
    // dark backing so the readout stays legible over kerbs and lane lines
    const y = this.H - 16;
    g.fillStyle = 'rgba(0,0,0,0.75)';
    g.fillRect(0, y - 2, (measure(this.hudL) + 4) * 2, 18);
    g.fillRect((hud.cols - 4 - rw) * 2, y - 2, (rw + 4) * 2, 18);
    hud.render(g, 0, y);
  }

  dispose() {}
}

/** Soft round light sprite (radial falloff, dithered edge), coloured `c`. */
function radial(size: number, c: RGB, peak: number): Layer {
  const L = makeLayer(size, size);
  const g = L.ctx;
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, rgbToCss(c, peak));
  grad.addColorStop(0.25, rgbToCss(c, peak * 0.55));
  grad.addColorStop(1, rgbToCss(c, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return L;
}

function rgbFromCss(css: string): RGB {
  const m = css.match(/\d+(\.\d+)?/g);
  return m ? [+m[0], +m[1], +m[2]] : [255, 255, 255];
}

const BAYER8 = (() => {
  const m = new Array(64);
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      let v = 0;
      for (let bit = 0, xx = x, yy = y; bit < 3; bit++, xx >>= 1, yy >>= 1) v = (v << 2) | (((xx ^ yy) & 1) << 1) | (yy & 1);
      m[y * 8 + x] = v;
    }
  return m as number[];
})();
const ZERO: RGB = [0, 0, 0];
