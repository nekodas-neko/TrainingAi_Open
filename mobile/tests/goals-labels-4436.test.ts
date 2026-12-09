// #4436 item 6: the Goals row for food is "Calories eaten", and unset goals leave a pointer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { goalRowLabel, goalsHint } from '../src/features/health/progressPresentation.ts';

test('the calories goal says it is food eaten', () => {
  assert.equal(goalRowLabel('Calories'), 'Calories eaten');
  assert.equal(goalRowLabel('Steps'), 'Steps');
  const panel = readFileSync(
    new URL('../src/features/health/components/ProgressPanel.tsx', import.meta.url),
    'utf8',
  );
  assert.match(panel, /icon: 'nutrition' as const/);
  assert.doesNotMatch(panel, /icon: 'flame'/);
});

test('fewer than five goals shows one line saying where to set them', () => {
  assert.equal(goalsHint(5), null);
  for (const shown of [0, 1, 4]) assert.match(goalsHint(shown) ?? '', /More, under My goals/);
});
