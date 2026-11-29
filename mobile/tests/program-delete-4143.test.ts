import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { deleteProgramMessage } from '../src/features/programs/delete-copy.ts';

// #4143 item 6: Delete is inside the opened program row, and its confirmation says what goes and stays.

const read = (path: string) => readFileSync(new URL(`../src/features/programs/${path}`, import.meta.url), 'utf8');

test('the program confirmation names what is removed and that logged workouts stay', () => {
  const text = deleteProgramMessage();
  for (const gone of ['sessions and exercises', 'schedule', 'phase set made for it']) {
    assert.ok(text.includes(gone), gone);
  }
  assert.match(text, /Workouts you have already logged stay in your history\./);
});

// #4145: the delete is a tombstone with an Undo, and the words say so without promising more than that.
test('the program confirmation says Undo is offered briefly and not available afterwards', () => {
  const text = deleteProgramMessage();
  assert.match(text, /Undo is offered for a few seconds/);
  assert.match(text, /cannot be brought back from the app/);
});

test('ProgramsScreen deletes a program through undo.perform and reverts with restoreProgram', () => {
  const screen = read('ProgramsScreen.tsx');
  assert.match(screen, /undo\.perform\(\{/);
  assert.match(screen, /apply: \(\) => resources\.changes\.deleteProgram\(id\)/);
  assert.match(screen, /revert: \(\) => resources\.changes\.restoreProgram\(snapshot\)/);
});

test('the collapsed row has Set active and Edit only; Delete is a labelled button inside the row', () => {
  const card = read('ProgramCard.tsx');
  const trailing = card.slice(card.indexOf('trailing='), card.indexOf('<Stack style={{ padding'));
  assert.doesNotMatch(trailing, /icon="delete"/);
  assert.match(card, /title=\{DELETE_PROGRAM_TITLE\}/);
});

test('ProgramsScreen uses the program message for a program only', () => {
  assert.match(
    read('ProgramsScreen.tsx'),
    /deleting\.kind === 'program'\s*\? deleteProgramMessage\(\s*programs\.data\?\.programs\.some\(\(program\) => program\.id === deleting\.id\) \?\? false,?\s*\)\s*: deleteItemMessage\(\)/,
  );
});

// #4145 review: the fallback delete (no copy of the program on the screen) has no Undo, so the words say that.
test('without a copy to put back, the confirmation says there is no Undo', () => {
  const text = deleteProgramMessage(false);
  assert.match(text, /no Undo for this one/);
  assert.doesNotMatch(text, /Undo is offered/);
  assert.match(text, /Workouts you have already logged stay in your history\./);
});
