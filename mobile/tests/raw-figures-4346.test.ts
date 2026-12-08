import assert from 'node:assert/strict';
import test from 'node:test';
import {
  baselineResultRows,
  clockLabel,
  heartTileFigure,
} from '../src/features/activities/data/figure-labels.ts';
import type { FitnessTest } from '../src/features/activities/data/cardio-view.ts';

test('a stored 24-hour start time reads in the app clock form', () => {
  assert.equal(clockLabel('14:05'), '2:05 pm');
  assert.equal(clockLabel('08:30'), '8:30 am');
  assert.equal(clockLabel(null), '');
  assert.equal(clockLabel('later'), '');
});

test('a baseline result has a formatted date, a unit on each figure and a clock duration', () => {
  const row = { id: 'x', date: '2026-09-01', testType: 'cooper-12min', vo2maxEst: 38.4, distanceM: 2400, durationSec: 360 } as FitnessTest;
  const rows = baselineResultRows(row, true);
  assert.match(rows[0].value, /Sep/);
  assert.equal(rows[1].value, '38.4 mL/kg/min');
  assert.equal(rows[2].value, '2,400 m');
  assert.equal(rows[3].value, '6:00 min');
  assert.equal(baselineResultRows({ ...row, hrr1Bpm: 22 } as FitnessTest, false)[1].value, '22 bpm');
  assert.equal(baselineResultRows({ ...row, durationSec: null } as FitnessTest, true)[3].value, '—');
});

test('heart tiles and their change carry bpm', () => {
  assert.deepEqual(heartTileFigure(54, -2), { value: '54 bpm', caption: '-2 bpm' });
  assert.deepEqual(heartTileFigure(54, 3), { value: '54 bpm', caption: '+3 bpm' });
  assert.deepEqual(heartTileFigure(null, 0), { value: null, caption: undefined });
});

test('walk blocks read Warm-up, Slow, Fast and Cool-down, with no dangling separator', async () => {
  const { segmentHeading, segmentKindLabel } = await import('../src/features/activities/data/figure-labels.ts');
  assert.deepEqual(['warmup', 'slow', 'fast', 'cooldown'].map(segmentKindLabel), ['Warm-up', 'Slow', 'Fast', 'Cool-down']);
  assert.equal(segmentHeading({ kind: 'warmup' }, 6), 'Warm-up');
  assert.equal(segmentHeading({ kind: 'cooldown', setNumber: null }, 6), 'Cool-down');
  assert.equal(segmentHeading({ kind: 'fast', setNumber: 2 }, 6), 'Fast · set 2/6');
});
