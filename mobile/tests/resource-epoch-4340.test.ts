// #4340: the resource cache epoch is read from storage once, not once per load, and an
// invalidation is still seen by the next load.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { WorkoutResources, type ResourceSpec } from '../src/features/workouts/data/WorkoutResources.ts';

const EPOCH = 'workout-resource-epoch.v1';
function setup() {
  const values = new Map<string, string>();
  const reads = { epoch: 0 };
  const storage = {
    get: async (key: string) => {
      if (key === EPOCH) {
        reads.epoch++;
      }
      return values.get(key) ?? null;
    },
    set: async (key: string, value: string) => void values.set(key, value),
    remove: async (key: string) => void values.delete(key),
  };
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => ({ ok: true }),
    post: async () => ({}),
  };
  const resources = new WorkoutResources(storage, connection as never, () => 1_000);
  const spec = (n: number): ResourceSpec<{ ok: boolean }> => ({
    path: `/api/example-${n}`,
    schema: z.object({ ok: z.boolean() }),
  });
  const savedEpoch = (n: number) => {
    const raw = [...values.entries()].find(([key]) => key.includes(`example-${n}`))?.[1];
    return raw ? (JSON.parse(raw) as { cacheEpoch: number }).cacheEpoch : undefined;
  };
  return { resources, reads, spec, savedEpoch, values };
}

test('ten resource loads read the epoch key at most once', async () => {
  const { resources, reads, spec } = setup();
  await Promise.all(Array.from({ length: 10 }, (_, n) => resources.load(spec(n))));
  assert.ok(reads.epoch <= 1, `read ${reads.epoch} times`);
});

test('an invalidation is seen by the next load, and still costs no new read', async () => {
  const { resources, reads, spec, savedEpoch, values } = setup();
  await resources.load(spec(0));
  assert.equal(savedEpoch(0), 0);
  resources.invalidate(['/api/example-9']);
  await resources.load(spec(1));
  assert.equal(savedEpoch(1), 1);
  assert.equal(values.get(EPOCH), '1');
  resources.invalidate(['/api/example-9']);
  await resources.load(spec(2));
  assert.equal(savedEpoch(2), 2);
  assert.ok(reads.epoch <= 1, `read ${reads.epoch} times`);
});
