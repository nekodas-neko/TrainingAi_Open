import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createLocalStorage, type ScopedStorage } from '../src/core/storage/LocalStorage.ts';
import { LIFT_TARGETS_KEY, readTargets, saveTargets } from '../src/features/trials/data/lift-targets.ts';
import { readChecklist } from '../src/features/trials/data/checklist.ts';
import { readWeeklyTargets } from '../src/features/trials/data/weekly-targets.ts';
import { readLadder } from '../src/features/trials/data/warmup-ladder.ts';
import { readPlanner } from '../src/features/trials/data/pace-planner.ts';
import { readNotes } from '../src/features/trials/data/day-notes.ts';
import { readSeen } from '../src/features/trials/data/milestones.ts';
import { readThreshold } from '../src/features/trials/data/protein-meals.ts';
import { readNeed } from '../src/features/trials/data/sleep-debt.ts';
import { readSexAnswer } from '../src/features/trials/data/strength-trial.ts';
import { readExperiment } from '../src/features/trials/data/experiment.ts';
import { loadStored, mayWriteStored } from '../src/features/trials/data/stored-read.ts';
import { readTrialState, updateTrial, updateTrialOrRestore } from '../src/features/trials/data/trial-state.ts';
import { sqliteFixture } from './storage-fixture.ts';

const unreadable = (inner: ScopedStorage, state: { down: boolean; sets: number }): ScopedStorage => ({
  ...inner,
  get: async (key) => {
    if (state.down) throw new Error('disk');
    return inner.get(key);
  },
  set: async (key, value) => {
    state.sets += 1;
    return inner.set(key, value);
  },
});

async function setup(t: { after: (fn: () => void) => void }) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  return storage.account('https://example.com', 'one');
}

const READERS: [string, (s: ScopedStorage) => Promise<unknown>][] = [
  ['lift targets', readTargets],
  ['checklist', readChecklist],
  ['weekly targets', readWeeklyTargets],
  ['warm-up ladder', readLadder],
  ['pace planner', readPlanner],
  ['day notes', readNotes],
  ['milestones seen', readSeen],
  ['protein amount', readThreshold],
  ['sleep need', readNeed],
  ['strength table answer', readSexAnswer],
  ['experiment', readExperiment],
  ['trial switches', readTrialState],
];

for (const [name, read] of READERS) {
  test(`${name}: a storage that throws is a failed read, never the empty value (#4824)`, async (t) => {
    const scoped = await setup(t);
    const control = { down: true, sets: 0 };
    const broken = unreadable(scoped, control);
    await assert.rejects(read(broken));
    const result = await loadStored(broken, read);
    assert.equal(result.ok, false);
    control.down = false;
    assert.equal((await loadStored(broken, read)).ok, true, 'Retry reads it back once storage recovers');
  });
}

test('nothing may be written before a read has succeeded', () => {
  assert.equal(mayWriteStored(null), false);
  assert.equal(mayWriteStored(undefined), false);
  assert.equal(mayWriteStored({}), true);
  assert.equal(mayWriteStored([]), true);
});

test('a typed target survives a failed read: a later change never writes the empty value over it', async (t) => {
  const scoped = await setup(t);
  await saveTargets(scoped, { squat: { kind: 'weight', kg: 150 } });
  const control = { down: true, sets: 0 };
  const broken = unreadable(scoped, control);
  const first = await loadStored(broken, readTargets);
  assert.equal(first.ok, false);
  // The screen refuses a change while nothing is known, so no set happens.
  assert.equal(mayWriteStored(null), false);
  assert.equal(control.sets, 0);
  control.down = false;
  const again = await loadStored(broken, readTargets);
  assert.deepEqual(again.ok && again.value, { squat: { kind: 'weight', kg: 150 } });
  assert.equal(await scoped.get(LIFT_TARGETS_KEY), JSON.stringify({ squat: { kind: 'weight', kg: 150 } }));
});

test('the hub: a failed read of the switches stops a switch from writing over the stored set', async (t) => {
  const scoped = await setup(t);
  await updateTrial(scoped, 'lift-targets', { on: true });
  await updateTrial(scoped, 'movement-balance', { on: true, note: 'kept' });
  const control = { down: true, sets: 0 };
  const broken = unreadable(scoped, control);
  await assert.rejects(updateTrial(broken, 'streak-watch', { on: true }));
  assert.equal(control.sets, 0, 'nothing was written');
  const restored = await updateTrialOrRestore(broken, 'streak-watch', { on: true });
  assert.equal(restored.ok, false);
  assert.equal(restored.state, null, 'the screen keeps the switches it last read');
  assert.equal(control.sets, 0);
  control.down = false;
  const state = await readTrialState(scoped);
  assert.equal(state['lift-targets'].on, true);
  assert.equal(state['movement-balance'].note, 'kept');
  assert.equal(state['streak-watch'].on, false);
  const after = await updateTrialOrRestore(broken, 'streak-watch', { on: true });
  assert.equal(after.ok, true);
  assert.equal(after.state['lift-targets'].on, true);
});

const src = (path: string) => readFileSync(new URL(`../src/features/trials/${path}`, import.meta.url), 'utf8');

test('every stored-value hook reads through loadStored and refuses a change until a read has succeeded', () => {
  for (const hook of ['useTrialStored', 'useSleepNeed', 'useProteinThreshold']) {
    const text = src(`data/${hook}.ts`);
    assert.match(text, /loadStored\(/, hook);
    assert.match(text, /mayWriteStored\(/, hook);
    assert.match(text, /retry/, hook);
  }
  assert.match(src('data/useStrengthSex.ts'), /loadStored\(/);
  assert.match(src('data/useExperiment.ts'), /loadStored\(/);
  assert.match(src('data/useTrials.ts'), /loadStored\(scoped, readTrialState\)/);
});

test('each screen with typed values shows the failed card with Retry when its read failed', () => {
  for (const screen of ['LiftTargets', 'Checklist', 'WeeklyTargets', 'WarmUpLadder', 'PacePlanner', 'DayNotes']) {
    const text = src(`screens/${screen}TrialScreen.tsx`);
    assert.match(text, /stored\.failed \? \(\s*<StoredFailedCard onRetry=\{stored\.retry\} onStartAgain=\{stored\.startAgain\} \/>/, screen);
  }
});

test('the hub says it could not read the switches and offers Retry', () => {
  const text = src('screens/TrialsScreen.tsx');
  assert.match(text, /readFailed/);
  assert.match(text, /Couldn’t read your Trial switches/);
  assert.match(text, /onAction=\{retry\}/);
});
