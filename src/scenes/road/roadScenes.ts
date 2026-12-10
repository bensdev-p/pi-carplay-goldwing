import type { Rng } from '../../core/rng';
import type { RoadTrack } from '../../gfx/road3d';
import type { SceneFactory } from '../types';
import { PROP, RoadScene, RoadSceneConfig } from './RoadScene';

/* =========================================================================
 * The three chase-cam road scenes, as configs for RoadScene. Each builds its
 * own original track (seeded, so it's the same every run) and dresses it.
 * Tweak speeds, lean, rival counts and scenery here.
 * ========================================================================= */

/** Chevron signs on the outside of every curve sharper than `min`. */
function chevrons(t: RoadTrack, min: number, every = 6) {
  for (let i = 0; i < t.length; i += every) {
    const c = t.curve[i];
    if (Math.abs(c) < min) continue;
    // right-hand bend (c > 0): sign on the left, arrow pointing right
    t.prop(i, PROP.chevron, c > 0 ? -1.35 : 1.35, 520, c > 0);
  }
}

function trees(t: RoadTrack, r: Rng, kinds: number[], density: number, near = 1.7, far = 5) {
  for (let i = 0; i < t.length; i++) {
    for (const side of [-1, 1]) {
      if (r.next() > density) continue;
      const off = side * (near + r.next() * (far - near));
      t.prop(i, kinds[Math.floor(r.next() * kinds.length)], off, 700 + r.next() * 650, r.next() < 0.5);
    }
  }
}

// ------------------------------------------------------------- touring ride
const touring: RoadSceneConfig = {
  id: 'touring',
  title: 'Touring Ride',
  bike: 'touring',
  fps: 30,
  speed: [3600, 4600],
  cornerBrake: 0.05,
  leanGain: 0.0009,
  style: { lanes: 2, center: 'double', edgeLines: true, rumbleWidth: 0.07, bandLen: 3 },
  line: 0.45, // right-hand lane
  rivals: 2, // riding buddies up the road
  rivalPace: [0.995, 1.005],
  sky: 'sunset',
  autoNight: true, // moonlit ride with the headlight on when the display is in night mode
  mountains: { height: 0.22, roughness: 1, layers: 2 },
  treeline: true,
  clouds: 9,
  birds: 5,
  kerbs: false,
  hud: 'touring',
  mphPerUnit: 0.0145,
  build(t, r) {
    t.add(0, 40, 0, 0);
    for (let s = 0; s < 16; s++) {
      const dir = r.next() < 0.5 ? -1 : 1;
      const hill = (r.next() - 0.5) * 2 * [0, 900, 1800, 2600][Math.floor(r.next() * 4)];
      t.add(r.int(12, 24), r.int(14, 40), r.int(12, 24), dir * r.range(1.2, 5.5), hill);
      if (r.next() < 0.6) t.add(4, r.int(15, 45), 4, 0, (r.next() - 0.5) * 1200);
    }
    t.finish();
    trees(t, r, [PROP.pine, PROP.pine, PROP.oak], 0.24, 1.9, 6);
    // undergrowth and the odd pasture fence
    for (let i = 3; i < t.length; i += 4) if (r.next() < 0.5) t.prop(i, PROP.bush, (r.next() < 0.5 ? -1 : 1) * r.range(1.45, 2.4), 420, r.next() < 0.5);
    for (let i = 0; i < t.length; i += 90) for (let k = 0; k < 14; k++) t.prop(i + k, PROP.fence, -1.6, 360);
    for (let i = 0; i < t.length; i += 10) t.prop(i, PROP.post, 1.18, 260);
    for (let i = 5; i < t.length; i += 10) t.prop(i, PROP.post, -1.18, 260);
    for (let i = 0; i < t.length; i += 23) if (r.next() < 0.5) t.prop(i, PROP.rock, (r.next() < 0.5 ? -1 : 1) * r.range(1.6, 2.6), 380);
    chevrons(t, 4);
  },
};

