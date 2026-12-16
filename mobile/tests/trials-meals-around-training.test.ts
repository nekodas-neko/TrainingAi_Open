import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import {
  MAX_SESSION_MIN,
  TIMING_LINE,
  WINDOW_DAYS,
  mealLeftOutLines,
  mealSessionsSpec,
  mealsAround,
  medianCards,
  sessionLabel,
  sessionLines,
  sessionTitle,
  type MealSession,
} from '../src/features/trials/data/meal-sessions.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { trialById } from '../src/features/trials/registry.ts';

const TODAY = '2026-12-14';
const TZ = 'Australia/Brisbane'; // UTC+10
const day = (offset: number) => shiftDateStr(TODAY, offset);
/** A session starting at local 12:00 (02:00Z) on the day, lasting `min` minutes. */
const session = (offset: number, extra: Partial<MealSession> = {}, min = 60): MealSession => {
  const start = new Date(`${day(offset)}T02:00:00Z`);
  return {
    date: day(offset),
    startedAt: start.toISOString(),
    endedAt: new Date(start.getTime() + min * 60_000).toISOString(),
    minutesSinceFood: 95,
    minutesToFood: 50,
    proteinAfterG: 30,
    foodsAfter: 1,
    backfilled: 0,
    ...extra,
  };
};
/** Counted days: every day from -40 to yesterday marked complete, today not. */
const countedDays = (complete: (offset: number) => boolean = () => true) =>
  Array.from({ length: 41 }, (_, i) => i - 40).map((offset) => ({ date: day(offset), isToday: offset === 0, foodLoggingComplete: offset !== 0 && complete(offset) }));
const run = (n: number, extra: Partial<MealSession> = {}) => Array.from({ length: n }, (_, i) => session(-(i + 1), extra));

test('a full history gives each median with its own count, and the list newest first', () => {
  const r = mealsAround(
    [...run(6), session(-8, { minutesSinceFood: 200, minutesToFood: 80, proteinAfterG: 10 })],
    countedDays(), TODAY, TZ,
  );
  assert.equal(r.rows.length, 7);
  const [since, next, protein] = medianCards(r);
  assert.equal(since.value, '95 min');
  assert.equal(since.count, '7 sessions');
  assert.equal(since.label, 'Last food to session start: median 95 min (7 sessions).');
  assert.equal(next.label, 'Session end to next food: median 50 min (7 sessions).');
  assert.equal(protein.label, 'Protein in the 3 hours after: median 30 g (7 sessions).');
  assert.deepEqual(r.rows.map((x) => x.date), [-1, -2, -3, -4, -5, -6, -8].map(day));
});

test('a short history withholds a median under 5 sessions, with its count', () => {
  const r = mealsAround(run(4), countedDays(), TODAY, TZ);
  const [since, , protein] = medianCards(r);
  assert.equal(since.value, 'not enough sessions yet: 4 of at least 5');
  assert.equal(since.label, 'Last food to session start: not enough sessions yet: 4 of at least 5.');
  assert.equal(protein.value, 'not enough sessions yet: 4 of at least 5');
  assert.equal(r.rows.length, 4, 'the sessions still list');
});

test('an empty history is no rows, no figure and no left-out line', () => {
  const r = mealsAround([], countedDays(), TODAY, TZ);
  assert.deepEqual(r.rows, []);
  assert.deepEqual(mealLeftOutLines(r), []);
  assert.ok(medianCards(r).every((c) => c.value.startsWith('not enough sessions yet: 0 of at least 5')));
});

test('a session with no food after it has no "next food" figure, so that median rests on fewer sessions, but its protein is 0 g', () => {
  const r = mealsAround([...run(5), session(-7, { minutesToFood: null, proteinAfterG: 0, foodsAfter: 0 })], countedDays(), TODAY, TZ);
  const [, next, protein] = medianCards(r);
  assert.equal(next.count, '5 sessions');
  assert.equal(protein.count, '6 sessions');
  assert.deepEqual(sessionLines(r.rows.find((x) => x.toMin === null)!), [
    'Last food: 95 min before the start',
    'Next food: none in the 12 hours after',
    'Protein in the 3 hours after: 0 g',
  ]);
});

test('a backfilled food around a session leaves it out and counts it', () => {
  const r = mealsAround([...run(5), session(-7, { backfilled: 2 }), session(-9, { backfilled: 1 })], countedDays(), TODAY, TZ);
  assert.equal(r.rows.length, 5);
  assert.equal(r.backfilled, 2);
  assert.ok(mealLeftOutLines(r).includes('2 sessions left out: a meal around it was added after the day.'));
});

test('only sessions on counted food days are used; others are counted, and today is never counted', () => {
  const r = mealsAround([...run(5), session(-7), session(-8), session(0)], countedDays((o) => o !== -7 && o !== -8), TODAY, TZ);
  assert.equal(r.rows.length, 5);
  assert.equal(r.notCounted, 3, 'two incomplete days and today');
  assert.ok(mealLeftOutLines(r).includes('3 sessions left out: not on a day the food log was marked complete.'));
});

test('a session left running for hours is left out, and the edge of 6 hours is in', () => {
  const r = mealsAround([session(-1, {}, MAX_SESSION_MIN), session(-2, {}, MAX_SESSION_MIN + 1)], countedDays(), TODAY, TZ);
  assert.equal(r.rows.length, 1);
  assert.equal(r.tooLong, 1);
  assert.ok(mealLeftOutLines(r).includes('1 session left out: longer than 6 hours.'));
});

test('only the last 30 days count, and an unreadable session is skipped', () => {
  const r = mealsAround([session(-WINDOW_DAYS), session(-WINDOW_DAYS - 1), { ...session(-3), startedAt: 'nope' }], countedDays(), TODAY, TZ);
  assert.deepEqual(r.rows.map((x) => x.date), [day(-WINDOW_DAYS)]);
});

test('a session’s start is a local clock time, and its row reads whole for TalkBack', () => {
  const r = mealsAround([session(-1)], countedDays(), TODAY, TZ);
  assert.equal(r.rows[0].start, '12:00 pm');
  assert.equal(sessionTitle(r.rows[0]), 'Sun, 13 Dec, started 12:00 pm');
  assert.equal(
    sessionLabel(r.rows[0]),
    'Sun, 13 Dec, started 12:00 pm, 1 session. Last food: 95 min before the start. Next food: 50 min after the end. Protein in the 3 hours after: 30 g.',
  );
});

test('the timing sentence sets no target, and the figures give no advice', () => {
  assert.equal(TIMING_LINE, 'Total protein across the day matters more than when you eat it.');
  assert.doesNotMatch(TIMING_LINE, /\d|should|aim|target|at least/i);
});

test('the Trial is in the hub, off, reads its own sessions in memory, and shares only the counted-days view', () => {
  assert.ok(trialById('meals-around-training'));
  assert.equal(defaultTrialState()['meals-around-training'].on, false);
  assert.equal(mealSessionsSpec.cache(), false, 'nothing is saved on the phone');
  assert.deepEqual(mealSessionsSpec.query, { days: String(WINDOW_DAYS) });
  assert.deepEqual(TRIAL_VIEWS['meals-around-training']().map((v) => v.path), ['/api/nutrition/counted-days']);
  const screen = readFileSync(new URL('../src/features/trials/screens/MealsAroundTrainingTrialScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /useTrialResource\(mealSessionsSpec, gate\)/);
  assert.doesNotMatch(screen, /you should|try to|recommend|aim for|better|worse/i);
});
