import assert from 'node:assert/strict';
import test from 'node:test';
import { repsSummary, workoutDaySummary } from '../src/features/workouts/logging/summary.ts';

test('matching sets read as sets × reps, differing sets list every count', () => {
  assert.equal(repsSummary([8, 8, 8], 3), '3 × 8');
  assert.equal(repsSummary([8, 8, 7, 6], 4), '8, 8, 7, 6');
  assert.equal(repsSummary([], 0), '—');
});

test('the day summary pairs each count with its label and keeps the energy sentence apart', () => {
  const entries = [
    { reps: [8, 8], setWeights: [60, 60], volume: 960 },
    { reps: [10], setWeights: [40], volume: 400 },
  ];
  const summary = workoutDaySummary(entries, null, { kcal: 212.4, source: 'hr' });
  assert.deepEqual(summary.counts, [
    { label: 'Volume', value: '1,360 kg' },
    { label: 'Exercises', value: '2' },
    { label: 'Sets', value: '3' },
  ]);
  assert.equal(summary.energy, '~212 kcal estimated from heart rate');
  assert.equal(workoutDaySummary(entries, null, { kcal: 0, source: 'met' }).energy, null);
  assert.equal(workoutDaySummary(entries, null).energy, null);
});

test('the day card draws its counts as one borderless row, not a grid of tiles', async () => {
  const { readFileSync } = await import('node:fs');
  const screen = readFileSync(new URL('../src/features/workouts/screens/WorkoutHistoryScreen.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(screen, /MetricTile|<Grid\b/);
});

test('more than six differing sets show the first six and how many are left', () => {
  assert.equal(repsSummary([10, 9, 9, 8, 8, 7, 7, 6], 8), '10, 9, 9, 8, 8, 7 +2 more');
  assert.equal(repsSummary([10, 9, 9, 8, 8, 7], 6), '10, 9, 9, 8, 8, 7');
});
