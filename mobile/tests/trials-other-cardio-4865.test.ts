import assert from 'node:assert/strict';
import { afterEach, beforeEach, after, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-heart-cardio-stubs.ts';
import { otherCardio } from '../src/features/trials/data/other-cardio.ts';

// #4865 item 3: Other cardio by type. Fixtures use made-up days and figures.
const stubs = here('./trials-heart-cardio-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const dom = await loadDom([
  {
    from: src('screens/OtherCardioTrialScreen.tsx'),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff'],
  },
]);
const { OtherCardioTrialScreen } = await import('../src/features/trials/screens/OtherCardioTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(10));
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(OtherCardioTrialScreen, { onBack: () => {} })));
  await settle();
};
const labels = () => [...doc().querySelectorAll('section[aria-label]')].map((s) => s.getAttribute('aria-label')!);

// The stub clock is Australia/Brisbane: Thursday 17 Dec 2026, so this week starts Monday 14 Dec and the 12 weeks start Monday 28 Sep.
const TODAY = '2026-12-17';
const log = (date: string, activityType: string, durationMin: number | null = null, distanceKm: number | null = null) => ({ date, activityType, durationMin, distanceKm });

beforeEach(() => {
  // The screen cuts its weeks from the real clock (todayInTz). Hold it at local midday of TODAY in Brisbane (#4855).
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 2, 0, 0) });
  reset();
});
afterEach(() => {
  mock.timers.reset();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('one type: its sessions, minutes and distance, in its own week and in the total', () => {
  const result = otherCardio([log('2026-12-15', 'walk', 40, 3.2), log('2026-12-16', 'walk', 50, 4), log('2026-12-08', 'walk', 30, 2.5)], TODAY);
  assert.equal(result.weeks.length, 12);
  assert.deepEqual(result.weeks[0].types.map((t) => t.text), ['Walk: 2 sessions, 1h 30m, 7.20 km']);
  assert.deepEqual(result.weeks[1].types.map((t) => t.text), ['Walk: 1 session, 30m, 2.50 km']);
  assert.deepEqual(result.total.map((t) => t.text), ['Walk: 3 sessions, 2h 00m, 9.70 km']);
  assert.equal(result.sessions, 3);
});

test('several types: most sessions first, a missing duration or distance is left out of that figure, runs are not counted', () => {
  const result = otherCardio(
    [
      log('2026-12-14', 'walk', 60, 5),
      log('2026-12-15', 'walk', 45, 3.5),
      log('2026-12-16', 'cycle', 100, 30),
      log('2026-12-14', 'swim'),
      log('2026-12-16', 'run', 30, 5),
    ],
    TODAY,
  );
  assert.deepEqual(result.weeks[0].types.map((t) => t.text), ['Walk: 2 sessions, 1h 45m, 8.50 km', 'Cycle: 1 session, 1h 40m, 30.0 km', 'Swim: 1 session']);
  assert.equal(result.sessions, 4, 'the run is the other Trials’');
});

test('an unknown stored type reads as Other, with the stored Other; days outside the 12 weeks and in the future are left out', () => {
  const result = otherCardio(
    [log('2026-12-10', 'pickleball', 60), log('2026-12-11', 'other', 30), log('2026-09-27', 'walk', 20), log('2026-09-28', 'walk', 20), log('2026-12-18', 'walk', 20)],
    TODAY,
  );
  assert.deepEqual(result.total.map((t) => t.text), ['Other: 2 sessions, 1h 30m', 'Walk: 1 session, 20m']);
  assert.equal(result.weeks.at(-1)!.weekStart, '2026-09-28');
  assert.equal(result.weeks.at(-1)!.sessions, 1, 'the Monday the 12 weeks start on is in; the Sunday before is not');
});

test('treadmill has its own label, and strength sessions are left out of the weeks, the total and the count', () => {
  const result = otherCardio([log('2026-12-15', 'treadmill', 30), log('2026-12-15', 'strength', 60), log('2026-12-16', 'walk', 20)], TODAY);
  assert.deepEqual(result.total.map((t) => t.text), ['Treadmill: 1 session, 30m', 'Walk: 1 session, 20m']);
  assert.equal(result.sessions, 2);
});

test('an id the catalogue does not define is shown as Other', () => {
  const result = otherCardio([log('2026-12-15', 'row', 30), log('2026-12-16', 'elliptical', 20)], TODAY);
  assert.deepEqual(result.total.map((t) => t.text), ['Other: 2 sessions, 50m']);
});

test('rendered: a total card and a card for each of the 12 weeks, each one TalkBack stop, read through the gate', async () => {
  control.reads['/api/activity-logs'] = {
    data: { activityLogs: [log('2026-12-15', 'walk', 40, 3.2), log('2026-12-16', 'walk', 50, 4), log('2026-12-16', 'cycle', 100, 30), log('2026-12-08', 'swim', 30), log('2026-12-16', 'run', 30, 5)] },
  };
  await render();
  assert.equal(labels().length, 13, 'the total and 12 weeks');
  assert.equal(labels()[0], 'Last 12 weeks. Walk: 2 sessions, 1h 30m, 7.20 km. Cycle: 1 session, 1h 40m, 30.0 km. Swim: 1 session, 30m.');
  assert.match(labels()[1], /^This week, from .*\. Walk: 2 sessions, 1h 30m, 7\.20 km\. Cycle: 1 session, 1h 40m, 30\.0 km\.$/);
  assert.match(labels()[2], /^Week of .*\. Swim: 1 session, 30m\.$/);
  assert.match(labels()[3], /Nothing logged\.$/);
  assert.match(text(), /Every recorded activity that is not a run/);
  assert.deepEqual(control.asked.map((a) => [a.path, a.query?.days, a.gate]), [['/api/activity-logs', '90', 'on']]);
  assert.doesNotMatch(text(), /better|more than|less than|should|goal/i, 'no comparison between types, no advice');
});

test('rendered: no activities says so, a failed read has a Retry that asks again, and switched off shows nothing', async () => {
  control.reads['/api/activity-logs'] = { data: { activityLogs: [log('2026-12-16', 'run', 30, 5)] } };
  await render();
  assert.match(text(), /No other cardio in the last 12 weeks/);
  assert.equal(labels().length, 0);
  reset();
  control.reads['/api/activity-logs'] = { data: null, error: 'x' };
  await render();
  assert.match(text(), /Couldn’t load your activities/);
  await dom.click('Retry');
  assert.equal(control.refreshed, 1);
  reset();
  control.gate = 'off';
  control.reads['/api/activity-logs'] = { data: { activityLogs: [log('2026-12-16', 'walk', 30)] } };
  await render();
  assert.equal(text(), 'off');
  assert.ok(control.asked.every((a) => a.gate === 'off'));
});
