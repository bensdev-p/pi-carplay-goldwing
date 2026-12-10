/**
 * Pseudo-3D road ("segment road"), the arcade-racer technique: the track is a
 * list of short segments, each with a curve amount and an elevation. Every
 * frame the visible segments are projected from near to far; each one fills
 * the screen rows between its near and far edge (grass, rumble, road, lane
 * lines) unless a nearer hill crest already covered them. No textures, no
 * per-pixel work: about 6 fillRects per visible row.
 *
 * Props (trees, signs…) and vehicles are positioned by segment and drawn far
 * to near afterwards, scaled by distance and clipped behind hill crests.
 */
import { RGB, mixRgb, rgbToCss } from './palettes';

export const SEG = 200; // world units per segment

export class RoadTrack {
  curve: number[] = [];
  y: number[] = []; // elevation at the START of each segment
  private lastY = 0;
  /** Props: per segment, packed lists. */
  propSeg: number[] = [];
  propFrame: number[] = [];
  propOffset: number[] = []; // in road half-widths (±1 = road edge)
  propSize: number[] = []; // world height
  propFlip: number[] = [];
  /** Per-segment extra light on the road surface (0..1), e.g. pools under floodlights. */
  light: Float32Array = new Float32Array(0);
  private bySeg: number[][] = [];

  get length() {
    return this.curve.length;
  }

  /** Add a section: ease into `curve` over `enter`, hold, ease out; climb `hill` (world units) over the whole section. */
  add(enter: number, hold: number, leave: number, curve: number, hill = 0) {
    const start = this.lastY;
    const end = start + hill;
    const total = enter + hold + leave;
    const ease = (a: number, b: number, t: number) => a + (b - a) * ((-Math.cos(t * Math.PI) + 1) / 2);
    let n = 0;
    const push = (c: number) => {
      this.curve.push(c);
      this.y.push(ease(start, end, n / total));
      n++;
    };
    for (let i = 0; i < enter; i++) push(curve * (i / enter) ** 2);
    for (let i = 0; i < hold; i++) push(curve);
    for (let i = 0; i < leave; i++) push(curve * (1 - i / leave) ** 2);
    this.lastY = end;
    return this;
  }

  /** Close the loop: ease the elevation back to the start. */
  finish(segments = 60) {
    if (Math.abs(this.lastY) > 1) this.add(0, segments, 0, 0, -this.lastY);
    this.bySeg = Array.from({ length: this.length }, () => []);
    if (this.light.length !== this.length) this.light = new Float32Array(this.length);
    for (let i = 0; i < this.propSeg.length; i++) this.bySeg[this.propSeg[i]].push(i);
    return this;
  }

  prop(seg: number, frame: number, offset: number, size: number, flip = false) {
    this.propSeg.push(((seg % this.length) + this.length) % this.length);
    this.propFrame.push(frame);
    this.propOffset.push(offset);
    this.propSize.push(size);
    this.propFlip.push(flip ? 1 : 0);
  }

  /** Add a pool of light centred on `seg`, fading over `radius` segments. */
  lightPool(seg: number, radius: number, strength = 1) {
    const n = this.length;
    for (let d = -radius; d <= radius; d++) {
      const i = (((seg + d) % n) + n) % n;
      this.light[i] = Math.min(1, this.light[i] + strength * (1 - Math.abs(d) / (radius + 1)) ** 1.5);
    }
  }

  propsAt(seg: number): number[] {
    return this.bySeg[seg] ?? EMPTY;
  }

  /** Elevation at world z (interpolated). */
  elevation(z: number) {
    const n = this.length;
    const f = z / SEG;
    const i = ((Math.floor(f) % n) + n) % n;
    const t = f - Math.floor(f);
    return this.y[i] + (this.y[(i + 1) % n] - this.y[i]) * t;
  }

  /** Mean curve over `n` segments starting at world z (smooths out chicanes and S-bends). */
  curveAvg(z: number, n: number) {
    const len = this.length;
    const i0 = Math.floor(z / SEG);
    let sum = 0;
    for (let k = 0; k < n; k++) sum += this.curve[(((i0 + k) % len) + len) % len];
    return sum / n;
  }

  curveAt(z: number) {
    const n = this.length;
    return this.curve[((Math.floor(z / SEG) % n) + n) % n];
  }

  get worldLength() {
    return this.length * SEG;
  }
}
const EMPTY: number[] = [];

