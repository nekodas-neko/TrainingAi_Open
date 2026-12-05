import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeBarMetric } from '@trainingai/shared/health/strength-progress';
import { strengthDelta, strengthGroups } from '../src/features/health/progressPresentation';
import { oneRmTrendEntries, unplottedLatestReason } from '../src/features/workouts/data/exercise-history';

const colors = { trendUp: 'UP', trendDown: 'DOWN' };
const lift = {
  sessionName: 'Lower',
  exercise: 'Made-up Calf Raise',
  estimated1rm: 20,
  previousEstimated1rm: 18,
  personalRecord1rm: 20,
  weight: 15,
  exerciseType: 'weighted' as const,
  lastReps: null,
  maxReps: null,
};

test('a pounds lift reads its best 1RM and change in lb, in both modes', () => {
  const latest = computeBarMetric(lift, 'latest', 'lb')!;
  assert.equal(latest.label, '44 lb');
  assert.deepEqual(strengthDelta(latest, colors), { text: '+4.4 lb', color: 'UP' });
  assert.equal(computeBarMetric(lift, 'working', 'lb')!.label, '44 lb');
});

test('a kilogram lift and a bodyweight lift are unchanged', () => {
  assert.equal(computeBarMetric(lift, 'latest')!.label, '20 kg');
  assert.deepEqual(strengthDelta(computeBarMetric(lift, 'latest')!, colors), { text: '+2 kg', color: 'UP' });
  const bw = computeBarMetric(
    { ...lift, exerciseType: 'bodyweight', lastReps: 8, maxReps: 10 },
    'working',
    'lb',
  )!;
  assert.equal(bw.label, '10 reps');
});

test('strengthGroups reads each lift in the unit its name was logged in', () => {
  const groups = strengthGroups(
    [lift, { ...lift, exercise: 'Made-up Row' }],
    'latest',
    (e) => (e.exercise === 'Made-up Calf Raise' ? 'lb' : 'kg'),
  );
  assert.deepEqual(groups[0].rows.map((r) => r.metric.label), ['44 lb', '20 kg']);
});

test('the trend skips a newest deload and says why; a plotted newest session needs no note', () => {
  const entries = [
    { date: '2026/12/02 10:00', estimated1rm: 0, isDeload: true },
    { date: '2026/11/23 10:00', estimated1rm: 30, isDeload: false },
  ];
  assert.deepEqual(oneRmTrendEntries(entries).map((e) => e.date), ['2026/11/23 10:00']);
  assert.equal(unplottedLatestReason(entries), 'deload');
  assert.equal(unplottedLatestReason([{ estimated1rm: null, isDeload: false }]), 'no-estimate');
  assert.equal(unplottedLatestReason([entries[1]]), null);
  assert.equal(unplottedLatestReason([]), null);
});
