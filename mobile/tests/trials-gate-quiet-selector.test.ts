import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { createElement } from 'react';
import { TRIALS_KEY, clearHeldTrialState, defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { phone } from './fixtures/trials-stored-stubs.ts';

// A note typed in one Trial saves on every keystroke (#4740) and tells every holder of the switches. A reader
// of another Trial's switch only has to re-render when that switch changes.
const stubs = here('./trials-guard-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const dom = await loadDom([
  {
    from: src('data/useTrials.ts'),
    to: stubs,
    specifiers: ['../../../core/storage/StorageProvider', '../../account/AccountProvider', '../../workouts/data/WorkoutDataProvider', './trial-resources'],
  },
]);
const { useTrials, useTrialGateQuiet } = await import('../src/features/trials/data/useTrials.ts');

const MIDDAY = new Date(2026, 11, 15, 12, 0, 0).getTime();
const renders = { sleep: 0, trophy: 0, writer: 0 };
let change: ReturnType<typeof useTrials>['change'] = () => {};
const text = () => (globalThis as unknown as { document: Document }).document.getElementById('root')!.textContent ?? '';

const SleepReader = () => {
  renders.sleep++;
  return createElement('i', null, `sleep:${useTrialGateQuiet('sleep-debt')}`);
};
const TrophyReader = () => {
  renders.trophy++;
  return createElement('i', null, `trophy:${useTrialGateQuiet('compare-friend')}`);
};
const Writer = () => {
  renders.writer++;
  change = useTrials().change;
  return null;
};
const all = () => createElement('div', null, createElement(SleepReader), createElement(TrophyReader), createElement(Writer));
const settle = () => dom.act(async () => dom.wait(20));

beforeEach(async () => {
  // Each test mounts its readers afresh.
  await dom.act(async () => dom.root.render(null));
  mock.timers.enable({ apis: ['Date'], now: MIDDAY });
  phone.clear();
  clearHeldTrialState();
  renders.sleep = renders.trophy = renders.writer = 0;
});
afterEach(() => mock.timers.reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('a note typed in one Trial does not re-render a reader of another Trial’s switch', async () => {
  const stored = defaultTrialState();
  stored['sleep-debt'] = { ...stored['sleep-debt'], on: true };
  phone.set(TRIALS_KEY, JSON.stringify(stored));
  await dom.act(async () => dom.root.render(all()));
  await settle();
  assert.match(text(), /sleep:on/);
  assert.match(text(), /trophy:off/);
  const before = { ...renders };
  for (const note of ['a', 'ab', 'abc']) {
    await dom.act(async () => change('sleep-debt', { note }));
    await settle();
  }
  assert.equal(renders.trophy, before.trophy, 'the reader of chasing-trophy never re-rendered');
  assert.equal(renders.sleep, before.sleep, 'a note does not change the switch, so the reader of that Trial stays too');
  assert.ok(renders.writer > before.writer, 'the screen that holds the note does show it');
});

test('a reader still follows its own Trial’s switch, and not another’s', async () => {
  await dom.act(async () => dom.root.render(all()));
  await settle();
  assert.match(text(), /trophy:off/);
  const before = { ...renders };
  await dom.act(async () => change('compare-friend', { on: true }));
  await settle();
  assert.match(text(), /trophy:on/);
  assert.match(text(), /sleep:off/);
  assert.equal(renders.sleep, before.sleep, 'the other Trial’s reader did not re-render');
  assert.ok(renders.trophy > before.trophy);
});
