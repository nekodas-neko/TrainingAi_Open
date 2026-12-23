import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { WorkoutJournalStore } from '../src/features/workouts/logging/WorkoutJournalStore.ts';
import {
  lastNormalSession,
  type NormalSession,
} from '../src/features/workouts/logging/swap-plan.ts';
import { sqliteFixture } from './storage-fixture.ts';
import { loggingFixture, programId } from './logging-fixture.ts';

async function setup(
  t: { after(fn: () => void): void },
  { deload = false, rest = 164 } = {},
) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const f = loggingFixture();
  const exercise = f.response.exercises[0] as unknown as {
    progressionStyle: { restSec: number }[];
    deloaded?: boolean;
  };
  exercise.progressionStyle = exercise.progressionStyle.map((x) => ({ ...x, restSec: rest }));
  exercise.deloaded = deload;
  const scope = storage.account(f.connection.origin, f.connection.userId);
  const controller = new WorkoutJournalStore(scope, f.connection, f.uuid, () => Date.now());
  await controller.initialize();
  await controller.sync();
  const id = (await controller.start(f.session, programId))!;
  await controller.beginExercises(id);
  const current = () =>
    controller.getSnapshot().data.workouts[0].exercises.find((x) => !x.retired)!;
  return { controller, id, current };
}

type Fixture = Awaited<ReturnType<typeof setup>>;

function swap(
  f: Fixture,
  name: string,
  exerciseType: 'weighted' | 'bodyweight',
  history: NormalSession | null,
) {
  return f.controller.swapExercise(
    f.id,
    f.current().id,
    {
      name,
      exerciseType,
      muscles: ['glutes'],
      mainMuscles: ['glutes'],
      secondaryMuscles: [],
      equipment: exerciseType === 'bodyweight' ? ['bodyweight'] : ['barbell'],
      instructions: null,
      estimated1rm: exerciseType === 'weighted' ? 100 : null,
      lastWeights: [],
      lastReps: [],
      lastDate: null,
    },
    history,
  );
}

const plan = (f: Fixture) =>
  f.current().sets.map((x) => [x.planned!.reps, x.planned!.restSeconds, x.reps]);

test('a bodyweight lift swapped in is planned from its own last normal session', async (t) => {
  const f = await setup(t);
  const before = f.current().sets.map((x) => x.planned!.reps);
  await swap(f, 'Donkey Kick', 'bodyweight', { reps: [20, 18], weightKg: [0, 0] });
  assert.ok(before.every((reps) => reps !== 20));
  const sets = f.current().sets;
  assert.deepEqual(
    sets.map((x) => x.planned!.reps),
    sets.map((_, i) => (i === 0 ? 20 : 18)),
  );
  assert.ok(sets.every((x) => x.planned!.restSeconds === 90 && x.weight === '0'));
  assert.equal(sets[0].reps, '20');
});

test('a timed hold takes its own seconds', async (t) => {
  const f = await setup(t);
  await swap(f, 'Plank', 'bodyweight', { reps: [60], weightKg: [0] });
  assert.ok(f.current().sets.every((x) => x.planned!.reps === 60));
});

test('with no history the slot reps stay, and only the rest is an accessory rest', async (t) => {
  const f = await setup(t);
  const reps = f.current().sets.map((x) => x.planned!.reps);
  await swap(f, 'Donkey Kick', 'bodyweight', null);
  assert.deepEqual(f.current().sets.map((x) => x.planned!.reps), reps);
  assert.ok(f.current().sets.every((x) => x.planned!.restSeconds === 90));
});

test('a short slot rest is not lengthened', async (t) => {
  const f = await setup(t, { rest: 60 });
  await swap(f, 'Donkey Kick', 'bodyweight', { reps: [20], weightKg: [0] });
  assert.ok(f.current().sets.every((x) => x.planned!.restSeconds === 60));
});

test('a loaded lift, and a bodyweight lift last done with a load, keep the slot plan', async (t) => {
  const f = await setup(t);
  const before = plan(f);
  await swap(f, 'Goblet Squat', 'weighted', { reps: [20], weightKg: [20] });
  assert.deepEqual(plan(f), before);
  await swap(f, 'Dip', 'bodyweight', { reps: [8], weightKg: [10] });
  assert.deepEqual(plan(f), before);
});

test('a deload keeps the slot plan', async (t) => {
  const f = await setup(t, { deload: true });
  const before = plan(f);
  await swap(f, 'Donkey Kick', 'bodyweight', { reps: [20], weightKg: [0] });
  assert.deepEqual(plan(f), before);
});

test('swapping on to a loaded lift, or back, restores the slot plan', async (t) => {
  const f = await setup(t);
  const before = plan(f);
  const name = f.current().name;
  await swap(f, 'Donkey Kick', 'bodyweight', { reps: [20], weightKg: [0] });
  await swap(f, 'Goblet Squat', 'weighted', null);
  assert.deepEqual(plan(f), before);
  await swap(f, 'Donkey Kick', 'bodyweight', { reps: [20], weightKg: [0] });
  await swap(f, name, 'weighted', null);
  assert.deepEqual(plan(f), before);
});

test('the last normal session skips deloads', () => {
  assert.deepEqual(
    lastNormalSession([
      { reps: [5], weightKg: [0], isDeload: true },
      { reps: [20, 20], weightKg: [0, 0], isDeload: false },
    ]),
    { reps: [20, 20], weightKg: [0, 0] },
  );
  assert.equal(lastNormalSession([{ reps: [5], weightKg: [0], isDeload: true }]), null);
});
