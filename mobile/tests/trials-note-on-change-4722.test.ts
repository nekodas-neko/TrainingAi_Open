import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import {
  adoptSavedNote,
  readTrialState,
  updateTrial,
  updateTrialOrRestore,
} from '../src/features/trials/data/trial-state.ts';
import { TRIALS_LOCAL_ONLY } from '../src/features/trials/registry.ts';
import { sqliteFixture } from './storage-fixture.ts';

test('a note is written on each change, with no timer in front of it', () => {
  const source = readFileSync(new URL('../src/features/trials/components/TrialNote.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /setTimeout|setInterval/);
  assert.match(source, /onChangeText=\{[\s\S]*onSave\(text\)/);
});

test('a note read back never rewinds text the person has typed', () => {
  assert.equal(adoptSavedNote(false, '', 'earlier note'), true);
  assert.equal(adoptSavedNote(true, 'ab', 'a'), false);
  assert.equal(adoptSavedNote(false, 'same', 'same'), false);
});

test('a write that fails hands back what is on the phone, not the change', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const scoped = storage.account('https://example.com', 'one');
  await updateTrial(scoped, 'movement-balance', { note: 'kept' });
  const failing = { ...scoped, set: async () => { throw new Error('disk'); } } as typeof scoped;
  const result = await updateTrialOrRestore(failing, 'movement-balance', { note: 'never written' });
  assert.equal(result.ok, false);
  assert.equal(result.state['movement-balance'].note, 'kept');
  assert.equal((await readTrialState(scoped))['movement-balance'].note, 'kept');
  const good = await updateTrialOrRestore(scoped, 'movement-balance', { note: 'next' });
  assert.equal(good.ok, true);
  assert.equal(good.state['movement-balance'].note, 'next');
});

test('the hub says notes live on this phone', () => {
  assert.equal(TRIALS_LOCAL_ONLY, 'Notes and choices here are kept on this phone only.');
  const screen = readFileSync(new URL('../src/features/trials/screens/TrialsScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /TRIALS_LOCAL_ONLY/);
});
