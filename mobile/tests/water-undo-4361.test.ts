import assert from 'node:assert/strict';
import test from 'node:test';
import { UndoStore } from '../src/shared/ui/undo/UndoStore.ts';
import { waterLogAction } from '../src/features/health/data/water-entry.ts';

const date = '2026-10-10';
function fakeStore() {
  const calls: number[] = [];
  return { calls, addWater: async (ml: number) => void calls.push(ml) };
}

test('undoing a water log queues the opposite amount through the same method', async () => {
  const store = fakeStore();
  const undo = new UndoStore();
  assert.equal(await undo.perform(waterLogAction(store, 250, date, 1)), true);
  assert.equal(await undo.undo(), true);
  assert.deepEqual(store.calls, [250, -250]);
});

test('two quick logs: the undo reverses the amount it was offered for, never the other', async () => {
  const store = fakeStore();
  const undo = new UndoStore();
  const first = undo.perform(waterLogAction(store, 250, date, 1));
  const second = undo.perform(waterLogAction(store, 500, date, 2));
  await Promise.all([first, second]);
  assert.equal(await undo.undo(), true);
  assert.deepEqual(store.calls, [250, 500, -500]);
  // Nothing further to undo: the first log is not offered after a newer one.
  assert.equal(await undo.undo(), false);
});

test('a failed log offers no undo and queues nothing negative', async () => {
  const undo = new UndoStore();
  const action = waterLogAction({ addWater: async () => { throw new Error('nope'); } }, 250, date, 1);
  assert.equal(await undo.perform(action), false);
  assert.equal(await undo.undo(), false);
});
