import assert from 'node:assert/strict';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { HOUR_MS, gapBucket, gapLines, lastMeal, leftOutLines, mealSleepSpec, type MealNight } from '../src/features/trials/data/last-meal.ts';

const TODAY = '2026-12-14';
const START = Date.parse('2026-12-01T13:00:00Z');
const night = (daysAgo: number, gapH: number | null, extra: Partial<MealNight> = {}): MealNight => ({
  date: shiftDateStr(TODAY, -daysAgo),
  sleepStart: new Date(START).toISOString(),
  lastMealAt: gapH === null ? null : new Date(START - gapH * HOUR_MS).toISOString(),
  onsetLatencySec: 600,
  lowestHeartRate: 50,
  averageHrvMs: 70,
  ...extra,
});
const run = (from: number, n: number, gapH: number | null, extra: Partial<MealNight> = {}) => Array.from({ length: n }, (_, i) => night(from + i, gapH, extra));

test('the buckets: under 2 h, 2 to 4 h (both edges in), over 4 h', () => {
  assert.equal(gapBucket(2 * HOUR_MS - 1), 'under2');
  assert.equal(gapBucket(2 * HOUR_MS), 'twoToFour');
  assert.equal(gapBucket(4 * HOUR_MS), 'twoToFour');
  assert.equal(gapBucket(4 * HOUR_MS + 1), 'over4');
  assert.equal(gapBucket(0), 'under2');
});

test('a bucket of 4 nights is withheld with its count, and one of 5 shows latency, lowest heart rate and HRV', () => {
  const r = lastMeal([...run(1, 4, 1), ...run(6, 5, 3, { onsetLatencySec: 900, lowestHeartRate: 48, averageHrvMs: 80 })], TODAY);
  const under = r.groups.find((g) => g.group === 'under2')!;
  const mid = r.groups.find((g) => g.group === 'twoToFour')!;
  assert.equal(under.enough, false);
  assert.deepEqual(gapLines(under).lines, ['Not enough nights yet: 4 of at least 5']);
  assert.equal(gapLines(under).label, 'Last meal under 2 h before bed: Not enough nights yet: 4 of at least 5.');
  assert.deepEqual(gapLines(mid).lines, [
    'Time to fall asleep: 15 min (5 nights)',
    'Lowest heart rate: 48 bpm (5 nights)',
    'HRV: 80 ms (5 nights)',
  ]);
  assert.equal(gapLines(mid).label, 'Last meal 2 to 4 h before bed, 5 nights. Time to fall asleep: 15 min (5 nights). Lowest heart rate: 48 bpm (5 nights). HRV: 80 ms (5 nights).');
});

test('nights with no evening food are counted and left out, and the nights without measured sleep are counted too', () => {
  const r = lastMeal([...run(1, 6, 3), ...run(8, 12, null)], TODAY);
  assert.equal(r.measured, 18);
  assert.equal(r.noFood, 12);
  assert.equal(r.noSleep, 12);
  assert.deepEqual(leftOutLines(r), ['12 nights left out: no evening food logged.', '12 nights left out: no measured sleep.']);
  assert.equal(r.groups.reduce((a, g) => a + g.days, 0), 6);
});

test('one night left out reads as a singular, and no left out says nothing', () => {
  const r = lastMeal(run(0, 29, 3).concat(night(29, null)), TODAY);
  assert.deepEqual(leftOutLines(r), ['1 night left out: no evening food logged.']);
  const full = lastMeal(run(0, 30, 3), TODAY);
  assert.deepEqual(leftOutLines(full), []);
});

test('an empty history withholds every bucket and counts all 30 nights as having no measured sleep', () => {
  const r = lastMeal([], TODAY);
  assert.ok(r.groups.every((g) => g.days === 0 && !g.enough));
  assert.equal(r.noSleep, 30);
  assert.deepEqual(leftOutLines(r), ['30 nights left out: no measured sleep.']);
});

test('a night outside the 30, a repeated date, or a meal after the sleep start does not count as a measured pair', () => {
  const r = lastMeal([night(31, 3), night(1, 3), night(1, 1), night(2, -1)], TODAY);
  assert.equal(r.measured, 2);
  assert.equal(r.groups.reduce((a, g) => a + g.days, 0), 1);
  assert.equal(r.noFood, 1);
});

test('missing or zero latency, heart rate and HRV leave that figure out of its average', () => {
  const r = lastMeal([...run(1, 5, 3, { onsetLatencySec: null, lowestHeartRate: 0, averageHrvMs: null })], TODAY);
  const mid = r.groups.find((g) => g.group === 'twoToFour')!;
  assert.deepEqual(mid.metrics.latency, { n: 0, mean: null });
  assert.deepEqual(mid.metrics.lowestHr, { n: 0, mean: null });
  assert.deepEqual(gapLines(mid).lines, ['Time to fall asleep: not enough nights yet: 0 of at least 5', 'Lowest heart rate: not enough nights yet: 0 of at least 5', 'HRV: not enough nights yet: 0 of at least 5']);
});

test('the read is held in memory and asks for 30 nights', () => {
  assert.equal(mealSleepSpec.cache(), false);
  assert.deepEqual(mealSleepSpec.query, { nights: '30' });
});
