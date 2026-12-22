import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listedLocalThreads, UNSAVED_LINE } from '../src/features/coach/data/archive.ts';

const entry = (n: number, extra: Record<string, unknown> = {}, input = '') => ({
  id: `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  title: `Entry ${n}`,
  updatedAt: '2026-01-01T00:00:00.000Z',
  frame: {
    stopped: false,
    input,
    threadId: '30000000-0000-4000-8000-000000000001',
    messages: [],
  },
  ...extra,
});
const onServer = [{ id: '30000000-0000-4000-8000-000000000001' }];

test('an entry the server has all of is hidden; one with unsaved messages or unsent text is listed (#4405 review)', () => {
  assert.equal(listedLocalThreads([entry(1)], onServer).length, 0);
  assert.equal(listedLocalThreads([entry(2, { unsaved: true })], onServer).length, 1);
  assert.equal(listedLocalThreads([entry(3, {}, 'half typed')], onServer).length, 1);
  assert.equal(listedLocalThreads([entry(4)], []).length, 1, 'not on the server at all');
});
test('the line that says why an entry is listed is in plain words', () => {
  assert.match(UNSAVED_LINE, /unsaved messages/i);
});
