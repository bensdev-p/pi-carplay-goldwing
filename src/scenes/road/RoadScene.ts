import { Rng } from '../../core/rng';
import { measure, prepareText } from '../../gfx/dotfont';
import { DotPanel } from '../../gfx/dotpanel';
import { makeLayer } from '../../gfx/layer';
import type { Palette } from '../../gfx/palettes';
import { RoadRenderer, RoadStyle, RoadTrack, SEG } from '../../gfx/road3d';
import { SpriteAnimation, SpriteSheet, VariantSpec } from '../../gfx/sprites';
import type { Scene, SceneContext } from '../types';

type Layer = ReturnType<typeof makeLayer>;

/** Prop frame indices in props3d.png (see tools/sprites/props3d.ts). */
export const PROP = { pine: 0, oak: 1, chevron: 2, post: 3, lamp: 4, rock: 5, stand: 6, billboard: 7, palm: 8, barrier: 9 } as const;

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
  sky: 'sunset' | 'dusk' | 'night';
  mountains: { height: number; roughness: number; layers: number };
  /** Rumble strip colours: kerb-style (bright / dark) or subtle shoulder. */
  kerbs: boolean;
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
  variant: string;
}

/**
 * A chase-cam ride on the pseudo-3D road. Subclassed only through config
 * (see roadScenes.ts): touring ride, bagger race, GP race.
 */
export class RoadScene implements Scene {
  readonly id: string;
  readonly title: string;
  targetFps: number;
  readonly nowPlayingStrip = 'top' as const;
  pixelScale = 4;

  private W = 320;
  private H = 100;
  private road!: RoadRenderer;
  private track!: RoadTrack;
  private bikeSheet!: SpriteSheet;
  private propSheet!: SpriteSheet;
  private bikeAnim!: SpriteAnimation;
  private propAnim!: SpriteAnimation;
  private sky!: Layer;
  private hills: Layer[] = [];
  private rng = new Rng(3);

  private camZ = 0;
  private v = 0;
  private px = 0; // player lateral (road half-widths)
  private lean = 0;
  private bgX = 0;
  private t = 0;
  private sPlayer = 0.01;
  private riders: Rider[] = [];
  private tmp = { x: 0, y: 0, s: 0 };
  private hud: DotPanel | null = null;
  private hudL = '';
  private hudR = '';
  private hudKey = '';
  private trip = 0;

  constructor(private cfg: RoadSceneConfig) {
    this.id = cfg.id;
    this.title = cfg.title;
    this.targetFps = cfg.fps;
  }

  async preload(ctx: SceneContext) {
    [this.bikeSheet, this.propSheet] = await Promise.all([ctx.assets.sheet('bikes'), ctx.assets.sheet('props3d')]);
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
    this.propAnim = this.propSheet.anim('prop');
    this.road = new RoadRenderer(this.W, this.H, cfg.style, this.colors(ctx.palette));
    this.road.horizon = Math.round(this.H * 0.42);
    // scale at which a bike sprite is drawn 1:1: the road row just above the bottom
    this.sPlayer = (this.H - 3 - this.road.horizon) / (this.road.camHeight * (this.W / 2));
    this.bake(ctx.palette);
    this.v = (cfg.speed[0] + cfg.speed[1]) / 2;
    this.camZ = 0;
    this.px = typeof cfg.line === 'number' ? cfg.line : 0;
    this.riders = [];
    const n = ov.rivals ?? cfg.rivals;
    for (let i = 0; i < n; i++) {
      this.riders.push({
        z: SEG * (12 + i * 7 + this.rng.next() * 5),
        x: 0,
        xOff: (this.rng.next() - 0.5) * (typeof cfg.line === 'number' ? 0.3 : 0.7),
        v: this.v,
        pace: cfg.rivalPace[0] + this.rng.next() * (cfg.rivalPace[1] - cfg.rivalPace[0]),
        phase: this.rng.next() * 10,
        lean: 0,
        variant: i % 2 ? 'dark' : 'base',
      });
    }
  }

