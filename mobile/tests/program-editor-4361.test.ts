import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { scheduleModeLine } from '../src/features/programs/schedule-copy.ts';
import { withoutSession, withSession } from '../src/features/programs/reorder-model.ts';
import type { ProgramDraft } from '../src/features/programs/editor-model.ts';

// #4361 item 8: the schedule picker says what each mode does, the time limit has a unit, and removing a session can be undone.

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('each schedule mode has its own plain line', () => {
  const lines = (['auto', 'rotation', 'weekly', 'ai'] as const).map((mode) => scheduleModeLine(mode, 4));
  assert.equal(new Set(lines).size, 4);
  assert.match(scheduleModeLine('rotation', 4), /4 sessions in a row/);
  // Review round 1: the stepper's minimum is 1, which used to read "Train 1 sessions in a row".
  assert.equal(scheduleModeLine('rotation', 1), 'Train one session, then take a rest day, and repeat.');
  assert.match(scheduleModeLine('rotation', 2), /Train 2 sessions in a row/);
  assert.ok(lines.every((line) => !/[—]/.test(line)));
});

const draft = (ids: string[]) =>
  ({ sessions: ids.map((id) => ({ id, name: id, exercises: [] })) }) as unknown as ProgramDraft;

test('a removed session goes back where it was', () => {
  const removed = withoutSession(draft(['a', 'b', 'c']), 'b')!;
  assert.deepEqual(removed.next.sessions.map((s) => s.id), ['a', 'c']);
  assert.deepEqual(withSession(removed.next, removed.session, removed.index).sessions.map((s) => s.id), ['a', 'b', 'c']);
  assert.equal(withSession(draft(['a', 'b']), removed.session, 1).sessions.length, 2);
  assert.equal(withoutSession(draft(['a']), 'zzz'), null);
});

test('the editor shows the line, the unit, and removes through undo', () => {
  assert.match(read('features/programs/ProgramEditor.tsx'), /scheduleModeLine\(/);
  assert.match(read('features/programs/SessionEditor.tsx'), /unit="min"/);
  const list = read('features/programs/ProgramSessionList.tsx');
  assert.match(list, /undo\.perform\(/);
  assert.doesNotMatch(list, /sessions: value\.sessions\.filter/);
});
