import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// #4768 review: the hub list puts one gap between cards. A container `gap` on the FlatList as well as a
// separator doubled it, and the container gap also opened around the list's off-screen spacer views.
const source = readFileSync(new URL('../src/features/trials/screens/TrialsScreen.tsx', import.meta.url), 'utf8');

test('the Trials hub spaces cards with the separator only, not a container gap as well', () => {
  const list = source.slice(source.indexOf('<FlatList'), source.indexOf('/>', source.indexOf('ListEmptyComponent')));
  assert.match(list, /ItemSeparatorComponent=\{Separator\}/);
  const container = list.slice(list.indexOf('contentContainerStyle'), list.indexOf('}}', list.indexOf('contentContainerStyle')));
  assert.doesNotMatch(container, /\bgap:/);
});

test('the separator component is made once, not a new component on every render', () => {
  assert.doesNotMatch(source, /ItemSeparatorComponent=\{\(\)\s*=>/);
});
