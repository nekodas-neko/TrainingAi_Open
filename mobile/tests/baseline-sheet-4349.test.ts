import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4349 choice 2A: tapping a fitness test opens a sheet that says what it is, and only "Start test"
// starts it.
const screen = here('../../src/features/activities/screens/BaselinesScreen.tsx');
const stubs = here('./baseline-screen-stubs.ts');
const dom = await loadDom([
  {
    from: screen,
    to: stubs,
    specifiers: [
      '../../../shared/ui',
      '../../workouts/data/WorkoutDataProvider',
      '../../workouts/data/useWorkoutAction',
      '../data/ActivityProvider',
      'expo-crypto',
    ],
  },
]);
const { BaselinesScreen } = await import(screen);
const { sim } = await import('./fixtures/baseline-screen-stubs.ts');

const root = () => (globalThis as unknown as { document: Document }).document.getElementById('root')!;
const sheet = () => root().querySelector('aside');
let opened = 0;
let mounts = 0;
async function show() {
  await dom.act(async () =>
    dom.root.render(
      dom.h(BaselinesScreen, { key: ++mounts, onBack() {}, openActivity: () => opened++ }),
    ),
  );
}
beforeEach(() => {
  sim.starts.length = 0;
  sim.session = null;
  sim.tests = [];
  sim.readError = null;
  sim.holdClose = false;
  opened = 0;
});

test('a tap opens the sheet and starts nothing; closing it starts nothing', async () => {
  await show();
  await dom.click('Cooper 12-Minute Run');
  assert.equal(sheet()?.getAttribute('data-title'), 'Cooper 12-Minute Run');
  assert.match(sheet()!.textContent!, /Cover as much distance as you can in 12 minutes\./);
  assert.deepEqual(
    [...sheet()!.querySelectorAll('li')].map((line) => line.textContent),
    ['A flat course or a treadmill', '12 clear minutes, warmed up', 'Heart-rate strap on, if you have it'],
  );
  assert.match(sheet()!.textContent!, /Not tested yet/);
  assert.equal(sim.starts.length, 0);
  await dom.click('Close');
  assert.equal(sheet(), null);
  assert.equal(sim.starts.length, 0);
  assert.equal(opened, 0);
});

test('every test has its own sheet, and Start test starts that countdown', async () => {
  for (const [name, protocol] of [
    ['6-Minute Walk Test', '6mwt'],
    ['Cooper 12-Minute Run', 'cooper12'],
    ['Resting HR + Recovery', 'resting_hrr'],
  ]) {
    await show();
    await dom.click(name);
    assert.equal(sheet()!.querySelectorAll('li').length, 3, name);
    const before = Date.now();
    await dom.click('Start test');
    const [, guidance] = sim.starts.at(-1) as [unknown, { protocol: string; countdownUntil: number }];
    assert.equal(guidance.protocol, protocol);
    assert.ok(guidance.countdownUntil >= before + 3000 && guidance.countdownUntil <= Date.now() + 3000);
    assert.equal(sheet(), null);
  }
  assert.equal(sim.starts.length, 3);
});

test('the last result shows in the sheet and on the row with its unit', async () => {
  sim.tests = [
    { id: 'a', testType: 'cooper12', date: '2025-11-02', vo2maxEst: 38, distanceM: 2210, durationSec: 720 },
  ];
  await show();
  assert.match(root().textContent!, /Last: 38 mL\/kg\/min · /);
  await dom.click('Cooper 12-Minute Run');
  assert.match(sheet()!.textContent!, /Last result · 2 Nov/);
  assert.match(sheet()!.textContent!, /VO₂max: 38(\.0)? mL\/kg\/min/);
  assert.match(sheet()!.textContent!, /Distance: 2,210 m/);
});

test('after a failed read with nothing saved, the sheet does not claim the test was never taken', async () => {
  sim.readError = 'Offline';
  await show();
  await dom.click('Cooper 12-Minute Run');
  assert.doesNotMatch(sheet()!.textContent!, /Not tested yet/);
  assert.match(sheet()!.textContent!, /Couldn’t load your last result\./);
});

test('a second tap on Start test while the sheet closes starts nothing', async () => {
  sim.holdClose = true;
  await show();
  await dom.click('Cooper 12-Minute Run');
  await dom.click('Start test');
  await dom.click('Start test');
  assert.equal(sim.starts.length, 1);
});

test('a running session reopens without a sheet', async () => {
  sim.session = { mode: 'active' };
  await show();
  await dom.click('Cooper 12-Minute Run');
  assert.equal(sheet(), null);
  assert.equal(opened, 1);
  assert.equal(sim.starts.length, 0);
});

test('a failed start is not still showing when another test’s sheet opens', async () => {
  await show();
  await dom.click('Cooper 12-Minute Run');
  sim.actionError = 'Could not start the test.';
  await dom.click('Close');
  await dom.click('6-Minute Walk Test');
  assert.doesNotMatch(sheet()!.textContent!, /Could not start the test\./);
});
