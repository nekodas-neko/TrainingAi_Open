import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { waterTileCaption } from '../src/features/health/data/water-entry.ts';

// #4361 item 10: no water reads "Not logged", not a dash; skipping a meal is a labelled button.

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('the Water tile says Not logged when nothing is logged', () => {
  assert.equal(waterTileCaption(null), 'Not logged');
  assert.equal(waterTileCaption(0), 'Not logged');
  assert.equal(waterTileCaption(750), '750 ml');
  assert.match(read('features/nutrition/screens/NutritionScreen.tsx'), /waterTileCaption\(/);
});

test('the meal header skip control is the word Skip, not a bare icon', () => {
  const header = read('features/nutrition/components/MealSectionHeader.tsx');
  assert.match(header, /title="Skip"/);
  assert.doesNotMatch(header, /icon=\{status === 'skipped' \? 'undo' : 'skip'\}/);
});
