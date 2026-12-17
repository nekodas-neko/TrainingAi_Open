import assert from 'node:assert/strict';
import { afterEach, beforeEach, after, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-wear-steps-stubs.ts';
import { dayText, stepsView, summaryLine } from '../src/features/trials/data/steps-sources.ts';
import { ZERO_STEPS_RULE_WITH_TREADMILL } from '../src/features/trials/data/weekday-weekend.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';

// #4861 item 2: Where your steps came from. Made-up dates and counts; the clock is held at local midday of the fixture day (#4855).
const stubs = here('./trials-wear-steps-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const dom = await loadDom([
  {
    from: src('screens/StepsSourcesTrialScreen.tsx'),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff'],
  },
  { from: src('components/SpokenRow.tsx'), to: stubs, specifiers: ['../../../shared/ui'] },
]);
const { StepsSourcesTrialScreen } = await import('../src/features/trials/screens/StepsSourcesTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(StepsSourcesTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
const BODY = '/api/body-metadata';
const LOGS = '/api/activity-logs';
const TODAY = '2026-12-17';
const treadmill = (date: string, steps: number | null) => ({ id: `t-${date}`, date, activityType: 'treadmill', steps });
const run = (date: string, steps: number) => ({ id: `r-${date}`, date, activityType: 'run', steps });

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 2, 0, 0) });
  reset();
});
afterEach(() => mock.timers.reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('a day with only device steps says all of it is the device’s', () => {
  const view = stepsView([{ date: '2026-12-16', steps: 8100 }], [], TODAY);
  assert.deepEqual(view.days[0], { date: '2026-12-16', device: 8100, logged: 0, total: 8100 });
  assert.equal(dayText(view.days[0]), '8,100 steps, all from the device');
});

test('a day with both splits the total as the steps goal counts it; an outdoor run’s steps are already in the device’s', () => {
  const view = stepsView([{ date: '2026-12-16', steps: 8100 }], [treadmill('2026-12-16', 1320), run('2026-12-16', 4000), treadmill('2026-12-16', null)], TODAY);
  assert.equal(view.days[0].total, 9420);
  assert.equal(view.days[0].logged, 1320);
  assert.equal(dayText(view.days[0]), '9,420 steps: 8,100 from the device, 1,320 from treadmill sessions');
  // A treadmill-only day (no device count) is the session's steps and says so.
  const only = stepsView([], [treadmill('2026/12/15', 2500)], TODAY);
  assert.equal(only.days[1].total, 2500);
  assert.equal(dayText(only.days[1]), '2,500 steps, all from treadmill sessions');
  assert.equal(summaryLine(only), '1 of 28 days include treadmill steps.');
});

test('a day with none is no steps recorded, not zero; the window is 28 whole days ending yesterday', () => {
  const view = stepsView([{ date: '2026-12-17', steps: 500 }, { date: '2026-11-18', steps: 700 }], [treadmill('2026-12-17', 900)], TODAY);
  assert.equal(view.days.length, 28);
  assert.equal(view.days[0].date, '2026-12-16');
  assert.equal(view.days[27].date, '2026-11-19');
  assert.ok(view.days.every((d) => d.total === null), 'today and the day before the window are not in it');
  assert.equal(dayText(view.days[0]), 'No steps recorded');
  assert.equal(view.withSteps, 0);
  // A recorded zero is a reading.
  assert.equal(dayText(stepsView([{ date: '2026-12-16', steps: 0 }], [], TODAY).days[0]), '0 steps, all from the device');
});

test('rendered: one stop per day, the summary says how many days include treadmill steps', async () => {
  control.reads[BODY] = { data: { measuredOverview: [{ date: '2026-12-16', steps: 8100 }, { date: '2026-12-15', steps: 6000 }] } };
  control.reads[LOGS] = { data: { activityLogs: [treadmill('2026-12-16', 1320)] } };
  await render();
  const stops = [...doc().querySelectorAll('[data-accessible]')].map((el) => el.getAttribute('aria-label'));
  assert.ok(stops.includes('Wed, 16 Dec: 9,420 steps: 8,100 from the device, 1,320 from treadmill sessions'), stops.join(' | '));
  assert.ok(stops.includes('Tue, 15 Dec: 6,000 steps, all from the device'));
  assert.ok(stops.includes('Mon, 14 Dec: No steps recorded'));
  assert.equal(stops.length, 29, 'the summary and 28 days');
  assert.match(text(), /1 of 28 days include treadmill steps\./);
});

test('rendered: no steps at all, a failed read of either source with Retry, and the Trial off', async () => {
  control.reads[BODY] = { data: { measuredOverview: [] } };
  control.reads[LOGS] = { data: { activityLogs: [] } };
  await render();
  assert.match(text(), /No steps in the last 28 days/);
  // The logs failed: the days are not shown as if there had been no treadmill steps.
  control.reads[BODY] = { data: { measuredOverview: [{ date: '2026-12-16', steps: 8100 }] } };
  control.reads[LOGS] = { data: null, error: 'down', loading: false };
  await render();
  assert.match(text(), /Couldn’t load your steps/);
  assert.doesNotMatch(text(), /all from the device/);
  await dom.click('Retry');
  assert.equal(control.refreshed, 2, 'both reads are asked again');
  control.gate = 'off';
  await render();
  assert.equal(text(), 'off');
});

test('Where your steps came from is in the hub with a sentence in the hub’s style, and forgets the shared body rows with the last Trial', () => {
  const trial = trialById('steps-sources')!;
  assert.equal(trial.name, 'Where your steps came from');
  assert.equal(trial.screen, 'more-trial-steps-sources');
  assert.ok(trial.sentence.length >= 60 && trial.sentence.length <= 100 && trial.sentence.endsWith('.'), String(trial.sentence.length));
  assert.equal(TRIAL_VIEWS['steps-sources']().length, 1);
  assert.equal(TRIAL_VIEWS['steps-sources']()[0].path, '/api/body-metadata');
});

test('#4874: a stored zero is a recorded day of 0, a day with no row is not, and the note says so', async () => {
  const view = stepsView([{ date: '2026-12-16', steps: 0 }], [], TODAY);
  assert.equal(view.days.find((d) => d.date === '2026-12-16')!.total, 0);
  assert.equal(view.days.find((d) => d.date === '2026-12-15')!.total, null);
  assert.equal(view.withSteps, 1);
  control.reads[BODY] = { data: { measuredOverview: [{ date: '2026-12-16', steps: 0 }] } };
  control.reads[LOGS] = { data: { activityLogs: [] } };
  await render();
  assert.ok(text().includes(ZERO_STEPS_RULE_WITH_TREADMILL), text());
});
