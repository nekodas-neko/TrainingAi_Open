import assert from 'node:assert/strict';
import { test } from 'node:test';
import { historySchema } from '../src/features/workouts/data/models.ts';
import { lastNormalSession, swappedSet } from '../src/features/workouts/logging/swap-plan.ts';
import type { WorkoutExercise, WorkoutRecord, WorkoutSet } from '../src/features/workouts/logging/workout.ts';

// #5066: a swapped-in "plus one" lift reads a planned extra rep from what its history sets were planned
// for. Made-up numbers.
function shown(reps: number[], plannedReps?: (number | null)[]) {
  const answer = historySchema.parse({
    exerciseType: 'bodyweight',
    entries: [{
      date: '2026/11/01 10:00', sessionName: 'A', sets: reps.length, weightKg: reps.map(() => 0), reps,
      ...(plannedReps ? { plannedReps } : {}),
      estimated1rm: null, volume: null, isDeload: false, rpeDelta: null,
    }],
  });
  const sets = reps.map((_, i) => ({
    id: `set-${i}`,
    planned: { number: i + 1, reps: 8, percent: 60, restSeconds: 90 },
    reps: '8', rpe: null, rpeSource: null,
  })) as unknown as WorkoutSet[];
  const plan = swappedSet(
    { intensityMode: 'normal', phase: null } as unknown as WorkoutRecord,
    { name: 'Curl', lastSetMode: 'plus1', sets } as unknown as WorkoutExercise,
    sets.at(-1)!,
    { name: 'Test bridge', exerciseType: 'bodyweight' },
    lastNormalSession(answer.entries),
  );
  return [plan.planned!.reps, plan.reps];
}

test('a two-set history that was “plus one” plans the planned figure and shows the extra once', () => {
  assert.deepEqual(shown([15, 16], [15, 15]), [15, '16']);
});

test('a last set that rose on its own keeps its own number', () => {
  assert.deepEqual(shown([12, 12, 13], [13, 13, 13]), [13, '14']);
  assert.deepEqual(shown([12, 12, 13], [8, 8, 8]), [13, '14']);
});

test('without stored plans, the earlier rule stands', () => {
  assert.deepEqual(shown([15, 15, 16]), [15, '16']);
  assert.deepEqual(shown([15, 15, 16], [null, null, null]), [15, '16']);
  assert.deepEqual(shown([15, 16]), [16, '17']);
});
