import assert from 'node:assert/strict';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import {
  MIN_DAYS,
  groupOf,
  metricLabel,
  sideText,
  summaryLine,
  weekdayWeekend,
  windowRange,
  type WeekBodyRow,
  type WeekCountedDay,
  type WeekNight,
} from '../src/features/trials/data/weekday-weekend.ts';

// Made-up figures. Today is a Monday, so the 56 days ending yesterday are 8 whole weeks: 40 weekdays and 16 weekend days.
const TODAY = '2026-12-14';
const TZ = 'Australia/Brisbane';
const days = Array.from({ length: 56 }, (_, i) => shiftDateStr(TODAY, -(56 - i)));
const weekend = (date: string) => groupOf(date) === 'weekend';
// A night woke on `date`, bed at the local clock time `hhmm` the evening before (Brisbane is UTC+10, no DST).
const bedAt = (date: string, hhmm: string, plusDay = false) => {
  const [h, m] = hhmm.split(':').map(Number);
  const local = Date.parse(`${shiftDateStr(date, plusDay ? 0 : -1)}T00:00:00Z`) + (h * 60 + m) * 60_000;
  return new Date(local - 10 * 3_600_000).toISOString();
};
const counted = (over: (date: string) => Partial<WeekCountedDay> = () => ({})): WeekCountedDay[] =>
  [
    ...days.map((date) => ({ date, isToday: false, calories: weekend(date) ? 2480 : 2000, proteinG: weekend(date) ? 130 : 150, foodLoggingComplete: true, ...over(date) })),
    { date: TODAY, isToday: true, calories: 99999, proteinG: 99999, foodLoggingComplete: true },
  ];
const body = (over: (date: string) => number | null = (date) => (weekend(date) ? 9000 : 8000)): WeekBodyRow[] => days.map((date) => ({ date: date.replace(/-/g, '/'), steps: over(date) }));
const nights = (extra: Partial<WeekNight> = {}): WeekNight[] =>
  days.map((date) => ({
    date,
    durationHours: weekend(date) ? 8 : 7,
    sleepStart: weekend(date) ? bedAt(date, '00:02', true) : bedAt(date, '23:00'),
    ...extra,
  }));

test('the window is the 56 days ending yesterday, and Monday to Friday and Saturday to Sunday split by date', () => {
  assert.deepEqual(windowRange(TODAY), { from: '2026-10-19', to: '2026-12-13' });
  assert.equal(groupOf('2026-12-11'), 'weekday'); // Friday
  assert.equal(groupOf('2026-12-12'), 'weekend'); // Saturday
  assert.equal(groupOf('2026-12-13'), 'weekend'); // Sunday
  assert.equal(groupOf('2026-12-14'), 'weekday'); // Monday
});

test('each metric is the weekend average minus the weekday average, with the days behind both', () => {
  const r = weekdayWeekend(TODAY, TZ, counted(), body(), nights());
  const by = Object.fromEntries(r.metrics.map((m) => [m.key, m]));
  assert.equal(by.calories.diff, 480);
  assert.equal(by.protein.diff, -20);
  assert.equal(by.steps.diff, 1000);
  assert.equal(by.sleep.diff, 60);
  assert.equal(Math.round(by.bedtime.diff!), 62);
  assert.deepEqual([by.calories.weekday.n, by.calories.weekend.n], [40, 16]);
  assert.equal(r.sentence, 'Weekends: +480 kcal, −20 g protein, +1,000 steps, 1 h more sleep, bedtime 62 min later.');
  assert.equal(sideText(by.calories, 'weekend'), '2,480 kcal (16 days)');
  assert.equal(sideText(by.bedtime, 'weekday'), '11:00 pm (40 days)');
  assert.match(metricLabel(by.calories), /^Calories: weekdays 2,000 kcal \(40 days\), weekends 2,480 kcal \(16 days\)\. Weekends: \+480 kcal\.$/);
});