export interface RoadColors {
  grass: [RGB, RGB];
  road: [RGB, RGB];
  rumble: [RGB, RGB];
  lane: RGB;
  edge: RGB;
  /** Colour everything fades to toward the horizon (usually the sky at the horizon). */
  fog: RGB;
  /** Fraction of the draw distance where fog starts. */
  fogStart: number;
  /** Colour the surface is pushed toward by track.light (floodlight pools). */
  lit: RGB;
}

const FOG_STEPS = 10;
const LIGHT_STEPS = 4;
/** Pre-mixed CSS strings for one colour: [fog step][light step]. Built once per palette. */
type Tints = string[];
function tints(c: RGB, fog: RGB, lit: RGB): Tints {
  const out: string[] = [];
  for (let f = 0; f < FOG_STEPS; f++)
    for (let l = 0; l < LIGHT_STEPS; l++) {
      const lc = mixRgb(c, lit, (l / (LIGHT_STEPS - 1)) * 0.45);
      out.push(rgbToCss(mixRgb(lc, fog, (f / (FOG_STEPS - 1)) ** 1.3 * 0.92)));
    }
  return out;
}
interface ColorTables {
  grass: [Tints, Tints];
  road: [Tints, Tints];
  rumble: [Tints, Tints];
  lane: Tints;
  edge: Tints;
}

export interface RoadStyle {
  lanes: number;
  /** Centre line: dashed, solid double (two-lane highway) or none. */
  center: 'dash' | 'double' | 'none';
  edgeLines: boolean;
  rumbleWidth: number; // fraction of the road half-width
  bandLen: number; // segments per colour band
}

/** Projected segment, kept for drawing sprites after the road. */
export interface Projected {
  seg: number;
  x1: number;
  y1: number;
  s1: number; // scale at near edge
  x2: number;
  y2: number;
  s2: number;
  clip: number; // rows ≥ clip are covered by nearer road
}

export class RoadRenderer {
  drawDistance = 120;
  /** 1 / tan(fov/2). */
  camDepth = 0.84;
  camHeight = 380;
  roadWidth = 1000;
  /** Screen row of the vanishing point on a flat road. */
  horizon: number;
  readonly proj: Projected[] = [];
  count = 0;
  /** Highest screen row reached by the road (the visible horizon after hills). */
  topY = 0;
  private tables!: ColorTables;
  private fogStart = 0.4;

  constructor(
    readonly W: number,
    readonly H: number,
    public style: RoadStyle,
    colors: RoadColors,
  ) {
    this.setColors(colors);
    this.horizon = Math.round(H * 0.4);
    for (let i = 0; i < 400; i++) this.proj.push({ seg: 0, x1: 0, y1: 0, s1: 0, x2: 0, y2: 0, s2: 0, clip: 0 });
  }

  set colors(c: RoadColors) {
    this.setColors(c);
  }

  setColors(c: RoadColors) {
    const t = (x: RGB) => tints(x, c.fog, c.lit);
    this.tables = {
      grass: [t(c.grass[0]), t(c.grass[1])],
      road: [t(c.road[0]), t(c.road[1])],
      rumble: [t(c.rumble[0]), t(c.rumble[1])],
      lane: t(c.lane),
      edge: t(c.edge),
    };
    this.fogStart = c.fogStart;
  }

