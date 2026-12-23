import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { daysBetweenDateStrs, todayInTz } from '@trainingai/shared/date-utils';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { damagedKey, isDamagedValue } from '../src/features/trials/data/damaged.ts';
import {
  NOTE_MAX_CHARS,
  TRAINER_NOTES_KEY,
  parseNotes,
  pruneNotes,
  readNotes,
  reviewLine,
  withPersonNote,
} from '../src/features/trials/data/trainer-notes.ts';
import { sqliteFixture } from './storage-fixture.ts';

// Stored entries are keyed by the relationship's id; the fixtures give each person a relationship id equal to the id used here.
const A = '00000000-0000-4000-8000-000000000002';
const B = '00000000-0000-4000-8000-000000000003';
const C = '00000000-0000-4000-8000-000000000004';

// Local midday of the fixture day, Sydney: the clock is held for every test (#4855).
const NOW = Date.UTC(2026, 11, 17, 2, 0, 0);
beforeEach(() => mock.timers.enable({ apis: ['Date'], now: NOW }));
afterEach(() => mock.timers.reset());

test('parseNotes drops one damaged person alone, keeps the others, and holds no blank entry', () => {
  const raw = JSON.stringify({
    [A]: { note: 'Left off at week 3', reviewOn: '2027-02-03' },
    [B]: { note: 7, reviewOn: 'soon' },
    [C]: { note: '   ', reviewOn: null },
    'not-an-id': { note: 'x', reviewOn: null },
  });
  const state = parseNotes(raw);
  assert.deepEqual(Object.keys(state), [A], 'a person whose entry cannot be read is dropped alone');
  assert.deepEqual(state[A], { note: 'Left off at week 3', reviewOn: '2027-02-03' });
  assert.equal(state[C], undefined);
  assert.equal(parseNotes('{{').constructor, Object);
});

test('withPersonNote changes one person, caps the note, and removes an entry left with neither', () => {
  let state = withPersonNote({}, A, { note: 'x'.repeat(NOTE_MAX_CHARS + 50), reviewOn: '2027-02-03' });
  assert.equal(state[A]!.note.length, NOTE_MAX_CHARS);
  state = withPersonNote(state, B, { note: 'Shoulder program next' });
  state = withPersonNote(state, A, { note: '', reviewOn: null });
  assert.deepEqual(Object.keys(state), [B]);
});

test('(a) a person who is no longer accepted loses their note; nobody gone keeps the same object', () => {
  const state = { [A]: { note: 'a', reviewOn: null }, [B]: { note: 'b', reviewOn: '2027-01-05' } };
  assert.equal(pruneNotes(state, new Set([A, B])), state);
  assert.deepEqual(pruneNotes(state, new Set([A])), { [A]: { note: 'a', reviewOn: null } });
  assert.deepEqual(pruneNotes(state, new Set()), {});
});

test('(b) a damaged stored value throws, is copied, and is never written over', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scoped = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  await scoped.set(TRAINER_NOTES_KEY, '{"00000000-0000-4000-8000-000000000002": {"note": "half');
  await assert.rejects(readNotes(scoped), (error) => isDamagedValue(error));
  assert.equal(await scoped.get(TRAINER_NOTES_KEY), '{"00000000-0000-4000-8000-000000000002": {"note": "half', 'the key is as it was');
  assert.ok((await scoped.get(damagedKey(TRAINER_NOTES_KEY)))?.includes('half'), 'a copy was kept');
});

test('(c) the review date counts days by local date across a clock change', () => {
  // Sydney moved its clocks on 2026-10-04 (23 hours long); New York on 2026-11-01 (25 hours long).
  assert.equal(daysBetweenDateStrs('2026-10-03', '2026-10-05'), 2);
  assert.equal(daysBetweenDateStrs('2026-10-31', '2026-11-02'), 2);
  assert.equal(reviewLine('2026-12-29', '2026-12-17'), 'Review on 29 Dec, in 12 days');
  assert.equal(reviewLine('2026-10-05', '2026-10-03'), 'Review on 5 Oct, in 2 days');
  assert.equal(reviewLine('2026-12-17', '2026-12-17'), 'Review on 17 Dec, today');
  assert.equal(reviewLine('2026-12-16', '2026-12-17'), 'Review was on 16 Dec, yesterday');
  assert.equal(reviewLine('2026-12-10', '2026-12-17'), 'Review was on 10 Dec, 7 days ago');
  assert.doesNotMatch(reviewLine('2026-12-10', '2026-12-17'), /overdue/i);
  // "today" for the held clock is a local date, not a UTC slice.
  assert.equal(todayInTz('Australia/Sydney'), '2026-12-17');
});