  private colors(p: Palette) {
    const r = p.ramp;
    const kerb = this.cfg.kerbs;
    return {
      grass: [r[0], '#000'] as [string, string],
      road: [r[1], r[1]] as [string, string],
      rumble: (kerb ? [r[6], r[2]] : [r[2], r[1]]) as [string, string],
      lane: r[5],
      edge: r[4],
    };
  }

  private bake(pal: Palette) {
    const { W, H } = this;
    const hz = this.road.horizon;
    const cfg = this.cfg;
    const rgb = pal.rampRGB;
    // sky: dithered gradient to the horizon, sun / stars
    const sky = makeLayer(W, H);
    const img = new ImageData(W, H);
    const d = img.data;
    const top = cfg.sky === 'night' ? 0.3 : cfg.sky === 'dusk' ? 1.6 : 3.4;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const k = Math.min(1, y / (hz + 4));
        let lvl = Math.pow(k, 2.2) * top;
        // sunset sun: a disc sitting on the horizon, cut by dark slats
        if (cfg.sky === 'sunset') {
          const sx = W * 0.62, sy = hz - 2, sr = H * 0.17;
          const dd = Math.hypot(x - sx, (y - sy) * 1.05);
          if (dd < sr) {
            const slat = y > sy - sr * 0.5 && (Math.floor((sy - y) / 3) % 2 === 0 || y > sy - 3);
            lvl = slat && y > sy - sr * 0.6 ? lvl : 6.6 - (dd / sr) * 1.2;
          } else lvl += Math.max(0, 1.4 - dd / sr) * 1.6;
        }
        const lo = Math.max(0, Math.min(7, Math.floor(lvl)));
        const up = (lvl - lo) * 16 > BAYER[(y & 3) * 4 + (x & 3)] + 0.5 ? 1 : 0;
        const li = Math.min(7, lo + up);
        const c = li === 0 ? ZERO : rgb[li];
        const o = (y * W + x) * 4;
        d[o] = c[0];
        d[o + 1] = c[1];
        d[o + 2] = c[2];
        d[o + 3] = 255;
      }
    if (cfg.sky !== 'sunset') {
      const r = new Rng(5);
      for (let i = 0; i < 60; i++) {
        const x = Math.floor(r.next() * W), y = Math.floor(r.next() * hz * 0.8);
        const c = rgb[r.next() < 0.2 ? 6 : 3];
        const o = (y * W + x) * 4;
        d[o] = c[0];
        d[o + 1] = c[1];
        d[o + 2] = c[2];
      }
    }
    sky.ctx.putImageData(img, 0, 0);
    this.sky = sky;

    // mountain / hill silhouettes, horizontally tileable (period 2W)
    this.hills = [];
    const P = W * 2;
    const m = cfg.mountains;
    for (let layer = 0; layer < m.layers; layer++) {
      const far = layer === 0;
      const hMax = Math.round(H * m.height * (far ? 1 : 0.6));
      const L = makeLayer(P, hMax + 2);
      const id = new ImageData(P, hMax + 2);
      const dd = id.data;
      const rr = new Rng(40 + layer);
      const waves: [number, number, number][] = [];
      for (let k = 0; k < 5; k++) waves.push([1 + Math.floor(rr.next() * (2 + k * 3 * m.roughness)), rr.next() * Math.PI * 2, 1 / (k + 1.2)]);
      const norm = waves.reduce((a, w) => a + w[2], 0);
      for (let x = 0; x < P; x++) {
        let h = 0;
        for (const [f, ph, a] of waves) h += Math.sin((x / P) * Math.PI * 2 * f + ph) * a;
        const top = Math.round(hMax * (0.55 + 0.45 * (h / norm)));
        for (let y = hMax + 1 - top; y < hMax + 2; y++) {
          const ridge = y === hMax + 1 - top;
          const lvl = ridge ? (far ? 2 : 3) : far ? 1 : 0;
          const c = lvl === 0 ? ZERO : rgb[lvl];
          const o = (y * P + x) * 4;
          // far range: dithered body so it reads as distant
          if (!ridge && far && ((x + y) & 1)) {
            dd[o + 3] = 255;
            continue;
          }
          dd[o] = c[0];
          dd[o + 1] = c[1];
          dd[o + 2] = c[2];
          dd[o + 3] = 255;
        }
      }
      L.ctx.putImageData(id, 0, 0);
      this.hills.push(L);
    }