  /**
   * Draw the road for a camera at world z `camZ`, lateral `camX` (in road
   * half-widths). Returns nothing; fills `proj[0..count)` near → far.
   */
  render(g: CanvasRenderingContext2D, track: RoadTrack, camZ: number, camX: number) {
    const { W, H, style } = this;
    const fog0 = this.drawDistance * this.fogStart;
    const fogSpan = Math.max(1, this.drawDistance - fog0);
    const n = track.length;
    const half = W / 2;
    const base = Math.floor(camZ / SEG);
    const frac = (camZ % SEG) / SEG;
    const camY = this.camHeight + track.elevation(camZ);
    const cx = camX * this.roadWidth;
    let x = 0;
    let dx = -track.curve[((base % n) + n) % n] * frac;
    let maxY = H;
    this.count = 0;
    this.topY = H;
    for (let i = 0; i < this.drawDistance; i++) {
      const seg = (base + i) % n;
      const z1 = base * SEG + i * SEG - camZ;
      const z2 = z1 + SEG;
      const y1w = track.y[seg];
      const y2w = track.y[(seg + 1) % n];
      const s1 = this.camDepth / Math.max(1, z1);
      const s2 = this.camDepth / Math.max(1, z2);
      const X1 = half + s1 * (x - cx) * half;
      const X2 = half + s2 * (x + dx - cx) * half;
      const Y1 = this.horizon - s1 * (y1w - camY) * half;
      const Y2 = this.horizon - s2 * (y2w - camY) * half;
      x += dx;
      dx += track.curve[seg];
      const p = this.proj[this.count++];
      p.seg = seg;
      p.x1 = X1;
      p.y1 = Y1;
      p.s1 = s1;
      p.x2 = X2;
      p.y2 = Y2;
      p.s2 = s2;
      p.clip = maxY;
      if (z1 <= 0 && z2 <= 0) continue;
      if (Y2 >= maxY || Y2 >= Y1) continue; // hidden behind a nearer crest / facing away
      const band = Math.floor(seg / style.bandLen) & 1;
      const fog = i <= fog0 ? 0 : Math.min(FOG_STEPS - 1, Math.round(((i - fog0) / fogSpan) * (FOG_STEPS - 1)));
      const tint = fog * LIGHT_STEPS + Math.round(track.light[seg] * (LIGHT_STEPS - 1));
      this.fillSegment(g, X1, Y1, s1 * this.roadWidth * half, X2, Y2, s2 * this.roadWidth * half, maxY, band, tint);
      maxY = Y2;
      this.topY = Math.min(this.topY, Y2);
    }
  }

  private fillSegment(g: CanvasRenderingContext2D, x1: number, y1: number, w1: number, x2: number, y2: number, w2: number, maxY: number, band: number, tint: number) {
    const { W, style } = this;
    const top = Math.max(0, Math.ceil(y2));
    const bot = Math.min(maxY, Math.ceil(y1));
    if (bot <= top) return;
    const c = this.tables;
    const grass = c.grass[band][tint];
    const road = c.road[band][tint];
    const rumble = c.rumble[band][tint];
    const edge = c.edge[tint];
    const laneC = c.lane[tint];
    const lanes = style.lanes;
    // grass for the whole span in one rect; the road is drawn over it row by row
    g.fillStyle = grass;
    g.fillRect(0, top, W, bot - top);
    for (let row = top; row < bot; row++) {
      const t = (row + 0.5 - y2) / (y1 - y2);
      const xc = x2 + (x1 - x2) * t;
      const w = w2 + (w1 - w2) * t;
      const rw = w * style.rumbleWidth;
      const l = Math.round(xc - w);
      const r = Math.round(xc + w);
      g.fillStyle = rumble;
      g.fillRect(Math.round(xc - w - rw), row, l - Math.round(xc - w - rw), 1);
      g.fillRect(r, row, Math.round(xc + w + rw) - r, 1);
      g.fillStyle = road;
      g.fillRect(l, row, r - l, 1);
      const lw = Math.max(1, Math.round(w * 0.025));
      if (w < 5) continue; // too far for lines to read
      if (style.edgeLines) {
        g.fillStyle = edge;
        g.fillRect(l + lw, row, lw, 1);
        g.fillRect(r - 2 * lw, row, lw, 1);
      }
      g.fillStyle = laneC;
      if (style.center === 'double') {
        g.fillRect(Math.round(xc - lw * 1.5), row, lw, 1);
        g.fillRect(Math.round(xc + lw * 0.5), row, lw, 1);
        if (lanes > 2 && band === 0)
          for (let k = 1; k < lanes; k++) if (k * 2 !== lanes) g.fillRect(Math.round(xc - w + (2 * w * k) / lanes - lw / 2), row, lw, 1);
      } else if (style.center === 'dash' && band === 0) {
        for (let k = 1; k < lanes; k++) g.fillRect(Math.round(xc - w + (2 * w * k) / lanes - lw / 2), row, lw, 1);
      }
    }
  }

  /** Screen position of a point on segment entry `p` at fraction t along it and lateral `offset` (road half-widths). */
  place(p: Projected, t: number, offset: number, out: { x: number; y: number; s: number }) {
    const half = this.W / 2;
    const s = p.s1 + (p.s2 - p.s1) * t;
    out.s = s;
    out.x = p.x1 + (p.x2 - p.x1) * t + s * offset * this.roadWidth * half;
    out.y = p.y1 + (p.y2 - p.y1) * t;
    return out;
  }
}
