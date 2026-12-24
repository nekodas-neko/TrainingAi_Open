import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lbsToKg } from '@trainingai/shared/workout/units';
import { droppedLoad, mroundCut, mroundStep, weightStepFor } from '@trainingai/shared/workout/load-rounding';
import { computeRpeAdjustment } from '@trainingai/shared/ai-periodization/autoregulation';
import { createWorkout } from '../src/features/workouts/logging/workout.ts';
import { droppedKg, loadSuggestion } from '../src/features/workouts/logging/targets.ts';
import { loggingFixture, programId } from './logging-fixture.ts';

// #4230: a suggested drop on a pounds lift rounds DOWN to the next lower 2.5 lb, so a small cut on a
// light dumbbell still shows. Planned and increased weights keep rounding up (#4072).
const f = loggingFixture();
const T = Date.UTC(2026, 10, 23, 2);
function suggestion(weightKg: number, unit: 'kg' | 'lb') {
  const workout = createWorkout(f.session, programId, null, true, T, f.uuid);
  workout.isBaseline = false;
  const exercise = { ...workout.exercises[0], exerciseType: 'weighted' as const, weightUnit: unit };
  const [first, second] = exercise.sets;
  exercise.sets = [
    { ...first, weight: String(weightKg), reps: String(first.planned!.reps - 1), rpe: 10, rpeSource: 'rated' as const, startedAt: T, completedAt: T + 40_000 },
    { ...second, weight: String(weightKg), completedAt: null, suggestionHandled: false },
    ...exercise.sets.slice(2),
  ];
  return loadSuggestion(workout, exercise, exercise.sets[1]);
}

test('droppedLoad rounds a pounds drop down and leaves kg alone', () => {
  assert.equal(droppedLoad(lbsToKg(21.4), 'lb').value, 20);
  assert.equal(droppedLoad(lbsToKg(20), 'lb').value, 20, 'a drop already on a step stays');
  assert.equal(droppedLoad(lbsToKg(22.4), 'lb').value, 20);
  assert.equal(droppedLoad(lbsToKg(21.4), 'lb').kg, lbsToKg(20));
  assert.deepEqual(droppedLoad(11.25, 'kg'), { value: 11.25, kg: 11.25 });
  assert.equal(droppedKg(lbsToKg(21.4), 'lb'), lbsToKg(20));
});

test('a 22.5 lb dumbbell still gets a visible drop suggestion', () => {
  const lb = suggestion(lbsToKg(22.5), 'lb');
  assert.ok(lb, 'a drop shows');
  // A 5-10% cut of 22.5 lb is 20.25-21.4 lb: it reads 20 lb, not 22.5 lb again.
  assert.ok(Math.abs(lb.weightKg - lbsToKg(20)) < 1e-9);
});

test('a kg lift keeps its kilogram suggestion', () => {
  const kg = suggestion(11.25, 'kg');
  assert.ok(kg && kg.weightKg < 11.25);
});

test('a drop never reaches 0 lb: a 2.5 lb lift gets no suggestion, and droppedLoad floors at one step', () => {
  assert.equal(suggestion(lbsToKg(2.5), 'lb'), null);
  assert.equal(droppedLoad(lbsToKg(2.4), 'lb').value, 2.5);
  assert.equal(droppedLoad(lbsToKg(1), 'lb').value, 2.5);
});

// #5040: a kg cut lands on the plate step at or below it, never back up on a heavier one.
test('a kg drop rounds down to the plate step', () => {
  const planned = createWorkout(f.session, programId, null, true, T, f.uuid).exercises[0].sets[0].planned!.reps;
  const { pctMultiplier } = computeRpeAdjustment(
    { role: 'primary', rpeDelta: 3, rm1Trend: 'flat', repCompletionRate: (planned - 1) / planned },
    { phase: 'normal', currentReps: planned, band: { repMin: planned, repMax: planned } },
  );
  let below = 0;
  for (let weight = 20; weight <= 200; weight += 2.5) {
    const cut = weight * pctMultiplier;
    const step = weightStepFor(f.session.exercises[0].equipment);
    const nearest = mroundStep(cut, step);
    const got = suggestion(weight, 'kg');
    assert.ok(got, `${weight} kg offers a drop`);
    assert.ok(got.weightKg <= cut + 1e-9 && got.weightKg < weight, `${weight} kg is cut`);
    assert.ok(nearest - got.weightKg <= step + 1e-9, `${weight} kg is at most a step below the nearest`);
    if (got.weightKg < nearest) below += 1;
  }
  assert.ok(below > 0, 'some loads used to round back up');
});

test('a kg drop never goes under the smallest bar', () => {
  assert.equal(suggestion(5, 'kg'), null);
});

test('rounding down never adds a barbell cut under the empty bar', () => {
  // 19 kg is nearest to the 20 kg bar, so there was nothing to suggest, and there still is not.
  assert.equal(mroundCut(19, ['barbell']), 20);
  // A cut the nearest step already took under the bar stays as it was.
  assert.equal(mroundCut(18.6, ['barbell']), 17.5);
  // Above the bar, and off the barbell, a cut still rounds down.
  assert.equal(mroundCut(24, ['barbell']), 22.5);
  assert.equal(mroundCut(19, ['dumbbell']), 18.75);
});

