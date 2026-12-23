import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/friends-row-stubs-4995.ts';

// #4995 item 1: on the phone the row took the whole width and pushed Remove and Challenge off the card.
// Made-up names only.
const stubs = here('./friends-row-stubs-4995.ts');
const dom = await loadDom([
  {
    from: here('../../src/features/social/components/ManageFriendsSheet.tsx'),
    to: stubs,
    specifiers: [
      '../../../shared/ui',
      '../../../shared/theme/ThemeProvider',
      '../../workouts/data/useWorkoutDraft',
      '../../workouts/data/useWorkoutAction',
      '../data/SocialActions',
      './YourCode',
      '../../trials/data/useTrials',
      '../../trials/components/StartChallengeSheet',
    ],
  },
]);
const { ManageFriendsSheet } = await import('../src/features/social/components/ManageFriendsSheet.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const friend = {
  id: 'fs-1',
  requesterId: 'me',
  addresseeId: 'user-1',
  status: 'accepted',
  createdAt: 'x',
  updatedAt: 'x',
  otherUser: { id: 'user-1', displayName: 'Sam Test', name: null, avatar: null, friendCode: null, equippedTitle: null },
};
const second = { ...friend, id: 'fs-2', addresseeId: 'user-2', otherUser: { ...friend.otherUser, id: 'user-2', displayName: 'Alex Test' } };
const render = (rows = [friend]) =>
  dom.act(async () => dom.root.render(dom.h(ManageFriendsSheet, { visible: true, onClose: () => {}, rows, openProfile: () => {} })));

beforeEach(async () => {
  await dom.act(async () => dom.root.render(null));
  reset();
});
after(async () => dom.act(async () => dom.root.render(null)));

test('a friend’s row takes the space left over, so the two buttons stay on the card', async () => {
  await render();
  const wrapper = doc().querySelector('[data-row="Sam Test"]')!.parentElement!;
  assert.equal(wrapper.getAttribute('data-flex'), '1');
  assert.equal(wrapper.parentElement!.getAttribute('data-direction'), 'row');
});

const button = (name: string) => [...doc().querySelectorAll('button')].find((b) => b.textContent === name);
const press = (name: string) => dom.act(async () => button(name)!.click());
const asking = () => doc().querySelector('[data-confirm="Remove Sam Test?"]') !== null;

test('Remove asks first: nothing is removed until it is confirmed', async () => {
  await render();
  await press('Remove Sam Test');
  assert.equal(asking(), true);
  assert.deepEqual(control.changes, [], 'one tap removes nothing');
  await press('Keep it');
  assert.equal(asking(), false);
  assert.deepEqual(control.changes, []);
  await press('Remove Sam Test');
  await press('Remove');
  assert.deepEqual(control.changes, ['remove fs-1']);
  assert.equal(asking(), false, 'the confirm closes once it went through');
});

test('a removal that fails leaves the confirm open and says why', async () => {
  control.fail = true;
  await render();
  await press('Remove Sam Test');
  await press('Remove');
  assert.equal(asking(), true);
  assert.equal(doc().querySelector('[role="alert"]')?.textContent, 'Manage Friends: No answer');
});

test('a failed removal is not shown when the next friend is asked about', async () => {
  control.fail = true;
  await render([friend, second]);
  await press('Remove Sam Test');
  await press('Remove');
  assert.equal(doc().querySelectorAll('[role="alert"]').length, 1);
  await press('Keep it');
  await press('Remove Alex Test');
  assert.equal(doc().querySelector('[data-confirm="Remove Alex Test?"]') !== null, true);
  assert.equal(doc().querySelectorAll('[role="alert"]').length, 0);
});
