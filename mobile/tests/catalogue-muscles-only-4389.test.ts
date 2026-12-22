import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { ApiError } from '../src/features/account/api/client.ts';
import { WorkoutCatalogStore } from '../src/features/workouts/WorkoutCatalogStore.ts';
import { sqliteFixture } from './storage-fixture.ts';
import { workoutFixture } from './workout-fixture.ts';

// #4389: the catalogue asks for `/api/exercise-library?fields=muscles` and falls back to the full
// library, so an older server gives it the same muscles. Made-up exercises throughout.
const muscles = [
  { muscle: 'chest', role: 'main' },
  { muscle: 'triceps', role: 'secondary' },
];
const full = {
  exercises: [
    {
      id: 'x1',
      name: 'Test Press',
      muscles: [{ muscle: 'back', role: 'main' }],
      equipment: ['bar'],
      instructions: 'Long made-up instructions.',
      exerciseType: 'weighted',
    },
    // Two names differing only in case: the last one wins, in either shape.
    { id: 'x2', name: 'bench PRESS', muscles, equipment: [], instructions: 'More text.' },
  ],
};
const light = { exercises: full.exercises.map(({ name, muscles }) => ({ name, muscles })) };

type Handler = (query?: Record<string, string>) => unknown;

async function run(t: { after(fn: () => void): void }, library: Handler) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const f = workoutFixture();
  const library_calls: (Record<string, string> | undefined)[] = [];
  const reader = {
    ...f.reader,
    get: async (path: string, query?: Record<string, string>) => {
      if (path === '/api/exercise-library') {
        library_calls.push(query);
        return library(query);
      }
      return f.reader.get(path, query);
    },
  };
  const store = new WorkoutCatalogStore(storage.account(reader.origin, reader.userId), reader, () => 0);
  await store.initialize();
  const sessions = store.getSnapshot().catalog?.program?.sessions;
  return { activations: sessions?.map((s) => s.muscleActivations), library_calls, snapshot: store.getSnapshot() };
}

const refusal = (status: number) => new ApiError(status, undefined, undefined, undefined, true);

test('asks for the muscles only, and applies the same muscles as the full library does', async (t) => {
  const lean = await run(t, (query) => (query?.fields === 'muscles' ? light : full));
  assert.deepEqual(lean.library_calls, [{ fields: 'muscles' }]);
  const old = await run(t, () => full);
  assert.deepEqual(lean.activations, old.activations);
  assert.deepEqual(lean.snapshot.catalog?.program?.sessions[0].muscleActivations, [
    { muscle: 'chest', role: 'main' },
    { muscle: 'triceps', role: 'secondary' },
  ]);
});

test('an older server: 400, 404, the full body, or a shape it cannot read all give the same muscles', async (t) => {
  const expected = (await run(t, () => full)).activations;
  const servers: [string, Handler][] = [
    [
      '400',
      (query) => {
        if (query) throw refusal(400);
        return full;
      },
    ],
    [
      '404',
      (query) => {
        if (query) throw refusal(404);
        return full;
      },
    ],
    ['ignores the query', () => full],
    ['unreadable muscles-only body', (query) => (query ? { exercises: [{ name: 'Test Press' }] } : full)],
    ['not the library at all', (query) => (query ? { ok: true } : full)],
  ];
  for (const [name, handler] of servers) {
    const result = await run(t, handler);
    assert.deepEqual(result.activations, expected, name);
  }
  const fellBack = await run(t, (query) => {
    if (query) throw refusal(404);
    return full;
  });
  assert.deepEqual(fellBack.library_calls, [{ fields: 'muscles' }, undefined]);
});

test('a 500 or a dropped connection does not fetch the full library; muscles stay unset as before', async (t) => {
  for (const error of [new ApiError(500), new Error('offline')]) {
    const result = await run(t, () => {
      throw error;
    });
    assert.equal(result.library_calls.length, 1);
    assert.equal(result.snapshot.status, 'ready');
  }
});
