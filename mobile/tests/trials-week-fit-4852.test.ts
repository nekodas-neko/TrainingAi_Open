import assert from 'node:assert/strict';
import { afterEach, beforeEach, after, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-week-fit-stubs.ts';
import { fitRows, fitWindow, scheduledWeekdays, trainedWeekdays } from '../src/features/trials/data/week-fit.ts';
import type { ReceivedAssignment } from '../src/features/trials/data/trainer-models.ts';

// #4852 item 1: Week fit of a program I was sent. Fixtures use made-up names and dates.
const stubs = here('./trials-week-fit-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SCREEN_SPECIFIERS = [
  '../../../shared/ui',
  '../../../shared/theme/ThemeProvider',
  '../../account/AccountProvider',
  '../../workouts/data/WorkoutDataProvider',
  '../../workouts/WorkoutProvider',
  '../data/useTrials',
  '../data/useTrialResource',
  '../components/InlineRetry',
  '../components/TrialOff',
];
const dom = await loadDom([
  { from: src('screens/ProgramWeekFitTrialScreen.tsx'), to: stubs, specifiers: SCREEN_SPECIFIERS },
  { from: src('components/WeekFitStrip.tsx'), to: stubs, specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider'] },
]);
const { ProgramWeekFitTrialScreen } = await import('../src/features/trials/screens/ProgramWeekFitTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(10));
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(ProgramWeekFitTrialScreen, { onBack: () => {} })));
  await settle();
};

const USER = 'acct-a';
// The stub clock is Australia/Brisbane: Thursday 17 Dec 2026 or later in the day, so this week starts Monday 14 Dec.
const TODAY = '2026-12-17';
const assignment = (n: number, over: Partial<ReceivedAssignment> = {}): ReceivedAssignment => ({
  assignmentId: `a${n}`,
  programId: `p${n}`,
  name: 'Test 4-day',
  isActive: false,
  assignedAt: `2026-12-0${n}T02:00:00.000Z`,
  trainer: { id: 't1', displayName: 'Sam Test', name: null, avatar: null },
  ...over,
});
const program = (id: string, days: number[] | null, over: Record<string, unknown> = {}) => ({
  id,
  userId: USER,
  name: `Program ${id}`,
  isActive: false,
  schedule: days === null ? null : { type: 'weekly' as const, days: days.map((dayOfWeek) => ({ dayOfWeek, sessionId: 's' })) },
  sessions: [],
  ...over,
});
const done = (...dates: string[]) => dates.map((date) => ({ date, startedAt: `${date}T09:00:00.000Z` }));
const FULL = done(
  // Mondays, all four whole weeks (a second session on the first Monday counts once).
  '2026-11-16', '2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07',
  // Wednesdays, three of the four.
  '2026-11-18', '2026-11-25', '2026-12-02',
  // Saturdays, two. A Friday, one.
  '2026-11-21', '2026-11-28', '2026-12-04',
  // Outside the window: the Sunday before it, this week's Monday and today.
  '2026-11-15', '2026-12-14', '2026-12-17',
);

beforeEach(() => {
  // The screen counts weeks from the real clock (todayInTz). Hold it at local midday of TODAY in Brisbane, so the
  // window does not move with the day the suite runs (#4855).
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 2, 0, 0) });
  reset();
});
afterEach(() => {
  mock.timers.reset();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the window is the 4 whole local weeks before this one, Monday to Sunday', () => {
  assert.deepEqual(fitWindow('2026-12-17'), { from: '2026-11-16', to: '2026-12-13' });
  // On a Monday, last week is the newest whole week; on a Sunday, this week is still not whole.
  assert.deepEqual(fitWindow('2026-12-14'), { from: '2026-11-16', to: '2026-12-13' });
  assert.deepEqual(fitWindow('2026-12-20'), { from: '2026-11-16', to: '2026-12-13' });
});

