import assert from 'node:assert/strict';
import { afterEach, beforeEach, after, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-heart-cardio-stubs.ts';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { zonesByDay, zonesByDaySpec } from '../src/features/trials/data/zones-by-day.ts';

// #4865 item 2: Zones by kind of day. Fixtures use made-up days and minutes.
const stubs = here('./trials-heart-cardio-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const UI_AND_DATA = ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff', './TrialOff', '../data/useTrialResource', '../../workouts/data/WorkoutDataProvider'];
const dom = await loadDom([
  { from: src('screens/ZonesTrialScreen.tsx'), to: stubs, specifiers: UI_AND_DATA },
  { from: src('components/useZonesByDayTab.tsx'), to: stubs, specifiers: UI_AND_DATA },
  { from: src('components/useZoneSourcesTab.tsx'), to: stubs, specifiers: UI_AND_DATA },
]);
const { ZonesTrialScreen } = await import('../src/features/trials/screens/ZonesTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(10));
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(ZonesTrialScreen, { onBack: () => {} })));
  await settle();
};
const labels = () => [...doc().querySelectorAll('[data-accessible]')].map((s) => s.getAttribute('aria-label')!);

// The stub clock is Australia/Brisbane: Thursday 17 Dec 2026, so the window is 24 Sep to 16 Dec (84 days).
const TODAY = '2026-12-17';
const FIRST = '2026-09-24';
const LAST = '2026-12-16';
const days = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = from; d <= to; d = shiftDateStr(d, 1)) out.push(d);
  return out;
};
// Minutes per zone as the server sends them: seconds for zones 1 to 5.
const sec = (z12: number, z345: number) => [z12 * 30, z12 * 30, z345 * 20, z345 * 20, z345 * 20];
const BOTH = '2026-12-06';
const LIFT_DAYS = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', BOTH];
const RUN_DAYS = ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', BOTH];
const lifts = LIFT_DAYS.map((date) => ({ date, startedAt: `${date}T09:00:00.000Z` }));
const runs = [...RUN_DAYS.map((date) => ({ date, activityType: 'run' })), { date: '2026-10-01', activityType: 'walk' }];
const FULL = days(FIRST, LAST).map((day) => ({
  day,
  seconds: day === BOTH ? sec(40, 10) : LIFT_DAYS.includes(day) ? sec(40, 15) : RUN_DAYS.includes(day) ? sec(20, 50) : sec(40, 0),
}));
const profile = { maxHr: 188, restingHr: 52 };

beforeEach(() => {
  // The screen cuts its window from the real clock (todayInTz). Hold it at local midday of TODAY in Brisbane, so the 84 days
  // do not move with the day the suite runs (#4855).
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 2, 0, 0) });
  reset();
});
afterEach(() => {
  mock.timers.reset();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the read asks for the 84 days ending yesterday, held in memory only', () => {
  const spec = zonesByDaySpec(TODAY);
  assert.deepEqual(spec.query, { from: FIRST, to: LAST });
  assert.equal(spec.cache(), false);
  assert.equal(shiftDateStr(LAST, -83), FIRST, '84 days, both ends included');
});

test('a full history: a day with a lift and a run counts in both rows and not in Other; a walk is not a run', () => {
  const result = zonesByDay(TODAY, FULL, lifts, runs);
  const [lifting, run, other] = result.rows;
  assert.deepEqual([lifting.days, run.days, other.days], [6, 6, 73]);
  assert.equal(lifting.text, '40 min in zones 1 to 2, 14 min in zones 3 to 5');
  assert.equal(run.text, '23 min in zones 1 to 2, 43 min in zones 3 to 5');
  assert.equal(other.text, '40 min in zones 1 to 2, 0 min in zones 3 to 5');
  assert.equal(lifting.days + run.days + other.days - 1, 84, 'the shared day is the one counted twice');
  assert.equal(result.covered, 84);
  assert.match(result.coverage, /^Heart rate is on 84 of the last 84 days\./);
  assert.doesNotMatch(result.coverage, /first on/);
});

test('a day with no heart rate is left out of every average, not counted as zero minutes', () => {
  const without = FULL.filter((d) => !LIFT_DAYS.slice(0, 3).includes(d.day));
  const result = zonesByDay(TODAY, without, lifts, runs);
  assert.equal(result.rows[0].days, 3);
  assert.equal(result.rows[0].text, 'Not enough days yet: 3 of at least 5');
  assert.equal(result.covered, 81);
  assert.match(result.coverage, /Days without it are left out, not counted as zero/);
});

