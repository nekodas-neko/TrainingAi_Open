import assert from 'node:assert/strict';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { bandLines, leftOutText, liftingSessionsSpec, readinessLifts, type LiftingSession } from '../src/features/trials/data/readiness-lifts.ts';

// Made-up sessions; today is 14 Dec.
const TODAY = '2026-12-14';
const day = (n: number) => shiftDateStr(TODAY, -n);
const sess = (date: string, readiness: number | null, strengthPct: number | null, avgSetHr: number | null = null): LiftingSession => ({
  startedAt: `${date}T02:00:00.000Z`,
  date,
  readiness,
  strengthPct,
  avgSetHr,
});
/** n lifting days, one session each, on consecutive days from `start`. */
const days = (start: number, n: number, readiness: number | null, strengthPct: number | null, hr: number | null = null) =>
  Array.from({ length: n }, (_, i) => sess(day(start + i), readiness, strengthPct, hr));

test('a band of 4 days is withheld with its count, and a band of 5 shows its averages', () => {
  const r = readinessLifts([...days(1, 4, 85, 6, 120), ...days(10, 5, 40, -3, 110)], TODAY);
  const high = r.groups.find((g) => g.group === 'High')!;
  const low = r.groups.find((g) => g.group === 'Low')!;
  assert.equal(high.enough, false);
  assert.equal(high.days, 4);
  assert.equal(high.metrics.strength.mean, null);
  assert.equal(low.enough, true);
  assert.equal(low.metrics.strength.mean, -3);
  assert.equal(low.metrics.hr.mean, 110);
  assert.deepEqual(bandLines(high).lines, ['Not enough days yet: 4 of at least 5']);
  assert.match(bandLines(high).label, /^High readiness: Not enough days yet: 4 of at least 5\.$/);
  assert.deepEqual(bandLines(low).lines, ['Lifts: 3% below your usual (5 days)', 'Average set heart rate: 110 bpm (5 days)']);
});

test('the bands are the app’s own: 70 is High, 69 Moderate, 50 Moderate, 49 Low', () => {
  const r = readinessLifts([sess(day(1), 70, 1), sess(day(2), 69, 1), sess(day(3), 50, 1), sess(day(4), 49, 1)], TODAY);
  assert.deepEqual(Object.fromEntries(r.groups.map((g) => [g.group, g.days])), { High: 1, Moderate: 2, Low: 1 });
});

test('the line names the best band that has enough days, whole percent, with its days', () => {
  const r = readinessLifts([...days(1, 6, 90, 4.4), ...days(10, 6, 60, 1)], TODAY);
  assert.equal(r.sentence, 'On your High readiness days your lifts ran 4% above your usual (6 days).');
  const noHigh = readinessLifts(days(1, 5, 60, -0.4), TODAY);
  assert.equal(noHigh.sentence, 'On your Moderate readiness days your lifts ran in line with your usual (5 days).');
});

test('a short history shows no number and says so; an empty one does too', () => {
  const short = readinessLifts([...days(1, 3, 90, 5), ...days(5, 2, 60, 5)], TODAY);
  assert.equal(short.sentence, 'Not enough days yet: 3 of at least 5 in any readiness band.');
  assert.ok(short.groups.every((g) => !g.enough && g.metrics.strength.mean === null));
  const empty = readinessLifts([], TODAY);
  assert.equal(empty.sentence, 'Not enough days yet: 0 of at least 5 in any readiness band.');
  assert.deepEqual(empty.groups.map((g) => g.days), [0, 0, 0]);
  assert.equal(leftOutText(empty), null);
});

test('a day with two sessions counts once with the mean of the two, and a day with no readiness is left out and counted', () => {
  const twice = [sess(day(1), 90, 2, 100), sess(day(1), 90, 6, 120), ...days(2, 4, 90, 4, 110), sess(day(7), null, 9), sess(day(8), null, 9)];
  const r = readinessLifts(twice, TODAY);
  const high = r.groups.find((g) => g.group === 'High')!;
  assert.equal(high.days, 5);
  assert.equal(high.metrics.strength.mean, 4);
  assert.equal(r.liftingDays, 7);
  assert.equal(r.noReadiness, 2);
  assert.equal(leftOutText(r), '2 lifting days left out: no readiness score.');
});

test('a group whose strength is all missing has days but no figure, and its heart rate is withheld on its own', () => {
  const r = readinessLifts([...days(1, 6, 90, null, null)], TODAY);
  const high = r.groups.find((g) => g.group === 'High')!;
  assert.equal(high.enough, true);
  assert.equal(high.metrics.strength.n, 0);
  assert.deepEqual(bandLines(high).lines, ['Lifts: not enough days yet: 0 of at least 5', 'Average set heart rate: not enough days yet: 0 of at least 5']);
  assert.equal(r.sentence, 'Not enough days yet: 0 of at least 5 in any readiness band.');
});

test('only the last 180 days count, today included and tomorrow not', () => {
  const r = readinessLifts([sess(shiftDateStr(TODAY, -181), 90, 1), sess(shiftDateStr(TODAY, -180), 90, 1), sess(TODAY, 90, 1), sess(shiftDateStr(TODAY, 1), 90, 1)], TODAY);
  assert.equal(r.liftingDays, 2);
});

test('every band line reads with its group and count for TalkBack', () => {
  const r = readinessLifts(days(1, 5, 90, 4, 118), TODAY);
  const label = bandLines(r.groups[0]).label;
  assert.equal(label, 'High readiness, 5 days. Lifts: 4% above your usual (5 days). Average set heart rate: 118 bpm (5 days).');
});

test('the read is held in memory and never saved on the phone', () => {
  assert.equal(liftingSessionsSpec.cache(), false);
  assert.equal(liftingSessionsSpec.path, '/api/trials/lifting-sessions');
  assert.equal(liftingSessionsSpec.schema.safeParse({ sessions: [{ startedAt: 'x', date: '2026-12-01', readiness: null, strengthPct: 1, avgSetHr: null }] }).success, true);
  assert.equal(liftingSessionsSpec.schema.safeParse({ sessions: [{ startedAt: 'x', date: '2026-12-01', readiness: Number.NaN, strengthPct: 1, avgSetHr: null }] }).success, false);
});
