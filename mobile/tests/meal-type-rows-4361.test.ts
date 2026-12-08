import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { mealTypeSubtitle, movedMealIds } from '../src/features/nutrition/data/meal-type-rows.ts';

// #4361 item 7: Nutrition settings reads hours in 12-hour time, says Optional only when it is, and can move a meal down.

test('hours are 12-hour times and Required is not printed', () => {
  assert.equal(mealTypeSubtitle({ timeStartHour: 5, timeEndHour: 10, required: true }), '5:00 am – 10:00 am');
  assert.equal(mealTypeSubtitle({ timeStartHour: 14, timeEndHour: 16, required: false }), '2:00 pm – 4:00 pm · Optional');
});

test('move down is the mirror of move up', () => {
  const ids = ['a', 'b', 'c'];
  assert.deepEqual(movedMealIds(ids, 1, 'up'), ['b', 'a', 'c']);
  assert.deepEqual(movedMealIds(ids, 1, 'down'), ['a', 'c', 'b']);
  assert.deepEqual(movedMealIds(ids, 2, 'down'), ids);
  assert.deepEqual(movedMealIds(ids, 0, 'up'), ids);
});

test('the last meal has no Move down', () => {
  const src = readFileSync(new URL('../src/features/nutrition/components/NutritionSettings.tsx', import.meta.url), 'utf8');
  assert.match(src, /title="Move down"/);
  assert.match(src, /index < n\.view\.mealTypes\.length - 1 &&/);
});
