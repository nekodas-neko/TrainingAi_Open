import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { computeWeightRateFit } from '@trainingai/shared/health/long-term-goal-progress';
import { MIN_WEIGH_INS } from '@trainingai/shared/nutrition/adaptive-tdee';
import {
  MIN_COMPLETE_DAYS,
  countedDaysSchema,
  countedDaysSpec,
  realityCheck,
  trendText,
  weekFigures,
  weekLabel,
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
  foodLoggingComplete: complete,
});
// Yesterday back 14 days, every day logged and complete at 2,000 kcal.
const steady = Array.from({ length: 15 }, (_, i) => row(i - 14, 2000));
const weights = (offsets: number[], start: number, perDay: number) =>
  offsets.map((o, i) => ({ date: day(o), weightKg: Math.round((start + perDay * i) * 100) / 100 }));

test('the trial is registered, reads two views, and forgets both when turned off', () => {
  assert.equal(trialById('weekly-reality-check')?.screen, 'more-trial-weekly-reality-check');
  assert.deepEqual(countedDaysSpec(TODAY).query, { days: '56' }, 'the shared read; the trial uses the last 14 days of it');
  assert.equal(countedDaysSpec(TODAY).partition, TODAY, 'one saved copy per local day');
  const paths = TRIAL_VIEWS['weekly-reality-check']().map((view) => view.path);
  assert.deepEqual(paths, ['/api/body-metadata', '/api/nutrition/counted-days']);
});

