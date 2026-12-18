import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { TRIALS, trialById } from '../src/features/trials/registry.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { SAVES_NOTHING_NOTE, switchOffNoteFor } from '../src/features/trials/data/trial-switch.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { gateNow, reads } from './fixtures/rep-check-stubs.ts';

// Local midday in Sydney on a made-up day. Held for every test, and released after each (#4855, #4901).
const NOW = Date.UTC(2026, 11, 17, 2, 0, 0);
beforeEach(() => mock.timers.enable({ apis: ['Date'], now: NOW }));
afterEach(() => mock.timers.reset());

test('Rep check is a Trial: in the registry with one plain sentence, off until switched on', () => {
  const trial = trialById('rep-check');
  assert.ok(trial, 'registered');
  assert.equal(trial.name, 'Rep check');
  assert.equal(trial.screen, 'more-trial-rep-check');
  assert.match(trial.sentence, /^[A-Z].*\.$/);
  assert.equal(TRIALS.filter((t) => t.id === 'rep-check').length, 1);
  assert.equal(defaultTrialState()['rep-check'].on, false);
});

test('switched off, it forgets its views (it keeps none) and says it saves nothing on this phone', async () => {
  assert.deepEqual(TRIAL_VIEWS['rep-check'](), []);
  assert.equal(switchOffNoteFor('rep-check'), SAVES_NOTHING_NOTE);
  let forgotten = 0;
  await forgetTrialViews({ forgetViews: async () => void (forgotten += 1) } as never, 'rep-check');
  assert.equal(forgotten, 0, 'nothing to forget, so nothing is asked of the phone');
});

const stubs = here('./rep-check-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const dom = await loadDom([
  {
    from: src('screens/RepCheckTrialScreen.tsx'),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff', '../components/InlineRetry'],
  },
]);
const { RepCheckTrialScreen } = await import('../src/features/trials/screens/RepCheckTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
let mounts = 0;
const mount = () => dom.act(async () => dom.root.render(dom.h(RepCheckTrialScreen, { key: (mounts += 1), onBack: () => {} })));
beforeEach(() => {
  reads.clear();
  gateNow.current = 'on';
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('opened while off it shows only the way to switch it on', async () => {
  gateNow.current = 'off';
  await mount();
  assert.match(text(), /^off$/);
  assert.equal(doc().querySelector('main')?.getAttribute('data-title'), 'Rep check');
});

test('opened while on it shows the screen', async () => {
  await mount();
  assert.match(text(), /Film one set side-on/);
});
