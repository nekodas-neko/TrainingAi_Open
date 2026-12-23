import assert from 'node:assert/strict';
import { afterEach, beforeEach, after, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-heart-cardio-stubs.ts';
import { anchorRows } from '../src/features/trials/data/zone-anchors.ts';

// #4865 item 1: Zone anchors, explained. Fixtures use made-up numbers.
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
  if (control.gate === 'on') await dom.click('Where they come from');
  await settle();
};
const labels = () => [...doc().querySelectorAll('[data-accessible]')].map((s) => s.getAttribute('aria-label')!);

const profile = (over: Record<string, unknown> = {}, observed: Record<string, unknown> = {}) => ({
  maxHr: 188,
  restingHr: 52,
  targetAnchorMax: 188,
  estimatedMax: 181,
  workingMax: 188,
  workingMaxSource: 'observed',
  observed: { max: 188, min: 48, avg: 90, isReliable: true, highestPlausible: 190, outOfBandRejected: 3, ...observed },
  ...over,
});

beforeEach(() => {
  // The screen asks for today from the real clock (todayInTz) for the gate. Hold it at local midday of Thursday 17 Dec 2026 in Brisbane (#4855).
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 2, 0, 0) });
  reset();
});
afterEach(() => {
  mock.timers.reset();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('a reliable recorded max: each anchor says its source, the reliable mark and the readings set aside', async () => {
  control.reads['/api/hr-profile'] = { data: profile() };
  await render();
  assert.match(text(), /188 bpm, your recorded max\./);
  assert.match(text(), /188 bpm in the last 90 days\./);
  assert.match(text(), /It is marked reliable\./);
  assert.match(text(), /181 bpm, worked out from your age\./);
  assert.match(text(), /52 bpm\./);
  assert.match(text(), /average of your last 28 days of readings/);
  assert.match(text(), /3 readings set aside as out of range/);
  assert.equal(labels().length, 5, 'one TalkBack stop per anchor');
  assert.ok(labels().every((l) => /^[A-Z][^.]*\. /.test(l)), 'each stop starts with its own name');
  assert.match(labels()[0], /^Max heart rate\. 188 bpm, your recorded max\.$/);
  const open = () => new Set(control.asked.filter((a) => a.gate === 'on').map((a) => a.path));
  assert.ok(open().has('/api/hr-profile'));
});

test('a reliable recorded max that is not the one the zones use says which one the zones use, from the server’s source', async () => {
  control.reads['/api/hr-profile'] = { data: profile({ maxHr: 185, workingMax: 185, workingMaxSource: 'cooper-blend' }, { max: 190, isReliable: true }) };
  await render();
  assert.match(text(), /185 bpm, from your Cooper test and age\./);
  assert.match(text(), /190 bpm in the last 90 days\. It is marked reliable\. The zones use the max above \(from your Cooper test and age\), not this reading\./);
});

test('no such sentence when the recorded max is the one the zones use, or when it is not marked reliable', async () => {
  control.reads['/api/hr-profile'] = { data: profile() };
  await render();
  assert.doesNotMatch(text(), /The zones use the max above/);
  control.reads['/api/hr-profile'] = { data: profile({ workingMax: 181, workingMaxSource: 'estimated' }, { max: 176, isReliable: false }) };
  await render();
  assert.doesNotMatch(text(), /The zones use the max above/);
});

test('a max that is not marked reliable says so, and the age estimate stands as the source the server named', async () => {
  control.reads['/api/hr-profile'] = {
    data: profile({ maxHr: 181, workingMax: 181, workingMaxSource: 'estimated' }, { max: 176, isReliable: false, outOfBandRejected: 1 }),
  };
  await render();
  assert.match(text(), /181 bpm, age-estimated\./);
  assert.match(text(), /176 bpm in the last 90 days\./);
  assert.match(text(), /It is not marked reliable yet\./);
  assert.doesNotMatch(text(), /It is marked reliable/);
  assert.match(text(), /1 reading set aside/);
});

test('missing anchors say not available, never a zero, and a stand-in max says what the server said about it', async () => {
  control.reads['/api/hr-profile'] = {
    data: profile(
      { maxHr: null, workingMax: null, restingHr: null, estimatedMax: null, workingMaxSource: 'estimated-age-unread' },
      { max: null, isReliable: false, outOfBandRejected: null },
    ),
  };
  await render();
  const rows = anchorRows(profile({ workingMax: null, maxHr: null, restingHr: null, estimatedMax: null }, { max: null, isReliable: false, outOfBandRejected: null }) as never);
  assert.deepEqual(rows.map((r) => r.key), ['max', 'recorded', 'age', 'resting', 'rejected']);
  assert.match(text(), /Not available\./);
  assert.match(text(), /None yet in the last 90 days\./);
  assert.doesNotMatch(text(), /\b0 bpm|NaN|null|undefined/);
  assert.doesNotMatch(text(), /It is (not )?marked reliable/, 'no reliable mark for a reading that does not exist');
  // The stand-in wording is the shared one the profile card uses.
  control.reads['/api/hr-profile'] = { data: profile({ workingMax: 190, workingMaxSource: 'estimated-age-unread' }) };
  await render();
  assert.match(text(), /190 bpm, a stand-in\./);
  assert.match(text(), /Your age couldn’t be read/);
});

test('nothing set aside reads as none, and the page offers no way to change an anchor', async () => {
  control.reads['/api/hr-profile'] = { data: profile({}, { outOfBandRejected: 0 }) };
  await render();
  assert.match(text(), /None set aside in the last 90 days\./);
  assert.equal(doc().querySelectorAll('button:not([data-tab]), input').length, 0, 'read-only: no control but the tabs');
});

test('switched off shows nothing of the Trial and the read carries the off gate', async () => {
  control.gate = 'off';
  control.reads['/api/hr-profile'] = { data: profile() };
  await render();
  assert.equal(text(), 'off');
  assert.ok(control.asked.length > 0 && control.asked.every((a) => a.gate !== 'on'));
});

test('a failed read shows the shared message with a Retry that asks again, never empty anchors', async () => {
  control.reads['/api/hr-profile'] = { data: null, error: 'x' };
  await render();
  assert.match(text(), /Couldn’t load your heart-rate profile/);
  assert.doesNotMatch(text(), /bpm/);
  await dom.click('Retry');
  assert.equal(control.refreshed, 1);
});
