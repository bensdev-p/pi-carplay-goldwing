import { AudioFrame, AudioSource, makeFrame } from './AudioSource';
import { BeatDetector, bandBinRanges } from './bands';

/**
 * Real FFT data from the microphone / line-in, or from an audio file.
 * Uses an AnalyserNode, log-bins it into N bands and normalizes with a slow
 * auto-gain so quiet and loud sources both fill the display.
 */
export type WebAudioInput = { kind: 'mic'; deviceId?: string } | { kind: 'file'; file: File | string } | { kind: 'stream'; stream: MediaStream };

const FFT_SIZE = 2048;
const FLOOR_DB = -85;
const AGC_DECAY = 0.9985; // per frame, how fast the auto-gain ceiling relaxes
const RELEASE = 0.82;

export class WebAudioSource implements AudioSource {
  readonly id = 'webaudio' as const;
  label = 'webaudio';
  private ac: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private bins = new Float32Array(FFT_SIZE / 2);
  private ranges: [number, number][] = [];
  private frame: AudioFrame;
  private ceiling = 0.3;
  private beat: BeatDetector;
  private lastBeat = -99;
  private stream: MediaStream | null = null;
  private media: HTMLAudioElement | null = null;

  constructor(private input: WebAudioInput = { kind: 'mic' }, bands = 32) {
    this.frame = makeFrame(bands);
    this.beat = new BeatDetector(Math.max(2, Math.round(bands / 8)));
  }

  async start() {
    const ac = (this.ac = new AudioContext());
    const analyser = (this.analyser = ac.createAnalyser());
    analyser.fftSize = FFT_SIZE;
    analyser.smoothingTimeConstant = 0.55;
    analyser.minDecibels = FLOOR_DB;
    const inp = this.input;
    if (inp.kind === 'mic' || inp.kind === 'stream') {
      this.stream =
        inp.kind === 'stream'
          ? inp.stream
          : await navigator.mediaDevices.getUserMedia({
              audio: { deviceId: inp.deviceId, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
            });
      ac.createMediaStreamSource(this.stream).connect(analyser);
      this.label = inp.kind === 'mic' ? 'mic/line-in' : 'stream';
    } else {
      const el = (this.media = new Audio(typeof inp.file === 'string' ? inp.file : URL.createObjectURL(inp.file)));
      el.loop = true;
      el.crossOrigin = 'anonymous';
      const src = ac.createMediaElementSource(el);
      src.connect(analyser);
      // No speakers on the bike, but on the desktop it's nice to hear the file.
      src.connect(ac.destination);
      await el.play();
      this.label = 'file';
    }
    if (ac.state === 'suspended') await ac.resume();
    this.ranges = bandBinRanges(this.frame.bands.length, ac.sampleRate, FFT_SIZE);
  }

  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.media?.pause();
    void this.ac?.close();
    this.ac = this.analyser = null;
  }

  setBandCount(n: number) {
    this.frame = makeFrame(n);
    this.beat = new BeatDetector(Math.max(2, Math.round(n / 8)));
    if (this.ac) this.ranges = bandBinRanges(n, this.ac.sampleRate, FFT_SIZE);
  }

  sample(t: number): AudioFrame {
    const f = this.frame;
    f.beat = false;
    if (!this.analyser) return f;
    this.analyser.getFloatFrequencyData(this.bins);
    let peak = 0;
    const n = f.bands.length;
    for (let i = 0; i < n; i++) {
      const [a, b] = this.ranges[i];
      let m = FLOOR_DB;
      for (let j = a; j < b; j++) if (this.bins[j] > m) m = this.bins[j];
      // dB → 0..1, with a gentle high-frequency tilt (music has less energy up top)
      const v = Math.max(0, (m - FLOOR_DB) / -FLOOR_DB) * (1 + (i / n) * 0.35);
      const lin = v * v;
      if (lin > peak) peak = lin;
      this.bins[i] = lin; // reuse as scratch (bins only read in-band above)
    }
    this.ceiling = Math.max(peak, this.ceiling * AGC_DECAY, 0.05);
    let total = 0;
    for (let i = 0; i < n; i++) {
      const v = Math.min(1, this.bins[i] / this.ceiling);
      f.bands[i] = v > f.bands[i] ? v : f.bands[i] * RELEASE + v * (1 - RELEASE);
      total += f.bands[i];
    }
    f.level = total / n;
    if (this.beat.push(f.bands, t)) {
      f.beat = true;
      this.lastBeat = t;
    }
    f.sinceBeat = t - this.lastBeat;
    f.beatStrength = Math.exp(-f.sinceBeat / 0.25);
    f.bpm = this.beat.bpm;
    return f;
  }
}
