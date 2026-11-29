// Pre-renders the cat art the Collection home-screen widget draws (#2190). An AppWidget cannot draw
// SVG or filters, and the art sits behind auth, so the still poses (the same stripArt() the phone's
// own cards use) become small PNGs inside the module's resources. Run it after the art in
// assets/cats/ changes; a test fails when the files and the list below drift.
//
// Only tiers II–VI are made: the widget shows the cat a merge will make, and no merge makes a tier I.
// It reads `sharp`, which the repository root already installs; nothing is added to any package.json.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { artDir, classes, stripArt, tiers } from './cat-art.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const outDir = resolve(root, 'modules/home-widgets/android/src/main/res/drawable-nodpi');
/** Pixels per side: the widget draws it at about 36 dp, which is about 130 px on the S25 Ultra. */
export const SIZE = 128;
export const widgetTiers = tiers.filter((tier) => tier >= 2);
export const widgetArtKeys = classes.flatMap((cls) => widgetTiers.map((tier) => `${cls}-${tier}`));
/** `tank-3` → `home_widget_cat_tank_3`, an Android resource name. */
export const resourceName = (key) => `home_widget_cat_${key.replace('-', '_')}`;

export async function renderAll() {
  const sharp = createRequire(resolve(root, '../package.json'))('sharp');
  mkdirSync(outDir, { recursive: true });
  for (const key of widgetArtKeys) {
    const svg = stripArt(readFileSync(resolve(artDir, `${key}.svg`), 'utf8'));
    const png = await sharp(Buffer.from(svg), { density: 96 * (SIZE / 128) })
      .resize(SIZE, SIZE)
      .png({ compressionLevel: 9, palette: true, quality: 90 })
      .toBuffer();
    writeFileSync(resolve(outDir, `${resourceName(key)}.png`), png);
  }
  return widgetArtKeys.length;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(`wrote ${await renderAll()} images to ${outDir}`);
}
