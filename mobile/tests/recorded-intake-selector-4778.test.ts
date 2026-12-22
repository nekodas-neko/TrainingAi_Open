// #4778: useRecordedIntake reads the day's memoised view and the operations list, not the whole
// nutrition store, so Home's energy and nutrition cards skip a publish that changes neither.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const source = readFileSync(
  new URL('../src/features/nutrition/data/useRecordedIntake.ts', import.meta.url),
  'utf8',
);

test('useRecordedIntake does not subscribe to the whole nutrition state', () => {
  assert.doesNotMatch(source, /\buseNutrition\(/);
  assert.match(source, /useNutritionView\(date\)/);
  assert.match(source, /useNutritionSelector\(/);
});
