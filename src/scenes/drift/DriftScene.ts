import { Rng } from '../../core/rng';
import { measure, prepareText } from '../../gfx/dotfont';
import { DotPanel } from '../../gfx/dotpanel';
import { makeLayer } from '../../gfx/layer';
import type { Palette } from '../../gfx/palettes';
import { ParticlePool } from '../../gfx/particles';
import { SpriteAnimation, SpriteSheet } from '../../gfx/sprites';
import type { Scene, SceneContext, SceneFactory } from '../types';

type Layer = ReturnType<typeof makeLayer>;

/* =========================================================================
 * Drift: two original cars drifting in tandem round a night mountain-pass
 * loop, seen from a high 3/4 camera that follows them. Tire smoke, fading
 * skid marks, headlight beams, trees and lamps sorted in depth with the cars.
 * The music pushes it: beats kick the slip angle, flash brake lights and
 * puff extra smoke; louder passages raise the pace.
 *
 * Everything static (road, kerbs, grass, lamp light pools) is baked once into
 * a world layer bigger than the screen; a frame is one sub-rect blit of it
 * plus the skid layer, then ~20 sprites and the smoke.
 * ========================================================================= */
const DEFAULTS = {
  pixelScale: 2,
  fps: 30,
  /** Ground y is squashed by this on screen (high 3/4 view). Matches the car sprites. */
  foreshorten: 0.72,
  roadWidth: 32,
  /** Speed range along the track, design px / s. */
  speed: [62, 132] as [number, number],
  /** Max slip angle, degrees. */
  slipMax: 66,
  /** Slip held even on the straights between corners (degrees): they never stop drifting. */
  slipMin: 30,
  /** Distance between the cars along the track. */
  gap: [30, 52] as [number, number],
  trees: 90,
  smoke: true,
  skids: true,
  /** Drift score readout (bottom left). */
  hud: true,
  /** Debug: show the whole world scaled down. */
  overview: false,
};
type Opts = typeof DEFAULTS;

// Track control points in design px (ground plane), clockwise. Original layout:
// a long sweeper, two hairpins and an S-section.
const TRACK: [number, number][] = [
  [140, 170], [380, 110], [620, 150], [820, 100], [1060, 150], [1250, 260],
  [1230, 430], [1040, 480], [1000, 600], [1160, 720], [1090, 870], [820, 880],
  [640, 770], [470, 860], [250, 850], [120, 700], [260, 560], [150, 420],
];
const WORLD_PAD = 90;
const DS = 2; // path sample spacing (design px)

interface Car {
  type: 'coupe' | 'hatch';
  s: number;
  v: number;
  slip: number; // radians, signed
  offset: number;
  heading: number;
  gx: number; // ground position (world px)
  gy: number;
  brake: number; // s remaining
  kick: number;
  frame: number;
}

class DriftScene implements Scene {
  readonly id = 'drift';
  readonly title = 'Night Drift';
  targetFps = DEFAULTS.fps;
  readonly nowPlayingStrip = 'top' as const;
  pixelScale = DEFAULTS.pixelScale;

  private o: Opts = DEFAULTS;
  private k = 1;
  private W = 320;
  private H = 100;
  private rng = new Rng(7);
  private carSheet!: SpriteSheet;
  private beamSheet!: SpriteSheet;
  private propSheet!: SpriteSheet;
  private anims: Record<string, SpriteAnimation> = {};

  // path (world px, ground plane)
  private n = 0;
  private len = 0;
  private px = new Float32Array(0);
  private py = new Float32Array(0);
  private ang = new Float32Array(0);
  private curv = new Float32Array(0);
  private vProfile = new Float32Array(0);
  private slipProfile = new Float32Array(0);

  // world
  private WW = 0;
  private WH = 0;
  private world!: Layer;
  private skid!: Layer;
  private skidFade = 0;
  private props = { x: new Float32Array(0), y: new Float32Array(0), kind: new Uint8Array(0), frame: new Uint8Array(0), n: 0 };
  private lamps: [number, number][] = [];

  // dynamic
  private cars: Car[] = [];
  private camX = 0;
  private camY = 0;
  private smoke = new ParticlePool(900);
  private smokeColors: string[] = [];
  private skidColor = '';
  private order = new Int32Array(64);
  private orderY = new Float32Array(64);
  private t = 0;
  private score = 0;
  private shownScore = 0;
  private hud: DotPanel | null = null;
  private scoreText = '';
  private lastScore = -1;
  private gapT = 0;

