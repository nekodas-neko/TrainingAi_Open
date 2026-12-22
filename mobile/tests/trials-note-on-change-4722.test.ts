import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import {
  adoptSavedNote,
  createWriteTracker,
  failedIdFor,
  failedWriteAfter,
  readTrialState,
  updateTrial,
  updateTrialOrRestore,
  writeTrialChange,
} from '../src/features/trials/data/trial-state.ts';
import { TRIALS_LOCAL_ONLY } from '../src/features/trials/registry.ts';
import { sqliteFixture } from './storage-fixture.ts';

// #4952: the write waits for a 400 ms pause (tests/trial-note-debounce-4952.test.ts runs it) and is
// flushed on blur, unmount and background. The field itself holds no timer; the saver does.
test('a note is written when typing pauses, and on blur, through the saver', () => {
  const source = readFileSync(new URL('../src/features/trials/components/TrialNote.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /setTimeout|setInterval/);
  assert.match(source, /onChangeText=\{[\s\S]*saver\.type\(text\)/);
  assert.match(source, /onBlur=\{saver\.flush\}/);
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
  assert.equal(result.state?.['movement-balance'].note, 'kept');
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

// #4743: a failed write does a second (restore) read before it settles. If that read is slow, a newer
// save to the same trial settles first, and the older result must not speak after it.
test('a slow restore read after a newer save does not show the failure or put back older state (#4743)', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const scoped = storage.account('https://example.com', 'one');
  let failFirstSet = true;
  let releaseRestore: () => void = () => undefined;
  const restoreGate = new Promise<void>((resolve) => { releaseRestore = resolve; });
  let gets = 0;
  const flaky = {
    ...scoped,
    set: async (...args: Parameters<typeof scoped.set>) => {
      if (failFirstSet) { failFirstSet = false; throw new Error('disk'); }
      return scoped.set(...args);
    },
    // The first read after the failed write is the restore read; hold it until the newer save has settled.
    get: async (...args: Parameters<typeof scoped.get>) => {
      const value = await scoped.get(...args);
      if (++gets === 2) await restoreGate;
      return value;
    },
  } as typeof scoped;

  const tracker = createWriteTracker();
  const reports: { ok: boolean; note: string }[] = [];
  const report = (saved: { ok: boolean; state: Awaited<ReturnType<typeof readTrialState>> | null }) =>
    void reports.push({ ok: saved.ok, note: saved.state?.['movement-balance'].note ?? '' });
  const first = writeTrialChange(tracker, flaky, 'acct', 'movement-balance', { note: 'a' }, report);
  const second = writeTrialChange(tracker, flaky, 'acct', 'movement-balance', { note: 'ab' }, report);
  assert.equal(await second, true);
  releaseRestore();
  assert.equal(await first, false, 'the older failure never reports');
  assert.deepEqual(reports, [{ ok: true, note: 'ab' }]);
  assert.equal((await readTrialState(scoped))['movement-balance'].note, 'ab');
});

test('writes to different trials, or by different accounts, do not silence each other (#4743)', async () => {
  const tracker = createWriteTracker();
  const a = tracker.begin('one', 'movement-balance');
  tracker.begin('one', 'sleep-debt');
  tracker.begin('two', 'movement-balance');
  assert.equal(tracker.isNewest('one', 'movement-balance', a), true);
  const b = tracker.begin('one', 'movement-balance');
  assert.equal(tracker.isNewest('one', 'movement-balance', a), false);
  assert.equal(tracker.isNewest('one', 'movement-balance', b), true);
});

test('a failure line belongs to the account it happened under (#4743)', () => {
  const failed = failedWriteAfter(null, 'one', 'movement-balance', false);
  assert.equal(failedIdFor(failed, 'one'), 'movement-balance');
  assert.equal(failedIdFor(failed, 'two'), null, 'another account does not show it');
  assert.equal(failedIdFor(failedWriteAfter(failed, 'one', 'movement-balance', true), 'one'), null, 'a later save clears it');
  assert.equal(failedIdFor(failedWriteAfter(failed, 'one', 'sleep-debt', true), 'one'), 'movement-balance', "another trial's save leaves it");
  assert.equal(failedIdFor(failedWriteAfter(failed, 'two', 'movement-balance', true), 'one'), 'movement-balance', "another account's save does not clear it");
});
