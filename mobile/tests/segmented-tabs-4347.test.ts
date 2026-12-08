import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tabPillLayout } from '../src/shared/ui/segmentedTabsLayout.ts';

// #4347 item 3. Four options or fewer share the width; more size to their label on one line.
test('four or fewer tabs share the row', () => {
  for (const count of [2, 3, 4]) assert.deepEqual(tabPillLayout(count), { shared: true, singleLine: false });
});

test('more than four tabs size to their label, on one line', () => {
  for (const count of [5, 9]) assert.deepEqual(tabPillLayout(count), { shared: false, singleLine: true });
});
