import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, reads } from './fixtures/trials-cards-stubs.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { feedSpec, friendsSpec } from '../src/features/social/data/models.ts';
import { reactionsSpec } from '../src/features/trials/data/friend-reactions.ts';
import { carriedRecord, parseTrialState } from '../src/features/trials/data/trial-state.ts';
import { joinedScreen, joinedTab, trialById, TRIAL_JOINS } from '../src/features/trials/registry.ts';

// #4612 group 6: the cheer queue, the PR wall and reactions are one screen, Cheers.
const join = TRIAL_JOINS.find((entry) => entry.into === 'cheers')!;
const stubs = here('./trials-cards-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SHARED = ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrialResource', '../data/useTrials'];
const dom = await loadDom([
  { from: src('screens/CheersTrialScreen.tsx'), to: stubs, specifiers: [...SHARED, '../components/TrialOff'] },
  { from: src('components/CheerTab.tsx'), to: stubs, specifiers: [...SHARED, './InlineRetry'] },
  { from: src('data/useCheerQueue.ts'), to: stubs, specifiers: ['../../account/AccountProvider', '../../workouts/data/WorkoutDataProvider'] },
  { from: src('data/useFriendReactions.ts'), to: stubs, specifiers: ['../../../core/storage/StorageProvider', '../../account/AccountProvider', '../../workouts/data/WorkoutDataProvider', './useTrialResource', './useTrials'] },
  { from: src('components/RecordsTab.tsx'), to: stubs, specifiers: [...SHARED, './InlineRetry'] },
  { from: src('components/YourCheersTab.tsx'), to: stubs, specifiers: [...SHARED, './InlineRetry'] },
  { from: src('components/ReadFailedCard.tsx'), to: stubs, specifiers: SHARED },
]);
const { CheersTrialScreen } = await import('../src/features/trials/screens/CheersTrialScreen.tsx');

const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().body.textContent ?? '';
const mount = async (tab: string | null) => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(CheersTrialScreen, { onBack: () => {}, openProfile: () => {}, tab })));
  await dom.act(async () => dom.wait(10));
};
beforeEach(() => {
  reads.clear();
  asked.clear();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('each old screen name opens Cheers on the tab that holds what it showed', () => {
  const tabs = { 'more-trial-cheer-queue': null, 'more-trial-pr-wall': 'records', 'more-trial-reactions': 'yours' };
  for (const old of join.from) {
    assert.equal(trialById(old.id), null, old.id);
    assert.equal(joinedScreen(old.screen), 'more-trial-cheer-queue');
    const opened = push(initialNavigation, { screen: old.screen } as never).stack.at(-1) as { screen: string; tab?: string };
    assert.equal(opened.screen, 'more-trial-cheer-queue');
    assert.equal(opened.tab ?? null, tabs[old.screen as keyof typeof tabs]);
    assert.equal(joinedTab(old.screen), tabs[old.screen as keyof typeof tabs]);
  }
});

test('only the open tab reads', async () => {
  await mount('records');
  assert.deepEqual([...asked], [feedSpec.path]);
  asked.clear();
  await mount('yours');
  assert.deepEqual([...asked], [reactionsSpec.path]);
  asked.clear();
  await mount(null);
  assert.deepEqual([...asked].sort(), [feedSpec.path, reactionsSpec.path, friendsSpec.path].sort());
});

test('an unfinished read never reads as nothing to cheer, no records or no reactions', async () => {
  for (const tab of [null, 'records', 'yours']) {
    await mount(tab);
    assert.doesNotMatch(text(), /Nothing to cheer|No records|No reactions yet/, String(tab));
  }
});

// Joining never switches on what was off: the Friends badge and the thumbs-up belonged to Friends’ reactions.
test('a joined Cheers holds back what Friends showed until it is opened, when only the other two were on', () => {
  const on = { on: true, lastOpened: null, verdict: null, note: '' };
  const off = { ...on, on: false };
  assert.equal(carriedRecord({ 'cheer-queue': on, 'friends-reactions': off }, join)?.surfacesOff, true);
  assert.equal(carriedRecord({ 'friends-pr-wall': on }, join)?.surfacesOff, true);
  assert.equal(carriedRecord({ 'friends-reactions': on }, join)?.surfacesOff, undefined);
  const stored = parseTrialState(JSON.stringify({ cheers: { ...on, surfacesOff: true } }));
  assert.equal(stored.cheers.surfacesOff, true, 'it survives a restart until the screen is opened');
});