test('a full history: weeks trained on each weekday, a weekday counted once a week, outside days left out', () => {
  const trained = trainedWeekdays(FULL, TODAY);
  assert.deepEqual(trained.weeks, [4, 0, 3, 0, 1, 2, 0]);
  assert.equal(trained.sessions, 11);
  const [row] = fitRows([assignment(1)], [program('p1', [0, 1, 3, 4])], USER, trained);
  assert.equal(row.title, 'From Sam Test, Test 4-day');
  assert.equal(row.programLine, 'Program: Mon, Tue, Thu, Fri.');
  assert.equal(row.trainedLine, 'You trained: Mon 4, Wed 3, Fri 1, Sat 2 (of 4 weeks).');
  assert.equal(row.spoken, `${row.title}. ${row.programLine} ${row.trainedLine}`);
  assert.deepEqual(row.cells.map((c) => c.scheduled), [true, true, false, true, true, false, false]);
  assert.deepEqual(row.cells.map((c) => c.weeks), [4, 0, 3, 0, 1, 2, 0]);
});

test('a short history, and none at all, say what there is and give no verdict', () => {
  const short = fitRows([assignment(1)], [program('p1', [0, 2])], USER, trainedWeekdays(done('2026-12-09'), TODAY));
  assert.equal(short[0].trainedLine, 'You trained: Wed 1 (of 4 weeks).');
  const none = fitRows([assignment(1)], [program('p1', [0, 2])], USER, trainedWeekdays([], TODAY));
  assert.equal(none[0].trainedLine, 'You trained: no finished sessions in the last 4 whole weeks.');
  assert.deepEqual(none[0].cells.map((c) => c.weeks), [0, 0, 0, 0, 0, 0, 0]);
  // Only sessions outside the window: the same answer, not a count.
  assert.equal(fitRows([assignment(1)], [program('p1', [0])], USER, trainedWeekdays(done('2026-12-15'), TODAY))[0].trainedLine, none[0].trainedLine);
});

test('a program with no schedule on the phone says so; a rotation has no weekdays; a damaged day is not guessed', () => {
  assert.deepEqual(scheduledWeekdays(null), { kind: 'none' });
  assert.deepEqual(scheduledWeekdays({ type: 'weekly', days: [] }), { kind: 'none' });
  assert.deepEqual(scheduledWeekdays({ type: 'rotation', days: [{ dayOfWeek: 1 }] }), { kind: 'rotation' });
  assert.deepEqual(scheduledWeekdays({ type: 'weekly', days: [{ dayOfWeek: 1 }, { dayOfWeek: 9 }] }), { kind: 'none' });
  const trained = trainedWeekdays(FULL, TODAY);
  const [loose] = fitRows([assignment(1)], [program('p1', null)], USER, trained);
  assert.equal(loose.programLine, 'Program: no weekdays are set on this phone.');
  assert.ok(loose.cells.every((c) => !c.scheduled), 'no weekday is marked as scheduled');
  assert.match(loose.trainedLine!, /^You trained: Mon 4/);
  const [spin] = fitRows([assignment(1)], [program('p1', null, { schedule: { type: 'rotation', restAfterN: 2 } })], USER, trained);
  assert.equal(spin.programLine, 'Program: no set weekdays; it runs in a rotation.');
});

test('a week across a clock change: days are read as local dates, so no session moves a weekday', () => {
  // Sydney moved its clocks forward on Sunday 4 Oct 2026. Today is Monday 12 Oct; the window is 14 Sep to 11 Oct.
  assert.deepEqual(fitWindow('2026-10-12'), { from: '2026-09-14', to: '2026-10-11' });
  const trained = trainedWeekdays(done('2026-10-03', '2026-10-04', '2026-10-05', '2026-09-14', '2026-10-11'), '2026-10-12');
  // Sat 3 Oct, Sun 4 Oct (the changeover day), Mon 5 Oct and Mon 14 Sep, Sun 11 Oct.
  assert.deepEqual(trained.weeks, [2, 0, 0, 0, 0, 1, 2]);
  assert.equal(trained.sessions, 5);
});

