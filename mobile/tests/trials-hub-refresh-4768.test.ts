import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clearHeldTrialState, holdTrialState, defaultTrialState, subscribeTrialState } from '../src/features/trials/data/trial-state.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4768 item 6: the hub stays mounted under a Trial, so a write from the Trial must reach it.
test('a held state reaches the listeners of that account only, until they stop', () => {
  const seen: string[] = [];
  const stop = subscribeTrialState('a', (state) => seen.push(`a:${state['sleep-debt'].lastOpened}`));
  const state = defaultTrialState();
  state['sleep-debt'] = { ...state['sleep-debt'], lastOpened: '2026-12-01' };
  holdTrialState('a', state);
  holdTrialState('b', state);
  stop();
  holdTrialState('a', defaultTrialState());
  assert.deepEqual(seen, ['a:2026-12-01']);
  clearHeldTrialState();
});

const hook = here('../../src/features/trials/data/useTrials.ts');
const stubs = here('./use-trials-stubs.ts');
const dom = await loadDom([
  {
    from: hook,
    to: stubs,
    specifiers: [
      '../../../core/storage/StorageProvider',
      '../../account/AccountProvider',
      '../../workouts/data/WorkoutDataProvider',
      './trial-resources',
      './useSleepNeed',
    ],
  },
]);
const { useTrials, useTrialGate } = await import(hook);

test('the hub shows the day a Trial was opened once the Trial has written it, without remounting', async () => {
  clearHeldTrialState();
  const shown: string[] = [];
  let hubChange: (id: 'sleep-debt', patch: { on: boolean }) => void = () => {};
  const Hub = () => {
    const { state, change } = useTrials();
    hubChange = change;
    shown.push(state ? String(state['sleep-debt'].lastOpened) : 'loading');
    return null;
  };
  const Trial = () => {
    useTrialGate('sleep-debt', '2026-12-15');
    return null;
  };
  await dom.act(async () => dom.root.render(dom.h('div', null, dom.h(Hub))));
  await dom.act(async () => dom.wait(10));
  assert.equal(shown.at(-1), 'null');
  await dom.act(async () => {
    hubChange('sleep-debt', { on: true });
    await dom.wait(10);
  });
  // The Trial opens over the hub, which stays mounted.
  await dom.act(async () => dom.root.render(dom.h('div', null, dom.h(Hub), dom.h(Trial))));
  await dom.act(async () => dom.wait(30));
  assert.equal(shown.at(-1), '2026-12-15');
});
