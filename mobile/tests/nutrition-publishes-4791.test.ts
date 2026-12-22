// #4791 item 1.3: one logged food publishes less, and a publish that changes nothing is not one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { date, mealType, rice, setup } from './nutrition-fixture-4427.ts';

const entry = { ...rice, quantityMultiplier: 1 };

test('a publish that changes nothing wakes no subscriber', () => {
  const t = setup();
  let woken = 0;
  t.store.subscribe(() => woken++);
  const before = t.store.getSnapshot();
  const publish = (patch: object) =>
    (t.store as unknown as { publish: (p: object) => void }).publish(patch);
  publish({ error: null });
  publish({ syncing: false, ready: before.ready });
  assert.equal(woken, 0, 'nothing changed');
  assert.equal(t.store.getSnapshot(), before, 'the snapshot is the same object');
  publish({ syncing: true });
  assert.equal(woken, 1);
  publish({ syncing: true });
  assert.equal(woken, 1, 'the same value again is not a change');
  t.store.cancel();
});

test('one logged food: every change reaches the phone first, and no publish is a no-op', async () => {
  // Window 0: every publish wakes readers, so none can hide behind another.
  const t = setup(undefined, 0);
  await t.open();
  const states: unknown[] = [];
  let publishes = 0;
  let sameAsLast = 0;
  let last = t.store.getSnapshot();
  t.store.subscribe(() => {
    publishes++;
    const now = t.store.getSnapshot();
    if (
      (Object.keys(now) as (keyof typeof now)[]).every((k) => Object.is(now[k], last[k]))
    ) {
      sameAsLast++;
    }
    last = now;
    states.push(now.operations.length);
  });
  await t.store.logFoods([entry], date, mealType.id);
  await t.store.sync();
  await t.settle();
  // The day is on the phone's storage, and the queue is empty once the server has it.
  assert.equal(t.logs.length, 1);
  assert.equal(t.store.getSnapshot().operations.length, 0);
  assert.equal(sameAsLast, 0, 'no publish left the state as it was');
  // Measured on main for this fixture: 14 publishes (10 once meal statuses are loaded); 13 with the no-op skipped.
  console.log(`publishes for one logged food: ${publishes}`);
  assert.equal(publishes, 13, `${publishes} publishes`);
  t.store.cancel();
});
