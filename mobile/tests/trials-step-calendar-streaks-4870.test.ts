import assert from 'node:assert/strict';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { afterEach, beforeEach, after, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-calendar-stubs.ts';
import { zone } from './fixtures/trials-wear-steps-stubs.ts';
import { calendarMonth, stepCalendar } from '../src/features/trials/data/step-calendar.ts';
import { streakChips } from '../src/features/trials/data/streaks-trial.ts';

// #4870 item 4: the step calendar and Streaks count a day the same way, and the calendar holds across a real clock change.
// Made-up days and steps; the clock is held at local midday of the fixture day (#4855).
const stubs = here('./trials-calendar-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const dom = await loadDom([
  {
    from: src('screens/StepsTrialScreen.tsx'),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff'],
  },
  { from: src('components/StepCalendarGrid.tsx'), to: stubs, specifiers: ['../../../shared/ui', '../../../shared/ui/Pressable', '../../../shared/theme/ThemeProvider'] },
]);
const { StepsTrialScreen } = await import('../src/features/trials/screens/StepsTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const stops = () => [...doc().querySelectorAll('[data-accessible]')].map((el) => el.getAttribute('aria-label') ?? '');
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(StepsTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
const BODY = '/api/body-metadata';
const LOGS = '/api/activity-logs';

beforeEach(() => reset());
afterEach(() => {
  mock.timers.reset();
  zone.current = 'Australia/Brisbane';
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('one fixture through the step calendar and Streaks: each day’s total clears the same goals in both', () => {
  const today = '2026-12-17';
  const rows = [
    { date: '2026-12-16', steps: 8000 },
    { date: '2026-12-15', steps: 7000 },
    { date: '2026-12-14', steps: 7999 },
    { date: '2026/12/13', steps: 12000 },
    { date: '2026-12-12', steps: null },
    { date: '2026-12-10', steps: 3000 },
  ];
  // Treadmill steps lift a 7,000-step day over 8,000; an outdoor run's steps are already in the device count.
  const activities = [
    { date: '2026-12-15', activityType: 'treadmill', steps: 1000 },
    { date: '2026-12-14', activityType: 'run', steps: 5000 },
    { date: '2026-12-11', activityType: 'treadmill', steps: 9000 },
  ];
  const calendar = stepCalendar(rows, activities, today);
  const totals = [...calendar.totals.values()];
  assert.equal(totals.length, 6, 'six days have steps (one from a treadmill session alone); the empty one has none');
  for (const goal of new Set(totals)) {
    const chip = streakChips({ rows, foodDays: [], activities, nights: [], proteinTargetG: null, stepsGoal: goal, stepsGoalType: 'daily', today }).chips.find((c) => c.key === 'steps')!;
    assert.equal(chip.hitDays, totals.filter((t) => t >= goal).length, `a goal of ${goal}: Streaks and the calendar count the same days`);
  }
  // The treadmill day with no device row is the session's steps in both.
  assert.equal(calendar.totals.get('2026-12-11'), 9000);
  assert.equal(calendarMonth(calendar, '2026-12').days.find((d) => d.date === '2026-12-15')!.total, 8000);
});

for (const [name, zoneName, now, today, clockChange, month, cells] of [
  ['Sydney, clocks forward on 4 Oct', 'Australia/Sydney', Date.UTC(2026, 9, 5, 1, 0, 0), '2026-10-05', '2026-10-04', 'October 2026', 31],
  ['New York, clocks back on 1 Nov', 'America/New_York', Date.UTC(2026, 10, 2, 17, 0, 0), '2026-11-02', '2026-11-01', 'November 2026', 30],
] as const) {
  test(`rendered across a real clock change: ${name} has one cell for each date and counts the day of the change once`, async () => {
    zone.current = zoneName;
    mock.timers.enable({ apis: ['Date'], now });
    control.reads[BODY] = { data: { measuredOverview: [{ date: clockChange, steps: 6500 }, { date: shiftDateStr(clockChange, -1), steps: 4000 }] } };
    control.reads[LOGS] = { data: { activityLogs: [] } };
    await render();
    assert.match(text(), new RegExp(month));
    const dayStops = stops().filter((l) => /^\w{3}, \d+ \w{3}:/.test(l));
    assert.equal(dayStops.length, cells, 'one stop for each of the month’s dates');
    assert.equal(new Set(dayStops.map((l) => l.split(':')[0])).size, cells, 'no date twice, none missing');
    assert.ok(dayStops.some((l) => /: 6,500 steps/.test(l) && l.startsWith(`${new Date(`${clockChange}T12:00:00Z`).toLocaleDateString('en-AU', { weekday: 'short', timeZone: 'UTC' })}, ${Number(clockChange.slice(8))} `)), dayStops.join(' | '));
    assert.ok(dayStops.some((l) => l.endsWith(': Not counted yet') && l.includes(`, ${Number(today.slice(8))} `)), 'today, by the phone’s zone, is the first open day');
  });
}