  async preload(ctx: SceneContext) {
    [this.carSheet, this.beamSheet, this.propSheet] = await Promise.all([
      ctx.assets.sheet('car'),
      ctx.assets.sheet('beam'),
      ctx.assets.sheet('roadside'),
    ]);
  }

  init(ctx: SceneContext) {
    const raw = { ...DEFAULTS, ...(ctx.overrides as Partial<Opts>) };
    this.o = raw;
    this.targetFps = raw.fps;
    this.W = ctx.width;
    this.H = ctx.height;
    this.k = ctx.height / 100;
    this.rng = new Rng(ctx.config.audio.seed + 23);
    for (const a of ['coupe', 'coupe_brake', 'hatch', 'hatch_brake']) this.anims[a] = this.carSheet.anim(a);
    this.anims.beam = this.beamSheet.anim('beam');
    this.anims.tree = this.propSheet.anim('tree');
    this.anims.lamp = this.propSheet.anim('lamp');
    this.anims.tires = this.propSheet.anim('tires');
    this.buildPath();
    this.bake(ctx.palette);
    this.placeCars();
    this.t = 0;
    this.score = 0;
    this.shownScore = 0;
  }

  // ------------------------------------------------------------------ path
  private buildPath() {
    const k = this.k;
    const P = TRACK.map(([x, y]) => [x * k + WORLD_PAD * k, y * k + WORLD_PAD * k] as [number, number]);
    // dense Catmull-Rom polyline
    const dense: [number, number][] = [];
    const m = P.length;
    for (let i = 0; i < m; i++) {
      const p0 = P[(i - 1 + m) % m], p1 = P[i], p2 = P[(i + 1) % m], p3 = P[(i + 2) % m];
      for (let j = 0; j < 40; j++) {
        const t = j / 40, t2 = t * t, t3 = t2 * t;
        const f = (a: number, b: number, c: number, d: number) =>
          0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        dense.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
      }
    }
    // resample at uniform spacing
    const ds = DS * k;
    const xs: number[] = [], ys: number[] = [];
    let acc = 0;
    xs.push(dense[0][0]);
    ys.push(dense[0][1]);
    for (let i = 1; i <= dense.length; i++) {
      const a = dense[i - 1], b = dense[i % dense.length];
      let segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
      let ax = a[0], ay = a[1];
      while (acc + segLen >= ds) {
        const t = (ds - acc) / segLen;
        ax += (b[0] - ax) * t;
        ay += (b[1] - ay) * t;
        xs.push(ax);
        ys.push(ay);
        segLen = Math.hypot(b[0] - ax, b[1] - ay);
        acc = 0;
      }
      acc += segLen;
    }
    const n = (this.n = xs.length);
    this.len = n * ds;
    this.px = Float32Array.from(xs);
    this.py = Float32Array.from(ys);
    this.ang = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, h = (i - 1 + n) % n;
      this.ang[i] = Math.atan2(this.py[j] - this.py[h], this.px[j] - this.px[h]);
    }
    // curvature (dθ/ds), smoothed
    const raw = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let d = this.ang[(i + 1) % n] - this.ang[i];
      d = Math.atan2(Math.sin(d), Math.cos(d));
      raw[i] = d / ds;
    }
    this.curv = smooth(raw, 12);
    // speed: slow where it's tight, looking ahead so the cars brake early
    const o = this.o;
    const vmin = o.speed[0] * k, vmax = o.speed[1] * k;
    const base = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const c = Math.abs(this.curv[i]) / k;
      base[i] = vmin + (vmax - vmin) / (1 + c * 140);
    }
    this.vProfile = new Float32Array(n);
    const look = Math.round(30 / DS);
    for (let i = 0; i < n; i++) {
      let v = base[i];
      for (let j = 1; j <= look; j++) v = Math.min(v, base[(i + j) % n] + j * 1.2 * k);
      this.vProfile[i] = v;
    }
    // slip: the cars stay sideways the whole lap. Angle = a held base plus
    // more for tighter corners; direction = the corner they're in, or on a
    // straight the next corner coming, so they flick across (a feint) before
    // turning in instead of straightening up.
    const lead = Math.round(16 / DS);
    const sm = (o.slipMax * Math.PI) / 180;
    const smin = (o.slipMin * Math.PI) / 180;
    const turn = 0.0025; // curvature (per design px) that counts as a corner
    const dir = new Float32Array(n);
    let d = 0;
    // walk backwards twice round the loop so every straight knows the next corner
    for (let pass = 0; pass < 2; pass++)
      for (let i = n - 1; i >= 0; i--) {
        const c = this.curv[(i + lead) % n] / k;
        if (Math.abs(c) > turn) d = Math.sign(c);
        dir[i] = d || 1;
      }
    const slipRaw = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const c = Math.abs(this.curv[(i + lead) % n] / k);
      slipRaw[i] = dir[i] * Math.min(sm, smin + c * 70);
    }
    // smooth the flicks so the transitions swing rather than snap
    this.slipProfile = smooth(smooth(slipRaw, Math.round(10 / DS)), Math.round(6 / DS));
  }

  private at(s: number) {
    const ds = DS * this.k;
    const f = (((s % this.len) + this.len) % this.len) / ds;
    const i = Math.floor(f) % this.n;
    return { i, t: f - Math.floor(f), j: (i + 1) % this.n };
  }

  // ------------------------------------------------------------------ bake
  private bake(pal: Palette) {
    const o = this.o;
    const k = this.k;
    const FS = o.foreshorten;
    let maxX = 0, maxY = 0;
    for (let i = 0; i < this.n; i++) {
      maxX = Math.max(maxX, this.px[i]);
      maxY = Math.max(maxY, this.py[i]);
    }
    const WW = (this.WW = Math.ceil(maxX + WORLD_PAD * k));
    const WH = (this.WH = Math.ceil((maxY + WORLD_PAD * k) * FS));
    // distance from every screen pixel to the centre line (ground units) + nearest sample
    const dist = new Float32Array(WW * WH).fill(1e9);
    const near = new Int32Array(WW * WH);
    const hw = (o.roadWidth * k) / 2;
    const R = hw + 8 * k;
    for (let i = 0; i < this.n; i += 2) {
      const cx = this.px[i], cy = this.py[i];
      const x0 = Math.max(0, Math.floor(cx - R)), x1 = Math.min(WW - 1, Math.ceil(cx + R));
      const y0 = Math.max(0, Math.floor((cy - R) * FS)), y1 = Math.min(WH - 1, Math.ceil((cy + R) * FS));
      for (let y = y0; y <= y1; y++) {
        const gy = (y + 0.5) / FS - cy;
        const row = y * WW;
        for (let x = x0; x <= x1; x++) {
          const gx = x + 0.5 - cx;
          const d = gx * gx + gy * gy;
          if (d < dist[row + x]) {
            dist[row + x] = d;
            near[row + x] = i;
          }
        }
      }
    }
    // lamps on the outside of the bigger corners, tire stacks at hairpins
    this.lamps = [];
    const tires: [number, number][] = [];
    let lastLamp = -1e9;
    for (let i = 0; i < this.n; i++) {
      const c = this.curv[i] / k;
      const s = i * DS;
      if (Math.abs(c) > 0.006 && s - lastLamp > 150) {
        // outside of the corner = opposite the turn direction
        const side = -Math.sign(c);
        const nx = -Math.sin(this.ang[i]) * side, ny = Math.cos(this.ang[i]) * side;
        this.lamps.push([this.px[i] + nx * (hw + 9 * k), this.py[i] + ny * (hw + 9 * k)]);
        lastLamp = s;
        if (Math.abs(c) > 0.012) tires.push([this.px[i] + nx * (hw + 4 * k), this.py[i] + ny * (hw + 4 * k)]);
      }
    }

    // ground pixels
    const rgb = pal.rampRGB;
    const img = new ImageData(WW, WH);
    const d8 = img.data;
    const noise = (x: number, y: number) => {
      let h = (x * 374761393 + y * 668265263) | 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      return ((h ^ (h >>> 16)) & 1023) / 1023;
    };
    // smooth value noise (bilinear between hashed lattice points), for clumpy grass
    const vnoise = (x: number, y: number) => {
      const xi = Math.floor(x), yi = Math.floor(y);
      const tx = x - xi, ty = y - yi;
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const a = noise(xi, yi), b = noise(xi + 1, yi), c = noise(xi, yi + 1), e = noise(xi + 1, yi + 1);
      return a + (b - a) * sx + (c - a) * sy + (a - b - c + e) * sx * sy;
    };
    const lampLight = (x: number, y: number) => {
      let L = 0;
      const gy = y / FS;
      for (const [lx, ly] of this.lamps) {
        const dx = x - lx, dy = gy - ly;
        const r2 = (dx * dx + dy * dy) / (34 * k * (34 * k));
        if (r2 < 1) L += (1 - r2) * (1 - r2) * 1.8;
      }
      return L;
    };
    const dashLen = 10 * k;
    for (let y = 0; y < WH; y++)
      for (let x = 0; x < WW; x++) {
        const idx = y * WW + x;
        const d = Math.sqrt(dist[idx]);
        const i = near[idx];
        const s = i * DS * k;
        let lvl: number;
        const light = lampLight(x, y);
        if (d < hw - 1.6 * k) {
          lvl = 0.55 + noise(x, y) * 0.22 + vnoise(x / (5 * k), y / (5 * k)) * 0.22 + light * 1.1; // asphalt
          // rubbered-in racing line: darker band near the inside of corners
          const inside = Math.abs(this.curv[i] / k) > 0.004 ? 1 : 0;
          if (inside && d < hw * 0.55 && d > hw * 0.15) lvl -= 0.18;
          if (d < 0.55 * k && Math.floor(s / dashLen) % 2 === 0) lvl = 4.2;
        } else if (d < hw - 0.5 * k) {
          lvl = 5; // edge line
        } else if (d < hw + 2.4 * k && Math.abs(this.curv[i] / k) > 0.005) {
          lvl = Math.floor(s / (5 * k)) % 2 === 0 ? 6 : 2.2; // kerb
        } else if (d < hw + 4 * k) {
          lvl = 0.9 + noise(x, y) * 0.5 + light * 0.6; // gravel shoulder
        } else {
          // grass: clumpy noise
          const c = vnoise(x / (9 * k), y / (7 * k)) * 0.55 + vnoise(x / (2.5 * k), y / (2 * k)) * 0.3 + noise(x, y) * 0.15;
          lvl = c * 0.75 - 0.05 + light * 0.6;
        }
        const lo = Math.max(0, Math.min(7, Math.floor(lvl)));
        const t = lvl - Math.floor(lvl);
        const up = t * 16 > BAYER[(y & 3) * 4 + (x & 3)] + 0.5 ? 1 : 0;
        const li = Math.min(7, lo + up);
        // level 0 = black (true black grass shadows); 1..7 = ramp
        const c = li === 0 ? ZERO : rgb[li];
        const o4 = idx * 4;
        d8[o4] = c[0];
        d8[o4 + 1] = c[1];
        d8[o4 + 2] = c[2];
        d8[o4 + 3] = 255;
      }
    this.world = makeLayer(WW, WH);
    this.world.ctx.putImageData(img, 0, 0);
    this.skid = makeLayer(WW, WH);
    this.skidColor = `rgb(${rgb[0][0] * 0.5 | 0},${rgb[0][1] * 0.5 | 0},${rgb[0][2] * 0.5 | 0})`;
    this.smokeColors = [pal.ramp[5], pal.ramp[4], pal.ramp[3], pal.ramp[2], pal.ramp[1]];

    // props: trees on grass away from the road, lamps, tires
    const xs: number[] = [], ys: number[] = [], kinds: number[] = [], frames: number[] = [];
    for (const [lx, ly] of this.lamps) {
      xs.push(lx); ys.push(ly * FS); kinds.push(1); frames.push(0);
    }
    for (const [tx, ty] of tires) {
      xs.push(tx); ys.push(ty * FS); kinds.push(2); frames.push(0);
    }
    const r = new Rng(91);
    let tries = 0;
    while (kinds.filter((q) => q === 0).length < this.o.trees && tries++ < 5000) {
      const x = 8 + r.next() * (WW - 16);
      const y = 20 + r.next() * (WH - 22);
      const dd = Math.sqrt(dist[(y | 0) * WW + (x | 0)]);
      if (dd < hw + 14 * k) continue;
      if (xs.some((px, q) => Math.abs(px - x) < 9 * k && Math.abs(ys[q] - y) < 6 * k)) continue;
      xs.push(x); ys.push(y); kinds.push(0); frames.push(Math.floor(r.next() * this.anims.tree.frames));
    }
    this.props = { x: Float32Array.from(xs), y: Float32Array.from(ys), kind: Uint8Array.from(kinds), frame: Uint8Array.from(frames), n: xs.length };
    if (this.order.length < this.props.n + 4) {
      this.order = new Int32Array(this.props.n + 4);
      this.orderY = new Float32Array(this.props.n + 4);
    }

    if (this.o.hud) {
      const p = Math.max(1, Math.round(this.k));
      this.hud = new DotPanel(Math.ceil(this.W / 2 / p), 7, p, p, false);
      this.hud.setPalette(pal, false, true);
    }
    this.lastScore = -1;
    for (const sh of [this.carSheet, this.beamSheet, this.propSheet]) sh.prepare(pal);
  }

  onPaletteChange(ctx: SceneContext) {
    // re-bake world colors; keep the cars where they are
    const cars = this.cars;
    this.bake(ctx.palette);
    this.cars = cars;
  }

  // ------------------------------------------------------------------ cars
  private placeCars() {
    const o = this.o;
    const k = this.k;
    const s0 = 0.08 * this.len;
    const mk = (type: Car['type'], s: number): Car => ({
      type, s, v: o.speed[0] * k, slip: 0, offset: 0, heading: 0, gx: 0, gy: 0, brake: 0, kick: 0, frame: 0,
    });
    this.cars = [mk('coupe', s0 + o.gap[1] * k), mk('hatch', s0)];
    for (const c of this.cars) this.place(c, 0);
    const lead = this.cars[0];
    this.camX = lead.gx;
    this.camY = lead.gy * o.foreshorten;
  }

  private place(c: Car, dt: number) {
    const o = this.o;
    const k = this.k;
    const { i, t, j } = this.at(c.s);
    const x = this.px[i] + (this.px[j] - this.px[i]) * t;
    const y = this.py[i] + (this.py[j] - this.py[i]) * t;
    let a = this.ang[i];
    let da = this.ang[j] - a;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    a += da * t;
    // slip follows the profile with lag; beats kick it
    const target = this.slipProfile[i] * (0.85 + 0.25 * Math.min(1, c.v / (o.speed[1] * k))) + c.kick;
    c.slip += (target - c.slip) * Math.min(1, dt * 3.2);
    c.kick *= Math.pow(0.15, dt);
    // drift wide in corners
    const cv = this.curv[i] / k;
    const hw = (o.roadWidth * k) / 2;
    const off = Math.max(-hw + 6 * k, Math.min(hw - 6 * k, -Math.sign(cv) * Math.min(1, Math.abs(cv) * 90) * 7 * k));
    c.offset += (off - c.offset) * Math.min(1, dt * 1.5);
    c.gx = x - Math.sin(a) * c.offset;
    c.gy = y + Math.cos(a) * c.offset;
    c.heading = a + c.slip;
    const TWO_PI = Math.PI * 2;
    const h = ((c.heading % TWO_PI) + TWO_PI) % TWO_PI;
    c.frame = Math.round((h / TWO_PI) * 32) % 32;
  }

  update(dt: number, ctx: SceneContext) {
    const o = this.o;
    const k = this.k;
    const FS = o.foreshorten;
    const a = ctx.audio;
    this.t += dt;
    this.gapT += dt;
    const energy = 0.85 + 0.35 * Math.min(1, a.level * 1.6);
    const [lead, chase] = this.cars;

    // lead: follow the speed profile
    {
      const { i } = this.at(lead.s);
      const vt = this.vProfile[i] * energy;
      const acc = vt > lead.v ? 60 * k : 140 * k;
      lead.v += Math.max(-acc * dt, Math.min(acc * dt, vt - lead.v));
      lead.brake = vt < lead.v - 6 * k ? 0.15 : Math.max(0, lead.brake - dt);
    }
    // chaser: hold a breathing gap
    {
      const gap = (o.gap[0] + (o.gap[1] - o.gap[0]) * (0.5 + 0.5 * Math.sin(this.gapT * 0.5))) * k;
      let ds = lead.s - chase.s;
      ds = ((ds % this.len) + this.len) % this.len;
      const vt = lead.v + (ds - gap) * 1.2;
      chase.v += Math.max(-160 * k * dt, Math.min(90 * k * dt, vt - chase.v));
      chase.brake = vt < chase.v - 4 * k ? 0.15 : Math.max(0, chase.brake - dt);
    }
    if (a.beat) {
      for (const c of this.cars) {
        if (Math.abs(c.slip) > 0.2) c.kick += Math.sign(c.slip) * (0.08 + 0.12 * a.beatStrength);
        else if (this.rng.next() < 0.4) c.kick += (this.rng.next() - 0.5) * 0.4;
        c.brake = Math.max(c.brake, 0.12);
      }
    }
    for (const c of this.cars) {
      c.s = (c.s + c.v * dt) % this.len;
      this.place(c, dt);
    }

    // skid marks + smoke from the rear wheels
    const sk = this.skid.ctx;
    sk.fillStyle = this.skidColor;
    for (const c of this.cars) {
      const slip = Math.abs(c.slip);
      if (slip < 0.12) continue;
      const fx = Math.cos(c.heading), fy = Math.sin(c.heading);
      const rx = -fy, ry = fx;
      for (const side of [-1, 1]) {
        const wx = c.gx - fx * 7 * k + rx * side * 4.5 * k;
        const wy = c.gy - fy * 7 * k + ry * side * 4.5 * k;
        if (o.skids) sk.fillRect(wx | 0, (wy * FS) | 0, Math.max(1, k | 0), Math.max(1, k | 0));
        if (o.smoke) {
          const rate = (0.4 + slip) * (0.5 + c.v / (o.speed[1] * k)) * 46 * (1 + (a.beat ? 1.2 : 0));
          let nspawn = rate * dt;
          while (nspawn > 0) {
            if (nspawn < 1 && this.rng.next() > nspawn) break;
            nspawn -= 1;
            this.smoke.spawn({
              x: wx + (this.rng.next() - 0.5) * 3 * k,
              y: wy * FS,
              vx: -fx * c.v * 0.25 + (this.rng.next() - 0.5) * 14 * k + rx * side * 6 * k,
              vy: (-fy * c.v * 0.25) * FS - (4 + this.rng.next() * 6) * k,
              life: 1.2 + this.rng.next() * 1.6,
              drag: 0.9,
            });
          }
        }
      }
    }
    this.smoke.update(dt);
    // skid marks slowly fade
    this.skidFade += dt;
    if (this.skidFade > 2.5) {
      this.skidFade = 0;
      sk.save();
      sk.globalCompositeOperation = 'destination-out';
      sk.globalAlpha = 0.18;
      sk.fillRect(0, 0, this.WW, this.WH);
      sk.restore();
    }

    // camera: between the cars, looking ahead of the lead
    const lookX = Math.cos(lead.heading - lead.slip) * 28 * k;
    const lookY = Math.sin(lead.heading - lead.slip) * 28 * k * FS;
    const tx = (lead.gx + chase.gx) / 2 + lookX;
    const ty = ((lead.gy + chase.gy) / 2) * FS + lookY;
    const ck = Math.min(1, dt * 2.2);
    this.camX += (tx - this.camX) * ck;
    this.camY += (ty - this.camY) * ck;

    // score
    const add = (Math.abs(lead.slip) + Math.abs(chase.slip)) * ((lead.v + chase.v) / (2 * k)) * dt * 3;
    this.score += Math.abs(lead.slip) > 0.15 ? add : 0;
    this.shownScore += (this.score - this.shownScore) * Math.min(1, dt * 6);
  }

  // ---------------------------------------------------------------- render
  render(g: CanvasRenderingContext2D) {
    const o = this.o;
    const W = this.W, H = this.H, FS = o.foreshorten;
    if (o.overview) return this.renderOverview(g);
    const vx = Math.round(Math.max(0, Math.min(this.WW - W, this.camX - W / 2)));
    const vy = Math.round(Math.max(0, Math.min(this.WH - H, this.camY - H * 0.55)));
    g.drawImage(this.world.canvas as CanvasImageSource, vx, vy, W, H, 0, 0, W, H);
    g.drawImage(this.skid.canvas as CanvasImageSource, vx, vy, W, H, 0, 0, W, H);

    // headlight beams on the ground
    for (const c of this.cars) this.beamSheet.draw(g, this.anims.beam, c.frame, c.gx - vx, c.gy * FS - vy);

    // depth-sorted sprites: props in view + cars (index -1, -2)
    let m = 0;
    const P = this.props;
    const margin = 30;
    for (let i = 0; i < P.n; i++) {
      const sx = P.x[i] - vx, sy = P.y[i] - vy;
      if (sx < -margin || sx > W + margin || sy < -4 || sy > H + 40) continue;
      this.order[m] = i;
      this.orderY[m++] = P.y[i];
    }
    for (let c = 0; c < this.cars.length; c++) {
      this.order[m] = -1 - c;
      this.orderY[m++] = this.cars[c].gy * FS + 3;
    }
    // insertion sort by y (small n, no allocation)
    for (let i = 1; i < m; i++) {
      const oi = this.order[i], yi = this.orderY[i];
      let j = i - 1;
      while (j >= 0 && this.orderY[j] > yi) {
        this.order[j + 1] = this.order[j];
        this.orderY[j + 1] = this.orderY[j];
        j--;
      }
      this.order[j + 1] = oi;
      this.orderY[j + 1] = yi;
    }
    for (let q = 0; q < m; q++) {
      const i = this.order[q];
      if (i < 0) {
        const c = this.cars[-1 - i];
        const anim = this.anims[c.brake > 0 ? `${c.type}_brake` : c.type];
        this.carSheet.draw(g, anim, c.frame, c.gx - vx, c.gy * FS - vy);
      } else {
        const kind = P.kind[i];
        const anim = kind === 0 ? this.anims.tree : kind === 1 ? this.anims.lamp : this.anims.tires;
        this.propSheet.draw(g, anim, P.frame[i], P.x[i] - vx, P.y[i] - vy);
      }
    }

    // smoke: growing puffs, brightest when fresh
    const S = this.smoke;
    const cols = this.smokeColors;
    for (let i = 0; i < S.capacity; i++) {
      if (!S.alive[i]) continue;
      const age = S.age[i] / S.life[i];
      const size = Math.round((1.5 + age * 9) * this.k * 0.5) + 1;
      const ci = Math.min(cols.length - 1, Math.floor(age * cols.length));
      g.fillStyle = cols[ci];
      const x = Math.round(S.x[i] - vx - size / 2);
      const y = Math.round(S.y[i] - vy - size / 2);
      if ((i + (this.t * 15 | 0)) % 3 === 0 && age > 0.5) continue; // break up old puffs
      g.fillRect(x, y, size, size);
    }

    if (this.hud) {
      const sc = Math.floor(this.shownScore);
      if (sc !== this.lastScore) {
        this.lastScore = sc;
        this.scoreText = prepareText(`DRIFT ${String(sc).padStart(6, '0')}`);
      }
      const hud = this.hud;
      hud.clear();
      hud.text(this.scoreText, 0, 0, 6);
      const ang = Math.round((Math.abs(this.cars[0].slip) * 180) / Math.PI);
      const at = ANGLE_TEXT[Math.min(90, ang)];
      hud.text(at, measure(this.scoreText) + 8, 0, ang > 30 ? 7 : 4);
      hud.render(g, 3 * this.k, H - 9 * this.k);
    }
  }

  private renderOverview(g: CanvasRenderingContext2D) {
    const s = Math.min(this.W / this.WW, this.H / this.WH);
    g.fillStyle = '#000';
    g.fillRect(0, 0, this.W, this.H);
    g.drawImage(this.world.canvas as CanvasImageSource, 0, 0, this.WW * s, this.WH * s);
    g.fillStyle = '#fff';
    for (const c of this.cars) g.fillRect(c.gx * s - 1, c.gy * this.o.foreshorten * s - 1, 3, 3);
  }

  dispose() {}
}

// prepared "ANGLE nn°" strings (no per-frame allocation)
const ANGLE_TEXT = Array.from({ length: 91 }, (_, i) => prepareText(`${String(i).padStart(2, ' ')}°`));
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const ZERO: [number, number, number] = [0, 0, 0];

function smooth(a: Float32Array, r: number) {
  const n = a.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = -r; j <= r; j++) s += a[(i + j + n) % n];
    out[i] = s / (2 * r + 1);
  }
  return out;
}

export const driftScene: SceneFactory = {
  id: 'drift',
  title: 'Night Drift',
  create: () => new DriftScene(),
};
