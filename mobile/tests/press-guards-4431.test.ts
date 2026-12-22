// #4431: a second tap must not log twice.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clearDraftsInBackground,
  logOnceThenClose,
  pressLock,
  takeStaleDraft,
} from '../src/features/nutrition/data/press-guards.ts';

const gate = () => {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => (open = resolve));
  return { wait, open };
};

test('Duplicate pressed twice before the first resolves runs one write', async () => {
  const lock = pressLock();
  const writes: string[] = [];
  const g = gate();
  const press = () => lock(async () => { writes.push('log'); await g.wait; });
  const first = press();
  const second = press();
  g.open();
  await Promise.all([first, second]);
  assert.deepEqual(writes, ['log']);
  await press();
  assert.equal(writes.length, 2, 'released once settled, so a later press works');
});

test('a different thing goes through while another is pending; the same thing stays blocked', async () => {
  const lock = pressLock();
  const writes: string[] = [];
  const g = gate();
  const press = (key: string) => lock(async () => { writes.push(key); await g.wait; }, key);
  const save = press('log:a');
  const skip = press('meal:b');
  const dupA = press('log:a');
  const dupA2 = press('log:a');
  g.open();
  await Promise.all([save, skip, dupA, dupA2]);
  assert.deepEqual(writes, ['log:a', 'meal:b'], 'Skip on another meal runs; a second press on the same entry does not');
});

test('a failed write releases the lock', async () => {
  const lock = pressLock();
  await assert.rejects(lock(async () => { throw new Error('x'); }));
  assert.equal(await lock(async () => 'ok'), 'ok');
});

test('Log Food with a draft delete that throws closes once and logs once, even after a second press', async () => {
  const run = logOnceThenClose();
  const logs: string[] = [];
  let closed = 0;
  const reported: unknown[] = [];
  const after = () => {
    closed++;
    void clearDraftsInBackground(['photo-a', 'logger-a'], async () => { throw new Error('disk'); }, (c) => reported.push(c), 'acct-1');
  };
  const log = async () => { logs.push('set'); };
  assert.equal(await run(log, after), true);
  assert.equal(await run(log, after), false, 'second press is ignored');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(logs, ['set']);
  assert.equal(closed, 1);
  assert.equal(reported.length, 2, 'both failures reported');
  assert.equal(takeStaleDraft('acct-2', 'logger-a'), false, 'another account never consumes it');
  assert.equal(takeStaleDraft('acct-1', 'logger-a'), true, 'the next open drops it');
  assert.equal(takeStaleDraft('acct-1', 'logger-a'), false);
  takeStaleDraft('acct-1', 'photo-a');
});

test('a clean-up that throws after the log still counts as logged and closes once', async () => {
  const run = logOnceThenClose();
  const reported: unknown[] = [];
  const after = () => { throw new Error('haptics'); };
  assert.equal(await run(async () => {}, after, (c) => reported.push(c)), true);
  assert.equal(reported.length, 1);
  assert.equal(await run(async () => {}, after), false, 'the button is spent, not stuck on "could not save"');
});

test('a failed log keeps the sheet open and can be retried', async () => {
  const run = logOnceThenClose();
  let closed = 0;
  await assert.rejects(run(async () => { throw new Error('no'); }, () => closed++));
  assert.equal(closed, 0);
  assert.equal(await run(async () => {}, () => closed++), true);
  assert.equal(closed, 1);
});

test('the screens use the guards', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (p: string) => readFileSync(new URL(`../src/features/nutrition/${p}`, import.meta.url), 'utf8');
  assert.match(read('screens/NutritionScreen.tsx'), /changing\(async/);
  assert.match(read('components/RecipesSheet.tsx'), /'scan'\)/);
  assert.match(read('components/SupplementsSection.tsx'), /saveLock\(saveNow\)/);
  assert.match(read('components/FoodLogger.tsx'), /logOnce\(/);
  assert.doesNotMatch(read('components/FoodLogger.tsx'), /await resources\?\.clearDraft\(photoKey\)/);
  assert.match(read('components/RecipesSheet.tsx'), /void lock\(async/);
});
