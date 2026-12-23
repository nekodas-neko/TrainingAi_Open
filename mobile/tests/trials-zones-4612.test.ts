import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-heart-cardio-stubs.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { hubItems } from '../src/features/trials/data/hub-list.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState, parseTrialState } from '../src/features/trials/data/trial-state.ts';
import { joinedScreen, trialById } from '../src/features/trials/registry.ts';

// #4612 group 4: Zones by kind of day, Zone anchors and the three resting readings are one screen with two tabs.
// Made-up figures; the clock is held at local midday of the fixture day.
const stubs = here('./trials-heart-cardio-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const specifiers = ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff', '../../workouts/data/WorkoutDataProvider'];
const dom = await loadDom(
  ['screens/ZonesTrialScreen.tsx', 'components/useZonesByDayTab.tsx', 'components/useZoneSourcesTab.tsx'].map((file) => ({ from: src(file), to: stubs, specifiers })),
);
const { ZonesTrialScreen } = await import('../src/features/trials/screens/ZonesTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const sections = () => doc().querySelectorAll('section').length;
const render = async () => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(ZonesTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
const PROFILE = { maxHr: 188, restingHr: 52, estimatedMax: 181, workingMax: 188, workingMaxSource: 'observed', observed: { max: 188, isReliable: true, outOfBandRejected: 0 } };

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 2, 0, 0) });
  reset();
});
afterEach(() => mock.timers.reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the three old Trials are one in Running and cardio, their screens open it and search finds each old name', () => {
  for (const [id, screen, name] of [
    ['zones-by-day', 'more-trial-zones-by-day', 'Zones by kind of day'],
    ['zone-anchors', 'more-trial-zone-anchors', 'Zone anchors, explained'],
    ['resting-hr-readings', 'more-trial-resting-hr-readings', 'Resting heart rate, three readings'],
  ]) {
    assert.equal(trialById(id), null, id);
    assert.equal(joinedScreen(screen), 'more-trial-zones');
    assert.equal(push(initialNavigation, { screen } as never).stack.at(-1)!.screen, 'more-trial-zones');
    const found = hubItems({ state: defaultTrialState(), open: [], query: name, onOnly: false, isNew: () => false });
    assert.ok(found.some((item) => item.kind === 'trial' && item.trial.id === 'zones'), name);
  }
  assert.equal(trialById('zones')!.group, 'running');
  assert.deepEqual(TRIAL_VIEWS.zones().map((v) => v.path), ['/api/body-metadata', '/api/sleep-sessions', '/api/activity-logs']);
});

test('what the hub kept about the three carries over, from records as an old install stored them', () => {
  const state = parseTrialState(
    JSON.stringify({
      'zone-anchors': { on: false, lastOpened: '2026-12-11', verdict: 'keep', note: 'clear' },
      'resting-hr-readings': { on: true, lastOpened: null, verdict: 'keep', note: '' },
    }),
  );
  assert.deepEqual(state.zones, { on: true, lastOpened: '2026-12-11', verdict: 'keep', note: 'Zone anchors, explained: clear' });
});

test('one failing read leaves the other part, and neither shows as none', async () => {
  control.reads['/api/hr-profile'] = { data: PROFILE };
  control.reads['/api/body-metadata'] = { data: null, error: 'down' };
  control.reads['/api/sleep-sessions'] = { data: [] };
  await render();
  await dom.click('Where they come from');
  assert.match(text(), /188 bpm, your recorded max/);
  assert.match(text(), /Couldn’t load your heart rate/);
  assert.doesNotMatch(text(), /No resting heart rate/);
});

test('switching tabs back and forth never doubles a card', async () => {
  control.reads['/api/hr-profile'] = { data: PROFILE };
  await render();
  const counts = new Map<string, number>();
  for (const tab of ['By day', 'Where they come from', 'By day', 'Where they come from', 'By day']) {
    await dom.click(tab);
    if (counts.has(tab)) assert.equal(sections(), counts.get(tab), tab);
    counts.set(tab, sections());
  }
});
