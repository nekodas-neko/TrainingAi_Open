// #4791 item 1.4: a logged food does not re-read the meal plans, meal types or targets; a change
// to the food library still does, and a plan read is never left stale by a log folded with one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { date, mealType, rice, energy, setup } from './nutrition-fixture-4427.ts';
import type { ResourceSpec } from '../src/features/workouts/data/WorkoutResources.ts';

const spec = (path: string): ResourceSpec<unknown> => ({ path, schema: z.unknown() });
const plans = spec('/api/nutrition/meal-plans');
const types = spec('/api/nutrition/meal-types');
const targets = spec('/api/nutrition/targets');

async function readsAfter(act: (t: ReturnType<typeof setup>) => Promise<void>) {
  const t = setup();
  await t.open();
  const specs = [energy(date), plans, types, targets];
  for (const s of specs) await t.resources.load(s);
  const releases = specs.map((s) => t.resources.watch(s));
  t.reads.clear();
  await act(t);
  await t.settle();
  const result = {
    energy: t.count('/api/nutrition/energy-balance', { date }),
    plans: t.count(plans.path),
    types: t.count(types.path),
    targets: t.count(targets.path),
  };
  releases.forEach((r) => r());
  t.store.cancel();
  t.resources.cancel();
  return result;
}

test('one logged food re-reads the energy view and leaves plans, meal types and targets', async () => {
  const r = await readsAfter(async (t) => {
    await t.store.logFoods([{ ...rice, quantityMultiplier: 1 }], date, mealType.id);
    await t.store.sync();
  });
  assert.ok(r.energy >= 1, 'the energy view still moves');
  assert.equal(r.plans, 0);
  assert.equal(r.types, 0);
  assert.equal(r.targets, 0);
});

test('a change to the food library still re-reads them', async () => {
  // What the store announces when a confirmed change touched the food library.
  const r = await readsAfter(async (t) => {
    t.relay.notify({ library: true, logsOnly: true });
  });
  assert.ok(r.plans >= 1, 'a library change reads plans again');
});

test('a bare notification (no kind given) keeps the old, wider re-read', async () => {
  const r = await readsAfter(async (t) => {
    t.relay.notify();
  });
  assert.ok(r.plans >= 1 && r.types >= 1 && r.targets >= 1);
});
