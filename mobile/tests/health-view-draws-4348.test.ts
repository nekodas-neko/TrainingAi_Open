import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FIRST_PAINT_LIMIT_MS, healthViewOpens } from '../src/features/health/data/view-gate.ts';
import { resourceWaiting } from '../src/features/workouts/data/resource-wait.ts';

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const answered = { data: {}, loading: false };
const pending = { data: null, loading: true };
const idle = { data: null, loading: false };

// Twelve reads in the Body view's order; the gate looks at the first and ignores the rest.
const gate = (states: { data: object | null; loading: boolean }[], extra = {}) =>
  healthViewOpens({
    firstWaiting: resourceWaiting(states[0]),
    recordsReady: true,
    limitReached: false,
    ...extra,
  });

test('eleven reads answered and one pending: the view draws, the waiting card holds its place', () => {
  const states = Array.from({ length: 12 }, (_, i) => (i === 11 ? pending : answered));
  assert.equal(gate(states), true);
  assert.equal(states.filter(resourceWaiting).length, 1);
});
test('a read that is idle blocks nothing', () => {
  const states = [answered, idle, ...Array.from({ length: 10 }, () => answered)];
  assert.equal(gate(states), true);
  assert.equal(resourceWaiting(idle), false);
});
test('a cold open holds the first paint for the first card, and never past the limit', () => {
  const cold = Array.from({ length: 12 }, () => pending);
  assert.equal(gate(cold), false);
  assert.equal(gate(cold, { limitReached: true }), true);
  assert.ok(FIRST_PAINT_LIMIT_MS >= 1000 && FIRST_PAINT_LIMIT_MS <= 2000);
});
test("the phone's own records still hold the first paint, within the same limit", () => {
  assert.equal(gate([answered], { recordsReady: false }), false);
  assert.equal(gate([answered], { recordsReady: false, limitReached: true }), true);
});
test('a repeat visit with saved data draws on the first frame, with no placeholder', () => {
  // Saved data counts as answered even while a refresh is in flight.
  const refreshing = { data: {}, loading: true };
  assert.equal(resourceWaiting(refreshing), false);
  assert.equal(gate([refreshing, refreshing]), true);
});
test('the view no longer waits for every spec', () => {
  const view = src('features/health/components/HealthViewReady.tsx');
  assert.match(view, /healthViewOpens\(/);
  assert.ok(!/specs\.every\(/.test(view));
});

test('each server-fed Health card holds its place while its own read waits', () => {
  const cards: [string, RegExp][] = [
    ['features/health/components/MuscleStatusCard.tsx', /reservedHeights\.muscleStatus/],
    ['features/health/components/BodyWeightCards.tsx', /reservedHeights\.weightPaceRow/],
    ['features/health/components/BodyWeightCards.tsx', /reservedHeights\.weightGoalRow/],
    ['features/health/components/TrainingPanel.tsx', /reservedHeights\.trainingLoad/],
    ['features/health/components/TrainingPanel.tsx', /reservedHeights\.periodizationRows/],
    ['features/health/components/TrainingPanel.tsx', /reservedHeights\.muscleVolume/],
    ['features/health/components/TrainingPanel.tsx', /reservedHeights\.movementRows/],
    ['features/health/components/TrainingPanel.tsx', /reservedHeights\.activityRow/],
    ['features/health/components/ProgressPanel.tsx', /reservedHeights\.strengthWorking/],
    ['features/progress/StrengthScreen.tsx', /resourceWaiting\(strength\)/],
  ];
  for (const [file, pattern] of cards) assert.match(src(file), pattern, `${file} ${pattern}`);
});
test('a repeat visit shows saved figures, not the placeholder', () => {
  // The placeholder is drawn only for a read with no data; cached data makes it null.
  const block = src('features/health/components/WaitingBlock.tsx');
  assert.match(block, /return waiting \? /);
  const training = src('features/health/components/TrainingPanel.tsx');
  assert.match(training, /waiting=\{resourceWaiting\(muscles\)\}/);
  assert.equal(resourceWaiting({ data: { muscles: [] }, loading: true }), false);
});
test('the strength card says nothing about unavailable history while the read is pending', () => {
  const screen = src('features/progress/StrengthScreen.tsx');
  assert.ok(screen.indexOf('resourceWaiting(strength)') < screen.indexOf('Your strength history is unavailable'));
});
