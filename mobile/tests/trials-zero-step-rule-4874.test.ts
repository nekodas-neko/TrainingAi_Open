import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { calendarMonth, stepCalendar } from '../src/features/trials/data/step-calendar.ts';
import { stepsView } from '../src/features/trials/data/steps-sources.ts';
import { trainingDays } from '../src/features/trials/data/training-days.ts';
import { ZERO_STEPS_RULE, ZERO_STEPS_RULE_WITH_TREADMILL, recordedSteps, weekdayWeekend } from '../src/features/trials/data/weekday-weekend.ts';

// #4874 item 7: one rule for "is this day recorded" on all four steps screens. Made-up figures.
// Yesterday has a stored 0, the day before has no row, the one before that has treadmill steps and no row.
const TODAY = '2026-12-17';
const ZERO = shiftDateStr(TODAY, -1);
const EMPTY = shiftDateStr(TODAY, -2);
const TREADMILL_ONLY = shiftDateStr(TODAY, -3);
const OTHER = shiftDateStr(TODAY, -4);
const window56 = Array.from({ length: 56 }, (_, i) => shiftDateStr(TODAY, -(i + 1)));
const rows = window56.filter((d) => d !== EMPTY && d !== TREADMILL_ONLY).map((date) => ({ date, steps: date === ZERO ? 0 : 8000 }));
const logs = [{ date: TREADMILL_ONLY, activityType: 'treadmill', steps: 3000 }];

test('recordedSteps: a stored count, 0 included, is recorded; anything else is not', () => {
  assert.equal(recordedSteps(0), 0);
  assert.equal(recordedSteps(8000), 8000);
  for (const none of [null, undefined, NaN, Infinity, -1, '5000']) assert.equal(recordedSteps(none), null, String(none));
});

test('Weekday versus weekend and Training days versus rest days count the stored zero and not the empty day', () => {
  const counted = window56.map((date) => ({ date, isToday: false, calories: 2000, proteinG: 100, foodLoggingComplete: true }));
  const days = (n: number) => window56.slice(0, n);
  const ww = weekdayWeekend(TODAY, 'UTC', counted, rows, []);
  const steps = ww.metrics.find((m) => m.key === 'steps')!;
  assert.equal(steps.weekday.n + steps.weekend.n, 54, '56 days minus the empty day and the treadmill-only day (no stored count): the zero is in');
  const lifts = days(56).filter((_, i) => i % 2 === 0).map((date) => ({ date }));
  const td = trainingDays(TODAY, lifts, [], counted, rows, []);
  const trainSteps = td.groups.reduce((n, g) => n + g.metrics.steps.n, 0);
  assert.equal(trainSteps, 54, 'same days as Weekday versus weekend');
});

test('Step calendar and Where your steps came from count the stored zero and the treadmill-only day, and not the empty day', () => {
  const month = (d: string) => calendarMonth(stepCalendar(rows, logs, TODAY), d.slice(0, 7)).days.find((x) => x.date === d)!;
  assert.deepEqual([month(ZERO).state, month(ZERO).total], ['steps', 0]);
  assert.equal(month(EMPTY).state, 'none');
  assert.deepEqual([month(TREADMILL_ONLY).state, month(TREADMILL_ONLY).total], ['steps', 3000]);
  const view = stepsView(rows, logs, TODAY);
  const day = (d: string) => view.days.find((x) => x.date === d)!;
  assert.equal(day(ZERO).total, 0);
  assert.equal(day(EMPTY).total, null);
  assert.equal(day(TREADMILL_ONLY).total, 3000);
  assert.equal(day(OTHER).total, 8000);
});

test('each screen\'s sentence is true of it: no folded-in treadmill steps on two, folded in on the other two', () => {
  assert.doesNotMatch(ZERO_STEPS_RULE, /treadmill/);
  assert.match(ZERO_STEPS_RULE_WITH_TREADMILL, /only if it has logged treadmill steps/);
  assert.doesNotMatch(ZERO_STEPS_RULE_WITH_TREADMILL, /no row/);
  assert.doesNotMatch(ZERO_STEPS_RULE, /no row/);
  const src = (name: string) => readFileSync(new URL(`../src/features/trials/screens/${name}.tsx`, import.meta.url), 'utf8');
  assert.match(src('WeekdayWeekendTrialScreen'), /\{ZERO_STEPS_RULE\}/);
  assert.match(src('TrainingDaysTrialScreen'), /\$\{ZERO_STEPS_RULE\}/);
  assert.match(src('StepCalendarTrialScreen'), /\{ZERO_STEPS_RULE_WITH_TREADMILL\}/);
  assert.match(src('StepsSourcesTrialScreen'), /\{ZERO_STEPS_RULE_WITH_TREADMILL\}/);
});
