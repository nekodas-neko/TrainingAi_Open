import assert from 'node:assert/strict';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { afterEach, beforeEach, after, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-calendar-stubs.ts';
import { ZERO_STEPS_RULE_WITH_TREADMILL } from '../src/features/trials/data/weekday-weekend.ts';
import { BAND_MIN_DAYS, calendarMonth, compactSteps, dayText, daysInMonth, shiftMonth, stepCalendar } from '../src/features/trials/data/step-calendar.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';

// #4867 item 1: Step calendar. Made-up dates and counts; the clock is held at local midday of the fixture day (#4855).
const stubs = here('./trials-calendar-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const dom = await loadDom([
  {
    from: src('screens/StepCalendarTrialScreen.tsx'),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff'],
  },
  { from: src('components/StepCalendarGrid.tsx'), to: stubs, specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider'] },
]);
const { StepCalendarTrialScreen } = await import('../src/features/trials/screens/StepCalendarTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const stops = () => [...doc().querySelectorAll('[data-accessible]')].map((el) => el.getAttribute('aria-label') ?? '');
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(StepCalendarTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
const BODY = '/api/body-metadata';
const LOGS = '/api/activity-logs';
const TODAY = '2026-12-17';
const treadmill = (date: string, steps: number) => ({ id: `t-${date}`, date, activityType: 'treadmill', steps });
/** `count` days ending yesterday, newest last stepping 1,000 a day from 1,000: so the fifths are easy to read. */
const history = (count: number, today = TODAY) => Array.from({ length: count }, (_, i) => ({ date: shiftDateStr(today, -(count - i)), steps: (i + 1) * 1000 }));

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 2, 0, 0) });
  reset();
});
afterEach(() => mock.timers.reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('a full history: each day is the steps goal’s total, banded in the person’s own fifths, today left blank', () => {
  const rows = [...history(100), { date: TODAY, steps: 400 }];
  const calendar = stepCalendar(rows, [treadmill('2026-12-16', 500)], TODAY);
  assert.equal(calendar.enough, true);
  assert.equal(calendar.basisDays, 100, 'today is not counted: its steps are still being added');
  const month = calendarMonth(calendar, '2026-12');
  const last = month.days.find((d) => d.date === '2026-12-16')!;
  assert.equal(last.total, 100_500, 'the device’s 100,000 plus the treadmill session’s 500, as dayStepCount counts it');
  assert.equal(last.band, 5);
  assert.equal(dayText(last), '100,500 steps, Highest band');
  assert.equal(month.days.find((d) => d.date === TODAY)!.state, 'open');
  assert.equal(month.days.find((d) => d.date === '2026-12-18')!.state, 'open');
  assert.deepEqual(calendar.bands.map((b) => b.band), [1, 2, 3, 4, 5]);
  assert.equal(calendar.bands[0].from, 1000);
  assert.ok(calendar.bands.every((b) => b.days === 20 || b.days === 21 || b.days === 19), 'fifths of 100 days hold about 20 each');
  const lowest = calendarMonth(calendar, '2026-09').days.find((d) => d.total === 1000);
  assert.equal(lowest?.band, 1);
});

test('an older month is flagged only when a day in it has steps that leave out a treadmill part (#4870)', () => {
  const rows = [{ date: '2026-10-05', steps: 6000 }, { date: '2026-11-20', steps: 7000 }];
  const calendar = stepCalendar(rows, [], TODAY);
  assert.equal(calendarMonth(calendar, '2026-10').beyondLogs, true, 'a day older than the logs has steps');
  assert.equal(calendarMonth(calendar, '2026-09').beyondLogs, false, 'old days with no steps at all are not flagged');
  assert.equal(calendarMonth(calendar, '2026-12').beyondLogs, false, 'the last 30 days have their logs');
  assert.equal(calendarMonth(calendar, '2026-11').beyondLogs, false, 'November has older days, but its only day with steps is inside the 30 days of logs');
});

test('a day with no steps is no steps recorded, never zero and never a band', () => {
  const rows = history(40).filter((r) => r.date !== '2026-12-10');
  const month = calendarMonth(stepCalendar(rows, [], TODAY), '2026-12');
  const day = month.days.find((d) => d.date === '2026-12-10')!;
  assert.deepEqual(day, { date: '2026-12-10', state: 'none', total: null, band: null });
  assert.equal(dayText(day), 'No steps recorded');
  // A device count of null on a row is the same as no row; a treadmill-only day still counts.
  const nulls = stepCalendar([...rows, { date: '2026-12-11', steps: null }], [treadmill('2026-12-11', 900)], TODAY);
  assert.equal(calendarMonth(nulls, '2026-12').days.find((d) => d.date === '2026-12-11')!.total, 900);
});

test('the logs reach back 30 days counting today (today-29), so the day before that is beyond them', () => {
  // The way /api/activity-logs?days=30 builds its rows: today-29 through today, one per day.
  const today = '2026-12-31';
  const rows = Array.from({ length: 30 }, (_, i) => ({ date: shiftDateStr(today, -(29 - i)), steps: 1000 + i }));
  assert.equal(rows[0].date, '2026-12-02');
  const older = { date: '2026-12-01', steps: 500 }; // the device's rows reach further back than the logs
  const month = calendarMonth(stepCalendar([older, ...rows], [], today), '2026-12');
  assert.equal(month.beyondLogs, true, '1 Dec is the day before the oldest row, so it is beyond the logs');
  const edge = '2026-12-30';
  const covered = calendarMonth(stepCalendar([older, ...rows.slice(1)], [], edge), '2026-12');
  assert.equal(covered.beyondLogs, false, '1 Dec is exactly today-29 here, the oldest day the logs reach');
});

test('months of 28, 30 and 31 days have exactly that many cells, Monday first', () => {
  const calendar = stepCalendar(history(30), [], '2026-12-17');
  assert.equal(daysInMonth('2026-02'), 28);
  assert.equal(daysInMonth('2028-02'), 29);
  assert.equal(daysInMonth('2026-11'), 30);
  assert.equal(daysInMonth('2026-12'), 31);
  assert.equal(calendarMonth(calendar, '2026-02').days.length, 28);
  assert.equal(calendarMonth(calendar, '2026-11').days.length, 30);
  assert.equal(calendarMonth(calendar, '2026-12').days.length, 31);
  // 1 Feb 2026 is a Sunday: six blank cells before it. 1 Dec 2026 is a Tuesday: one.
  assert.equal(calendarMonth(calendar, '2026-02').lead, 6);
  assert.equal(calendarMonth(calendar, '2026-12').lead, 1);
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
});

test('a month across a clock change has one cell for each date and none twice', () => {
  // Sydney’s clocks went forward on Sunday 4 Oct 2026: the month still has 31 dates, each one cell, in order.
  const rows = Array.from({ length: 31 }, (_, i) => ({ date: `2026-10-${String(i + 1).padStart(2, '0')}`, steps: 5000 + i * 100 }));
  const month = calendarMonth(stepCalendar(rows, [], '2026-11-02'), '2026-10');
  assert.equal(month.days.length, 31);
  assert.equal(new Set(month.days.map((d) => d.date)).size, 31);
  assert.equal(month.days[3].date, '2026-10-04');
  assert.equal(month.days[3].total, 5300);
  assert.equal(month.withSteps, 31);
  assert.equal(month.lead, 3);
  // A date written with slashes is the same day.
  assert.equal(calendarMonth(stepCalendar([{ date: '2026/10/04', steps: 7 }], [], '2026-11-02'), '2026-10').days[3].total, 7);
});

test('too few days with steps shows the steps without bands and says how many there are', () => {
  const calendar = stepCalendar(history(BAND_MIN_DAYS - 1), [], TODAY);
  assert.equal(calendar.enough, false);
  assert.deepEqual(calendar.bands, []);
  const day = calendarMonth(calendar, '2026-12').days.find((d) => d.date === '2026-12-16')!;
  assert.equal(day.band, null);
  assert.equal(dayText(day), '9,000 steps');
});

test('the compact figure keeps one decimal over a thousand', () => {
  assert.deepEqual([999, 1000, 8420, 12300, 0].map(compactSteps), ['999', '1k', '8.4k', '12.3k', '0']);
});

test('rendered: a full history shows the month, one stop per day with its date, steps and band, and the bands in words', async () => {
  control.reads[BODY] = { data: { measuredOverview: history(60) } };
  control.reads[LOGS] = { data: { activityLogs: [] } };
  await render();
  const all = stops();
  assert.ok(all.includes('Wed, 16 Dec: 60,000 steps, Highest band'), all.join(' | '));
  assert.ok(all.includes('Thu, 17 Dec: Not counted yet'));
  assert.equal(all.filter((l) => /^\w{3}, \d+ Dec:/.test(l)).length, 31, 'one stop for each of the month’s 31 days');
  assert.match(text(), /December 2026/);
  assert.match(text(), /1, Lowest:/);
  assert.match(text(), /5, Highest:/);
  assert.doesNotMatch(text(), /because|caused|should|try |goal line/i);
  // The band is written in each shaded cell, not only shown as a shade.
  assert.ok(all.every((l) => !/band$/.test(l) || /(Lowest|Lower|Middle|Higher|Highest) band$/.test(l)));
});

test('rendered: a day’s outline comes from the theme’s border width and colour, and an open day keeps the width with no opacity', async () => {
  control.reads[BODY] = { data: { measuredOverview: history(60) } };
  control.reads[LOGS] = { data: { activityLogs: [] } };
  await render();
  const style = (label: string) => JSON.parse(doc().querySelector(`[aria-label="${label}"]`)!.getAttribute('data-style')!);
  const counted = style('Wed, 16 Dec: 60,000 steps, Highest band');
  const open = style('Thu, 17 Dec: Not counted yet');
  assert.equal(counted.borderWidth, 3, 'the width is the theme’s token, not a literal 1');
  assert.equal(open.borderWidth, 3, 'an open day keeps the width, so no cell shifts');
  assert.equal(counted.borderColor, '#333333ff');
  assert.equal(open.borderColor, '#33333300', 'drawn with no opacity, not the literal "transparent"');
});

test('rendered: Earlier month and Later month step the grid and stop at the ends', async () => {
  control.reads[BODY] = { data: { measuredOverview: history(60) } };
  control.reads[LOGS] = { data: { activityLogs: [] } };
  await render();
  const button = (name: string) => [...doc().querySelectorAll('button')].find((b) => b.textContent === name) as HTMLButtonElement;
  assert.equal(button('Later month').disabled, true, 'this month is the last');
  await dom.click('Earlier month');
  assert.match(text(), /November 2026/);
  assert.equal(stops().filter((l) => /^\w{3}, \d+ Nov:/.test(l)).length, 30);
  await dom.click('Earlier month');
  assert.match(text(), /October 2026/);
  assert.equal(button('Earlier month').disabled, true, 'the first month with steps is the oldest');
  await dom.click('Later month');
  assert.match(text(), /November 2026/);
});

test('rendered: a short history, an empty one, a failed read with Retry, and the Trial off', async () => {
  control.reads[BODY] = { data: { measuredOverview: history(4) } };
  control.reads[LOGS] = { data: { activityLogs: [] } };
  await render();
  assert.match(text(), /Not enough days yet: 4 of at least 10, so the days are shown without bands\./);
  assert.ok(stops().includes('Wed, 16 Dec: 4,000 steps'));
  control.reads[BODY] = { data: { measuredOverview: [] } };
  await render();
  assert.match(text(), /No steps recorded yet/);
  control.reads[BODY] = { data: null, error: 'down', loading: false };
  await render();
  assert.match(text(), /Couldn’t load your steps/);
  assert.match(text(), /Check your connection and try again\./);
  await dom.click('Retry');
  assert.equal(control.refreshed, 2, 'Retry asks again for both reads');
  control.reads[BODY] = { data: { measuredOverview: history(60) } };
  control.reads[LOGS] = { data: null, error: 'down', loading: false };
  await render();
  assert.match(text(), /Couldn’t load your steps/, 'a failed activity read is a failed screen, not a day with no treadmill steps');
  control.gate = 'off';
  await render();
  assert.equal(text(), 'off');
  assert.ok(control.asked.some((a) => a.gate === 'off'), 'the reads are asked for through the gate, which keeps them from the network');
});

test('Step calendar is in the hub with a sentence in the hub’s style, and its saved view is the shared year of body rows', () => {
  const trial = trialById('step-calendar')!;
  assert.equal(trial.name, 'Step calendar');
  assert.equal(trial.screen, 'more-trial-step-calendar');
  assert.ok(trial.sentence.length >= 60 && trial.sentence.length <= 100 && trial.sentence.endsWith('.'));
  assert.deepEqual(TRIAL_VIEWS['step-calendar']().map((v) => v.path), ['/api/body-metadata']);
});

test('#4874: a stored zero is a recorded day of 0 on the grid, a day with no row is not, and the note says so', async () => {
  const rows = history(40).filter((r) => r.date !== '2026-12-10').map((r) => (r.date === '2026-12-11' ? { ...r, steps: 0 } : r));
  const month = calendarMonth(stepCalendar(rows, [], TODAY), '2026-12');
  assert.deepEqual(month.days.find((d) => d.date === '2026-12-11')!.state, 'steps');
  assert.equal(month.days.find((d) => d.date === '2026-12-11')!.total, 0);
  assert.equal(month.days.find((d) => d.date === '2026-12-10')!.state, 'none');
  control.reads[BODY] = { data: { measuredOverview: history(60) } };
  control.reads[LOGS] = { data: { activityLogs: [] } };
  await render();
  assert.ok(text().includes(ZERO_STEPS_RULE_WITH_TREADMILL), text());
});
