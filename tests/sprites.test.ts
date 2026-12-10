import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

const DIR = path.resolve(__dirname, '../assets/sprites');
const index = JSON.parse(fs.readFileSync(path.join(DIR, 'index.json'), 'utf8')) as { sheets: string[] };

describe('sprite manifests', () => {
  for (const name of index.sheets) {
    it(`${name}: frames fit the PNG, anchor inside the frame`, () => {
      const m = JSON.parse(fs.readFileSync(path.join(DIR, `${name}.json`), 'utf8'));
      const png = PNG.sync.read(fs.readFileSync(path.join(DIR, m.image)));
      expect(m.anchor[0]).toBeGreaterThanOrEqual(0);
      expect(m.anchor[0]).toBeLessThanOrEqual(m.frameWidth);
      expect(m.anchor[1]).toBeLessThanOrEqual(m.frameHeight);
      for (const [anim, a] of Object.entries<{ row: number; frames: number; angles?: number[] }>(m.animations)) {
        expect((a.row + 1) * m.frameHeight, anim).toBeLessThanOrEqual(png.height);
        expect(a.frames * m.frameWidth, anim).toBeLessThanOrEqual(png.width);
        if (a.angles) expect(a.angles.length).toBe(a.frames);
      }
    });
  }
});
