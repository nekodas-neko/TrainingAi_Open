import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { mileageSummary, weekRow, weeklyMileage, MILEAGE_WEEKS } from '../src/features/trials/data/run-mileage.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { TRIALS } from '../src/features/trials/registry.ts';

// 2026-12-16 is a Wednesday; its week starts Monday 14 Dec.
const TODAY = '2026-12-16';
const run = (date: string, km: number | null, activityType = 'run') => ({ date, activityType, distanceKm: km });

test('a full history: weeks run Monday to Sunday, newest first, with the difference from the week before', () => {
  const weeks = weeklyMileage(
    [run('2026-12-14', 10.2), run('2026-12-15', 6.2), run('2026-12-16', 5), run('2026-12-13', 8), run('2026-12-07', 10), run('2026-12-08', 8)],
    TODAY,
  );
  assert.equal(weeks.length, MILEAGE_WEEKS);
  assert.deepEqual(weeks[0], { weekStart: '2026-12-14', km: 21.4, runs: 3, longestKm: 10.2, changeKm: weeks[0].km - weeks[1].km });
  assert.equal(weeks[1].weekStart, '2026-12-07');
  assert.equal(weeks[1].km, 26, 'Sunday 13 Dec belongs to the week of 7 Dec');
  assert.equal(weeks[1].runs, 3);
  assert.equal(weeks[MILEAGE_WEEKS - 1].changeKm, null, 'the oldest week has none in view to compare with');
  assert.equal(mileageSummary(weeks), 'This week 21.4 km in 3 runs, longest 10.2 km; last week 26.0 km.');
});

test('a short history leaves the other weeks at zero, and an empty one is all zeros', () => {
  const short = weeklyMileage([run('2026-12-01', 5)], TODAY);
  assert.equal(short.filter((w) => w.runs > 0).length, 1);
  assert.equal(short[0].runs, 0);
  assert.equal(weekRow(short[0], true).figures, 'No runs');
  assert.equal(mileageSummary(short), 'This week no runs yet; last week no runs.');
  const none = weeklyMileage([], TODAY);
  assert.ok(none.every((w) => w.km === 0 && w.runs === 0));
});

test('only runs with a distance, up to today, inside the 12 weeks count', () => {
  const weeks = weeklyMileage(
    [run('2026-12-14', 5, 'walk'), run('2026-12-14', null), run('2026-12-14', 0), run('2026-12-14', Number.NaN), run('2026-12-20', 9), run('2026-09-01', 7), run('not a date', 3)],
    TODAY,
  );
  assert.ok(weeks.every((w) => w.km === 0), 'a walk, a run with no distance, a future run and one before the 12 weeks are left out');
});

test('a week across a daylight-saving change, and a run near midnight, land on the day they were logged', () => {
  // Sydney moved clocks on Sunday 4 Oct 2026 and Sunday 5 Apr 2026; the dates are local day strings, so the week cut is calendar arithmetic.
  const dst = weeklyMileage([run('2026-10-04', 12), run('2026-10-05', 3), run('2026-10-03', 4)], '2026-10-07');
  assert.equal(dst[0].weekStart, '2026-10-05');
  assert.equal(dst[0].km, 3);
  assert.equal(dst[1].weekStart, '2026-09-28');
  assert.equal(dst[1].km, 16, 'Saturday and Sunday of the change fall in the week before');
  // 23:59 on a Sunday and 00:01 on a Monday, as the local dates the log carries (slashes read too).
  const edge = weeklyMileage([run('2026/12/13', 7), run('2026/12/14', 9)], TODAY);
  assert.equal(edge[0].km, 9);
  assert.equal(edge[1].km, 7);
});

test('the difference is plain words, with nothing about percent or advice', () => {
  const weeks = weeklyMileage([run('2026-12-14', 10), run('2026-12-07', 6.5)], TODAY);
  assert.equal(weekRow(weeks[0], true).change, '3.50 km more than the week before');
  assert.equal(weekRow(weeks[1], false).change, '6.50 km more than the week before');
  assert.equal(weekRow(weeks[2], false).change, 'same as the week before', 'two empty weeks are the same');
  const less = weeklyMileage([run('2026-12-14', 2), run('2026-12-07', 6.5)], TODAY);
  assert.equal(weekRow(less[0], true).change, '4.50 km less than the week before');
});

test('each row reads whole for TalkBack, and the screen groups the figures', () => {
  const weeks = weeklyMileage([run('2026-12-14', 10.2)], TODAY);
  assert.match(weekRow(weeks[0], true).label, /^This week, from 14 Dec: 10\.2 km in 1 run, longest 10\.2 km, 10\.2 km more than the week before$/);
  const screen = readFileSync(new URL('../src/features/trials/screens/RunMileageTrialScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /accessible accessibilityLabel=\{row\.label\}/);
  assert.doesNotMatch(screen, /%|color=|tone="(error|success|warning)"/);
});

test('the Trial reads the Race times run list, and turning it off forgets only that saved view', () => {
  const screen = readFileSync(new URL('../src/features/trials/screens/RunMileageTrialScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /useTrialResource\(mileageRunsSpec, gate\)/);
  assert.deepEqual(TRIAL_VIEWS['run-mileage'](), TRIAL_VIEWS['race-times']());
  assert.ok(TRIALS.some((t) => t.id === 'run-mileage'));
});
