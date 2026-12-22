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

// #4383 item 1. A many-option row runs out to the screen edge so the last tab that fits is cut;
// the two-to-four-option form never scrolls and gets nothing.
test('a many-option tab row bleeds to the screen edge and keeps the gutter inside', async () => {
  const { tabRowBleed } = await import('../src/shared/ui/segmentedTabsLayout.ts');
  for (const count of [5, 9]) {
    assert.deepEqual(tabRowBleed(count, 16), {
      style: { marginHorizontal: -16 },
      contentContainerStyle: { paddingHorizontal: 16 },
    });
  }
});

test('two to four tabs get no bleed, so that form stays as it is', async () => {
  const { tabRowBleed } = await import('../src/shared/ui/segmentedTabsLayout.ts');
  for (const count of [2, 3, 4]) assert.equal(tabRowBleed(count, 16), null);
  assert.equal(tabRowBleed(9, 0), null);
});
