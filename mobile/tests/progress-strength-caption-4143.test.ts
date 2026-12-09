import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { strengthBarCaption } from '../src/features/health/progressPresentation.ts';

// #4143 item 9: one caption explains the strength bars' marks.

// #4436 item 5: one caption per view, neither saying "today".
test('the caption says what the bar is in each view and where the marks are', () => {
  assert.equal(
    strengthBarCaption('working'),
    'Bar: your last working set as a share of your best 1RM. Marks at 60% and 80%.',
  );
  assert.equal(
    strengthBarCaption('latest'),
    'Bar: your latest 1RM as a share of your best. Marks at 60% and 80%.',
  );
  for (const mode of ['working', 'latest'] as const) {
    assert.doesNotMatch(strengthBarCaption(mode), /today/i);
  }
});

test('the strength card prints it once, above the groups', () => {
  const src = readFileSync(
    new URL('../src/features/health/components/ProgressPanel.tsx', import.meta.url),
    'utf8',
  );
  assert.equal((src.match(/\{strengthBarCaption\(mode\)\}/g) ?? []).length, 1);
});