test('calories and protein count only days marked complete, and today is never counted', () => {
  const lastWeekend = days.filter(weekend).slice(-3);
  const r = weekdayWeekend(TODAY, TZ, counted((date) => (lastWeekend.includes(date) ? { foodLoggingComplete: false, calories: 9000, proteinG: 900 } : {})), body(), nights());
  const calories = r.metrics.find((m) => m.key === 'calories')!;
  assert.equal(calories.weekend.n, 13);
  assert.equal(calories.diff, 480, 'the incomplete days did not move the average');
  // A complete day with no counted figure is a gap, not a zero.
  const gap = weekdayWeekend(TODAY, TZ, counted((date) => (date === days[0] ? { calories: null } : {})), body(), nights());
  assert.equal(gap.metrics.find((m) => m.key === 'calories')!.weekday.n, days.filter((d) => !weekend(d)).length - 1);
});

test('naps, partial and provisional nights are left out, and only a night with a bedtime has one', () => {
  const lastWeekend = days.filter(weekend).slice(-14); // leaves only the 2 earliest weekend nights
  const marked = nights().map((n) => (lastWeekend.includes(n.date) ? { ...n, partialNightAt: '2026-12-01T08:00:00Z' } : n));
  const r = weekdayWeekend(TODAY, TZ, counted(), body(), marked);
  const sleep = r.metrics.find((m) => m.key === 'sleep')!;
  assert.equal(sleep.weekend.n, 2);
  assert.equal(sleep.enough, false);
  assert.equal(sleep.diff, null);
  assert.equal(sideText(sleep, 'weekend'), 'not enough days yet: 2 of at least 4');
  const noBed = weekdayWeekend(TODAY, TZ, counted(), body(), nights().map((n) => ({ ...n, sleepStart: null })));
  assert.equal(noBed.metrics.find((m) => m.key === 'bedtime')!.weekday.n, 0);
  assert.equal(noBed.metrics.find((m) => m.key === 'sleep')!.weekday.n, 40);
  const provisional = weekdayWeekend(TODAY, TZ, counted(), body(), nights({ provisional: true }));
  assert.equal(provisional.metrics.find((m) => m.key === 'sleep')!.weekday.n, 0);
});

test('a group under 4 days gives no average, and the sentence names only the metrics with enough', () => {
  assert.equal(MIN_DAYS, 4);
  const fourWeekendSteps = days.filter(weekend);
  const r = weekdayWeekend(TODAY, TZ, counted(), body((date) => (!weekend(date) || date === fourWeekendSteps[0] || date === fourWeekendSteps[1] || date === fourWeekendSteps[2] ? 8000 : null)), nights());
  const steps = r.metrics.find((m) => m.key === 'steps')!;
  assert.equal(steps.weekend.n, 3);
  assert.equal(steps.enough, false);
  assert.ok(!r.sentence.includes('steps'));
  const exactlyFour = weekdayWeekend(TODAY, TZ, counted(), body((date) => (!weekend(date) || fourWeekendSteps.slice(0, 4).includes(date) ? 8000 : null)), nights());
  assert.equal(exactlyFour.metrics.find((m) => m.key === 'steps')!.enough, true);
  assert.equal(weekdayWeekend(TODAY, TZ, [], [], []).sentence, 'Not enough days yet: 0 of at least 4 in each group.');
  assert.equal(summaryLine([]), 'Not enough days yet: 0 of at least 4 in each group.');
});

test('a stored zero is a recorded day of 0, a day with no row or a null count is not, and a repeated date counts once (#4874)', () => {
  const rows = [...body((date) => (date === days[0] ? 0 : date === days[2] ? null : 8000)), { date: days[1], steps: 1 }];
  const r = weekdayWeekend(TODAY, TZ, counted(), rows, nights());
  const steps = r.metrics.find((m) => m.key === 'steps')!;
  assert.equal(steps.weekday.n, 39, 'the 0 counts; the null day does not');
  assert.ok(Math.abs(steps.weekday.avg! - (8000 * 38) / 39) < 1e-6, 'the second row for a date is ignored and the 0 is in the average');
  const noRow = weekdayWeekend(TODAY, TZ, counted(), rows.filter((row) => row.date !== days[0].replace(/-/g, '/')), nights());
  assert.equal(noRow.metrics.find((m) => m.key === 'steps')!.weekday.n, 38, 'a day with no row is not recorded');
});
