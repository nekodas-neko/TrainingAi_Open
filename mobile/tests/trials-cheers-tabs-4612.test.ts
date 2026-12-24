import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { todayInTz } from '@trainingai/shared/date-utils';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { keyOf, panel, reads, sent } from './fixtures/trials-cards-stubs.ts';
import { again } from './fixtures/trials-cheers-stubs-4612.ts';
import { feedSpec, friendsSpec } from '../src/features/social/data/models.ts';
import { reactionsSpec } from '../src/features/trials/data/friend-reactions.ts';

// #4612: what Cheers keeps while you move between its tabs. Made-up names.
const stubs = here('./trials-cheers-stubs-4612.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SHARED = ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrialResource', '../data/useTrials'];
const ACCOUNT = ['../../account/AccountProvider', '../../workouts/data/WorkoutDataProvider'];
const dom = await loadDom([
  { from: src('screens/CheersTrialScreen.tsx'), to: stubs, specifiers: [...SHARED, '../components/TrialOff'] },
  ...['CheerTab', 'RecordsTab', 'YourCheersTab', 'ReadFailedCard'].map((name) => ({ from: src(`components/${name}.tsx`), to: stubs, specifiers: [...SHARED, './InlineRetry'] })),
  { from: src('data/useCheerQueue.ts'), to: stubs, specifiers: ACCOUNT },
  { from: src('data/useFriendReactions.ts'), to: stubs, specifiers: [...ACCOUNT, '../../../core/storage/StorageProvider', './useTrialResource', './useTrials'] },
]);
const { CheersTrialScreen } = await import('../src/features/trials/screens/CheersTrialScreen.tsx');

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SAM = U(2);
const at = `${todayInTz('UTC')}T00:00:00.000Z`;
const record = (n: number, exerciseName: string) => ({ type: 'pr', eventKind: 'pr', eventId: U(n), userId: SAM, displayName: 'Sam Test', occurredAt: at, payload: { exerciseName } });
const text = () => (globalThis as unknown as { document: Document }).document.body.textContent ?? '';
const mount = async (tab: string | null = null) => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(CheersTrialScreen, { onBack: () => {}, openProfile: () => {}, tab })));
  await dom.act(async () => dom.wait(10));
};

beforeEach(() => {
  reads.clear();
  again.clear();
  sent.writes = [];
  sent.hold = null;
  reads.set(keyOf(friendsSpec), { data: { friendships: [{ id: 'f', status: 'accepted', otherUser: { id: SAM, displayName: 'Sam Test', name: 'Sam Test', avatar: null } }] } });
  reads.set(keyOf(feedSpec), { data: { users: {}, events: [record(801, 'Squat'), record(802, 'Deadlift')] } });
  reads.set(keyOf(reactionsSpec), { data: { reactions: [], asOf: at } });
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('pull to refresh shows its progress while the open tab reads again', async () => {
  for (const [tab, spec] of [
    [null, friendsSpec],
    ['records', feedSpec],
    ['yours', reactionsSpec],
  ] as const) {
    again.clear();
    await mount(tab);
    assert.equal(panel.refreshing, false, String(tab));
    again.add(spec.path);
    await mount(tab);
    assert.equal(panel.refreshing, true, String(tab));
  }
});

test('“Cheer all” keeps going while you look at another tab, and says how far it got', async () => {
  let release = () => {};
  sent.hold = new Promise<void>((resolve) => (release = resolve));
  await mount();
  await dom.click('Cheer all 2');
  await dom.click('Send cheers');
  await dom.click('Records');
  await dom.act(async () => {
    release();
    await dom.wait(20);
  });
  // #5083: the count is right from the other tab, without going back to it first.
  assert.doesNotMatch(text(), /To cheer \(/);
  await dom.click('To cheer');
  assert.equal(sent.writes.length, 2);
  assert.match(text(), /Sent 2 cheers\./);
});

test('the Records exercise filter is still set after a look at another tab', async () => {
  const rows = () => [...(globalThis as unknown as { document: Document }).document.querySelectorAll('button[aria-label*="Sam Test"]')].length;
  await mount('records');
  await dom.click('Deadlift');
  assert.equal(rows(), 1);
  await dom.click('Yours');
  await dom.click('Records');
  assert.equal(rows(), 1);
});
