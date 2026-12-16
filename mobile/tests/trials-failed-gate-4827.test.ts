import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { createElement } from 'react';
import { TRIALS_KEY, clearHeldTrialState, defaultTrialState, trialGate, trialView } from '../src/features/trials/data/trial-state.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, phone } from './fixtures/trials-stored-stubs.ts';

// #4827: a Trial's screen on a first visit, when the hub's switches cannot be read, shows the failed card with Retry.
const stubs = here('./trials-guard-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const STORE = ['../../../core/storage/StorageProvider', '../../account/AccountProvider'];
const dom = await loadDom([
  { from: src('data/useTrials.ts'), to: stubs, specifiers: [...STORE, '../../workouts/data/WorkoutDataProvider', './trial-resources'] },
  { from: src('components/TrialSwitchGuard.tsx'), to: stubs, specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider'] },
  { from: src('components/StoredFailedCard.tsx'), to: stubs, specifiers: ['../../../shared/ui'] },
  { from: src('components/StartAgain.tsx'), to: stubs, specifiers: ['../../../shared/ui'] },
]);
const { TrialSwitchGuard } = await import('../src/features/trials/components/TrialSwitchGuard.tsx');
const { useTrialGate } = await import('../src/features/trials/data/useTrials.ts');

const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(20));
const FAILED = 'Couldn’t read what you saved';

// A stand-in for any Trial's screen: it asks the gate, as every screen does, and waits while it is loading.
const seen: string[] = [];
const Trial = () => {
  const gate = useTrialGate('sleep-debt', '2026-12-15');
  seen.push(gate);
  return createElement('p', null, gate === 'loading' ? 'skeleton' : `trial is ${gate}`);
};
const screen = (name: string) => createElement(TrialSwitchGuard, { screen: name, onBack: () => {} }, createElement(Trial));

beforeEach(() => {
  phone.clear();
  control.down = false;
  control.sets = 0;
  control.removes = 0;
  seen.length = 0;
  clearHeldTrialState();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the gate is failed, not loading, when nothing is held and the read failed', () => {
  assert.equal(trialGate(null, 'sleep-debt'), 'loading');
  assert.equal(trialGate(null, 'sleep-debt', true), 'failed');
  assert.equal(trialGate(defaultTrialState(), 'sleep-debt', true), 'off', 'a state that is held is never failed');
  assert.equal(trialView({ gate: 'failed', hasData: false, loading: true, empty: false }), 'failed');
});

test('a Trial screen shows the failed card, not a skeleton, when the switches cannot be read; Retry then shows the Trial', async () => {
  const on = defaultTrialState();
  on['sleep-debt'] = { ...on['sleep-debt'], on: true };
  phone.set(TRIALS_KEY, JSON.stringify(on));
  control.down = true;
  await dom.act(async () => dom.root.render(screen('more-trial-sleep-debt')));
  await settle();
  assert.match(text(), new RegExp(FAILED));
  assert.doesNotMatch(text(), /skeleton/, 'no skeleton forever');
  assert.equal(control.sets, 0, 'nothing is written over the stored switches');
  control.down = false;
  await dom.click('Retry');
  await settle();
  assert.doesNotMatch(text(), new RegExp(FAILED));
  assert.match(text(), /trial is on/);
});

test('a screen that is not a Trial is left as it is', async () => {
  control.down = true;
  await dom.act(async () => dom.root.render(screen('more-account')));
  await settle();
  assert.doesNotMatch(text(), new RegExp(FAILED));
});
