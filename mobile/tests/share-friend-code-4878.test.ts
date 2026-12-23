import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { friendCodeShareText } from '../src/features/social/friend-code-share.ts';
import { friendsTab } from '../src/features/social/data/waiting.ts';

// #4878 item 3: the friend-code share says where to enter the code.

const CODE = 'ABCD-1234';
const text = friendCodeShareText(CODE);
const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('the message carries the code exactly once', () => {
  assert.equal(text.split(CODE).length - 1, 1);
  assert.match(text, /^Add me on TrainingAi with friend code ABCD-1234\./);
});

test('the path it names is the one the app has', () => {
  assert.match(text, /More, Friends, Manage, then paste the code under Add friend/);
  assert.match(source('src/features/settings/screens/MoreScreen.tsx'), /label: friendsEntry\.label/);
  assert.equal(friendsTab(0, 0).label, 'Friends');
  assert.match(source('src/features/social/components/FriendsPanel.tsx'), /title=\{`Manage\$\{pending/);
  const sheet = source('src/features/social/components/ManageFriendsSheet.tsx');
  assert.match(sheet, /title="Manage friends"/);
  assert.match(sheet, />\s*Add friend\s*</);
});

test('the share button stays disabled without a code, and shares nothing then', () => {
  const component = source('src/features/social/components/FriendCode.tsx');
  assert.match(component, /label="Share friend code"\s+disabled=\{!code\}/);
  assert.match(component, /if \(code\) await Share\.share/);
});

test('no link, email or name', () => {
  assert.doesNotMatch(text, /https?:|www\.|@|\.com/i);
});
