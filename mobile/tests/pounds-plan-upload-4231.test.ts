import assert from 'node:assert/strict';
import { test } from 'node:test';
import { estimateOneRm, withPrescribedBars } from '@trainingai/shared/1rm';
import { lbsToKg } from '@trainingai/shared/workout/units';
import { exerciseResult } from '../src/features/workouts/logging/summary.ts';
import { prescribedWeight } from '../src/features/workouts/logging/targets.ts';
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
