import assert from 'node:assert/strict';
import test from 'node:test';
import { groupedComparison } from '@trainingai/shared/health/grouped-comparison';
import { MIN_GROUP_N } from '@trainingai/shared/health/correlation';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { MIN_WEIGH_INS } from '@trainingai/shared/nutrition/adaptive-tdee';
import { MIN_COMPLETE_DAYS, intakeLine, trendLine, weekFigures, weekRanges, type CountedDay } from '../src/features/trials/data/reality-check.ts';
import { summaryLine } from '../src/features/trials/data/training-days.ts';
import { sentenceOf } from '../src/features/trials/data/readiness-lifts.ts';

// #4839 item 2: "Not enough … N of at least M" is said only when N is under M, and the other cases have their own plain line.
const TODAY = '2026-12-12';
const [, LAST] = weekRanges(TODAY);
const day = (offset: number) => shiftDateStr(TODAY, offset);
const complete = (offset: number, calories: number | null): CountedDay => ({ date: day(offset), isToday: false, calories, proteinG: null, foodLoggingComplete: true });
const CONTRADICTION = /(\d+) of at least \1\b/;

test('weigh-ins that all fall on one day give no fit, and the line does not say "4 of at least 4"', () => {
  const sameDay = Array.from({ length: MIN_WEIGH_INS }, (_, i) => ({ date: day(-3), weightKg: 80 + i / 10 }));
  const week = weekFigures(LAST, [], sameDay);
  assert.equal(week.weighIns, MIN_WEIGH_INS);
  assert.equal(week.trendKg, null);
  const line = trendLine(week);
  assert.doesNotMatch(line, CONTRADICTION);
  assert.doesNotMatch(line, /not enough/i);
  assert.match(line, /one day/);
});
test('fewer weigh-ins than the floor still say "not enough", with both numbers', () => {
  const week = weekFigures(LAST, [], [{ date: day(-3), weightKg: 80 }, { date: day(-2), weightKg: 80.2 }]);
  assert.match(trendLine(week), /not enough weigh-ins yet: 2 of at least 4/);
});
test('complete days with no calories on them are not "not enough days: 4 of at least 4"', () => {
  const days = Array.from({ length: MIN_COMPLETE_DAYS }, (_, i) => complete(-1 - i, null));
  const week = weekFigures(LAST, days, []);
  const line = intakeLine(week);
  assert.doesNotMatch(line, CONTRADICTION);
  assert.match(line, /no calories were logged/);
  assert.match(intakeLine(weekFigures(LAST, [complete(-1, 2000)], [])), /not enough days yet: 1 of at least 4/);
});

const rows = (training: number, rest: number) => [
  ...Array.from({ length: training }, () => ({ group: 'training' as const, values: {} as Record<string, number | null> })),
  ...Array.from({ length: rest }, () => ({ group: 'rest' as const, values: {} as Record<string, number | null> })),
];
const METRICS = ['calories', 'protein', 'steps', 'sleep', 'hrv', 'rhr'] as const;
const compare = (training: number, rest: number) =>
  groupedComparison(
    rows(training, rest).map((r) => ({ ...r, values: Object.fromEntries(METRICS.map((m) => [m, null])) as Record<(typeof METRICS)[number], number | null> })),
    ['training', 'rest'] as const,
    METRICS,
  );
test('Training days: with enough days in each group but no figure to compare, the line does not say "not enough"', () => {
  const line = summaryLine(compare(MIN_GROUP_N + 3, MIN_GROUP_N + 3) as never);
  assert.doesNotMatch(line, CONTRADICTION);
  assert.doesNotMatch(line, /not enough/i);
  assert.match(line, /compare/);
  assert.match(summaryLine(compare(2, MIN_GROUP_N + 3) as never), /Not enough days yet: 2 of at least 5 in each group/);
});

// A band can only have days with no figure when its figure is withheld another way; build the group the way the screen reads it.
const band = (n: number) => [{ group: 'High', days: n, enough: n >= MIN_GROUP_N, metrics: { strength: { n, mean: null }, hr: { n, mean: null } } }];
test('Readiness lifts: a band with the days but no figure is not "not enough days: 5 of at least 5"', () => {
  const line = sentenceOf(band(MIN_GROUP_N) as never);
  assert.doesNotMatch(line, CONTRADICTION);
  assert.doesNotMatch(line, /not enough/i);
  assert.match(sentenceOf(band(2) as never), /Not enough days yet: 2 of at least 5 in any readiness band/);
});
