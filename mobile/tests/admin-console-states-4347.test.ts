import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { adminSubtitle } from '../src/features/admin/data/admin-users.ts';

// #4347 item 5. The console said "0 users · 0 invites" while its lists loaded, and spun forever
// when the profile read failed.
test('no subtitle until both lists exist', () => {
  assert.equal(adminSubtitle(undefined, undefined), undefined);
  assert.equal(adminSubtitle(4, undefined), undefined);
  assert.equal(adminSubtitle(undefined, 2), undefined);
});

test('the subtitle counts with the right plural, zero included once loaded', () => {
  assert.equal(adminSubtitle(4, 2), '4 users · 2 invites');
  assert.equal(adminSubtitle(1, 1), '1 user · 1 invite');
  assert.equal(adminSubtitle(0, 0), '0 users · 0 invites');
});

test('a failed profile read shows a Retry card, not a spinner', async () => {
  const source = await readFile(
    new URL('../src/features/admin/screens/AdminConsoleScreen.tsx', import.meta.url),
    'utf8',
  );
  assert.match(source, /profile\.error \? \(\s*<StateCard\s+error/);
  assert.match(source, /onAction=\{profile\.refresh\}/);
  assert.doesNotMatch(source, /\?\? 0\} users/);
});
