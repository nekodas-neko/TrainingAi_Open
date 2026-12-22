import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { todayInTz } from '@trainingai/shared/date-utils';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, keyOf, reads } from './fixtures/trials-cards-stubs.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { phaseSetsSpec, programSpec, programWeekSpec } from '../src/features/workouts/data/models.ts';
import { deloadLookbackSpec } from '../src/features/trials/data/deload-lookback.ts';
import { liftingReadSpec } from '../src/features/trials/data/shared-reads.ts';
import { yearRowsSpec } from '../src/features/trials/data/year-rows.ts';
import { joinedScreen, trialById } from '../src/features/trials/registry.ts';

// #4612 group 1: the deload preview and look-back Trials are one screen, Deload.
const stubs = here('./trials-cards-stubs.ts');
const dom = await loadDom([
  {
    from: here('../../src/features/trials/screens/DeloadTrialScreen.tsx'),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../../workouts/logging/WorkoutJournalProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff'],
  },
]);
const { DeloadTrialScreen } = await import('../src/features/trials/screens/DeloadTrialScreen.tsx');

const today = todayInTz('UTC');
const text = () => (globalThis as unknown as { document: Document }).document.body.textContent ?? '';
beforeEach(() => {
  reads.clear();
  asked.clear();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the two old screen names open the joined screen', () => {
  assert.equal(trialById('deload-preview'), null);
  assert.equal(trialById('deload-lookback'), null);
  for (const screen of ['more-trial-deload-preview', 'more-trial-deload-lookback']) {
    assert.equal(joinedScreen(screen), 'more-trial-deload');
    assert.equal(push(initialNavigation, { screen } as never).stack.at(-1)!.screen, 'more-trial-deload');
  }
});

test('a failed program read leaves the past deloads on the screen', async () => {
  reads.set(keyOf(programSpec), { error: 'offline' });
  reads.set(keyOf(deloadLookbackSpec), { data: { sessions: [], lifts: [] } });
  reads.set(keyOf(yearRowsSpec(today)), { data: { measuredOverview: [] } });
  await dom.act(async () => dom.root.render(dom.h(DeloadTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
  assert.match(text(), /Couldn’t load your program/);
  assert.match(text(), /Past deloads/);
  assert.match(text(), /Not enough deloads yet/);
  assert.deepEqual(
    [...asked].sort(),
    [programSpec, phaseSetsSpec, liftingReadSpec, programWeekSpec, deloadLookbackSpec, yearRowsSpec(today)].map((spec) => spec.path).sort(),
  );
});
