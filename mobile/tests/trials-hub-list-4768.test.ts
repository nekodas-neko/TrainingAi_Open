import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { scrollerOf } from '../src/features/trials/components/list-scroller.ts';

// #4768 item 7: the hub is a list, so the cards are not all mounted at once.
const screen = readFileSync(new URL('../src/features/trials/screens/TrialsScreen.tsx', import.meta.url), 'utf8');

test('the hub draws its cards through a FlatList with a bounded first render, not a map over all of them', () => {
  assert.match(screen, /<FlatList/);
  assert.match(screen, /initialNumToRender=\{\d+\}/);
  assert.match(screen, /windowSize=\{\d+\}/);
  assert.doesNotMatch(screen, /TRIALS\.map/);
  assert.match(screen, /keyboardShouldPersistTaps="handled"/);
});

test('the keyboard reveal and tap-to-top reach the list’s own scroll view, and nothing before it is mounted', () => {
  const view = { scrollTo: () => {} };
  const list: { current: { getScrollResponder: () => unknown } | null } = { current: null };
  const scroller = scrollerOf(list as never);
  assert.equal(scroller.current, null);
  list.current = { getScrollResponder: () => view };
  assert.equal(scroller.current, view);
});
