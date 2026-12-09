// #4429: one verdict per change from the server's answer to a push of several. The rules that keep
// an unapplied change from being taken as applied.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBatchAnswer } from '../src/core/sync/push-answer.ts';

const ops = ['a', 'b', 'c'].map((id) => ({ id, domain: 'food_logs', date: '2026-12-08' }));
const kinds = (answer: { processed?: unknown; errors?: unknown }) =>
  ops.map((op) => readBatchAnswer(ops, answer).get(op.id)?.kind);
const refusal = (id: string, retryable = false) => ({
  id, domain: 'food_logs', date: '2026-12-08', error: 'no', retryable,
});

test('every change applied: all accepted', () => {
  assert.deepEqual(kinds({ processed: 3, errors: [] }), ['accepted', 'accepted', 'accepted']);
});

test('one refused by id: it alone is refused, the others are accepted', () => {
  assert.deepEqual(kinds({ processed: 2, errors: [refusal('b')] }), ['accepted', 'refused', 'accepted']);
});

test('one the server could not write: held, counted against nothing', () => {
  assert.deepEqual(kinds({ processed: 2, errors: [refusal('b', true)] }), ['accepted', 'hold', 'accepted']);
});

test('an answer that does not account for every change accepts none of the unnamed ones', () => {
  // Two applied and nothing named: one of the three is unaccounted for, and nothing says which.
  assert.deepEqual(kinds({ processed: 2, errors: [] }), ['hold', 'hold', 'hold']);
  // More applied than sent.
  assert.deepEqual(kinds({ processed: 4, errors: [] }), ['hold', 'hold', 'hold']);
  // A refusal is named, but the count still does not add up.
  assert.deepEqual(kinds({ processed: 1, errors: [refusal('b')] }), ['hold', 'refused', 'hold']);
});

test('an answer that is not an answer accepts nothing', () => {
  for (const answer of [{}, { processed: '3', errors: [] }, { processed: 3 }, { processed: 3, errors: null }]) {
    assert.deepEqual(kinds(answer as never), ['hold', 'hold', 'hold']);
  }
});

test('an error entry the reader cannot place means the answer is not accounted for', () => {
  assert.deepEqual(kinds({ processed: 3, errors: ['boom'] }), ['hold', 'hold', 'hold']);
});
