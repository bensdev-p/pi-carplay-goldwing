import { Rng } from '../core/rng';
import { AudioFrame, AudioSource, makeFrame } from './AudioSource';

/**
 * Fake-but-plausible music for the display: no audio involved.
 * A seeded "song generator" produces a tempo, a drum pattern and sections
 * (intro / verse / chorus / break). Each instrument is an envelope painted onto
 * the log-frequency axis:
 *   kick → lowest bands, bass line → low bands, snare → broad mids,
 *   hats → top bands, lead melody → a narrow peak plus harmonics,
 *   pad → pink-tilted bed with slow per-band wobble.
 * Beats fire on kicks, so the visuals lock to the "groove".
 */

// ---- Tweakables -----------------------------------------------------------
const BPM_RANGE: [number, number] = [86, 138];
const SONG_BARS: [number, number] = [48, 88];
const RELEASE_TAU = 0.07; // s, output smoothing on the way down
const DRIVE = 2.5; // soft-saturation amount (higher = fuller bars)
const JITTER = 0.22; // fast per-band flicker
const PAD_LEVEL = 0.34;

type Section = { name: 'intro' | 'verse' | 'chorus' | 'break' | 'outro'; bars: number; energy: number; kick: boolean; lead: number };

interface Pattern {
  name: string;
  kick: number[]; // 16 steps, 0/1 (or velocity)
  snare: number[];
  hat: number[];
  bass: number[];
}

const P = (s: string) => s.split('').map((c) => (c === '.' ? 0 : c === 'x' ? 1 : 0.6));
const PATTERNS: Pattern[] = [
  { name: 'four', kick: P('x...x...x...x...'), snare: P('....x.......x...'), hat: P('..x...x...x...x.'), bass: P('x.o.x.o.x.o.x.oo') },
  { name: 'rock', kick: P('x.....x.x.......'), snare: P('....x.......x...'), hat: P('x.x.x.x.x.x.x.x.'), bass: P('x.....x.x...o...') },
  { name: 'funk', kick: P('x..x..x...x..x..'), snare: P('....x..o....x..o'), hat: P('xoxoxoxoxoxoxoxo'), bass: P('x..x..x.o.x..xo.') },
  { name: 'half', kick: P('x.........x.....'), snare: P('........x.......'), hat: P('x.o.x.o.x.o.x.o.'), bass: P('x.......x...o...') },
  { name: 'break', kick: P('x.x.......x..x..'), snare: P('....x..o.o..x...'), hat: P('xxxxxxxxxxxxxxxx'), bass: P('x.x.......x..x..') },
];
const PENTATONIC = [0, 2, 4, 7, 9, 12, 14, 16];

