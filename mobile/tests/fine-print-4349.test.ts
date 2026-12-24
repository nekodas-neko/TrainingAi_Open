// #4349 (6A): only labels that carry data grow to 11 sp. Fine print and sentences keep the size they had.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { floorDataText, typography } from '../src/shared/theme/tokens.ts';

test('fine print keeps the old micro size at every text scale', () => {
  for (const scale of [0.9, 1, 1.3]) assert.deepEqual(floorDataText(typography, scale).finePrint, { fontSize: 10, lineHeight: 14, fontWeight: '600' });
  assert.ok(floorDataText(typography, 0.9).micro.fontSize! * 0.9 >= 11);
});

test('sentences are drawn as fine print, data labels stay at the data size', () => {
  const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
  assert.match(read('features/activities/screens/WalkScreen.tsx'), /variant="finePrint"[^>]*>\s*Targets guide the intervals/);
  assert.match(read('features/health/components/ProgressPanel.tsx'), /variant="finePrint"[^>]*>\s*\{strengthBarCaption\(mode\)\}/);
  assert.match(read('shared/ui/KeyValueGrid.tsx'), /variant="micro"/);
});