    const variants: VariantSpec[] = [{ name: 'base' }, { name: 'dark', shift: -1 }];
    this.bikeSheet.prepare(pal, variants);
    this.propSheet.prepare(pal);
    this.road.colors = this.colors(pal);
    this.hud = new DotPanel(this.W, 7, 1, 1, false);
    this.hud.setPalette(pal, false, true);
    this.hudKey = '';
  }

  onPaletteChange(ctx: SceneContext) {
    this.bake(ctx.palette);
  }

  // ---------------------------------------------------------------- update
  update(dt: number, ctx: SceneContext) {
    const cfg = this.cfg;
    const a = ctx.audio;
    this.t += dt;
    const len = this.track.worldLength;
    const ahead = this.track.curveAt(this.camZ + SEG * 6);
    const here = this.track.curveAt(this.camZ + SEG * 2);
    const energy = Math.min(1, a.level * 1.5);
    const vmax = cfg.speed[0] + (cfg.speed[1] - cfg.speed[0]) * (0.55 + 0.45 * energy);
    const target = vmax * (1 - Math.min(0.6, Math.abs(ahead) * cfg.cornerBrake));
    this.v += (target - this.v) * Math.min(1, dt * (target < this.v ? 1.6 : 0.6));
    this.camZ = (this.camZ + this.v * dt) % len;
    this.trip += this.v * dt * cfg.mphPerUnit / 3600;

    // lateral line
    const lineTarget = cfg.line === 'racing' ? Math.max(-0.65, Math.min(0.65, -ahead * 0.03 + here * 0.05)) : cfg.line;
    this.px += (lineTarget - this.px) * Math.min(1, dt * 1.2);
    // lean into the curve, stronger with speed
    const maxLean = Math.abs(this.bikeAnim.angles![0]);
    const leanT = Math.max(-maxLean, Math.min(maxLean, here * this.v * cfg.leanGain));
    this.lean += (leanT - this.lean) * Math.min(1, dt * 3);
    // background drifts against the curve
    this.bgX += here * this.v * dt * 0.0025;

    // rivals: breathe around the player's pace, follow their own line, overtake
    for (const r of this.riders) {
      const rc = this.track.curveAt(r.z + SEG * 2);
      if (typeof cfg.line === 'number') {
        // group ride: hold a loose staggered formation up the road
        let dz0 = r.z - this.camZ;
        if (dz0 < -len / 2) dz0 += len;
        if (dz0 > len / 2) dz0 -= len;
        const idx = this.riders.indexOf(r);
        const want = SEG * (11 + idx * 6 + 1.5 * Math.sin(this.t * 0.21 + r.phase));
        r.v = this.v + (want - dz0) * 0.6;
      } else {
        const pace = r.pace + 0.04 * Math.sin(this.t * 0.37 + r.phase);
        r.v += (this.v * pace - r.v) * Math.min(1, dt * 0.8);
      }
      r.z += r.v * dt;
      const line = cfg.line === 'racing' ? Math.max(-0.7, Math.min(0.7, -this.track.curveAt(r.z + SEG * 6) * 0.03 + rc * 0.05)) : (cfg.line as number);
      r.x += (line + r.xOff - r.x) * Math.min(1, dt * 1.1);
      r.lean += (Math.max(-maxLean, Math.min(maxLean, rc * r.v * cfg.leanGain)) - r.lean) * Math.min(1, dt * 3);
      // keep the pack in view: respawn ahead when dropped, behind when far gone
      let dz = r.z - this.camZ;
      if (dz < -len / 2) dz += len;
      if (dz > len / 2) dz -= len;
      if (dz < -SEG * 3) r.z = this.camZ + SEG * (40 + this.rng.next() * 30);
      else if (dz > SEG * (this.road.drawDistance - 5)) r.z = this.camZ - SEG * 2;
    }
  }

  // ---------------------------------------------------------------- render
  render(g: CanvasRenderingContext2D) {
    const { W, H } = this;
    const road = this.road;
    const camX = this.px * 0.8;
    g.drawImage(this.sky.canvas as CanvasImageSource, 0, 0);
    // hills sit on the horizon; nearer layers scroll faster
    for (let i = 0; i < this.hills.length; i++) {
      const L = this.hills[i];
      const P = L.canvas.width;
      const off = Math.round((((this.bgX * W * (0.5 + i * 0.6)) % P) + P) % P);
      const y = road.horizon - L.canvas.height + 1 + i;
      g.drawImage(L.canvas as CanvasImageSource, -off, y);
      g.drawImage(L.canvas as CanvasImageSource, P - off, y);
    }
    road.render(g, this.track, this.camZ, camX);

    // sprites far → near
    const tr = this.track;
    const half = W / 2;
    const len = tr.worldLength;
    const pf = this.propAnim;
    const bf = this.bikeAnim;
    const fh = this.propSheet.frameH;
    const out = this.tmp;
    for (let i = road.count - 1; i > 0; i--) {
      const p = road.proj[i];
      if (p.y1 < p.clip - 400 || p.s1 <= 0) continue;
      const props = tr.propsAt(p.seg);
      for (let q = 0; q < props.length; q++) {
        const j = props[q];
        road.place(p, 0, tr.propOffset[j], out);
        const sc = (out.s * half * tr.propSize[j]) / fh;
        if (sc < 0.04 || out.x < -W || out.x > 2 * W) continue;
        this.propSheet.drawScaled(g, pf, tr.propFrame[j], out.x, out.y, sc, p.clip, tr.propFlip[j] === 1);
      }
      // riders on this segment
      for (const r of this.riders) {
        let dz = r.z - this.camZ;
        dz = ((dz % len) + len) % len;
        const segI = Math.floor((this.camZ % SEG + dz) / SEG);
        if (segI !== i) continue;
        const t = ((this.camZ % SEG) + dz) / SEG - segI;
        road.place(p, t, r.x, out);
        const sc = out.s / this.sPlayer;
        if (sc > 1.4) continue;
        const f = this.bikeSheet.frameForAngle(bf, r.lean);
        this.bikeSheet.drawScaled(g, bf, f, out.x, out.y, sc, p.clip, false, r.variant);
      }
    }

    // player, 1:1, bottom centre, a touch of road buzz
    const buzz = (Math.floor(this.t * 24) & 1) && this.v > this.cfg.speed[1] * 0.7 ? 1 : 0;
    const f = this.bikeSheet.frameForAngle(bf, this.lean);
    const x = half + (this.px - camX) * this.sPlayer * road.roadWidth * half;
    this.bikeSheet.drawScaled(g, bf, f, Math.round(x), H - 2 - buzz, 1);

    this.drawHud(g);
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
        let dz = r.z - this.camZ;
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
    hud.text(this.hudL, 3, 0, 6);
    const rw = measure(this.hudR);
    hud.text(this.hudR, hud.cols - 3 - rw, 0, 6);
    // dark backing so the readout stays legible over kerbs and lane lines
    g.fillStyle = '#000';
    g.fillRect(1, this.H - 9, measure(this.hudL) + 4, 9);
    g.fillRect(hud.cols - 5 - rw, this.H - 9, rw + 5, 9);
    hud.render(g, 0, this.H - 8);
  }

  dispose() {}
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const ZERO: [number, number, number] = [0, 0, 0];
