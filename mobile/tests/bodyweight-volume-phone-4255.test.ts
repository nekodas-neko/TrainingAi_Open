import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bodyweightSetLoadKg } from '@trainingai/shared/workout/bodyweight-load';
import { entryVolume, exerciseVolume, workoutResult } from '../src/features/workouts/logging/summary.ts';
import { dayHistory } from '../src/features/workouts/data/workout-view.ts';
import { localRecap } from '../src/features/workouts/logging/local-recap.ts';
import type { WorkoutRecord } from '../src/features/workouts/logging/workout.ts';

// #4255 review round 1. An unsynced pull-up session showed about 0 volume on the phone (the
// recap, the finish summary, the day entry) because the raw set weights are 0. All three now price
// the set by the latest weigh-in on the phone, as the server does at upload.
const BODY_KG = 80; // made-up weigh-in
const weights = [0, 0, 0];
const reps = [8, 8, 6];
const expected = (BODY_KG * 1.0) * (8 + 8 + 6); // pull-up factor 1.0

function set(id: string, weight: number, repCount: number) {
  return {
    id,
    completedAt: Date.UTC(2026, 0, 5, 12),
    startedAt: null,
    restAfterSec: null,
    rpe: null,
    rpeSource: null,
    planned: null,
    plannedWeight: null,
    weight: String(weight),
    reps: String(repCount),
  };
}

function session(exerciseType: 'bodyweight' | 'weighted', name: string, w: number[], r: number[]) {
  return {
    id: 'ws1',
    date: '2026-01-05',
    status: 'completed',
    sessionName: 'Pull day',
    sessionId: 'sess1',
    startedAt: Date.UTC(2026, 0, 5, 11),
    completedAt: Date.UTC(2026, 0, 5, 12),
    pausedMs: 0,
    pending: ['x'],
    syncedAt: null,
    warmupEndedAt: null,
    isBaseline: false,
    wasOverride: false,
    intensityMode: null,
    exercises: [
      {
        id: 'ex1',
        logId: 'log1',
        name,
        exerciseType,
        muscles: [],
        sets: w.map((x, i) => set(`s${i}`, x, r[i])),
      },
    ],
  } as unknown as WorkoutRecord;
}

test('exerciseVolume prices a bodyweight set by body mass', () => {
  assert.equal(exerciseVolume(weights, reps, { name: 'Pull-Up', bodyweightKg: BODY_KG }), expected);
});

test('with no weigh-in the fallback matches the server (added weight only)', () => {
  const serverFallback = [0, 0, 0].map((w) => bodyweightSetLoadKg('Pull-Up', null, w));
  assert.deepEqual(serverFallback, [0, 0, 0]);
  assert.equal(exerciseVolume(weights, reps, { name: 'Pull-Up', bodyweightKg: null }), 0);
  // Added plate still counts; assistance never goes below zero, as on the server.
  assert.equal(exerciseVolume([10, -50], [5, 5], { name: 'Pull-Up', bodyweightKg: null }), 50);
});

test('an unsynced pull-up session shows the body-mass volume on the summary', () => {
  const workout = session('bodyweight', 'Pull-Up', weights, reps);
  assert.equal(workoutResult(workout, BODY_KG).loadVolume, expected);
});

test('an unsynced pull-up session shows the body-mass volume on the day entry', () => {
  const workout = session('bodyweight', 'Pull-Up', weights, reps);
  const [entry] = dayHistory('2026-01-05', [], [workout], [], Date.now(), BODY_KG);
  assert.equal(entryVolume(entry, BODY_KG), expected);
});

test('an edited bodyweight entry (stored volume dropped) is re-priced by body mass', () => {
  assert.equal(
    entryVolume({ name: 'Pull-Up', exerciseType: 'bodyweight', volume: null, setWeights: [0, 0], reps: [5, 5] }, BODY_KG),
    800,
  );
});

test('a stored volume is kept when present', () => {
  assert.equal(
    entryVolume({ name: 'Pull-Up', exerciseType: 'bodyweight', volume: 1760, setWeights: [0], reps: [8] }, BODY_KG),
    1760,
  );
});

test('a weighted session is unchanged', () => {
  const workout = session('weighted', 'Bench Press', [60, 60], [5, 5]);
  assert.equal(workoutResult(workout, BODY_KG).loadVolume, 600);
  assert.equal(workoutResult(workout).loadVolume, 600);
  const [entry] = dayHistory('2026-01-05', [], [workout], [], Date.now(), BODY_KG);
  assert.equal(entryVolume(entry, BODY_KG), 600);
});

test('the phone recap prices a bodyweight exercise by body mass', () => {
  const workout = session('bodyweight', 'Pull-Up', weights, reps);
  const priced = localRecap(workout, [workout], BODY_KG);
  const unpriced = localRecap(workout, [workout], null);
  assert.equal(typeof priced === 'string' || priced === null, true);
  assert.notEqual(priced, unpriced);
});
