/**
 * Regenerate every sprite sheet:  npm run sprites
 * Writes assets/sprites/<name>.png + <name>.json, index.json, master-palette.gpl,
 * and 4× previews in tools/sprites/preview/ (gitignored).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeMasterPalette, writePreview } from './lib/pixel';
import { buildDolphin } from './dolphin';
import { buildGull } from './gull';
import { buildSplash } from './splash';
import { buildCar } from './car';
import { buildRoadside } from './roadside';
import { buildBikes } from './bikes';
import { buildProps3d } from './props3d';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'assets/sprites');
const PREVIEW = path.join(ROOT, 'tools/sprites/preview');

const BUILDERS: Record<string, (out: string) => unknown> = {
  dolphin: buildDolphin,
  gull: buildGull,
  splash: buildSplash,
  car: buildCar,
  roadside: buildRoadside,
  bikes: buildBikes,
  props3d: buildProps3d,
};

const only = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(PREVIEW, { recursive: true });
for (const [name, build] of Object.entries(BUILDERS)) {
  if (only.length && !only.includes(name)) continue;
  build(OUT);
  writePreview(path.join(OUT, `${name}.png`), path.join(PREVIEW, `${name}.png`), 4);
  console.log(`✓ ${name}`);
}
// index = every manifest present (hand-made sheets included)
const sheets = fs.readdirSync(OUT).filter((f) => f.endsWith('.json') && f !== 'index.json').map((f) => f.replace(/\.json$/, '')).sort();
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({ sheets }, null, 2) + '\n');
writeMasterPalette(OUT);
console.log(`index: ${sheets.join(', ')}`);