test('a short window says how much there is: days from the first one with heart rate, and the floor on each kind', () => {
  const recent = FULL.filter((d) => d.day >= '2026-12-01');
  const result = zonesByDay(TODAY, recent, lifts, runs);
  assert.equal(result.covered, 16);
  assert.match(result.coverage, /^Heart rate is on 16 of the last 84 days, the first on /);
  const [lifting, run, other] = result.rows;
  assert.equal(lifting.text, '40 min in zones 1 to 2, 14 min in zones 3 to 5');
  assert.equal(run.text, 'Not enough days yet: 1 of at least 5', 'only the shared day is a run day in this window');
  assert.equal(other.text, '40 min in zones 1 to 2, 0 min in zones 3 to 5', 'the 10 days with neither');
  assert.equal(run.low, null);
});

test('rendered: three rows, one TalkBack stop each, the read asked through the gate for the 84 days', async () => {
  control.reads['/api/zone-minutes'] = { data: { profile, hasHrSource: true, days: FULL } };
  control.reads['/api/trials/lifting-sessions'] = { data: { sessions: lifts } };
  control.reads['/api/activity-logs'] = { data: { activityLogs: runs } };
  await render();
  assert.match(text(), /Lifting days6 days40 min in zones 1 to 2, 14 min in zones 3 to 5/);
  assert.match(text(), /Run days6 days23 min in zones 1 to 2, 43 min in zones 3 to 5/);
  assert.match(text(), /Other days73 days40 min in zones 1 to 2, 0 min in zones 3 to 5/);
  assert.match(text(), /A day with a lift and a run counts in both Lifting days and Run days/);
  assert.deepEqual(labels(), [
    'Lifting days, 6 days. 40 min in zones 1 to 2, 14 min in zones 3 to 5.',
    'Run days, 6 days. 23 min in zones 1 to 2, 43 min in zones 3 to 5.',
    'Other days, 73 days. 40 min in zones 1 to 2, 0 min in zones 3 to 5.',
  ]);
  const zoneAsk = control.asked.find((a) => a.path === '/api/zone-minutes')!;
  assert.deepEqual(zoneAsk.query, { from: FIRST, to: LAST });
  assert.deepEqual(control.asked.filter((a) => a.gate === 'on').map((a) => a.path).filter((v, i, all) => all.indexOf(v) === i), ['/api/zone-minutes', '/api/trials/lifting-sessions', '/api/activity-logs'], 'the closed tab asks for nothing');
  assert.doesNotMatch(text(), /ideal|should|target|aim/i, 'no advice');
});

test('rendered: no zone data says so, and a failed read is a failed screen with Retry, never empty averages', async () => {
  control.reads['/api/zone-minutes'] = { data: { profile, hasHrSource: false, days: [] } };
  control.reads['/api/trials/lifting-sessions'] = { data: { sessions: lifts } };
  control.reads['/api/activity-logs'] = { data: { activityLogs: runs } };
  await render();
  assert.match(text(), /No zone minutes in the last 84 days/);
  assert.match(text(), /connect a ring, a chest strap or Health Connect/);
  assert.doesNotMatch(text(), /Lifting days/);
  reset();
  control.reads['/api/zone-minutes'] = { data: { profile, hasHrSource: true, days: FULL } };
  control.reads['/api/trials/lifting-sessions'] = { data: null, error: 'x' };
  control.reads['/api/activity-logs'] = { data: { activityLogs: runs } };
  await render();
  assert.match(text(), /Couldn’t load your zone minutes/);
  assert.doesNotMatch(text(), /min in zones/);
  await dom.click('Retry');
  assert.equal(control.refreshed, 3, 'all three reads are asked again');
});

test('rendered: switched off shows nothing of the Trial and every read carries the off gate', async () => {
  control.gate = 'off';
  control.reads['/api/zone-minutes'] = { data: { profile, hasHrSource: true, days: FULL } };
  await render();
  assert.equal(text(), 'off');
  assert.ok(control.asked.length > 0 && control.asked.every((a) => a.gate !== 'on'));
});
