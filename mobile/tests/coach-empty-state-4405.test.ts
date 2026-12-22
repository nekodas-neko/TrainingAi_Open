import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EMPTY_STATE_LINE } from '../src/features/coach/data/emptyState.ts';
import { scopes } from '../src/features/coach/data/models.ts';

// #4405 item 5.
test('every scope has its own line', () => {
  for (const scope of scopes) assert.ok(EMPTY_STATE_LINE[scope]);
});
test('the nutrition line does not promise the program, the general line still does', () => {
  assert.doesNotMatch(EMPTY_STATE_LINE.nutrition, /program|workout|session/i);
  assert.match(EMPTY_STATE_LINE.nutrition, /nutrition targets/);
  assert.match(EMPTY_STATE_LINE.general, /program/);
  assert.match(EMPTY_STATE_LINE.nutrition, /confirming/);
});
