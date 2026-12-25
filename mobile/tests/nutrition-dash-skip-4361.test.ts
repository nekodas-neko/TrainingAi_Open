import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { waterTileCaption } from '../src/features/health/data/water-entry.ts';

// #4361 item 10: no water reads as an amount, not a dash; skipping a meal is a labelled button.

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

// #4146 replaced the "Not logged" tile with a button; with no known total it draws no figure.
test('the water button says 0 ml when nothing is logged', () => {
  assert.equal(waterTileCaption(null), null);
  assert.equal(waterTileCaption(0), '0 ml');
  assert.equal(waterTileCaption(750), '750 ml');
  assert.match(read('features/nutrition/screens/NutritionScreen.tsx'), /waterTileCaption\(/);
});

test('the meal header skip control is the word Skip, not a bare icon', () => {
  const header = read('features/nutrition/components/MealSectionHeader.tsx');
  assert.match(header, /title="Skip"/);
  // #4146: bordered and drawn small, with the hit area kept at the 48 dp touch target.
  assert.match(header, /title="Skip"\s*variant="surface"/);
  // Up and down only: sideways it would run into the plus.
  assert.match(header, /hitSlop=\{\{\s*top: slopTo\([^)]*\),\s*bottom: slopTo\([^)]*\),\s*\}\}/);
  assert.doesNotMatch(header, /icon=\{status === 'skipped' \? 'undo' : 'skip'\}/);
});
