import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { countedWithin, liftsWithin, countedReadSpec, liftingReadSpec } from '../src/features/trials/data/shared-reads.ts';
import { liftingSessionsSpec } from '../src/features/trials/data/readiness-lifts.ts';
import { trainingLiftsSpec } from '../src/features/trials/data/training-days.ts';
import { rhythmLiftsSpec, weighInRhythm } from '../src/features/trials/data/weigh-in-rhythm.ts';
import { weekCountedDaysSpec } from '../src/features/trials/data/weekday-weekend.ts';
import { countedDaysSpec, realityCheck } from '../src/features/trials/data/reality-check.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { sqliteFixture } from './storage-fixture.ts';

const TODAY = '2026-12-16';
const day = (offset: number) => shiftDateStr(TODAY, offset);
const ORIGIN = 'https://example.com';

/** What the route returns for `days`: the rows on or after `today - days`. */
const lifts = (offsets: number[]) =>
  offsets.map((o) => ({ startedAt: `${day(o)}T08:00:00.000Z`, date: day(o), readiness: 70, strengthPct: 100, avgSetHr: null }));
const counted = (days: number) =>
  Array.from({ length: days + 1 }, (_, i) => day(-days + i)).map((date) => ({
    date,
    isToday: date === TODAY,
    calories: 2000,
    proteinG: 120,
    foodLoggingComplete: date !== TODAY,
  }));

test('every lifting Trial and every counted-days Trial uses the one shared spec', () => {
  assert.equal(liftingSessionsSpec, liftingReadSpec);
  assert.equal(trainingLiftsSpec, liftingReadSpec);
  assert.equal(rhythmLiftsSpec, liftingReadSpec);
  assert.deepEqual(liftingReadSpec.query, { days: '180' });
  for (const spec of [weekCountedDaysSpec, countedDaysSpec]) assert.deepEqual(spec(TODAY), countedReadSpec(TODAY));
  assert.deepEqual(countedReadSpec(TODAY).query, { days: '56' });
});

test('liftsWithin gives the rows the route gives for a shorter window', () => {
  const wide = lifts([0, -1, -30, -56, -57, -70, -71, -179, -180, -181]);
  const days = (n: number) => liftsWithin(wide, TODAY, n).map((s) => s.date);
  assert.deepEqual(days(56), [0, -1, -30, -56].map(day));
  assert.deepEqual(days(70), [0, -1, -30, -56, -57, -70].map(day));
  assert.equal(days(180).length, 9, 'the widest window keeps all but the day beyond it');
  assert.deepEqual(liftsWithin([{ date: 'not a date' }], TODAY, 56), []);
});

test('countedWithin gives the rows the route gives for a shorter window, today’s row included', () => {
  const wide = counted(56);
  const last14 = countedWithin(wide, TODAY, 14);
  assert.deepEqual(last14, counted(14), 'exactly the rows a 14-day ask would return');
  assert.equal(countedWithin(wide, TODAY, 56).length, 57);
  assert.equal(last14.at(-1)!.isToday, true);
});

test('the weekly reality check shows the same figures from the 56-day rows as from the 14-day rows', () => {
  const body = [{ date: day(-10), weightKg: 80 }, { date: day(-9), weightKg: 80.1 }, { date: day(-3), weightKg: 79.6 }, { date: day(-2), weightKg: 79.5 }, { date: day(-1), weightKg: 79.4 }];
  const before = realityCheck(TODAY, counted(14), body);
  const after = realityCheck(TODAY, countedWithin(counted(56), TODAY, 14), body);
  assert.deepEqual(after, before);
});

test('Weigh-in rhythm shows the same figures from the 180-day lifts as from the 70-day lifts', () => {
  const weights = Array.from({ length: 80 }, (_, i) => ({ date: day(-i - 1), weightKg: 80 + (i % 5) / 10 }));
  const all = lifts([-2, -9, -16, -60, -69, -70, -71, -90, -150]);
  const asked70 = all.filter((s) => s.date >= day(-70));
  assert.deepEqual(weighInRhythm(TODAY, weights, liftsWithin(all, TODAY, 70)), weighInRhythm(TODAY, weights, asked70));
});

test('opening several Trials makes one request per endpoint', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = (await createLocalStorage(db.database)).account(ORIGIN, 'one');
  const asked: string[] = [];
  const connection = {
    origin: ORIGIN,
    userId: 'one',
    timezone: null,
    get: async (path: string, query?: Record<string, string>) => {
      asked.push(`${path}?${new URLSearchParams(query).toString()}`);
      return path === '/api/trials/lifting-sessions' ? { sessions: [] } : [];
    },
    post: async () => ({}),
    put: async () => ({}),
  };
  const resources = new WorkoutResources(storage, connection as never);
  t.after(() => resources.cancel());
  // Readiness, Best time, Training days, Data coverage, Eating window and Weigh-in rhythm all read lifting sessions;
  // Weekday/weekend, Training days, Data coverage, Eating window and the Weekly reality check read counted days.
  await Promise.all(
    [liftingSessionsSpec, trainingLiftsSpec, rhythmLiftsSpec, liftingSessionsSpec, trainingLiftsSpec, rhythmLiftsSpec].map((spec) => resources.load(spec)),
  );
  await Promise.all([weekCountedDaysSpec(TODAY), countedDaysSpec(TODAY), weekCountedDaysSpec(TODAY)].map((spec) => resources.load(spec)));
  assert.deepEqual(asked.sort(), ['/api/nutrition/counted-days?days=56', '/api/trials/lifting-sessions?days=180']);
});

test('the counted days are forgotten only when no Trial that reads them is still on', async () => {
  const readers = ['day-comparisons', 'data-health', 'meals-and-timing', 'weight-and-shape'] as const;
  const forgot = async (id: (typeof readers)[number], stillOn: readonly (typeof readers)[number][]) => {
    const seen: { path: string }[] = [];
    await forgetTrialViews({ forgetViews: async (views: { path: string }[]) => void seen.push(...views) } as never, id, stillOn);
    return seen.some((v) => v.path === '/api/nutrition/counted-days');
  };
  for (const id of readers) {
    assert.equal(await forgot(id, readers.filter((o) => o !== id).slice(0, 1)), false, `${id} off, another reader on: kept`);
    assert.equal(await forgot(id, []), true, `${id} off, no other reader on: forgotten`);
  }
  assert.equal(await forgot('weight-and-shape', ['meals-and-timing']), false, 'the weekly check shares it with Meals and timing');
  const views = TRIAL_VIEWS['weight-and-shape']().find((v) => v.path === '/api/nutrition/counted-days')!;
  assert.equal(views.queryMatches!({ days: '56' }) && views.queryMatches!({ days: '14' }), true, 'it also clears an older 14-day copy');
});

test('the screens that cut a window do it from the shared read', () => {
  const screen = (name: string) => readFileSync(new URL(`../src/features/trials/screens/${name}TrialScreen.tsx`, import.meta.url), 'utf8');
  for (const name of ['DayComparisons', 'DataHealth']) assert.match(screen(name), /liftsWithin\(/, name);
  assert.match(readFileSync(new URL('../src/features/trials/components/WeightScale.tsx', import.meta.url), 'utf8'), /liftsWithin\(/);
  assert.match(readFileSync(new URL('../src/features/trials/components/MealDayTab.tsx', import.meta.url), 'utf8'), /liftsWithin\(/);
  assert.match(readFileSync(new URL('../src/features/trials/components/WeightScale.tsx', import.meta.url), 'utf8'), /countedWithin\(/);
});
