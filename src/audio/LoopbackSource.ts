import { AudioFrame, AudioSource, makeFrame } from './AudioSource';

/**
 * STUB: future source for what's actually playing to the Cardo over Bluetooth.
 *
 * Plan (Pi OS Bookworm uses PipeWire):
 *  1. The Bluetooth A2DP sink to the helmet is a PipeWire node; every sink has a
 *     ".monitor" source. Expose it as a capture device, e.g.
 *       pactl load-module module-remap-source master=<bt_sink>.monitor source_name=idle_viz
 *  2. Chromium can then open it with getUserMedia({ audio: { deviceId } }) and
 *     this class simply wraps WebAudioSource with that deviceId, or
 *  3. if Chromium's capture path is too costly next to CarPlay, a tiny native
 *     helper (pw-cat + FFT) pushes 32 bands + beat at 30 Hz over a WebSocket,
 *     and this class just copies them into the frame.
 *
 * Inside the Electron CarPlay app, the dongle's PCM is already in-process, so
 * an analyser can be attached there directly and fed through `push()`.
 */
export class LoopbackSource implements AudioSource {
  readonly id = 'loopback' as const;
  readonly label = 'loopback (stub)';
  private frame: AudioFrame;
  private ws: WebSocket | null = null;
  private pendingBeat = false;
  private lastBeatT = -99;

  constructor(private url: string | null = null, bands = 32) {
    this.frame = makeFrame(bands);
  }

  async start() {
    if (!this.url) return;
    this.ws = new WebSocket(this.url);
    this.ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as { bands: number[]; beat?: boolean; bpm?: number };
        this.push(msg.bands, !!msg.beat, msg.bpm ?? null);
      } catch {
        /* ignore malformed */
      }
    };
  }

  stop() {
    this.ws?.close();
    this.ws = null;
  }

  setBandCount(n: number) {
    this.frame = makeFrame(n);
  }

  /** External producers (WebSocket, Electron IPC) push normalized bands here. */
  push(bands: ArrayLike<number>, beat: boolean, bpm: number | null) {
    const f = this.frame;
    const n = f.bands.length;
    let total = 0;
    for (let i = 0; i < n; i++) {
      const v = bands[Math.floor((i * bands.length) / n)] ?? 0;
      f.bands[i] = Math.min(1, Math.max(0, v));
      total += f.bands[i];
    }
    f.level = total / n;
    if (beat) this.pendingBeat = true;
    f.bpm = bpm;
  }

  sample(t: number): AudioFrame {
    const f = this.frame;
    f.beat = this.pendingBeat;
    this.pendingBeat = false;
    if (f.beat) this.lastBeatT = t;
    f.sinceBeat = t - this.lastBeatT;
    f.beatStrength = Math.exp(-f.sinceBeat / 0.25);
    return f;
  }
}
