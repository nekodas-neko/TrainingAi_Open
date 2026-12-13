import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { computeWeightRateFit } from '@trainingai/shared/health/long-term-goal-progress';
import { MIN_WEIGH_INS } from '@trainingai/shared/nutrition/adaptive-tdee';
import { KCAL_PER_KG } from '@trainingai/shared/nutrition/tdee-adaptation';
import {
  MIN_COMPLETE_DAYS,
  REALITY_ENERGY_NOTE,
  balanceText,
  countedDaysSchema,
  countedDaysSpec,
  realityCheck,
  trendText,
  weekFigures,
  weekRanges,
  type CountedDay,
} from '../src/features/trials/data/reality-check.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';

// A made-up local day; every fixture is a whole local date, built from it.
const TODAY = '2026-12-12';
const day = (offset: number) => shiftDateStr(TODAY, offset);
const row = (offset: number, calories: number | null, complete = true): CountedDay => ({
  date: day(offset),
  isToday: offset === 0,
  calories,
  proteinG: calories === null ? null : 100,
  foodLoggingCompletedAt: complete ? `${day(offset)}T11:00:00.000Z` : null,
});
// Yesterday back 14 days, every day logged and complete at 2,000 kcal.
const steady = Array.from({ length: 15 }, (_, i) => row(i - 14, 2000));
const weights = (offsets: number[], start: number, perDay: number) =>
  offsets.map((o, i) => ({ date: day(o), weightKg: Math.round((start + perDay * i) * 100) / 100 }));

test('the trial is registered, reads two views, and forgets both when turned off', () => {
  assert.equal(trialById('weekly-reality-check')?.screen, 'more-trial-weekly-reality-check');
  assert.deepEqual(countedDaysSpec(TODAY).query, { days: '14' });
  assert.equal(countedDaysSpec(TODAY).partition, TODAY, 'one saved copy per local day');
  const paths = TRIAL_VIEWS['weekly-reality-check']().map((view) => view.path);
  assert.deepEqual(paths, ['/api/body-metadata', '/api/nutrition/counted-days']);
});

test('the weeks are yesterday back 7 days and the 7 before, never today', () => {
  const [prior, last] = weekRanges(TODAY);
  assert.deepEqual(last, { from: day(-7), to: day(-1) });
  assert.deepEqual(prior, { from: day(-14), to: day(-8) });
  // A figure on today's row (still being logged) is ignored.
  const withToday = [...steady.slice(0, 14), { ...row(0, 9000), foodLoggingCompletedAt: '2026-12-12T01:00:00.000Z' }];
  const check = realityCheck(TODAY, withToday, []);
  assert.equal(check.last.avgIntakeKcal, 2000);
  assert.equal(check.last.completeDays, 7);
});

test('the trend is the app’s weight rate fit, in kg over the week, from the week’s own weigh-ins', () => {
  const lastWeek = weights([-7, -6, -4, -2, -1], 80, -0.1);
  const outside = [{ date: day(-9), weightKg: 95 }, { date: day(0), weightKg: 60 }];
  const figures = weekFigures(weekRanges(TODAY)[1], steady, [...lastWeek, ...outside]);
  const fit = computeWeightRateFit(lastWeek)!;
  assert.equal(figures.weighIns, 5);
  assert.equal(figures.trendKg, fit.slopeKgPerDay * 7);
  assert.equal(figures.balanceKcal, fit.slopeKgPerDay * KCAL_PER_KG);
  // Implied burn: what was eaten minus the energy the trend stands for.
  assert.equal(figures.impliedBurnKcal, 2000 - (figures.balanceKcal as number));
  assert.equal(figures.unreliable, '');
});

test('slash dates and null weights in the body rows are read, not mistaken for days', () => {
  const body = [
    { date: day(-7).replaceAll('-', '/'), weightKg: 80 },
    { date: day(-5), weightKg: 79.8 },
    { date: day(-3), weightKg: null },
    { date: day(-2), weightKg: 79.4 },
    { date: day(-1), weightKg: 79.2 },
  ];
  assert.equal(weekFigures(weekRanges(TODAY)[1], steady, body).weighIns, 4);
});

