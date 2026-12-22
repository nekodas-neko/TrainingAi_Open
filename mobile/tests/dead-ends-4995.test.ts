import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// #4995 item 2: the friends button on "Who sees what" opened More on its Profile view. The app shell is
// too large to render here, so its wiring is read from the source; useMoreTab has its own test (#4845).
const app = readFileSync(new URL('../src/app/App.tsx', import.meta.url), 'utf8');

test('a Trial screen’s friends button asks More for its Friends view', () => {
  assert.match(app, /openFriends=\{navigation\.openFriends\}/);
  assert.match(app, /openFriends: \(\) => \{\s*moreTab\.ask\('friends'\);\s*selectTab\('More'\);\s*\},/);
  assert.match(app, /friends: navigation\.openFriends,/, 'the counts on a Trial go the same way');
});
