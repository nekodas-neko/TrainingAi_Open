import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { trialById } from '../src/features/trials/registry.ts';
import { hasSlots, slotRows } from '../src/features/trials/data/meal-slots.ts';

// Made-up slots and numbers.
const answer = (slots: { name: string; avgKcal: number; days: number }[]) => ({ from: '2026-11-01', to: '2026-11-30', days: [], slots });
const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('a full history: each slot reads with its average calories and the days it was logged, in the server’s order', () => {
  const rows = slotRows([
    { name: 'Breakfast', avgKcal: 1450, days: 28 },
    { name: 'Lunch', avgKcal: 620, days: 20 },
    { name: 'Supper', avgKcal: 180, days: 3 },
  ]);
  assert.deepEqual(rows.map((r) => r.name), ['Breakfast', 'Lunch', 'Supper']);
  assert.equal(rows[0].text, '1,450 kcal · 28 days');
  assert.equal(rows[0].spoken, 'Breakfast: 1,450 kcal on average, over 28 days it was logged');
});

test('a short history: one logged day is singular, and a slot never logged is not listed as 0', () => {
  const rows = slotRows([{ name: 'Lunch', avgKcal: 600, days: 1 }]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].text, '600 kcal · 1 day');
  assert.ok(rows.every((r) => !/^0 kcal/.test(r.text)));
});

test('an empty history has no slots to show', () => {
  assert.equal(hasSlots(answer([])), false);
  assert.equal(hasSlots(answer([{ name: 'Lunch', avgKcal: 600, days: 1 }])), true);
});

test('it is registered, off by default, owns no saved view, reads through its gate and judges nothing', () => {
  assert.equal(trialById('meal-slots')?.screen, 'more-trial-meal-slots');
  assert.equal(defaultTrialState()['meal-slots'].on, false);
  assert.deepEqual(TRIAL_VIEWS['meal-slots'](), []);
  const screen = src('features/trials/screens/MealSlotsTrialScreen.tsx');
  assert.match(screen, /useTrialGate\('meal-slots'/);
  assert.match(screen, /Check your connection and try again\./);
  assert.match(screen, /action="Retry"/);
  assert.match(screen, /accessibilityLabel=\{row\.spoken\}/);
  assert.match(src('app/App.tsx'), /more-trial-meal-slots/);
  const words = src('features/trials/data/meal-slots.ts') + screen;
  assert.doesNotMatch(words, /\b(high|low|too much|too little|should|recommended|healthy|target|limit)\b/i);
});
