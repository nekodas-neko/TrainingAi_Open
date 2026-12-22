// #4436 item 6: the Goals row for food is "Calories eaten", and unset goals leave a pointer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { goalRowLabel, goalsHint } from '../src/features/health/progressPresentation.ts';

test('the calories goal says it is food eaten', () => {
  assert.equal(goalRowLabel('Calories'), 'Calories eaten');
  assert.equal(goalRowLabel('Steps'), 'Steps');
  const panel = readFileSync(
    new URL('../src/features/health/components/ProgressPanel.tsx', import.meta.url),
    'utf8',
  );
  assert.match(panel, /icon: 'nutrition' as const/);
  assert.doesNotMatch(panel, /icon: 'flame'/);
});

test('a goal the person can set and has not is named, with where to set it', () => {
  assert.equal(goalsHint([]), null);
  assert.equal(goalsHint(['Water']), 'Your water goal shows here once set. Set it in More, under Goals.');
  assert.equal(
    goalsHint(['Steps', 'Water', 'Sleep']),
    'Your steps, water and sleep goals show here once set. Set them in More, under Goals.',
  );
  assert.equal(
    goalsHint(['Sleep', 'Workouts']),
    'Your sleep goal shows here once set. Set it in More, under Goals.',
  );
});

test('a week with no scheduled workouts, or no calorie budget, is not something to set here', () => {
  assert.equal(goalsHint(['Workouts']), null);
  assert.equal(goalsHint(['Calories', 'Workouts']), null);
});
