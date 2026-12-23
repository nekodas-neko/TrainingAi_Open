import assert from 'node:assert/strict';
import test from 'node:test';
import { filledRungs, recentCount, repLadder, rungAgeDays, rungLabel } from '../src/features/trials/data/rep-records.ts';
import { readFileSync } from 'node:fs';

const TODAY = '2026-12-12';
const entry = (date: string, weightKg: number[], reps: number[], isDeload = false) => ({ date, sets: reps.length, weightKg, reps, isDeload });

test('the ladder keeps the heaviest weight at each exact rep count, with its first day', () => {
  const rungs = repLadder(
    [
      entry('2026/12/10 12:00', [60, 70, 80], [8, 5, 3]),
      entry('2026/11/01 12:00', [75, 70, 100], [5, 5, 1]),
      entry('2026/09/20 12:00', [70], [5]), // the same weight again, earlier: that day holds the rung
    ],
    TODAY,
  );
  assert.equal(rungs.length, 12);
  assert.deepEqual([rungs[4].weightKg, rungs[4].day], [75, '2026-11-01']);
  assert.deepEqual([rungs[0].weightKg, rungs[0].day], [100, '2026-11-01']);
  assert.deepEqual([rungs[2].weightKg, rungs[2].day], [80, '2026-12-10']);
  assert.equal(rungs[1].weightKg, null, 'a rep count never lifted stays empty');
  assert.equal(filledRungs(rungs).length, 4);
});

test('the same weight on two days belongs to the earlier day', () => {
  const [one] = repLadder([entry('2026/12/10 12:00', [90], [1]), entry('2026/10/05 12:00', [90], [1])], TODAY);
  assert.equal(one.day, '2026-10-05');
});

test('deload sessions, bad sets and out-of-range reps are left out', () => {
  const rungs = repLadder(
    [
      entry('2026/12/11 12:00', [200], [3], true), // a deload
      entry('2026/12/11 12:00', [0, -5, Number.NaN, 50, 40], [5, 5, 5, 13, 2.5]), // none is a rung
      entry('2026/12/20 12:00', [95], [4]), // dated after today
    ],
    TODAY,
  );
  assert.equal(filledRungs(rungs).length, 0);
});

test('the last 30 days include today and the day 29 back, and no more', () => {
  const rungs = repLadder([entry('2026/11/12 12:00', [60], [6]), entry('2026/11/13 12:00', [50], [7]), entry('2026/12/12 12:00', [40], [8])], TODAY);
  assert.equal(rungs[5].recent, false, '30 days back is outside the window');
  assert.equal(rungs[6].recent, true, '29 days back is inside');
  assert.equal(rungs[7].recent, true, 'today is inside');
  assert.equal(recentCount(rungs), 2);
  assert.equal(rungAgeDays(rungs[6], TODAY), 29);
});

test('a rung is spoken whole, with its unit, date and recency, and an empty one says no set yet', () => {
  const rungs = repLadder([entry('2026/12/10 12:00', [80], [3])], TODAY);
  assert.equal(rungLabel(rungs[2], '80 kg'), '3 reps: 80 kg on 10 Dec, within the last 30 days');
  assert.equal(rungLabel(rungs[0], null), '1 rep: no set yet');
});

test('the joined screen states its empty and error states and reads through the trial gate', () => {
  const read = (file: string) => readFileSync(new URL(`../src/features/trials/${file}`, import.meta.url), 'utf8');
  const source = read('components/LiftHistory.tsx');
  assert.match(source, /notEnough\('sets', 0, 1,/);
  assert.doesNotMatch(source, /Not enough data yet/);
  assert.match(source, /Couldn’t load \$\{name\}/);
  assert.match(source, /spoken=\{rungLabel\(rung, weight\)\}/);
  assert.match(source, /useTrialResource\(exerciseHistorySpec\(lift\.exerciseName\), gate\)/);
  assert.match(read('screens/MainLiftsTrialScreen.tsx'), /useTrialGate\('main-lifts'/);
});
