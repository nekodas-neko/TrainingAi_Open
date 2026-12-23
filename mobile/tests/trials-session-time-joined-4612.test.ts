import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, keyOf, reads, workout as context } from './fixtures/trials-cards-stubs.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { minutesOverBudget, sessionLength } from '../src/features/trials/data/session-length.ts';
import { sessionTimeSpec } from '../src/features/trials/data/session-time.ts';
import { liftingReadSpec } from '../src/features/trials/data/shared-reads.ts';
import { joinedScreen, trialById } from '../src/features/trials/registry.ts';

// #4612 group 1: the two session-length Trials are one screen, Session time.
const stubs = here('./trials-cards-stubs.ts');
const dom = await loadDom([
  {
    from: here('../../src/features/trials/screens/SessionTimingTrialScreen.tsx'),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff'],
  },
]);
const { SessionTimingTrialScreen } = await import('../src/features/trials/screens/SessionTimingTrialScreen.tsx');

const today = todayInTz('UTC');
const workout = (back: number, minutes: number) => ({
  startedAt: `${shiftDateStr(today, -back)}T08:00:00.000Z`,
  endedAt: new Date(Date.parse(`${shiftDateStr(today, -back)}T08:00:00.000Z`) + minutes * 60_000).toISOString(),
  sessionId: 'a',
  pausedSec: 0,
});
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
  assert.equal(trialById('session-time'), null);
  assert.equal(trialById('session-length'), null);
  for (const screen of ['more-trial-session-time', 'more-trial-session-length']) {
    assert.equal(joinedScreen(screen), 'more-trial-session-timing');
    assert.equal(push(initialNavigation, { screen } as never).stack.at(-1)!.screen, 'more-trial-session-timing');
  }
});

test('over budget is the usual length less the budget, never below zero, and nothing without both', () => {
  const sessions = [workout(1, 70), workout(3, 62), workout(5, 54)];
  assert.equal(minutesOverBudget(sessionLength(sessions, 'a', 50)), 12);
  assert.equal(minutesOverBudget(sessionLength(sessions, 'a', 70)), 0);
  assert.equal(minutesOverBudget(sessionLength(sessions, 'a', null)), null);
  assert.equal(minutesOverBudget(sessionLength(sessions.slice(0, 2), 'a', 50)), null);
});

test('the tiles show the chosen session, and a failed read of the split does not blank them', async () => {
  context.catalog = { program: { sessions: [{ id: 'a', name: 'Legs', budgetMinutes: 50 }] }, recommendation: { sessionId: 'a' } };
  reads.set(keyOf(liftingReadSpec), { data: { sessions: [workout(1, 70), workout(3, 62), workout(5, 54)] } });
  reads.set(keyOf(sessionTimeSpec), { error: 'offline' });
  await dom.act(async () => dom.root.render(dom.h(SessionTimingTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
  const tiles = [...doc().querySelectorAll('[data-kind=tile]')].map((tile) => [...tile.querySelectorAll('p')].map((p) => p.textContent));
  assert.deepEqual(tiles, [['Usual', '1h 02m'], ['Budget', '50 min'], ['Over', '12 min']]);
  assert.match(text(), /took 54 min to 1h 10m \(median 1h 02m\)/);
  assert.match(text(), /Couldn’t load where the time went/);
  assert.match(text(), /Length is the time from start to finish/);
  assert.deepEqual([...asked].sort(), [liftingReadSpec.path, sessionTimeSpec.path].sort());
});
