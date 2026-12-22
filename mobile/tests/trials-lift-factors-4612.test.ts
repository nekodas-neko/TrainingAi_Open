import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, keyOf, reads } from './fixtures/trials-cards-stubs.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { liftingSessionsSpec, readinessLifts } from '../src/features/trials/data/readiness-lifts.ts';
import { joinedScreen, trialById } from '../src/features/trials/registry.ts';

// #4612 group 1: the readiness and training-time Trials are one screen with three tabs and one read.
const stubs = here('./trials-cards-stubs.ts');
const SHARED = ['../../../shared/ui', '../../../shared/theme/ThemeProvider'];
const dom = await loadDom([
  { from: here('../../src/features/trials/screens/LiftFactorsTrialScreen.tsx'), to: stubs, specifiers: [...SHARED, '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff'] },
  { from: here('../../src/features/trials/components/GroupCard.tsx'), to: stubs, specifiers: SHARED },
]);
const { LiftFactorsTrialScreen } = await import('../src/features/trials/screens/LiftFactorsTrialScreen.tsx');

const today = todayInTz('UTC');
const text = () => (globalThis as unknown as { document: Document }).document.body.textContent ?? '';
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the two old screen names open the joined screen', () => {
  assert.equal(trialById('readiness-lifts'), null);
  assert.equal(trialById('best-time'), null);
  for (const screen of ['more-trial-readiness-lifts', 'more-trial-best-time']) {
    assert.equal(joinedScreen(screen), 'more-trial-lift-factors');
    assert.equal(push(initialNavigation, { screen } as never).stack.at(-1)!.screen, 'more-trial-lift-factors');
  }
});

test('each tab shows its groups from the one read', async () => {
  const sessions = Array.from({ length: 6 }, (_, i) => {
    const date = shiftDateStr(today, -(i + 1) * 7);
    return { startedAt: `${date}T08:00:00.000Z`, date, readiness: 80, strengthPct: 103, avgSetHr: 120 };
  });
  reads.set(keyOf(liftingSessionsSpec), { data: { sessions } });
  await dom.act(async () => dom.root.render(dom.h(LiftFactorsTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
  assert.ok(text().includes(readinessLifts(sessions, today).sentence));
  assert.match(text(), /High readiness/);
  assert.match(text(), /a difference can mislead/);
  await dom.click('Start time');
  assert.match(text(), /Morning, before/);
  assert.match(text(), /6 sessions/);
  await dom.click('Weekday');
  assert.match(text(), /Monday/);
  assert.doesNotMatch(text(), /Morning, before/);
  assert.deepEqual([...asked], [liftingSessionsSpec.path]);
});
