import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { WorkoutJournalStore } from '../src/features/workouts/logging/WorkoutJournalStore.ts';
import {
  lastNormalSession,
  swappedSet,
  type NormalSession,
} from '../src/features/workouts/logging/swap-plan.ts';
import type {
  WorkoutExercise,
  WorkoutRecord,
  WorkoutSet,
} from '../src/features/workouts/logging/workout.ts';
import { sqliteFixture } from './storage-fixture.ts';
import { loggingFixture, programId } from './logging-fixture.ts';

async function setup(
  t: { after(fn: () => void): void },
  { deload = false, rest = 164, repRecord = null as number | null } = {},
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
  Object.assign(exercise, { prevRepMaxReps: repRecord });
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

async function logOneSet(f: Fixture) {
  const set = f.current().sets[0];
  await f.controller.startSet(f.id, f.current().id, set.id);
  await f.controller.recordSet(f.id, f.current().id, set.id);
}

test('a second swap mid-exercise reads the history sets of the sets that remain', async (t) => {
  const f = await setup(t);
  assert.equal(f.current().sets.length, 2);
  const history = { reps: [20, 18], weightKg: [0, 0] };
  // Swapped after the first set, so the replacement holds only the second; then swapped again.
  await logOneSet(f);
  await swap(f, 'Donkey Kick', 'bodyweight', history);
  await swap(f, 'Glute Bridge', 'bodyweight', history);
  assert.deepEqual(
    f.current().sets.filter((x) => x.completedAt === null).map((x) => x.planned!.reps),
    [18],
  );
});

test('a last set that already carries its extra rep does not get a second one', () => {
  const sets = [1, 2, 3].map((number) => ({
    id: `set-${number}`,
    planned: { number, reps: 12, percent: 60, restSeconds: 90 },
    reps: '12',
    rpe: null,
    rpeSource: null,
  })) as unknown as WorkoutSet[];
  const source = { name: 'Curl', lastSetMode: 'plus1', sets } as unknown as WorkoutExercise;
  const shown = (reps: number[]) => {
    const plan = swappedSet(
      { intensityMode: 'normal', phase: null } as unknown as WorkoutRecord,
      source,
      sets[2],
      { name: 'Donkey Kick', exerciseType: 'bodyweight' },
      { reps, weightKg: reps.map(() => 0) },
    );
    return [plan.planned!.reps, plan.reps];
  };
  assert.deepEqual(shown([15, 15, 16]), [15, '16']);
  // Level sets carried no extra rep, so it is added as before.
  assert.deepEqual(shown([15, 15, 15]), [15, '16']);
});

test('a re-log swapped again does not count the sets the first swap set aside (#5057)', async (t) => {
  const f = await setup(t);
  const history = { reps: [20, 18], weightKg: [0, 0] };
  await logOneSet(f);
  await swap(f, 'Donkey Kick', 'bodyweight', history);
  await logOneSet(f);
  const slot = f.current().id;
  await f.controller.redoExercise(f.id, slot);
  const again = () =>
    f.controller.getSnapshot().data.workouts[0].exercises.find((x) => x.relogOf === slot && !x.retired)!;
  await f.controller.swapExercise(
    f.id,
    again().id,
    { ...again(), name: 'Glute Bridge', lastWeights: [], lastReps: [], lastDate: null },
    history,
  );
  assert.deepEqual(again().sets.map((x) => x.planned!.reps), [20]);
});

test('a history that rose by one on its own keeps its own number (#5057)', () => {
  const sets = [1, 2].map((number) => ({
    id: `set-${number}`,
    planned: { number, reps: 12, percent: 60, restSeconds: 90 },
    reps: '12',
    rpe: null,
    rpeSource: null,
  })) as unknown as WorkoutSet[];
  const source = { name: 'Curl', lastSetMode: 'plus1', sets } as unknown as WorkoutExercise;
  const plan = swappedSet(
    { intensityMode: 'normal', phase: null } as unknown as WorkoutRecord,
    source,
    sets[1],
    { name: 'Donkey Kick', exerciseType: 'bodyweight' },
    { reps: [10, 11], weightKg: [0, 0] },
  );
  assert.deepEqual([plan.planned!.reps, plan.reps], [11, '12']);
});

test('a swapped-in lift does not keep the replaced lift\u2019s rep record (#5039)', async (t) => {
  const f = await setup(t, { repRecord: 14 });
  assert.equal(f.current().prevRepMaxReps, 14);
  await swap(f, 'Donkey Kick', 'bodyweight', null);
  assert.equal(f.current().prevRepMaxReps, null);
});
