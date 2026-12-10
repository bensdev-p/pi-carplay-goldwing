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
      t.prop(i, kinds[Math.floor(r.next() * kinds.length)], off, 900 + r.next() * 900, r.next() < 0.5);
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
  mountains: { height: 0.3, roughness: 1, layers: 2 },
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
    trees(t, r, [PROP.pine, PROP.pine, PROP.oak], 0.32, 1.8, 6);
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
  leanGain: 0.00055,
  style: { lanes: 1, center: 'none', edgeLines: true, rumbleWidth: 0.14, bandLen: 2 },
  line: 'racing',
  rivals: 7,
  rivalPace: [0.95, 1.06],
  sky: 'dusk',
  mountains: { height: 0.16, roughness: 0.6, layers: 2 },
  kerbs: true,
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
  leanGain: 0.00052,
  style: { lanes: 1, center: 'none', edgeLines: true, rumbleWidth: 0.16, bandLen: 2 },
  line: 'racing',
  rivals: 9,
  rivalPace: [0.94, 1.07],
  sky: 'night',
  mountains: { height: 0.12, roughness: 0.4, layers: 1 },
  kerbs: true,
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
    chevrons(t, 9, 7);
  },
};

const factory = (cfg: RoadSceneConfig): SceneFactory => ({ id: cfg.id, title: cfg.title, create: () => new RoadScene(cfg) });

export const touringScene = factory(touring);
export const baggerScene = factory(bagger);
export const gpScene = factory(gp);
