import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { computeDayStreak } from '@trainingai/shared/workout/day-streak';
import { PAUSE_ALLOWANCE, STREAK_DAYS, streakChips } from '../src/features/trials/data/streaks-trial.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';

// The clock is held on a made-up local day; every fixture is a whole local date, so no instant decides a day.
const TODAY = '2026-12-12';
const day = (offset: number) => shiftDateStr(TODAY, offset);
const base = { rows: [], nights: [], proteinTargetG: 150, stepsGoal: 8000, stepsGoalType: 'daily', today: TODAY };
const protein = (offsets: number[], grams = 160) => offsets.map((offset) => ({ date: day(offset), protein: grams }));
const chip = (input: Partial<Parameters<typeof streakChips>[0]>, key: 'protein' | 'sleep' | 'steps') =>
  streakChips({ ...base, ...input }).chips.find((entry) => entry.key === key);

test('the trial is in the list and reads through the framework', () => {
  assert.equal(trialById('streaks')?.screen, 'more-trial-streaks');
  assert.equal(trialById('streaks')?.name, 'Streaks beyond lifting');
  const views = TRIAL_VIEWS.streaks();
  assert.ok(views.some((view) => view.path === '/api/nutrition/targets'), 'the stored targets are forgotten with the trial');
  assert.ok(views.some((view) => view.path === '/api/body-metadata'), 'and the year of rows it shares');
});

test('the count is computeDayStreak with the training streak’s rest allowance, not a second counter', () => {
  const hits = [-5, -4, -2, -1, 0];
  const got = chip({ rows: protein(hits) }, 'protein')!;
  const expected = computeDayStreak(hits.map(day), TODAY, PAUSE_ALLOWANCE);
  assert.equal(got.current, expected.current);
  assert.equal(got.best, expected.best);
  assert.equal(got.current, 6, 'a missed day inside the allowance is part of the span');
  const source = readFileSync(join(import.meta.dirname, '../src/features/trials/data/streaks-trial.ts'), 'utf8');
  assert.match(source, /computeDayStreak\(/);
});

test('hit today, not yet today, paused, and a quiet reset', () => {
  assert.equal(chip({ rows: protein([-1, 0]) }, 'protein')!.state, 'today');
  const open = chip({ rows: protein([-2, -1]) }, 'protein')!;
  assert.equal(open.state, 'open');
  assert.equal(open.status, 'Not yet today.');
  const paused = chip({ rows: protein([-3, -2]) }, 'protein')!;
  assert.equal(paused.state, 'paused');
  assert.equal(paused.missed, 1);
  assert.ok(paused.current > 0, 'a paused streak is still counted');
  assert.match(paused.status, /Paused: 1 day missed, 2 allowed/);
  const reset = chip({ rows: protein([-8, -7, -6]) }, 'protein')!;
  assert.equal(reset.state, 'reset');
  assert.equal(reset.current, 0);
  assert.doesNotMatch(reset.status, /broke|lost|failed|missed/i, 'a reset is said quietly');
  assert.equal(chip({ rows: [] }, 'protein')!.state, 'none');
});

test('protein counts a day at or over the target, and only a logged one', () => {
  const rows = [{ date: day(0), protein: 150 }, { date: day(-1), protein: 149 }, { date: day(-2), protein: 0 }, { date: day(-3), protein: null }];
  const got = chip({ rows }, 'protein')!;
  assert.equal(got.hitDays, 1);
  assert.equal(got.current, 1);
});

test('no target means no chip, and a line saying why', () => {
  const none = streakChips({ ...base, proteinTargetG: null });
  assert.equal(none.chips.some((entry) => entry.key === 'protein'), false);
  assert.match(none.missing.find((entry) => entry.key === 'protein')!.reason, /No protein target is set/);
  const noGoal = streakChips({ ...base, stepsGoal: undefined });
  assert.equal(noGoal.chips.some((entry) => entry.key === 'steps'), false);
  assert.match(noGoal.missing.find((entry) => entry.key === 'steps')!.reason, /No steps goal is set/);
  const weekly = streakChips({ ...base, stepsGoalType: 'weekly' });
  assert.equal(weekly.chips.some((entry) => entry.key === 'steps'), false);
  assert.match(weekly.missing.find((entry) => entry.key === 'steps')!.reason, /per week/);
  assert.equal(streakChips({ ...base, proteinTargetG: 0 }).chips.some((entry) => entry.key === 'protein'), false, 'a zero target is no target');
});

test('steps streak reads the daily goal', () => {
  const rows = [0, -1, -2].map((offset) => ({ date: day(offset), steps: 8000 - offset * 10 }));
  const got = chip({ rows }, 'steps')!;
  assert.equal(got.current, 3);
  assert.equal(got.hitDays, 3);
});

test('sleep counts whole nights of 7 hours or more, not provisional, partial or short ones', () => {
  const nights = [
    { date: day(0), durationHours: 7 },
    { date: day(-1), durationHours: 6.9 },
    { date: day(-2), durationHours: 8, provisional: true },
    { date: day(-3), durationHours: 8, partialNightAt: '2026-12-09T05:00:00Z' },
    { date: day(-4), durationHours: 8, recordingIncomplete: true },
    { date: day(-5), durationHours: 7.5 },
  ];
  const got = chip({ nights }, 'sleep')!;
  assert.equal(got.hitDays, 2);
  assert.equal(got.state, 'today');
  assert.equal(chip({ nights: [] }, 'sleep')!.state, 'none', 'sleep needs no target and shows a chip with no nights');
});

test('only the last 30 local days count, and a future day does not', () => {
  const rows = [...protein([-30]), ...protein([1])];
  assert.equal(chip({ rows }, 'protein')!.hitDays, 0, `day -30 is outside the ${STREAK_DAYS} days`);
  assert.equal(chip({ rows: protein([-29]) }, 'protein')!.hitDays, 1);
});

test('chips come in a fixed order', () => {
  assert.deepEqual(streakChips(base).chips.map((entry) => entry.key), ['protein', 'sleep', 'steps']);
});
