import assert from 'node:assert/strict';
import { test } from 'node:test';
import { estimateOneRm, withPrescribedBars } from '@trainingai/shared/1rm';
import { lbsToKg } from '@trainingai/shared/workout/units';
import { exerciseResult } from '../src/features/workouts/logging/summary.ts';
import { prescribedWeight, uploadedPlannedWeight } from '../src/features/workouts/logging/targets.ts';
import { createWorkout, mutationFor } from '../src/features/workouts/logging/workout.ts';
import { loggingFixture, programId } from './logging-fixture.ts';

// #4231: a pounds lift is judged against the weight shown, on the phone and on the server alike.
const T = Date.UTC(2026, 10, 23, 2);
const REPS = 8;

/** A finished three-set lift, its plan and its done weight as this build and the one before it store them. */
function lift(unit: 'kg' | 'lb', equipment: string[], basis: number, percent: number) {
  const f = loggingFixture();
  let n = 0;
  const uuid = () => `50000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const workout = createWorkout(f.session, programId, null, true, T, uuid);
  const exercise = workout.exercises[0];
  const planned = { ...exercise.sets[0].planned!, percent, reps: REPS };
  const bar = prescribedWeight({ exerciseType: 'weighted', estimated1rm: basis, equipment }, planned)!;
  const done = unit === 'lb' ? lbsToKg(Math.ceil(bar / lbsToKg(2.5) - 1e-9) * 2.5) : bar;
  Object.assign(exercise, { exerciseType: 'weighted', weightUnit: unit, equipment, estimated1rm: basis });
  exercise.sets = [0, 1, 2].map((i) => ({
    ...exercise.sets[0],
    id: `51000000-0000-4000-8000-00000000000${i}`,
    planned,
    plannedWeight: bar,
    weight: String(done),
    reps: String(REPS),
    startedAt: T + 2_000 + i * 60_000,
    completedAt: T + 20_000 + i * 60_000,
  }));
  return { workout, exercise, bar, done, planned };
}

const uploaded = ({ workout, exercise }: ReturnType<typeof lift>) =>
  mutationFor(workout, { id: exercise.logId, domain: 'workout_log', exerciseId: exercise.id })
    .payload as {
    weights: number[];
    reps: number[];
    plannedWeights: number[];
    prescriptionBasisKg: number;
    progressionStyle: { pct: number; reps: number }[];
  };

/** The server's estimate from an upload (`logExerciseWithRepo`), with `bars` as its planned weights. */
function serverEstimate(body: ReturnType<typeof uploaded>, bars: number[] = body.plannedWeights) {
  return estimateOneRm(
    body.weights.map((weightKg, i) => ({ weightKg, reps: body.reps[i] })),
    {
      exerciseType: 'weighted',
      style: withPrescribedBars(body.progressionStyle, bars, body.prescriptionBasisKg),
    },
  ).estimated1rm;
}

test('the phone’s summary gives a pounds lift the estimate the server will store', () => {
  const l = lift('lb', ['dumbbell'], 40, 20);
  const body = uploaded(l);
  const estimate = exerciseResult(l.workout, l.exercise).estimate!;
  assert.equal(estimate, serverEstimate(body));
  assert.ok(
    estimate < serverEstimate(body, body.plannedWeights.map(() => l.bar)),
    'below the estimate the raw plan gave',
  );
});

test('a pounds barbell lift whose shown bar is too far over its percentage keeps today’s estimate', () => {
  const l = lift('lb', ['barbell'], 100, 53);
  const body = uploaded(l);
  assert.equal(l.bar, 55, '53 kg of 100, up to the 2.5 kg plate step');
  assert.deepEqual(body.plannedWeights, [55, 55, 55], 'the raw plan, not 122.5 lb');
  const today = serverEstimate(body, [55, 55, 55]);
  assert.equal(serverEstimate(body), today);
  assert.equal(exerciseResult(l.workout, l.exercise).estimate, today);
  assert.ok(serverEstimate(body, body.plannedWeights.map(() => l.done)) > today, 'converting would raise it');
});

/** Every load in the range, as the raw kg plan scored it before and as it is scored now. */
function sweep(equipment: string[], bases: [number, number], percents: [number, number]) {
  const drops: number[] = [];
  for (let basis = bases[0]; basis <= bases[1]; basis += 2.5) {
    for (let percent = percents[0]; percent <= percents[1]; percent += 1) {
      const l = lift('lb', equipment, basis, percent);
      const body = uploaded(l);
      const today = serverEstimate(body, [l.bar, l.bar, l.bar]);
      const now = serverEstimate(body);
      assert.ok(now <= today, `${basis} kg at ${percent}%: ${now} over ${today}`);
      assert.equal(exerciseResult(l.workout, l.exercise).estimate, now, `${basis} kg at ${percent}%`);
      drops.push((today - now) / today);
    }
  }
  return drops;
}

test('a pounds dumbbell estimate is never higher than before, on light and heavy loads alike', () => {
  const drops = sweep(['dumbbell'], [5, 80], [15, 90]);
  assert.ok(drops.some((drop) => drop > 0.01));
});

test('a pounds barbell estimate is never higher than before, across the usual loads', () => {
  const drops = sweep(['barbell'], [20, 220], [40, 95]);
  assert.ok(drops.some((drop) => drop > 0.005));
});

test('a 7.5 kg pounds plan uploads as 17.5 lb', () => {
  const l = lift('lb', ['dumbbell'], 37.5, 20);
  assert.equal(l.bar, 7.5);
  assert.deepEqual(uploaded(l).plannedWeights, [lbsToKg(17.5), lbsToKg(17.5), lbsToKg(17.5)]);
});

test('one set over the limit keeps only that set on its raw plan', () => {
  const l = lift('lb', ['barbell'], 100, 53);
  const light = { ...l.planned, percent: 50 };
  l.exercise.sets[0] = { ...l.exercise.sets[0], planned: light, plannedWeight: 50 };
  assert.deepEqual(uploaded(l).plannedWeights, [lbsToKg(112.5), 55, 55]);
  assert.ok(serverEstimate(uploaded(l)) <= serverEstimate(uploaded(l), [50, 55, 55]));
});

// The unit switched after sets were recorded leaves every weight as it was filled in, the raw kg bar;
// so does a workout an earlier build queued that way. Those sets were done at the raw plan.
for (const equipment of [['dumbbell'], ['barbell']]) {
  for (const [name, rawSets] of [
    ['after set 1, the later sets typed in pounds', 1],
    ['after set 3', 3],
  ] as const) {
    test(`a ${equipment[0]} lift switched to pounds ${name} is not marked down`, () => {
      const l = lift('lb', equipment, 20, 60);
      l.exercise.sets = l.exercise.sets.map((set, i) =>
        i < rawSets ? { ...set, weight: String(l.bar) } : set,
      );
      const body = uploaded(l);
      const shown = body.plannedWeights.at(-1)!;
      assert.deepEqual(body.plannedWeights, [0, 1, 2].map((i) => (i < rawSets ? l.bar : shown)));
      if (rawSets === 3) {
        assert.equal(serverEstimate(body), serverEstimate(body, [l.bar, l.bar, l.bar]));
      }
      assert.equal(exerciseResult(l.workout, l.exercise).estimate, serverEstimate(body));
    });
  }
}

test('a queued workout holding the raw kg weight typed with a comma keeps its raw plan', () => {
  const l = lift('lb', ['dumbbell'], 20, 60);
  l.exercise.sets = l.exercise.sets.map((set) => ({ ...set, weight: String(l.bar).replace('.', ',') }));
  const queued = JSON.parse(JSON.stringify(l.workout)) as typeof l.workout;
  assert.deepEqual(mutationFor(queued, { id: l.exercise.logId, domain: 'workout_log', exerciseId: l.exercise.id }).payload,
    mutationFor(l.workout, { id: l.exercise.logId, domain: 'workout_log', exerciseId: l.exercise.id }).payload);
  assert.deepEqual(uploaded({ ...l, workout: queued }).plannedWeights, [l.bar, l.bar, l.bar]);
});

// Sets done at the shown weight, at the raw kg weight and in between, with plans that differ set to
// set: some convertible, some not. Nothing may score above the raw plan.
test('a pounds lift with mixed sets never scores above its raw plan', () => {
  let cases = 0;
  for (const equipment of [['dumbbell'], ['barbell']]) {
    for (let basis = 5; basis <= 260; basis += 3.75) {
      for (let percent = 35; percent <= 100; percent += 5) {
        const l = lift('lb', equipment, basis, percent);
        const other = lift('lb', equipment, basis, percent - 5);
        const weights = [l.done, l.bar, other.bar];
        for (let turn = 0; turn < 3; turn += 1) {
          l.exercise.sets = l.exercise.sets.map((set, i) => ({
            ...set,
            planned: i === 1 ? other.planned : l.planned,
            plannedWeight: i === 1 ? other.bar : l.bar,
            weight: String(weights[(i + turn) % 3]),
          }));
          const body = uploaded(l);
          const raw = serverEstimate(body, [l.bar, other.bar, l.bar]);
          const now = serverEstimate(body);
          assert.ok(now <= raw, `${equipment[0]} ${basis} kg at ${percent}%, turn ${turn}: ${now} over ${raw}`);
          assert.equal(exerciseResult(l.workout, l.exercise).estimate, now);
          cases += 1;
        }
      }
    }
  }
  assert.ok(cases > 5000);
});

test('a kilogram lift uploads its raw plan and keeps its estimate', () => {
  for (const [equipment, basis, percent] of [
    [['dumbbell'], 37.5, 20],
    [['barbell'], 100, 53],
    [['dumbbell'], 6, 30],
  ] as const) {
    const l = lift('kg', [...equipment], basis, percent);
    const body = uploaded(l);
    assert.equal(JSON.stringify(body.plannedWeights), JSON.stringify([l.bar, l.bar, l.bar]));
    assert.equal(exerciseResult(l.workout, l.exercise).estimate, serverEstimate(body));
  }
});

// A workout finished before the update waits in the phone's journal with its raw plan and is converted
// only as the upload is built, so it is converted once however often it is sent.
test('a set saved by the earlier build is converted once, at upload, and never on the phone', () => {
  const l = lift('lb', ['dumbbell'], 37.5, 20);
  const restored = { ...l, workout: JSON.parse(JSON.stringify(l.workout)) as typeof l.workout };
  restored.exercise = restored.workout.exercises[0];
  const first = uploaded(restored);
  assert.deepEqual(uploaded(restored), first, 'a retry sends the same body');
  assert.deepEqual(first.plannedWeights, [1, 2, 3].map(() => lbsToKg(17.5)));
  assert.ok(restored.exercise.sets.every((set) => set.plannedWeight === 7.5), 'the set keeps its raw plan');
  assert.equal(uploadedPlannedWeight({ plannedWeight: lbsToKg(17.5) }, 'lb'), lbsToKg(17.5));
});
