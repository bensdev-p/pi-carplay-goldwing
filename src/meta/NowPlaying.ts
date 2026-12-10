/** "Now playing" metadata. CarPlay (via the Electron app) will implement MetadataProvider later. */
export interface NowPlaying {
  title: string;
  artist: string;
  album?: string;
  source: 'carplay' | 'bluetooth' | 'radio' | 'mock';
  playing: boolean;
  durationSec?: number;
  positionSec?: number;
}

export interface MetadataProvider {
  current(): NowPlaying | null;
  /** Returns an unsubscribe function. */
  subscribe(cb: (np: NowPlaying | null) => void): () => void;
}

/** Push-style provider other code (Electron IPC, WebSocket) can feed. */
export class ManualProvider implements MetadataProvider {
  private np: NowPlaying | null = null;
  private subs = new Set<(np: NowPlaying | null) => void>();
  current() {
    return this.np;
  }
  set(np: NowPlaying | null) {
    this.np = np;
    for (const s of this.subs) s(np);
  }
  subscribe(cb: (np: NowPlaying | null) => void) {
    this.subs.add(cb);
    return () => {
      this.subs.delete(cb);
    };
  }
}