// ------------------------------------------------------------- bagger race
const bagger: RoadSceneConfig = {
  id: 'baggers',
  title: 'Bagger Race',
  bike: 'bagger',
  fps: 30,
  speed: [4600, 6600],
  cornerBrake: 0.03,
  leanGain: 0.0007,
  style: { lanes: 1, center: 'none', edgeLines: true, rumbleWidth: 0.14, bandLen: 2 },
  line: 'racing',
  rivals: 7,
  rivalPace: [0.9, 1.04],
  sky: 'dusk',
  mountains: { height: 0.16, roughness: 0.6, layers: 2 },
  clouds: 6,
  kerbs: true,
  sparks: 'boards', // floorboards scrape at full lean
  lineSwing: 0.75,
  hud: 'race',
  mphPerUnit: 0.019,
  build(t, r) {
    t.add(0, 60, 0, 0); // start/finish straight
    for (let s = 0; s < 12; s++) {
      const dir = r.next() < 0.55 ? 1 : -1;
      t.add(r.int(6, 12), r.int(8, 26), r.int(6, 12), dir * r.range(5, 12), (r.next() - 0.5) * 800);
      t.add(3, r.int(10, 30), 3, 0);
    }
    t.finish();
    // grandstands along the main straight
    for (let i = 4; i < 56; i += 2) {
      t.prop(i, PROP.stand, -1.9, 900);
      t.prop(i, PROP.stand, 1.9, 900);
    }
    for (let i = 0; i < t.length; i += 2) {
      if (i < 58) continue;
      t.prop(i, PROP.barrier, -1.32, 300);
      t.prop(i, PROP.barrier, 1.32, 300);
    }
    for (let i = 70; i < t.length; i += 27) t.prop(i, PROP.billboard, (i / 27) % 2 ? 2.1 : -2.1, 1100);
    // fans along the fences at the corners, marshal posts with flags
    for (let i = 60; i < t.length; i++) if (Math.abs(t.curve[i]) > 7 && i % 2 === 0) t.prop(i, PROP.crowd, t.curve[i] > 0 ? -1.75 : 1.75, 520);
    for (let i = 80; i < t.length; i += 45) t.prop(i, PROP.flag, i % 2 ? 1.6 : -1.6, 640, i % 2 === 1);
    trees(t, r, [PROP.oak, PROP.pine], 0.12, 2.8, 6);
    chevrons(t, 8, 8);
  },
};

// ------------------------------------------------------------- GP race
const gp: RoadSceneConfig = {
  id: 'gp',
  title: 'Grand Prix Night',
  bike: 'gp',
  fps: 30,
  speed: [6200, 9400],
  cornerBrake: 0.025,
  leanGain: 0.00068,
  style: { lanes: 1, center: 'none', edgeLines: true, rumbleWidth: 0.16, bandLen: 2 },
  line: 'racing',
  rivals: 9,
  rivalPace: [0.9, 1.05],
  sky: 'night',
  mountains: { height: 0.12, roughness: 0.4, layers: 1 },
  kerbs: true,
  sparks: 'knee', // knee sliders and pegs touching down
  lineSwing: 0.4, // tight, fast corners: keep the line from weaving
  hud: 'race',
  mphPerUnit: 0.0205,
  build(t, r) {
    t.add(0, 70, 0, 0);
    for (let s = 0; s < 14; s++) {
      const dir = r.next() < 0.5 ? 1 : -1;
      const tight = r.next() < 0.3;
      t.add(r.int(5, 10), tight ? r.int(6, 12) : r.int(14, 34), r.int(5, 10), dir * (tight ? r.range(12, 18) : r.range(4, 9)), (r.next() - 0.5) * 2000);
      // chicane now and then
      if (r.next() < 0.3) {
        t.add(3, 5, 3, -dir * 10);
        t.add(3, 5, 3, dir * 10);
      }
      t.add(3, r.int(12, 40), 3, 0);
    }
    t.finish();
    // floodlights both sides, palms and stands
    for (let i = 0; i < t.length; i += 12) {
      t.prop(i, PROP.lamp, -1.55, 1150);
      t.prop(i + 6, PROP.lamp, 1.55, 1150, true);
      t.lightPool(i, 3, 0.8);
      t.lightPool(i + 6, 3, 0.8);
    }
    for (let i = 6; i < 64; i += 2) {
      t.prop(i, PROP.stand, -2.2, 1000);
      t.prop(i, PROP.stand, 2.2, 1000);
    }
    for (let i = 66; i < t.length; i += 2) {
      t.prop(i, PROP.barrier, -1.35, 300);
      t.prop(i, PROP.barrier, 1.35, 300);
    }
    trees(t, r, [PROP.palm, PROP.palm, PROP.oak], 0.1, 2.6, 6);
    for (let i = 66; i < t.length; i++) if (Math.abs(t.curve[i]) > 11 && i % 2 === 0) t.prop(i, PROP.crowd, t.curve[i] > 0 ? -1.8 : 1.8, 520);
    for (let i = 90; i < t.length; i += 50) t.prop(i, PROP.flag, i % 2 ? 1.62 : -1.62, 640, i % 2 === 1);
    chevrons(t, 9, 7);
  },
};

const factory = (cfg: RoadSceneConfig): SceneFactory => ({ id: cfg.id, title: cfg.title, create: () => new RoadScene(cfg) });

export const touringScene = factory(touring);
export const baggerScene = factory(bagger);
export const gpScene = factory(gp);