test('a program not on the phone is named as such, newest sent first, and another account’s copy is not read', () => {
  const rows = fitRows([assignment(1), assignment(2)], [program('p1', [0], { userId: 'acct-b' })], USER, trainedWeekdays(FULL, TODAY));
  assert.deepEqual(rows.map((r) => r.key), ['a2', 'a1']);
  assert.ok(rows.every((r) => !r.onPhone && r.cells.length === 0 && r.trainedLine === null));
  assert.equal(rows[0].spoken, 'From Sam Test, Test 4-day. Not on this phone yet.');
  assert.deepEqual(fitRows([], [program('p1', [0])], USER, null), []);
});

test('rendered: each received program is one labelled stop with the strip and both lines, read through the gate', async () => {
  control.reads['/api/trainer/assigned-to-me'] = { data: { assignments: [assignment(1)] } };
  control.reads['/api/workout-templates'] = { data: { programs: [program('p1', [0, 1, 3, 4])] } };
  control.reads['/api/trials/lifting-sessions'] = { data: { sessions: FULL } };
  await render();
  assert.match(text(), /From Sam Test, Test 4-day/);
  assert.match(text(), /Program: Mon, Tue, Thu, Fri\./);
  assert.match(text(), /You trained: Mon 4, Wed 3, Fri 1, Sat 2 \(of 4 weeks\)\./);
  const stops = [...doc().querySelectorAll('[data-accessible]')];
  assert.equal(stops.length, 1, 'one TalkBack stop for the program');
  assert.match(stops[0].getAttribute('aria-label')!, /^From Sam Test, Test 4-day\. Program: Mon, Tue, Thu, Fri\. You trained: Mon 4/);
  assert.deepEqual(
    [...new Set(control.asked.map((a) => a.path))].sort(),
    ['/api/trainer/assigned-to-me', '/api/trials/lifting-sessions', '/api/workout-templates'],
  );
  assert.ok(control.asked.every((a) => a.gate === 'on'));
  assert.doesNotMatch(text(), /t1|acct-/, 'no account id is shown');
});

test('rendered: switched off shows nothing of the Trial and every read carries the off gate', async () => {
  control.gate = 'off';
  control.reads['/api/trainer/assigned-to-me'] = { data: { assignments: [assignment(1)] } };
  await render();
  assert.equal(text(), 'off');
  assert.ok(control.asked.length > 0 && control.asked.every((a) => a.gate === 'off'));
});

test('rendered: an empty list, a failed list and a failed workouts read each say so, with a named Retry', async () => {
  control.reads['/api/trainer/assigned-to-me'] = { data: { assignments: [] } };
  control.reads['/api/workout-templates'] = { data: { programs: [] } };
  await render();
  assert.match(text(), /Nothing sent yet/);
  reset();
  control.reads['/api/trainer/assigned-to-me'] = { data: null, error: 'x' };
  control.reads['/api/workout-templates'] = { data: null, error: 'x' };
  await render();
  assert.match(text(), /Couldn’t load your programs/);
  await dom.click('Retry');
  assert.ok(control.refreshed >= 1);
  reset();
  control.reads['/api/trainer/assigned-to-me'] = { data: { assignments: [assignment(1)] } };
  control.reads['/api/workout-templates'] = { data: { programs: [program('p1', [0, 2])] } };
  control.reads['/api/trials/lifting-sessions'] = { data: null, error: 'x' };
  await render();
  assert.match(text(), /Program: Mon, Wed\./);
  assert.match(text(), /could not be read, so no counts are shown/);
  assert.doesNotMatch(text(), /You trained: (Mon|no finished)/, 'a failed read is never shown as no workouts');
  const retry = [...doc().querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Retry your workouts');
  assert.ok(retry, 'the Retry is named for TalkBack');
  const before = control.refreshed;
  await dom.act(async () => (retry as HTMLElement).click());
  assert.equal(control.refreshed, before + 1);
});
