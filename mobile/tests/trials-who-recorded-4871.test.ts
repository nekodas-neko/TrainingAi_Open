import assert from 'node:assert/strict';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { afterEach, beforeEach, after, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-wear-steps-stubs.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';
import { appName, kindText, sourceName, whoEmpty, whoView } from '../src/features/trials/data/who-recorded.ts';

// #4871 item 2: Who recorded what. Made-up sources and dates; the clock is held at local midday of the fixture day (#4855).
const stubs = here('./trials-wear-steps-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const dom = await loadDom([
  {
    from: src('screens/WhoRecordedTrialScreen.tsx'),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff'],
  },
  { from: src('components/SpokenRow.tsx'), to: stubs, specifiers: ['../../../shared/ui'] },
]);
const { WhoRecordedTrialScreen } = await import('../src/features/trials/screens/WhoRecordedTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const stops = () => [...doc().querySelectorAll('[data-accessible]')].map((el) => el.getAttribute('aria-label') ?? '');
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(WhoRecordedTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
const SLEEP = '/api/sleep-sessions';
const LOGS = '/api/activity-logs';
const TODAY = '2026-12-17';
const day = (back: number) => shiftDateStr(TODAY, -back);
const nights = (count: number, over: Record<string, unknown>, from = 0) => Array.from({ length: count }, (_, i) => ({ date: day(from + i), ...over }));
const kind = (view: ReturnType<typeof whoView>, name: string) => view.rows.find((r) => r.kind === name)!;

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 2, 0, 0) });
  reset();
});
afterEach(() => mock.timers.reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('two sources for one kind: each counted, the larger first, and a typed night counted as typed by you', () => {
  const rows = [...nights(20, { sourceLabel: 'Health Connect' }), ...nights(3, { sourceLabel: 'Apple Health' }, 20), ...nights(1, { manualEntry: true, sourceLabel: 'Health Connect' }, 23)];
  const sleep = kind(whoView(rows, [], TODAY), 'Sleep');
  assert.deepEqual(sleep.counts, [
    { label: 'Health Connect', count: 20 },
    { label: 'Apple Health', count: 3 },
    { label: 'typed by you', count: 1 },
  ]);
  assert.equal(kindText(sleep), '20 nights from Health Connect, 3 nights from Apple Health, 1 night typed by you');
});

test('an unknown source: a blank or "unknown" stamp is not named, and is counted as such beside the named ones', () => {
  const rows = [...nights(5, { sourceLabel: 'Health Connect' }), { date: day(5), sourceLabel: 'unknown' }, { date: day(6), sourceLabel: '  ' }, { date: day(7) }];
  const sleep = kind(whoView(rows, [], TODAY), 'Sleep');
  assert.equal(kindText(sleep), '5 nights from Health Connect, 3 nights from a source that isn’t named');
  assert.equal(sourceName('unknown'), null);
  assert.equal(sourceName('band_two'), 'a source that isn’t named', 'a stamp the app has no word for is never shown as written');
  assert.equal(sourceName('oura_ble'), 'your ring');
  assert.equal(sourceName('oura_cloud'), 'your ring');
  assert.equal(sourceName('someone@example.com'), 'a source that isn’t named');
  assert.equal(sourceName('strava_user_1234'), 'a source that isn’t named');
  assert.equal(appName('Samsung Health'), 'Samsung Health', 'an app name the device reports is shown');
  assert.equal(appName('someone@example.com'), 'a source that isn’t named');
  assert.equal(appName('com.example.watch'), 'a source that isn’t named');
  assert.equal(appName('device 123456'), 'a source that isn’t named');
  // A night's label is a display name; one that is really an id or an address is never shown.
  const view = whoView([{ date: day(1), sourceLabel: 'oura_ble' }, { date: day(2), sourceLabel: 'someone@example.com' }, { date: day(3), sourceLabel: 'Health Connect' }], [{ date: day(1), source: 'oura_cloud' }], TODAY);
  const sleepLine = kindText(view.rows[0]);
  assert.doesNotMatch(sleepLine, /oura|@|_/i);
  assert.match(kindText(view.rows[1]), /your ring/);
  assert.equal(sourceName('manual'), 'typed by you');
});

test('a kind with no source on the phone says so, with how many there were; heart rate, steps and weight have none to read', () => {
  const view = whoView(nights(4, {}), [{ date: day(1), source: null }], TODAY);
  assert.equal(kindText(kind(view, 'Sleep')), '4 nights, source not on this phone');
  assert.equal(kindText(kind(view, 'Workouts')), '1 workout, source not on this phone');
  for (const name of ['Heart rate', 'Steps', 'Weight']) assert.equal(kindText(kind(view, name)), 'source not on this phone');
  assert.equal(kindText(kind(whoView([], [], TODAY), 'Sleep')), 'none in the last 30 days');
});

test('workouts read the source stamp of each logged activity', () => {
  const logs = [{ date: day(2), source: 'health_connect' }, { date: day(3), source: 'health_connect' }, { date: day(4), source: 'manual' }];
  assert.equal(kindText(kind(whoView([], logs, TODAY), 'Workouts')), '2 workouts from Health Connect, 1 workout typed by you');
});

test('only the last 30 days count, a repeated date is one night, and slashed dates are read', () => {
  const rows = [
    { date: day(0), sourceLabel: 'A' },
    { date: day(29).replace(/-/g, '/'), sourceLabel: 'A' },
    { date: day(30), sourceLabel: 'A' },
    { date: day(1), sourceLabel: 'A' },
    { date: day(1), sourceLabel: 'B' },
  ];
  const sleep = kind(whoView(rows, [], TODAY), 'Sleep');
  assert.equal(sleep.total, 3);
  assert.deepEqual(sleep.counts, [{ label: 'A', count: 3 }]);
  assert.equal(whoEmpty(whoView([], [], TODAY)), true);
});

test('rendered: one stop per kind with its label and counts', async () => {
  control.reads[SLEEP] = { data: [...nights(26, { sourceLabel: 'Health Connect' }), ...nights(1, { manualEntry: true }, 26)] };
  control.reads[LOGS] = { data: { activityLogs: [{ id: 'a', date: day(2), activityType: 'run', source: 'apple_health' }] } };
  await render();
  const all = stops();
  assert.equal(all.length, 5, all.join(' | '));
  assert.ok(all.includes('Sleep: 26 nights from Health Connect, 1 night typed by you'), all.join(' | '));
  assert.ok(all.includes('Workouts: 1 workout from Apple Health'));
  assert.ok(all.includes('Heart rate: source not on this phone'));
  assert.ok(all.includes('Steps: source not on this phone'));
  assert.ok(all.includes('Weight: source not on this phone'));
  assert.doesNotMatch(text(), /best|worst|better|should|because|trust|prefer/i);
});

test('rendered: an empty history, a failed read with Retry, and the Trial off', async () => {
  control.reads[SLEEP] = { data: [] };
  control.reads[LOGS] = { data: { activityLogs: [] } };
  await render();
  assert.match(text(), /No sleep or workouts in the last 30 days/);
  control.reads[SLEEP] = { data: null, error: 'down', loading: false };
  await render();
  assert.match(text(), /Couldn’t load your sleep and workouts/);
  assert.match(text(), /Check your connection and try again\./);
  await dom.click('Retry');
  assert.equal(control.refreshed, 2, 'both reads are asked again');
  control.gate = 'off';
  await render();
  assert.equal(text(), 'off');
  assert.ok(control.asked.some((a) => a.gate === 'off'), 'the reads go through the gate, which keeps them from the network');
});

test('Who recorded what is in the hub with a sentence in the hub’s style, and forgets nothing: both reads are the app’s own', () => {
  const trial = trialById('who-recorded')!;
  assert.equal(trial.name, 'Who recorded what');
  assert.equal(trial.screen, 'more-trial-who-recorded');
  assert.ok(trial.sentence.length >= 60 && trial.sentence.length <= 100 && trial.sentence.endsWith('.'));
  assert.deepEqual(TRIAL_VIEWS['who-recorded'](), []);
});
