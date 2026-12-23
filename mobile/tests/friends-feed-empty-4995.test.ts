import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/friends-feed-stubs-4995.ts';

// #4995 item 4: the friends feed told someone with friends to add friends. Made-up names only.
const stubs = here('./friends-feed-stubs-4995.ts');
const dom = await loadDom([
  {
    from: here('../../src/features/social/components/FriendsPanel.tsx'),
    to: stubs,
    specifiers: [
      '../../../shared/ui',
      '../../../shared/ui/Pressable',
      '../../../shared/ui/TouchSurface',
      '../../../shared/theme/ThemeProvider',
      '../../workouts/data/WorkoutDataProvider',
      './ManageFriendsSheet',
      '../../trials/data/useFriendReactions',
    ],
  },
]);
const { FriendsPanel } = await import('../src/features/social/components/FriendsPanel.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const opened: string[] = [];
const render = () =>
  dom.act(async () =>
    dom.root.render(dom.h(FriendsPanel, { openProfile: () => {}, openAccount: () => {}, openWhoSeesWhat: () => void opened.push('who-sees-what') })),
  );
const friendship = (status: string) => ({
  id: 'fs-1',
  requesterId: 'me',
  addresseeId: 'user-1',
  status,
  createdAt: 'x',
  updatedAt: 'x',
  otherUser: { id: 'user-1', displayName: 'Sam Test', name: null, avatar: null, friendCode: null, equippedTitle: null },
});
const setUp = (friendships: unknown[]) => {
  control.reads['/api/friends'] = { friendships };
  control.reads['/api/friends/feed'] = { events: [], users: {} };
};

beforeEach(async () => {
  await dom.act(async () => dom.root.render(null));
  reset();
});
after(async () => dom.act(async () => dom.root.render(null)));

test('with a friend and nothing in the feed, it does not ask for friends', async () => {
  setUp([friendship('accepted')]);
  await render();
  assert.match(text(), /Nothing from your friends yet\./);
  assert.equal(text().includes('Add friends'), false);
});

test('with no accepted friend, it still asks for friends', async () => {
  setUp([friendship('pending')]);
  await render();
  assert.match(text(), /Add friends to see their progress here\./);
});

test('when the friends list could not be read, it says neither', async () => {
  setUp([]);
  delete control.reads['/api/friends'];
  await render();
  assert.match(text(), /Nothing to show yet\./);
  assert.equal(/Add friends|your friends/.test(text()), false);
});

// #4612: Who sees what is a row at the bottom of Friends, whatever the friends list says.
test('the Who sees what row is at the bottom with friends, with none, and when the list could not be read', async () => {
  for (const friendships of [[friendship('accepted')], [], null]) {
    await dom.act(async () => dom.root.render(null));
    reset();
    if (friendships) setUp(friendships);
    opened.length = 0;
    await render();
    const buttons = [...doc().querySelectorAll('button')];
    assert.equal(buttons.at(-1)?.textContent, 'Who sees what');
    await dom.act(async () => void buttons.at(-1)!.click());
    assert.deepEqual(opened, ['who-sees-what']);
  }
});
