/**
 * Scenes never touch raw audio: they get one of these per frame.
 * All band values are normalized 0..1, log-spaced low → high.
 */
export interface AudioFrame {
  bands: Float32Array;
  /** Overall loudness 0..1. */
  level: number;
  /** True only on the frame a beat was detected. */
  beat: boolean;
  /** 0..1 strength of the most recent beat; decays between beats. */
  beatStrength: number;
  /** Estimated tempo, or null if unknown. */
  bpm: number | null;
  /** Seconds since the last beat. */
  sinceBeat: number;
}

export type AudioSourceId = 'procedural' | 'webaudio' | 'loopback';

export interface AudioSource {
  readonly id: AudioSourceId;
  readonly label: string;
  start(): Promise<void>;
  stop(): void;
  setBandCount(n: number): void;
  /** Called once per rendered frame with monotonic seconds. Returns a reused object: don't keep it. */
  sample(t: number): AudioFrame;
}

export function makeFrame(bands: number): AudioFrame {
  return { bands: new Float32Array(bands), level: 0, beat: false, beatStrength: 0, bpm: null, sinceBeat: 99 };
}

/** A silent source, used while another one is starting or failed. */
export class SilentSource implements AudioSource {
  readonly id = 'procedural' as const;
  readonly label = 'silent';
  private frame: AudioFrame;
  constructor(bands = 32) {
    this.frame = makeFrame(bands);
  }
  async start() {}
  stop() {}
  setBandCount(n: number) {
    this.frame = makeFrame(n);
  }
  sample() {
    this.frame.beat = false;
    return this.frame;
  }
}
