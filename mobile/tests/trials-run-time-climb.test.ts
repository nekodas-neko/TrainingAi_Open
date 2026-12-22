import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { TIME_CLIMB_NOTE, TIME_CLIMB_WEEKS, climbText, timeClimbRow, timeClimbSummary, timeText, weeklyTimeClimb } from '../src/features/trials/data/run-time-climb.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';
import { raceRunsSpec } from '../src/features/trials/data/race-trial.ts';
import { reads, refreshed, pull } from './fixtures/trials-resource-stubs.ts';

// Weekly time and climb. 2026-12-16 is a Wednesday; its week starts Monday 14 Dec. Made-up runs throughout.
const TODAY = '2026-12-16';
const run = (date: string, durationMin: number | null, elevationGainM: number | null, activityType = 'run') => ({ date, activityType, durationMin, elevationGainM });

const stubs = here('./trials-resource-stubs.ts');
const COMMON = ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff'];
const dom = await loadDom([{ from: here('../../src/features/trials/screens/RunTimeClimbTrialScreen.tsx'), to: stubs, specifiers: COMMON }]);
const { RunTimeClimbTrialScreen } = await import('../src/features/trials/screens/RunTimeClimbTrialScreen.tsx');
const text = () => (globalThis as unknown as { document: Document }).document.getElementById('root')!.textContent ?? '';
const stops = () => [...(globalThis as unknown as { document: Document }).document.querySelectorAll('[data-stop]')].map((node) => node.getAttribute('aria-label'));
const mount = () => dom.act(async () => dom.root.render(dom.h(RunTimeClimbTrialScreen, { onBack: () => {} })));

// The clock is held at local midday of the fixture day before every test (#4855, #4901).
beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 16, 12, 0, 0) });
  reads.clear();
  refreshed.length = 0;
  pull.current = null;
});
afterEach(() => mock.timers.reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('a full history: each week adds the time and the climb its runs saved', () => {
  const weeks = weeklyTimeClimb(
    [run('2026-12-14', 62, 120), run('2026-12-16', 33, 40), run('2026-12-13', 90, 300), run('2026-12-07', 45, 0)],
    TODAY,
  );
  assert.equal(weeks.length, TIME_CLIMB_WEEKS);
  assert.deepEqual(weeks[0], { weekStart: '2026-12-14', runs: 2, timedRuns: 2, minutes: 95, climbRuns: 2, climbM: 160 });
  assert.equal(weeks[1].minutes, 135, 'Sunday 13 Dec belongs to the week of 7 Dec');
  assert.equal(weeks[1].climbM, 300 + 0);
  assert.equal(timeText(weeks[0]), '1h 35m');
  assert.equal(climbText(weeks[0]), '160 m climbed');
  assert.equal(timeClimbSummary(weeks), 'This week 2 runs: 1h 35m, 160 m climbed.');
});

test('a week with no runs is none, and a week whose runs saved no climb says so instead of reading 0 m', () => {
  const weeks = weeklyTimeClimb([run('2026-12-08', 40, null), run('2026-12-09', null, null)], TODAY);
  assert.equal(weeks[0].runs, 0);
  assert.equal(weeks[0].climbM, null);
  assert.deepEqual(timeClimbRow(weeks[0], true).lines, ['No runs']);
  assert.equal(weeks[1].climbM, null, 'no climb saved is not zero climb');
  assert.equal(climbText(weeks[1]), 'Climb not recorded');
  assert.equal(timeText(weeks[1]), '40m (1 of 2 runs)', 'the run with no time is counted beside the total');
  assert.equal(timeClimbSummary(weeks), 'This week no runs yet.');
});

test('a flat run that saved 0 m is a climb of 0 m, and a run with some saved and some not shows how many', () => {
  const weeks = weeklyTimeClimb([run('2026-12-14', 30, 0), run('2026-12-15', 30, null), run('2026-12-16', 30, 80)], TODAY);
  assert.equal(weeks[0].climbM, 80);
  assert.equal(climbText(weeks[0]), '80 m climbed (2 of 3 runs)');
  assert.equal(climbText(weeklyTimeClimb([run('2026-12-14', 30, 0)], TODAY)[0]), '0 m climbed');
});

test('only runs up to today inside the 12 weeks count; damaged figures add nothing', () => {
  const weeks = weeklyTimeClimb(
    [run('2026-12-14', 30, 10, 'walk'), run('2026-12-20', 30, 10), run('2026-09-01', 30, 10), run('not a date', 30, 10), run('2026-12-14', Number.NaN, -5), run('2026-12-14', -3, Number.POSITIVE_INFINITY), run('2026/12/15', 20, 15)],
    TODAY,
  );
  assert.equal(weeks[0].runs, 3, 'a walk, a future run, one before the 12 weeks and a bad date are left out; slashes read');
  assert.equal(weeks[0].minutes, 20);
  assert.equal(weeks[0].climbM, 15);
});

test('each row reads whole for TalkBack', () => {
  const weeks = weeklyTimeClimb([run('2026-12-14', 62, 120)], TODAY);
  assert.equal(timeClimbRow(weeks[0], true).label, 'This week, from 14 Dec: 1 run, 1h 02m, 120 m climbed');
  assert.match(timeClimbRow(weeks[1], false).label, /^Week of 7 Dec: No runs$/);
  assert.match(TIME_CLIMB_NOTE, /no target/);
});

test('rendered: a full history shows the summary and one TalkBack stop per week', async () => {
  reads.set(raceRunsSpec.path, { data: { activityLogs: [run('2026-12-14', 62, 120), run('2026-12-08', 50, null)] } });
  await mount();
  assert.match(text(), /This week 1 run: 1h 02m, 120 m climbed\./);
  assert.match(text(), /Climb not recorded/);
  const spoken = stops();
  assert.equal(spoken.length, 1 + TIME_CLIMB_WEEKS, 'the summary and each week, one stop each');
  assert.equal(spoken[2], 'Week of 7 Dec: 1 run, 50m, Climb not recorded');
});

test('rendered: a short history shows its weeks and none for the rest', async () => {
  reads.set(raceRunsSpec.path, { data: { activityLogs: [run('2026-11-30', 40, 55)] } });
  await mount();
  assert.match(text(), /Week of 30 Nov/);
  assert.match(text(), /No runs/);
  assert.match(text(), /55 m climbed/);
});

test('rendered: an empty history says so, and a failed read shows the failed-read card with Retry', async () => {
  reads.set(raceRunsSpec.path, { data: { activityLogs: [] } });
  await mount();
  assert.match(text(), /No run in the last 12 weeks/);
  reads.set(raceRunsSpec.path, { error: 'down' });
  await mount();
  assert.match(text(), /Couldn’t load your runs/);
  await dom.click('Retry');
  assert.deepEqual(refreshed, [raceRunsSpec.path]);
});

test('it is in the hub, reads the run list the run Trials read, and turning it off forgets only that view', () => {
  const trial = trialById('run-time-climb');
  assert.ok(trial);
  assert.equal(trial.screen, 'more-trial-run-time-climb');
  assert.deepEqual(TRIAL_VIEWS['run-time-climb'](), TRIAL_VIEWS['run-mileage']());
});
