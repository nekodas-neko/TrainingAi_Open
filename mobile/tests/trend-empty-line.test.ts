import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trendEmptyLine } from '../src/features/health/progressPresentation.ts';

test('a Trends view without enough data shows the server sentence (#4393)', () => {
  assert.equal(trendEmptyLine('Only 4 paired days so far.'), 'Only 4 paired days so far.');
  assert.equal(trendEmptyLine('  Not enough rated sessions yet. '), 'Not enough rated sessions yet.');
});

test('an empty insight keeps the generic line (#4393)', () => {
  for (const empty of ['', '   ', null, undefined]) {
    assert.equal(trendEmptyLine(empty), 'Keep logging to unlock this trend');
  }
});