test('the weeks are yesterday back 7 days and the 7 before, never today', () => {
  const [prior, last] = weekRanges(TODAY);
  assert.deepEqual(last, { from: day(-7), to: day(-1) });
  assert.deepEqual(prior, { from: day(-14), to: day(-8) });
  // A figure on today's row (still being logged) is ignored.
  const withToday = [...steady.slice(0, 14), { ...row(0, 9000), foodLoggingComplete: true }];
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
  assert.equal(figures.trendUnreliable, '');
  assert.equal(figures.intakeUnreliable, '');
  assert.equal('impliedBurnKcal' in figures || 'balanceKcal' in figures, false, 'no expenditure or burn figure');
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

test('fewer than the minimum weigh-ins makes the trend, and only the trend, not reliable', () => {
  const few = weights([-6, -4, -2], 80, -0.1);
  assert.equal(few.length, MIN_WEIGH_INS - 1);
  const figures = weekFigures(weekRanges(TODAY)[1], steady, few);
  assert.match(figures.trendUnreliable, /not enough weigh-ins yet: 3 of at least 4/);
  assert.equal(figures.intakeUnreliable, '', 'the intake average is judged on logging alone');
  assert.equal(weekFigures(weekRanges(TODAY)[1], steady, weights([-6], 80, 0)).trendUnreliable.includes('not enough weigh-ins yet: 1 of at least 4'), true);
});

// Only the given offsets (days back from today) stay marked complete.
const completeOn = (offsets: number[]) =>
  steady.map((d) => (offsets.some((o) => d.date === day(o)) ? d : { ...d, foodLoggingComplete: false, calories: 900 }));

test('an incomplete week names the days, flags only the intake and averages only the marked days', () => {
  const body = weights([-7, -6, -4, -2, -1], 80, -0.1);
  const three = weekFigures(weekRanges(TODAY)[1], completeOn([-3, -2, -1]), body);
  assert.equal(three.completeDays, 3);
  assert.match(three.intakeUnreliable, /not enough days yet: 3 of at least 4 with food logging finished/);
  assert.equal(three.avgIntakeKcal, 2000, 'the unmarked days’ partial totals are left out');
  const four = weekFigures(weekRanges(TODAY)[1], completeOn([-4, -3, -2, -1]), body);
  assert.equal(four.completeDays, MIN_COMPLETE_DAYS);
  assert.equal(four.intakeUnreliable, '', 'four marked days is enough');
  assert.equal(four.trendUnreliable, '', 'the trend does not depend on logging');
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

test('a confirmed zero-intake day is a logged day at 0, not a missing one', () => {
  const zero = steady.map((d) => (d.date === day(-1) ? { ...d, calories: 0, proteinG: 0 } : d));
  const figures = weekFigures(weekRanges(TODAY)[1], zero, []);
  assert.equal(figures.completeDays, 7);
  assert.equal(figures.avgIntakeKcal, (2000 * 6) / 7);
});

test('a week reads as the app writes dates, never as ISO strings', () => {
  assert.equal(weekLabel('2026-12-07', '2026-12-13'), '7–13 Dec');
  assert.equal(weekLabel('2026-11-29', '2026-12-05'), '29 Nov – 5 Dec');
});

test('figures read as signed plain text', () => {
  assert.equal(trendText(-0.34), '−0.3 kg');
  assert.equal(trendText(0.34), '+0.3 kg');
  assert.equal(trendText(0.02), '0.0 kg');
});

test('the answer’s schema refuses a malformed row and keeps unknown fields from failing it', () => {
  assert.ok(countedDaysSchema.safeParse([{ date: day(-1), isToday: false, calories: null, proteinG: null, foodLoggingComplete: false, extra: 1 }]).success);
  assert.equal(countedDaysSchema.safeParse([{ date: day(-1), isToday: false, calories: 'x', proteinG: null, foodLoggingComplete: false }]).success, false);
});

test('it adds no constant or formula of its own and gives no advice on screen', () => {
  const dir = join(import.meta.dirname, '../src/features/trials');
  const data = readFileSync(join(dir, 'data/reality-check.ts'), 'utf8');
  const screen = readFileSync(join(dir, 'screens/WeeklyRealityCheckTrialScreen.tsx'), 'utf8');
  assert.match(data, /from '@trainingai\/shared\/health\/long-term-goal-progress'/);
  assert.doesNotMatch(data, /7700|7_700|\b86_?400|KCAL_PER_KG/, 'no constant of its own, and no energy conversion');
  assert.doesNotMatch(screen, /implied|burn|as energy/i, 'no expenditure figure on screen');
  const registry = readFileSync(join(dir, 'registry.ts'), 'utf8');
  const card = registry.slice(registry.indexOf("id: 'weekly-reality-check'"), registry.indexOf("screen: 'more-trial-weekly-reality-check'"));
  assert.doesNotMatch(card, /implied|burn|as energy/i, 'the Trials card promises no expenditure figure either');
  assert.doesNotMatch(screen, /should|consider|try to|increase your|reduce your/i);
  assert.match(screen, /useTrialResource\(countedDaysSpec\(today\), gate\)/);
  assert.match(screen, /useTrialResource\(yearRowsSpec\(today\), gate\)/);
});

test('an unreliable line carries its reason beside the figure (#4713)', async () => {
  const { intakeLine, trendLine } = await import('../src/features/trials/data/reality-check.ts');
  const body = weights([-6, -4, -2], 80, -0.1);
  const figures = weekFigures(weekRanges(TODAY)[1], completeOn([-3, -2, -1]), body);
  assert.match(trendLine(figures), /^not reliable, not enough weigh-ins yet: 3 of at least 4$/);
  assert.match(intakeLine(figures), /^not reliable, not enough days yet: 3 of at least 4 with food logging finished$/);
});

test('#4874: a week with no logged intake has no average, and an uneven one is the plain mean, as the shared mean gives it', () => {
  const none = steady.map((d) => ({ ...d, foodLoggingComplete: false }));
  assert.equal(weekFigures(weekRanges(TODAY)[1], none, []).avgIntakeKcal, null);
  const uneven = steady.map((d, i) => (i === 0 ? { ...d, calories: 1000 } : d));
  const figures = weekFigures(weekRanges(TODAY)[1], uneven, []);
  const eaten = uneven.filter((d) => !d.isToday && d.foodLoggingComplete && d.date >= weekRanges(TODAY)[1].from && d.date <= weekRanges(TODAY)[1].to).map((d) => d.calories as number);
  assert.equal(figures.avgIntakeKcal, eaten.reduce((a, b) => a + b, 0) / eaten.length);
});
