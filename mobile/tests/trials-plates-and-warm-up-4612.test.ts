import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, keyOf, reads } from './fixtures/trials-cards-stubs.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { librarySpec, recordsSpec } from '../src/features/workouts/data/models.ts';
import { joinedScreen, trialById } from '../src/features/trials/registry.ts';

// #4612 group 1: the Plate loader and Warm-up ladder Trials are one screen around one working weight.
const stubs = here('./trials-cards-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SHARED = ['../../../shared/ui', '../../../shared/theme/ThemeProvider'];
const dom = await loadDom([
  {
    from: src('screens/PlatesAndWarmUpTrialScreen.tsx'),
    to: stubs,
    specifiers: [...SHARED, '../../workouts/WorkoutProvider', '../../workouts/logging/WorkoutJournalProvider', '../data/useTrials', '../data/useTrialResource', '../data/useTrialStored', '../components/TrialOff', '../components/SaveFailedNote', '../components/StoredFailedCard', '../components/InlineRetry'],
  },
  ...['LadderEditor', 'SpokenRow'].map((name) => ({ from: src(`components/${name}.tsx`), to: stubs, specifiers: SHARED })),
]);
const { PlatesAndWarmUpTrialScreen } = await import('../src/features/trials/screens/PlatesAndWarmUpTrialScreen.tsx');

const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().body.textContent ?? '';
beforeEach(() => {
  reads.clear();
  asked.clear();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the two old screen names open the joined screen', () => {
  assert.equal(trialById('plate-loader'), null);
  assert.equal(trialById('warm-up-ladder'), null);
  for (const screen of ['more-trial-plates', 'more-trial-warm-up-ladder']) {
    assert.equal(joinedScreen(screen), 'more-trial-plates-and-warm-up');
    assert.equal(push(initialNavigation, { screen } as never).stack.at(-1)!.screen, 'more-trial-plates-and-warm-up');
  }
});

test('one screen holds the working weight, the warm-up sets and the percent table, and reads two things', async () => {
  reads.set(keyOf(recordsSpec), { data: { records: [] } });
  reads.set(keyOf(librarySpec), { data: { exercises: [] } });
  await dom.act(async () => dom.root.render(dom.h(PlatesAndWarmUpTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
  for (const heading of ['Working weight', 'Warm-up sets', 'Percent of your one-rep max']) assert.match(text(), new RegExp(heading));
  assert.match(text(), /Enter a working weight to build the sets\./);
  assert.ok(!text().includes('Step 1 percent'), 'the ladder is changed only once asked');
  assert.deepEqual([...asked].sort(), [librarySpec.path, recordsSpec.path].sort());
  await dom.click('Change the ladder');
  assert.ok([...doc().querySelectorAll('button')].some((b) => b.textContent === 'Reset to default'));
});