test('fewer than the minimum weigh-ins is not reliable: no implied burn, and it says why', () => {
  const few = weights([-6, -4, -2], 80, -0.1);
  assert.equal(few.length, MIN_WEIGH_INS - 1);
  const figures = weekFigures(weekRanges(TODAY)[1], steady, few);
  assert.equal(figures.impliedBurnKcal, null);
  assert.match(figures.unreliable, /only 3 weigh-ins \(4 needed\)/);
  assert.equal(weekFigures(weekRanges(TODAY)[1], steady, weights([-6], 80, 0)).unreliable.includes('only 1 weigh-in ('), true);
});

// Only the given offsets (days back from today) stay marked complete.
const completeOn = (offsets: number[]) =>
  steady.map((d) => (offsets.some((o) => d.date === day(o)) ? d : { ...d, foodLoggingCompletedAt: null, calories: 900 }));

test('an incomplete week names the days, withholds the implied burn and averages only the marked days', () => {
  const body = weights([-7, -6, -4, -2, -1], 80, -0.1);
  const three = weekFigures(weekRanges(TODAY)[1], completeOn([-3, -2, -1]), body);
  assert.equal(three.completeDays, 3);
  assert.equal(three.impliedBurnKcal, null);
  assert.match(three.unreliable, /logging marked complete on 3 of 7 days \(4 needed\)/);
  assert.equal(three.avgIntakeKcal, 2000, 'the unmarked days’ partial totals are left out');
  const four = weekFigures(weekRanges(TODAY)[1], completeOn([-4, -3, -2, -1]), body);
  assert.equal(four.completeDays, MIN_COMPLETE_DAYS);
  assert.notEqual(four.impliedBurnKcal, null, 'four marked days is enough');
});

test('the sentence compares reliable weeks, adds no advice, and says when there is nothing to compare', () => {
  const body = [...weights([-14, -13, -11, -9], 81, 0.1), ...weights([-7, -6, -4, -2, -1], 80, -0.1)];
  const days = steady.map((d) => (d.date >= day(-7) ? { ...d, calories: 2300 } : d));
  const { sentence } = realityCheck(TODAY, days, body);
  assert.match(sentence, /went down/);
  assert.match(sentence, /the week before/);
  assert.match(sentence, /300 kcal a day higher/);
  assert.doesNotMatch(sentence, /should|try|consider|increase|reduce|target/i);
  assert.equal(realityCheck(TODAY, [], []).sentence, 'There is not enough in these two weeks to compare them.');
});

test('figures read as signed plain text, and the constant is named on screen', () => {
  assert.equal(trendText(-0.34), '−0.3 kg');
  assert.equal(trendText(0.34), '+0.3 kg');
  assert.equal(trendText(0.02), '0.0 kg');
  assert.equal(balanceText(-412.4), '−412 kal'.replace('kal', 'kcal') + ' a day');
  assert.match(REALITY_ENERGY_NOTE, /7,700 kcal per kg/);
});

test('the answer’s schema refuses a malformed row and keeps unknown fields from failing it', () => {
  assert.ok(countedDaysSchema.safeParse([{ date: day(-1), isToday: false, calories: null, proteinG: null, foodLoggingCompletedAt: null, extra: 1 }]).success);
  assert.equal(countedDaysSchema.safeParse([{ date: day(-1), isToday: false, calories: 'x', proteinG: null, foodLoggingCompletedAt: null }]).success, false);
});

test('it adds no constant or formula of its own and gives no advice on screen', () => {
  const dir = join(import.meta.dirname, '../src/features/trials');
  const data = readFileSync(join(dir, 'data/reality-check.ts'), 'utf8');
  const screen = readFileSync(join(dir, 'screens/WeeklyRealityCheckTrialScreen.tsx'), 'utf8');
  assert.match(data, /from '@trainingai\/shared\/health\/long-term-goal-progress'/);
  assert.doesNotMatch(data, /7700|7_700|\b86_?400/, 'no constant of its own');
  assert.doesNotMatch(screen, /should|consider|try to|increase your|reduce your/i);
  assert.match(screen, /useTrialResource\(countedDaysSpec\(today\), gate\)/);
  assert.match(screen, /useTrialResource\(yearRowsSpec\(today\), gate\)/);
});
