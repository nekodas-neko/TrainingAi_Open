import assert from 'node:assert/strict';
import { test } from 'node:test';
import { entryVolume } from '../src/features/workouts/logging/summary.ts';
import { overlayHistory } from '../src/features/workouts/data/HistoryOutbox.ts';

// #4255. A pull-up session showed about 0 volume in the history list because the phone re-summed
// the raw set weights (0 for an unloaded bodyweight set), while the server's stored volume prices
// the set by body mass. The list now reads the stored figure.
const pullUps = { setWeights: [0, 0, 0], reps: [8, 8, 6], volume: 1760 };

test('history volume reads the stored figure for a bodyweight session', () => {
  assert.equal(entryVolume(pullUps), 1760);
});

test('history volume falls back to the raw weights when no stored figure came with the entry', () => {
  assert.equal(entryVolume({ setWeights: [60, 60], reps: [5, 5] }), 600);
  assert.equal(entryVolume({ ...pullUps, volume: null }), 0);
});

test('an edit drops a stored volume it made stale', () => {
  const [edited] = overlayHistory(
    [{ exerciseLogId: 'l1', workoutSessionId: 's1', ...pullUps }],
    [
      {
        domain: 'exercise_log_edit',
        payload: { exerciseLogId: 'l1', weights: [5, 5], reps: [8, 8] },
      } as never,
    ],
  );
  assert.equal(edited.volume, null);
  assert.equal(entryVolume(edited), 80);
});
