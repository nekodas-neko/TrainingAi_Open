import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// #4768 review, #4925: the hub's rows draw one frame between them, so nothing may space the list's items. A
// container `gap` would also open around the list's off-screen spacer views.
const source = readFileSync(new URL('../src/features/trials/screens/TrialsScreen.tsx', import.meta.url), 'utf8');

test('the Trials hub puts no gap or separator between its rows', () => {
  const list = source.slice(source.indexOf('<FlatList'), source.indexOf('/>', source.indexOf('ListEmptyComponent={')));
  assert.doesNotMatch(source, /ItemSeparatorComponent/);
  const container = list.slice(list.indexOf('contentContainerStyle'), list.indexOf('}}', list.indexOf('contentContainerStyle')));
  assert.doesNotMatch(container, /\bgap:/);
});
