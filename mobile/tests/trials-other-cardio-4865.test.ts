import assert from 'node:assert/strict';
import { test } from 'node:test';
import { otherCardio } from '../src/features/trials/data/other-cardio.ts';

// #4865 item 3: other cardio by type. Fixtures use made-up days and figures. The screen is Other cardio since #4612
// and its rendered behaviour is in trials-cardio-4612.test.ts.
const TODAY = '2026-12-17';
const log = (date: string, activityType: string, durationMin: number | null = null, distanceKm: number | null = null) => ({ date, activityType, durationMin, distanceKm });

test('one type: its sessions, minutes and distance, in its own week and in the total', () => {
  const result = otherCardio([log('2026-12-15', 'walk', 40, 3.2), log('2026-12-16', 'walk', 50, 4), log('2026-12-08', 'walk', 30, 2.5)], TODAY);
  assert.equal(result.weeks.length, 12);
  assert.deepEqual(result.weeks[0].types.map((t) => t.text), ['Walk: 2 sessions, 1h 30m, 7.20 km']);
  assert.deepEqual(result.weeks[1].types.map((t) => t.text), ['Walk: 1 session, 30m, 2.50 km']);
  assert.deepEqual(result.total.map((t) => t.text), ['Walk: 3 sessions, 2h 00m, 9.70 km']);
  assert.equal(result.sessions, 3);
});

test('several types: most sessions first, a missing duration or distance is left out of that figure, runs are not counted', () => {
  const result = otherCardio(
    [
      log('2026-12-14', 'walk', 60, 5),
      log('2026-12-15', 'walk', 45, 3.5),
      log('2026-12-16', 'cycle', 100, 30),
      log('2026-12-14', 'swim'),
      log('2026-12-16', 'run', 30, 5),
    ],
    TODAY,
  );
  assert.deepEqual(result.weeks[0].types.map((t) => t.text), ['Walk: 2 sessions, 1h 45m, 8.50 km', 'Cycle: 1 session, 1h 40m, 30.0 km', 'Swim: 1 session']);
  assert.equal(result.sessions, 4, 'the run is the other Trials’');
});

test('an unknown stored type reads as Other, with the stored Other; days outside the 12 weeks and in the future are left out', () => {
  const result = otherCardio(
    [log('2026-12-10', 'pickleball', 60), log('2026-12-11', 'other', 30), log('2026-09-27', 'walk', 20), log('2026-09-28', 'walk', 20), log('2026-12-18', 'walk', 20)],
    TODAY,
  );
  assert.deepEqual(result.total.map((t) => t.text), ['Other: 2 sessions, 1h 30m', 'Walk: 1 session, 20m']);
  assert.equal(result.weeks.at(-1)!.weekStart, '2026-09-28');
  assert.equal(result.weeks.at(-1)!.sessions, 1, 'the Monday the 12 weeks start on is in; the Sunday before is not');
});

test('treadmill has its own label, and strength sessions are left out of the weeks, the total and the count', () => {
  const result = otherCardio([log('2026-12-15', 'treadmill', 30), log('2026-12-15', 'strength', 60), log('2026-12-16', 'walk', 20)], TODAY);
  assert.deepEqual(result.total.map((t) => t.text), ['Treadmill: 1 session, 30m', 'Walk: 1 session, 20m']);
  assert.equal(result.sessions, 2);
});

test('an id the catalogue does not define is shown as Other', () => {
  const result = otherCardio([log('2026-12-15', 'row', 30), log('2026-12-16', 'elliptical', 20)], TODAY);
  assert.deepEqual(result.total.map((t) => t.text), ['Other: 2 sessions, 50m']);
});
