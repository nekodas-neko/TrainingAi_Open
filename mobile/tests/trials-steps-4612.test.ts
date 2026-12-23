import assert from 'node:assert/strict';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-calendar-stubs.ts';
import { daySources } from '../src/features/trials/data/step-calendar.ts';
import { dayText, stepsView } from '../src/features/trials/data/steps-sources.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState, parseTrialState } from '../src/features/trials/data/trial-state.ts';
import { hubItems } from '../src/features/trials/data/hub-list.ts';
import { joinedScreen, trialById } from '../src/features/trials/registry.ts';

// #4612: Step calendar and Where steps came from are one Steps screen. Made-up dates and counts.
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
/** Taps the grid's cell for a day, by the start of what TalkBack says for it. */
const tap = async (day: string) => {
  const cell = [...doc().querySelectorAll('button')].find((b) => b.getAttribute('aria-label')?.startsWith(`${day}:`))!;
  await dom.act(async () => cell.click());
};
const BODY = '/api/body-metadata';
const LOGS = '/api/activity-logs';
const TODAY = '2026-12-17';
const treadmill = (date: string, steps: number) => ({ id: `t-${date}`, date, activityType: 'treadmill', steps });
const history = (count: number) => Array.from({ length: count }, (_, i) => ({ date: shiftDateStr(TODAY, -(count - i)), steps: (i + 1) * 100 }));

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 2, 0, 0) });
  reset();
});
afterEach(() => mock.timers.reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('one Steps tile in place of the two, found by both old names, with the shared year of body rows as its saved view', () => {
  const trial = trialById('steps')!;
  assert.equal(trial.name, 'Steps');
  assert.equal(trial.screen, 'more-trial-steps');
  assert.equal(trialById('step-calendar'), null);
  assert.equal(trialById('steps-sources'), null);
  for (const query of ['Step calendar', 'Where your steps came from']) {
    const found = hubItems({ state: defaultTrialState(), open: [], query, onOnly: false, isNew: () => false });
    assert.ok(found.some((item) => item.kind === 'trial' && item.trial.id === 'steps'), query);
  }
  assert.equal(joinedScreen('more-trial-step-calendar'), 'more-trial-steps');
  assert.equal(joinedScreen('more-trial-steps-sources'), 'more-trial-steps');
  assert.deepEqual(TRIAL_VIEWS.steps().map((v) => v.path), ['/api/body-metadata']);
});

test('what the hub kept about the two carries over, from a record as an old install stored it', () => {
  const record = (on: boolean, note: string, lastOpened: string | null) => ({ on, lastOpened, verdict: null, note });
  const state = parseTrialState(
    JSON.stringify({ 'step-calendar': record(false, 'handy', '2026-12-10'), 'steps-sources': record(true, '', '2026-12-14') }),
  );
  assert.equal(state.steps.on, true);
  assert.equal(state.steps.lastOpened, '2026-12-14');
  assert.equal(state.steps.note, 'Step calendar: handy');
});

test('tapping a day says where its steps came from, in the words the old list used', async () => {
  const rows = [{ date: '2026-12-16', steps: 8100 }, { date: '2026-12-15', steps: 6000 }];
  const logs = [treadmill('2026-12-16', 1320)];
  control.reads[BODY] = { data: { measuredOverview: rows } };
  control.reads[LOGS] = { data: { activityLogs: logs } };
  await render();
  assert.match(text(), /Tap a day to see where its steps came from\./);
  await tap('Wed, 16 Dec');
  assert.ok(stops().includes('Wed, 16 Dec: 9,420 steps: 8,100 from the device, 1,320 from treadmill sessions'), stops().join(' | '));
  for (const day of stepsView(rows, logs, TODAY).days) assert.equal(daySources(rows, logs, day.date, TODAY), dayText(day), day.date);
  await tap('Tue, 15 Dec');
  assert.match(text(), /6,000 steps, all from the device/);
  assert.doesNotMatch(text(), /9,420 steps: /);
  await tap('Mon, 14 Dec');
  assert.match(text(), /Mon, 14 DecNo steps recorded/);
  assert.match(text(), /1 of 28 days include treadmill steps\./);
});

test('a day older than the activity logs does not claim its steps were all the device’s', async () => {
  control.reads[BODY] = { data: { measuredOverview: history(60) } };
  control.reads[LOGS] = { data: { activityLogs: [] } };
  await render();
  await dom.click('Earlier month');
  await tap('Sun, 1 Nov');
  assert.match(text(), /from the device\. Treadmill sessions are not read this far back\./);
  assert.doesNotMatch(text(), /all from the device/);
  // The day tapped is not carried under another month.
  await dom.click('Later month');
  assert.match(text(), /Tap a day to see where its steps came from\./);
});

test('no steps in the last 28 days is one line beside an older month, and a failed read names no source', async () => {
  control.reads[BODY] = { data: { measuredOverview: [{ date: '2026-10-05', steps: 4000 }] } };
  control.reads[LOGS] = { data: { activityLogs: [] } };
  await render();
  assert.match(text(), /No steps in the last 28 days\./);
  assert.match(text(), /December 2026/);
  control.reads[LOGS] = { data: null, error: 'down', loading: false };
  await render();
  assert.match(text(), /Couldn’t load your steps/);
  assert.doesNotMatch(text(), /device|No steps/);
});

test('Retry when the Trial switches could not be read asks for the switches, not the data', async () => {
  control.gate = 'failed';
  await render();
  await dom.click('Retry');
  assert.equal(control.switchRetries, 1);
  assert.equal(control.refreshed, 0);
});
