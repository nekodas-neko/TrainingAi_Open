import assert from 'node:assert/strict';
import test from 'node:test';
import { movementPattern } from '@trainingai/shared/muscles';
import {
  MOVEMENT_WINDOW_DAYS,
  movementTrialView,
  movementWindow,
  setsText,
} from '../src/features/trials/data/movement-trial.ts';
import { trialView } from '../src/features/trials/data/trial-state.ts';

const muscles = [
  { muscle: 'chest', sets: 12 },
  { muscle: 'shoulders', sets: 6 },
  { muscle: 'triceps', sets: 4.5 },
  { muscle: 'lats', sets: 10 },
  { muscle: 'biceps', sets: 5 },
  { muscle: 'quads', sets: 12 },
  { muscle: 'glutes', sets: 3 },
  { muscle: 'abs', sets: 2 },
  { muscle: 'lower back', sets: 1 },
];

test('the window is four whole weeks ending today', () => {
  assert.equal(MOVEMENT_WINDOW_DAYS, 28);
  assert.deepEqual(movementWindow('2026-12-12'), { from: '2026-11-15', to: '2026-12-12' });
  // Across a month and a year: calendar days, not milliseconds.
  assert.deepEqual(movementWindow('2027-01-10'), { from: '2026-12-14', to: '2027-01-10' });
});

test('sets fold into push, pull and legs by the shared mapping', () => {
  // The mapping is the shared one: shoulders push, lower back neither.
  assert.equal(movementPattern('shoulders'), 'push');
  assert.equal(movementPattern('lower back'), 'other');
  const view = movementTrialView(muscles);
  const sets = Object.fromEntries(view.patterns.map((row) => [row.key, row.sets]));
  assert.deepEqual(sets, { push: 22.5, pull: 15, legs: 15, other: 3 });
  assert.equal(view.total, 55.5);
  assert.deepEqual(
    view.patterns.map((row) => row.label),
    ['Push', 'Pull', 'Legs', 'Core & other'],
    'a fixed order',
  );
});

test('upper is push plus pull, lower is legs, and core stands apart', () => {
  const view = movementTrialView(muscles);
  const halves = Object.fromEntries(view.halves.map((row) => [row.key, row.sets]));
  assert.deepEqual(halves, { upper: 37.5, lower: 15, core: 3 });
  assert.equal(halves.upper + halves.lower + halves.core, view.total);
});

test('it shows the numbers and passes no judgement', () => {
  const view = movementTrialView([{ muscle: 'chest', sets: 20 }, { muscle: 'lats', sets: 2 }]);
  const words = JSON.stringify(view).toLowerCase();
  for (const verdict of ['too much', 'too little', 'low', 'high', 'target', 'imbalance', 'should']) {
    assert.ok(!new RegExp(`\\b${verdict}\\b`).test(words), verdict);
  }
  assert.equal(view.patterns.find((row) => row.key === 'pull')?.text, '2 sets');
});

test('percentages and half sets read plainly, and a missing pattern is a zero row', () => {
  const view = movementTrialView([{ muscle: 'chest', sets: 3 }, { muscle: 'lats', sets: 1 }]);
  assert.deepEqual(view.patterns.map((row) => row.percent), ['75%', '25%', '0%', '0%']);
  assert.equal(view.patterns[2].text, '0 sets');
  assert.equal(setsText(1), '1 set');
  assert.equal(setsText(4.5), '4.5 sets');
  assert.equal(setsText(2.0000001), '2 sets');
});

test('bad rows are ignored: negative, not a number, and an unknown muscle counts as other', () => {
  const view = movementTrialView([
    { muscle: 'chest', sets: -4 },
    { muscle: 'lats', sets: Number.NaN },
    { muscle: 'mystery', sets: 2 },
  ]);
  assert.equal(view.total, 2);
  assert.equal(view.patterns.find((row) => row.key === 'other')?.sets, 2);
});

test('no sets at all is an empty state, not zeros on a chart', () => {
  assert.equal(movementTrialView([]).total, 0);
  assert.equal(movementTrialView([]).patterns[0].percent, '0%');
  const base = { gate: 'on', hasData: true, loading: false } as const;
  assert.equal(trialView({ ...base, empty: true }), 'empty');
  assert.equal(trialView({ ...base, empty: false }), 'ready');
});

test('the screen is loading until the read answers, and failed when it answered with nothing', () => {
  assert.equal(trialView({ gate: 'loading', hasData: false, loading: true, empty: false }), 'loading');
  assert.equal(trialView({ gate: 'on', hasData: false, loading: true, empty: false }), 'loading');
  assert.equal(trialView({ gate: 'on', hasData: false, loading: false, empty: false }), 'failed');
  assert.equal(trialView({ gate: 'off', hasData: true, loading: false, empty: false }), 'off');
});
