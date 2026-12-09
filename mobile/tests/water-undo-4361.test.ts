import assert from 'node:assert/strict';
import test from 'node:test';
import { UndoRefused, UndoStore } from '../src/shared/ui/undo/UndoStore.ts';
import { waterLogAction } from '../src/features/health/data/water-entry.ts';
import { validWaterMlDeltaOrNull } from '@trainingai/shared/validation/body-metrics';

const date = '2026-10-10';
function fakeStore() {
  const calls: number[] = [];
  return {
    calls,
    addWater: async (ml: number) => {
      calls.push(ml);
      return `op-${calls.length}`;
    },
  };
}

/** A store that validates and sums like the real queue and server, so a rounding mismatch shows. */
function summingStore() {
  const state = { total: 0, reverses: [] as (string | undefined)[] };
  return {
    state,
    addWater: async (ml: number, _date: string, _id?: string, reverses?: string) => {
      const delta = validWaterMlDeltaOrNull(ml);
      if (delta === null) throw new Error('refused');
      state.total = Math.max(0, state.total + delta);
      state.reverses.push(reverses);
      return `op-${state.reverses.length}`;
    },
  };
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
  const action = waterLogAction({ addWater: async (): Promise<string> => { throw new Error('nope'); } }, 250, date, 1);
  assert.equal(await undo.perform(action), false);
  assert.equal(await undo.undo(), false);
});

test('a typed 250.5 logs and undoes to exactly nothing', async () => {
  const store = summingStore();
  const undo = new UndoStore();
  assert.equal(await undo.perform(waterLogAction(store, 250.5, date, 1)), true);
  assert.equal(store.state.total, 251);
  assert.equal(await undo.undo(), true);
  assert.equal(store.state.total, 0);
});

test('a typed 0.5 logs 1 and its undo is accepted, back to nothing', async () => {
  const store = summingStore();
  const undo = new UndoStore();
  assert.equal(await undo.perform(waterLogAction(store, 0.5, date, 1)), true);
  assert.equal(store.state.total, 1);
  assert.equal(await undo.undo(), true);
  assert.equal(store.state.total, 0);
});

test('the undo names the log it reverses', async () => {
  const store = summingStore();
  const undo = new UndoStore();
  await undo.perform(waterLogAction(store, 250, date, 1));
  await undo.undo();
  assert.deepEqual(store.state.reverses, [undefined, 'op-1']);
});

test('an amount that rounds to nothing is refused before anything is queued', () => {
  assert.throws(() => waterLogAction(fakeStore(), 0.2, date, 1), /Enter an amount/);
});

test('an undo refused in its own words keeps those words in the notice', async () => {
  const undo = new UndoStore();
  const action = waterLogAction(
    {
      addWater: async (ml: number) => {
        if (ml < 0) throw new UndoRefused('That log was not saved, so there is nothing to undo.');
        return 'op-1';
      },
    },
    250,
    date,
    1,
  );
  await undo.perform(action);
  assert.equal(await undo.undo(), false);
  assert.equal(undo.getSnapshot()?.error, 'That log was not saved, so there is nothing to undo.');
});
