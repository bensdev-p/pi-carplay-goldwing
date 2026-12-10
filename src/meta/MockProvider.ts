import { ManualProvider, NowPlaying } from './NowPlaying';

/** Invented titles/artists (no real songs or bands). */
const MOCK_TRACKS: Omit<NowPlaying, 'source' | 'playing'>[] = [
  { title: 'Midnight Interstate', artist: 'The Chrome Horizons', durationSec: 254 },
  { title: 'Neon Switchback', artist: 'Velvet Overdrive', durationSec: 212 },
  { title: 'Fairing Full of Stars', artist: 'Lowland Radio Club', durationSec: 287 },
  { title: 'Six Cylinders of Love', artist: 'Dusty Mainline', durationSec: 199 },
  { title: 'Cassette Summer', artist: 'Palm Static', durationSec: 231 },
  { title: 'Long Way Home (Tour Mix)', artist: 'Aspen Ridge Band', durationSec: 305 },
  { title: 'Signal Fade', artist: 'Mono Lake Echo', durationSec: 244 },
];

/** Cycles invented tracks, advancing position in real time. */
export class MockProvider extends ManualProvider {
  private i = 0;
  private started = 0;
  private timer: ReturnType<typeof setInterval> | null = null;

  start() {
    this.load(0);
    this.timer = setInterval(() => {
      const np = this.current();
      if (!np) return;
      const pos = (Date.now() - this.started) / 1000;
      if (pos >= (np.durationSec ?? 240)) this.load(this.i + 1);
      else np.positionSec = pos;
    }, 1000);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  private load(i: number) {
    this.i = i % MOCK_TRACKS.length;
    this.started = Date.now();
    this.set({ ...MOCK_TRACKS[this.i], source: 'mock', playing: true, positionSec: 0 });
  }
}
