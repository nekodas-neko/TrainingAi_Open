import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-friends-catch-up-stubs.ts';
import { account } from './fixtures/trials-new-challenge-stubs.ts';
import { friendsSpec } from '../src/features/social/data/models.ts';

// #4612: one send, one challenge, however the New challenge sheet is closed and opened while it is in flight.
const stubs = here('./trials-new-challenge-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SHARED = ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../data/useTrialResource'];
const dom = await loadDom([
  {
    from: src('screens/ChallengesTrialScreen.tsx'),
    to: stubs,
    specifiers: [...SHARED, '../../workouts/WorkoutProvider', '../data/useTrials', '../components/TrialOff', '../components/TrialLinks', '../components/TargetFigures', '../components/CrewTotalsSection'],
  },
  { from: src('components/NewChallenge.tsx'), to: stubs, specifiers: [...SHARED, './InlineRetry'] },
  { from: src('components/StartChallengeSheet.tsx'), to: stubs, specifiers: SHARED },
  { from: src('components/ChallengeCards.tsx'), to: stubs, specifiers: [...SHARED, './InlineRetry'] },
  { from: src('data/useFriendChallenges.ts'), to: stubs, specifiers: ['../../workouts/data/WorkoutDataProvider'] },
]);
const { ChallengesTrialScreen } = await import('../src/features/trials/screens/ChallengesTrialScreen.tsx');

const SAM = '00000000-0000-4000-8000-000000000002';
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const dialog = () => doc().querySelector('[role=dialog]');
const start = () => [...doc().querySelectorAll('button')].find((button) => button.textContent === 'Start challenge')!;
const release = async (ok: boolean) => {
  await dom.act(async () => {
    account.release!(ok);
    await dom.wait(10);
  });
};
const send = async () => {
  await dom.click('New challenge');
  await dom.click('Sam Test');
  await dom.click('Start challenge');
};

beforeEach(async () => {
  await dom.act(async () => dom.root.render(null));
  reset();
  account.sends = [];
  account.release = null;
  control.reads['/api/friends/challenges'] = { data: { challenges: [], asOf: '2026-12-10T00:00:00Z' } };
  control.reads[friendsSpec.path] = {
    data: { friendships: [{ id: 'f', status: 'accepted', otherUser: { id: SAM, displayName: 'Sam Test', name: 'Sam Test', avatar: null } }] },
  };
  await dom.act(async () => dom.root.render(dom.h(ChallengesTrialScreen, { onBack: () => {} })));
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('closing and opening the sheet while a send is in flight cannot send a second challenge', async () => {
  await send();
  await dom.click('Close sheet');
  await send();
  assert.equal(start().disabled, true);
  assert.equal(account.sends.length, 1);
});

test('a send that fails after the sheet was closed still says so', async () => {
  await send();
  await dom.click('Close sheet');
  await release(false);
  assert.equal(dialog(), null);
  assert.ok(doc().querySelector('[role=alert]'), text());
});

test('a send that lands after the sheet was opened again does not close the newer one', async () => {
  await send();
  await dom.click('Close sheet');
  await dom.click('New challenge');
  await release(true);
  assert.ok(dialog());
  assert.match(text(), /Challenge started\./);
});

test('a send that lands while its sheet is open closes it', async () => {
  await send();
  await release(true);
  assert.equal(dialog(), null);
  assert.match(text(), /Challenge started\./);
});

test('it can be closed while the friends list is loading, and when it could not be read', async () => {
  for (const read of [{ data: null, loading: true }, { data: null, error: 'offline' }]) {
    control.reads[friendsSpec.path] = read;
    await dom.click('New challenge');
    await dom.click('Close');
    assert.doesNotMatch(text(), /Close|Couldn’t load your friends/);
  }
});
