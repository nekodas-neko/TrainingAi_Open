import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCatalog } from '../src/features/workouts/catalog.ts';
import { createWorkout, type WorkoutExercise, type WorkoutRecord } from '../src/features/workouts/logging/workout.ts';
import {
  SHARE_LIFT_LIMIT,
  workoutShareLiftLines,
} from '../src/features/workouts/logging/summary.ts';
import { loggingFixture, programId } from './logging-fixture.ts';

// #4878 item 1: the finished workout's share text lists the lifts after the totals line.

let seq = 1;
const uuid = () => `48780000-0000-4000-8000-${String(seq++).padStart(12, '0')}`;

function base(): WorkoutRecord {
  const f = loggingFixture();
  const session = buildCatalog(f.meta, f.next, f.all, f.reader).program!.sessions[0];
  return createWorkout(session, programId, 'Australia/Brisbane', false, Date.parse('2026-11-08T08:00:00Z'), uuid);
}

function lift(
  template: WorkoutExercise,
  name: string,
  sets: Array<[string, string]>,
  over: Partial<WorkoutExercise> = {},
): WorkoutExercise {
  return {
    ...template,
    id: uuid(),
    name,
    retired: false,
    skipped: false,
    ...over,
    sets: sets.map(([weight, reps], i) => ({
      ...template.sets[0],
      id: uuid(),
      weight,
      reps,
      startedAt: 1_800_000_000_000 + i * 1000,
      completedAt: 1_800_000_000_500 + i * 1000,
    })),
  };
}

function session(build: (t: WorkoutExercise) => WorkoutExercise[]): WorkoutRecord {
  const w = base();
  return { ...w, exercises: build(w.exercises[0]) };
}

test('three lifts give three lines, in session order, with the load printed once', () => {
  const w = session((t) => [
    lift(t, 'Back squat', [['100', '5'], ['100', '5'], ['100', '5']]),
    lift(t, 'Bench press', [['60', '8'], ['60', '8']]),
    lift(t, 'Row', [['50', '10'], ['50', '9'], ['50', '8']]),
  ]);
  assert.deepEqual(workoutShareLiftLines(w, {}), [
    'Back squat: 3 × 5 at 100 kg',
    'Bench press: 2 × 8 at 60 kg',
    'Row: 10, 9, 8 at 50 kg',
  ]);
});

test('differing loads keep a load on every set', () => {
  const w = session((t) => [lift(t, 'Deadlift', [['100', '5'], ['120', '3']])]);
  assert.deepEqual(workoutShareLiftLines(w, {}), ['Deadlift: 100 kg × 5 reps, 120 kg × 3 reps']);
});

test('a lift logged in lb is shared in lb', () => {
  const w = session((t) => [lift(t, 'Back squat', [['100', '5'], ['100', '5']])]);
  const units = { [w.exercises[0].id]: 'lb' as const };
  assert.deepEqual(workoutShareLiftLines(w, units), ['Back squat: 2 × 5 at 220.5 lb']);
});

test('a skipped or retired lift, or one with no recorded set, is left out', () => {
  const w = session((t) => {
    const unrecorded = lift(t, 'Curl', [['20', '10']]);
    unrecorded.sets = unrecorded.sets.map((set) => ({ ...set, completedAt: null }));
    return [
      lift(t, 'Back squat', [['100', '5']]),
      lift(t, 'Lunge', [['40', '8']], { skipped: true }),
      lift(t, 'Press', [['40', '8']], { retired: true }),
      unrecorded,
    ];
  });
  assert.deepEqual(workoutShareLiftLines(w, {}), ['Back squat: 1 × 5 at 100 kg']);
});

test('a bodyweight lift with no added load shows reps alone', () => {
  const w = session((t) => [lift(t, 'Pull-up', [['0', '8'], ['0', '8']], { exerciseType: 'bodyweight' })]);
  assert.deepEqual(workoutShareLiftLines(w, {}), ['Pull-up: 2 × 8 reps']);
});

test('more than ten lifts list ten, then "+N more"', () => {
  const w = session((t) =>
    Array.from({ length: SHARE_LIFT_LIMIT + 3 }, (_, i) => lift(t, `Lift ${i + 1}`, [['50', '5']])),
  );
  const lines = workoutShareLiftLines(w, {});
  assert.equal(lines.length, SHARE_LIFT_LIMIT + 1);
  assert.equal(lines[0], 'Lift 1: 1 × 5 at 50 kg');
  assert.equal(lines[SHARE_LIFT_LIMIT - 1], 'Lift 10: 1 × 5 at 50 kg');
  assert.equal(lines.at(-1), '+3 more');
});

test('a re-logged lift reads its unit where the store saves it, under the original id', () => {
  const original = '48780000-0000-4000-8000-00000000aaaa';
  const w = session((t) => [lift(t, 'Back squat', [['100', '5'], ['100', '5']], { relogOf: original })]);
  assert.deepEqual(workoutShareLiftLines(w, { [original]: 'lb' }), ['Back squat: 2 × 5 at 220.5 lb']);
});