const gauss = (x: number, c: number, w: number) => {
  const d = (x - c) / w;
  return Math.exp(-d * d);
};
const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class ProceduralSource implements AudioSource {
  readonly id = 'procedural' as const;
  readonly label = 'procedural';
  private rng: Rng;
  private frame: AudioFrame;
  private raw: Float32Array;
  private wobble: Float32Array;
  private wobbleV: Float32Array;

  // song state
  private bpm = 110;
  private pattern = PATTERNS[0];
  private sections: Section[] = [];
  private songStart = 0;
  private songBars = 64;
  private rootNote = 0;
  private bassCenter = 0.14;

  // envelopes
  private kick = 0;
  private snare = 0;
  private hat = 0;
  private bass = 0;
  private lead = 0;
  private leadPos = 0.45;
  private lastStep = -1;
  private lastT = 0;
  private lastBeatT = -99;
  private beatStrength = 0;

  constructor(bands = 32, seed = 1984) {
    this.rng = new Rng(seed);
    this.frame = makeFrame(bands);
    this.raw = new Float32Array(bands);
    this.wobble = new Float32Array(bands);
    this.wobbleV = new Float32Array(bands);
    this.newSong(0);
  }

  async start() {}
  stop() {}

  setBandCount(n: number) {
    this.frame = makeFrame(n);
    this.raw = new Float32Array(n);
    this.wobble = new Float32Array(n);
    this.wobbleV = new Float32Array(n);
  }

  private newSong(t: number) {
    const r = this.rng;
    this.bpm = Math.round(r.range(BPM_RANGE[0], BPM_RANGE[1]));
    this.pattern = r.pick(PATTERNS);
    this.songStart = t;
    this.songBars = r.int(SONG_BARS[0], SONG_BARS[1]);
    this.rootNote = r.int(0, 5);
    this.bassCenter = r.range(0.1, 0.18);
    const secs: Section[] = [{ name: 'intro', bars: r.pick([4, 8]), energy: 0.6, kick: r.chance(0.5), lead: 0 }];
    let bars = secs[0].bars;
    while (bars < this.songBars - 8) {
      const verse: Section = { name: 'verse', bars: 8, energy: r.range(0.72, 0.85), kick: true, lead: 0.5 };
      const chorus: Section = { name: 'chorus', bars: 8, energy: 1, kick: true, lead: 1 };
      const brk: Section = { name: 'break', bars: 4, energy: 0.55, kick: false, lead: 0.7 };
      for (const s of r.chance(0.3) ? [verse, brk, chorus] : [verse, chorus]) {
        secs.push(s);
        bars += s.bars;
      }
    }
    secs.push({ name: 'outro', bars: 8, energy: 0.5, kick: true, lead: 0.2 });
    this.sections = secs;
    this.songBars = secs.reduce((s, x) => s + x.bars, 0);
    this.lastStep = -1;
  }

  private sectionAt(bar: number): { s: Section; barIn: number } {
    let acc = 0;
    for (const s of this.sections) {
      if (bar < acc + s.bars) return { s, barIn: bar - acc };
      acc += s.bars;
    }
    const last = this.sections[this.sections.length - 1];
    return { s: last, barIn: last.bars };
  }

  sample(t: number): AudioFrame {
    const f = this.frame;
    const n = f.bands.length;
    const dt = Math.min(0.1, Math.max(0, t - this.lastT));
    this.lastT = t;

    const beatsF = ((t - this.songStart) * this.bpm) / 60;
    const bar = Math.floor(beatsF / 4);
    if (bar >= this.songBars) {
      this.newSong(t);
      return this.sample(t);
    }
    const { s: sec, barIn } = this.sectionAt(bar);
    const step = Math.floor(beatsF * 4); // 16th notes
    const s16 = step % 16;

    // Song fade in/out so cuts between songs look natural.
    const songPos = beatsF / 4 / this.songBars;
    const fade = Math.min(1, smoothstep(0, 0.02, songPos) * 1.0) * (1 - smoothstep(0.96, 1, songPos));
    // Build-up on the last bar before a chorus.
    const energy = sec.energy * fade;

    f.beat = false;
    if (step !== this.lastStep) {
      this.lastStep = step;
      const p = this.pattern;
      const k = p.kick[s16];
      if (k && sec.kick) {
        this.kick = Math.max(this.kick, k * energy);
        f.beat = true;
        this.lastBeatT = t;
        this.beatStrength = k * energy;
      }
      // fills: extra snares on the last beat of a section
      const fill = barIn === sec.bars - 1 && s16 >= 12 && this.rng.chance(0.6);
      if (p.snare[s16] || fill) this.snare = Math.max(this.snare, (p.snare[s16] || 0.7) * energy);
      if (p.hat[s16]) this.hat = Math.max(this.hat, p.hat[s16] * energy * this.rng.range(0.7, 1));
      if (p.bass[s16]) this.bass = Math.max(this.bass, p.bass[s16] * energy);
      // lead melody: new note on some 8ths
      if (s16 % 2 === 0 && this.rng.chance(sec.lead * 0.55)) {
        const deg = this.rng.pick(PENTATONIC) + this.rootNote;
        this.leadPos = 0.36 + deg * 0.018;
        this.lead = Math.max(this.lead, sec.lead * energy * this.rng.range(0.7, 1));
      }
    }

    // envelope decays
    this.kick *= Math.exp(-dt / 0.11);
    this.snare *= Math.exp(-dt / 0.13);
    this.hat *= Math.exp(-dt / 0.045);
    this.bass *= Math.exp(-dt / 0.28);
    this.lead *= Math.exp(-dt / 0.45);

    const pad = (PAD_LEVEL + 0.1 * Math.sin(t * 0.21) + 0.06 * Math.sin(t * 0.07 + 1)) * energy;
    // two slowly drifting "chord" humps so the bed isn't a flat slope
    const h1 = 0.3 + 0.2 * Math.sin(t * 0.13 + this.rootNote);
    const h2 = 0.65 + 0.15 * Math.sin(t * 0.09 + 2);
    const r = this.rng;
    let total = 0;
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5) / n;
      // per-band random walk wobble (damped)
      this.wobbleV[i] = this.wobbleV[i] * 0.9 + (r.next() - 0.5) * 0.035;
      this.wobble[i] = Math.max(-0.45, Math.min(0.45, this.wobble[i] * 0.985 + this.wobbleV[i]));

      let v = pad * (0.75 - 0.5 * x + 0.45 * gauss(x, h1, 0.12) + 0.3 * gauss(x, h2, 0.1)) * (1 + this.wobble[i]);
      v += this.kick * (gauss(x, 0.03, 0.07) * 1.15 + gauss(x, 0.12, 0.08) * 0.35);
      v += this.bass * gauss(x, this.bassCenter, 0.055) * 0.85;
      v += this.snare * (gauss(x, 0.42, 0.16) * 0.55 + smoothstep(0.3, 0.9, x) * 0.3);
      v += this.hat * smoothstep(0.62, 0.92, x) * 0.75;
      v += this.lead * (gauss(x, this.leadPos, 0.03) * 0.7 + gauss(x, this.leadPos + 0.11, 0.03) * 0.38 + gauss(x, this.leadPos + 0.18, 0.03) * 0.2);
      v *= 1 + (r.next() - 0.5) * JITTER;
      v = 1 - Math.exp(-DRIVE * Math.max(0, v));
      // instant attack, smoothed release
      const prev = this.raw[i];
      const out = v > prev ? v : prev + (v - prev) * (1 - Math.exp(-dt / RELEASE_TAU));
      this.raw[i] = out;
      f.bands[i] = Math.min(1, out);
      total += out;
    }
    f.level = total / n;
    f.bpm = this.bpm;
    f.sinceBeat = t - this.lastBeatT;
    f.beatStrength = this.beatStrength * Math.exp(-f.sinceBeat / 0.25);
    return f;
  }
}
