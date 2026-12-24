import { plural } from '@trainingai/shared/format/plural';
import {
  expectedRpePrefill,
  expectedRpe as expectedSetRpe,
} from '@trainingai/shared/ai-periodization/expected-rpe';
import { computeRpeAdjustment, loadCutPhase } from '@trainingai/shared/ai-periodization/autoregulation';
import {
  MAX_BAR_KG,
  barIsCapped,
  droppedLoad,
  LB_PLAN_STEP,
  initialSetWeight,
  mroundStep,
  mroundCut,
  mroundStepUp,
  plannedLoad,
  prescribedBar,
  weightStepFor,
} from '@trainingai/shared/workout/load-rounding';
import { kgToLbs } from '@trainingai/shared/workout/units';
import { MAX_BAR_ROUNDING_KG } from '@trainingai/shared/1rm';
import type { ExercisePreview, SetPreview } from '../catalog';
import type { WorkoutExercise, WorkoutRecord, WorkoutSet } from './workout';
import { loadLabel, oneRmTextIn } from './preferences';

export function weightStep(equipment: string[] = []) {
  return weightStepFor(equipment);
}

export function roundLoad(value: number, step: number, up = false) {
  return up ? mroundStepUp(value, step) : mroundStep(value, step);
}

export function prescribedWeight(
  exercise: Pick<ExercisePreview, 'exerciseType' | 'estimated1rm' | 'equipment'>,
  planned: SetPreview | null,
) {
  return exercise.exerciseType === 'weighted' && planned
    ? prescribedBar(exercise.estimated1rm, planned.percent, exercise.equipment)
    : null;
}

export function initialWeight(
  exercise: Pick<
    ExercisePreview,
    'exerciseType' | 'estimated1rm' | 'equipment' | 'target80' | 'latestWeight'
  >,
  planned: SetPreview | null,
) {
  return initialSetWeight(exercise, prescribedWeight(exercise, planned));
}

/** #4072: a planned or suggested weight (kg) as the lift's unit reads it: a pound lift rounds up to a
 *  real 2.5 lb dumbbell, a kilogram lift is unchanged. Returns the kg it stands for. */
export function plannedKg(kg: number, unit: 'kg' | 'lb' = 'kg') {
  return plannedLoad(kg, unit).kg;
}

/** #4230: a suggested DROP (kg) as the lift's unit reads it: a pound lift rounds down to the next
 *  lower 2.5 lb so a real cut always shows; a kilogram lift is unchanged. Returns the kg. */
export function droppedKg(kg: number, unit: 'kg' | 'lb' = 'kg') {
  return droppedLoad(kg, unit).kg;
}

/**
 * #4231: a set's planned weight as it is uploaded and scored: the kg of the weight the phone showed
 * for a lift logged in `unit`. The upload and the phone's own summary both read it, so they give one
 * estimate. The set keeps its raw plan.
 */
export function uploadedPlannedWeight(set: Pick<WorkoutSet, 'plannedWeight'>, unit: 'kg' | 'lb') {
  return set.plannedWeight === null ? null : plannedKg(set.plannedWeight, unit);
}

/** A set's planned weight (kg) as the screen shows it: in the unit its field was filled in (#5092). */
export function shownPlannedKg(
  exercise: Pick<WorkoutExercise, 'weightUnit'>,
  set: Pick<WorkoutSet, 'plannedWeight' | 'shownUnit'>,
) {
  return uploadedPlannedWeight(set, set.shownUnit ?? exercise.weightUnit);
}

/**
 * The planned weights a lift's recorded sets are scored against, decided set by set, each in the unit
 * it was shown in (`shownUnit`, else the lift's). A set keeps its
 * raw plan in two cases, both so that its estimate cannot come out above the raw plan's:
 * - it was done at exactly that kg weight (the unit was switched to pounds after the sets were filled
 *   in, or an earlier build stored it), so a higher plan would read it as a shortfall;
 * - the pound weight is more than `MAX_BAR_ROUNDING_KG` over the set's percentage of the basis, which
 *   the server reads as not coming from that basis, scoring the percentage alone.
 */
export function uploadedPlannedWeights(
  exercise: Pick<WorkoutExercise, 'estimated1rm' | 'weightUnit'>,
  recorded: readonly WorkoutSet[],
) {
  const basis = exercise.estimated1rm;
  return recorded.map((set) => {
    const shown = shownPlannedKg(exercise, set);
    const liftedRaw = Number(set.weight.trim().replace(',', '.')) === set.plannedWeight;
    const overshoots =
      basis !== null &&
      shown !== null &&
      set.planned !== null &&
      shown - (basis * set.planned.percent) / 100 > MAX_BAR_ROUNDING_KG + 1e-6;
    return liftedRaw || overshoots ? set.plannedWeight : shown;
  });
}

/** The weight a set opens on for a lift logged in `unit` (#4072). */
export function initialWeightIn(
  exercise: Parameters<typeof initialWeight>[0],
  planned: SetPreview | null,
  unit: 'kg' | 'lb' = 'kg',
) {
  return plannedKg(initialWeight(exercise, planned), unit);
}

const sameLoad = (a: string, b: string) => Math.abs(Number(a) - Number(b)) < 1e-6;

/**
 * The exercise logged in `unit` (#4072): its sets that have not started and still hold the weight
 * they were filled in with are filled in again from the plan in that unit. Once a set is recorded
 * the unit only changes how loads read, never what a set is waiting on: each set then remembers the
 * unit its weight was filled in, so its plan is still uploaded as it was shown (#5031).
 */
export function withWeightUnit(exercise: WorkoutExercise, unit: 'kg' | 'lb'): WorkoutExercise {
  if (exercise.sets.some((set) => set.completedAt !== null)) {
    return {
      ...exercise,
      weightUnit: unit,
      sets: exercise.sets.map((set) => ({ ...set, shownUnit: set.shownUnit ?? exercise.weightUnit })),
    };
  }
  return {
    ...exercise,
    weightUnit: unit,
    sets: exercise.sets.map(({ shownUnit: _refilled, ...set }) => {
      // #5102: a weight left blank was never filled from a plan, and a change of unit invents none.
      if (set.filledWeight == null || set.filledWeight === '' || !sameLoad(set.weight, set.filledWeight)) {
        return set;
      }
      const weight = String(initialWeightIn(exercise, set.planned, unit));
      return { ...set, weight, filledWeight: weight };
    }),
  };
}

/** The "% of 1RM" workings of a ramp-up row, in the lift's unit. */
export function rampLoadLabel(
  workingKg: number,
  pct: number,
  exercise: Pick<WorkoutExercise, 'equipment' | 'weightUnit'>,
) {
  const raw = roundLoad((workingKg * pct) / 100, weightStep(exercise.equipment));
  return exercise.weightUnit === 'lb'
    ? loadLabel(plannedKg((workingKg * pct) / 100, 'lb'), 'lb')
    : `${raw} kg`;
}

export function expectedRpe(percent?: number, reps?: number) {
  return expectedRpePrefill(percent, reps);
}

export function isAmrap(
  workout: WorkoutRecord,
  exercise: WorkoutExercise,
  index: number,
) {
  return (
    workout.isBaseline ||
    (exercise.lastSetMode === 'amrap' && index === exercise.sets.length - 1)
  );
}

/** A bodyweight set with no load added or taken off: the card shows reps alone. */
export function isUnloadedSet(
  exercise: Pick<WorkoutExercise, 'exerciseType'>,
  set: Pick<WorkoutSet, 'weight'>,
) {
  return exercise.exerciseType === 'bodyweight' && Number(set.weight) === 0;
}

// "1 rep", "8 reps". A rep count still being typed (blank) keeps the old "<text> reps".
function repsLabel(reps: string | number) {
  const n = Number(reps);
  return String(reps).trim() !== '' && Number.isFinite(n) ? plural(n, 'rep', 'reps') : `${reps} reps`;
}

export function formatSetLoad(
  exercise: Pick<WorkoutExercise, 'exerciseType'> & Partial<Pick<WorkoutExercise, 'weightUnit'>>,
  set: Pick<WorkoutSet, 'weight' | 'reps'>,
) {
  if (isUnloadedSet(exercise, set)) {
    return repsLabel(set.reps);
  }
  const prefix =
    exercise.exerciseType === 'bodyweight' && Number(set.weight) > 0 ? '+' : '';
  return `${prefix}${loadLabel(set.weight, exercise.weightUnit)} × ${repsLabel(set.reps)}`;
}

/**
 * Last time's sets on one line (#4346): equal loads collapse to "68 kg × 8, 8, 7", so the unit is
 * printed once. Loads that differ keep a load on every set.
 */
export function formatLastSets(
  exercise: Pick<WorkoutExercise, 'exerciseType'> & Partial<Pick<WorkoutExercise, 'weightUnit'>>,
  weights: readonly number[],
  reps: readonly number[],
) {
  const sets = reps.map((r, index) => ({
    weight: String(weights[index] ?? weights.at(-1) ?? 0),
    reps: String(r),
  }));
  if (sets.length === 0) {
    return '';
  }
  if (sets.every((set) => set.weight === sets[0].weight)) {
    const counts = sets.map((set) => set.reps).join(', ');
    if (isUnloadedSet(exercise, sets[0])) {
      return `${counts} reps`;
    }
    const first = formatSetLoad(exercise, sets[0]);
    return `${first.slice(0, first.lastIndexOf(' × '))} × ${counts}`;
  }
  return sets.map((set) => formatSetLoad(exercise, set)).join(', ');
}

// #4061: this only fires after a rated set. Preview's set card no longer has an RPE row, so for new
// sets it does not appear; whether it should come back is #4068.
export function loadSuggestion(
  workout: WorkoutRecord,
  exercise: WorkoutExercise,
  set: WorkoutSet,
) {
  const index = exercise.sets.findIndex((item) => item.id === set.id);
  const previous = exercise.sets[index - 1];
  const weight = Number(set.weight);
  if (
    exercise.exerciseType === 'bodyweight' ||
    set.suggestionHandled ||
    set.completedAt !== null ||
    !previous?.completedAt ||
    previous.rpe === null ||
    previous.rpeSource !== 'rated' ||
    Number(previous.reps) <= 0 ||
    !previous.planned?.reps ||
    !Number.isFinite(weight) ||
    weight <= 0
  ) {
    return null;
  }
  const adjustment = computeRpeAdjustment(
    {
      role: 'primary',
      rpeDelta:
        previous.rpe - expectedSetRpe(previous.planned.percent, Number(previous.reps)),
      rm1Trend: 'flat',
      repCompletionRate: Number(previous.reps) / previous.planned.reps,
    },
    {
      phase: loadCutPhase({
        isBaseline: workout.isBaseline,
        isDeload: workout.intensityMode === 'deload',
      }),
      currentReps: previous.planned.reps,
      band: { repMin: previous.planned.reps, repMax: previous.planned.reps },
    },
  );
  // A drop that would reach 0 lb is no suggestion at all (#4230).
  if (
    exercise.weightUnit === 'lb' &&
    kgToLbs(weight * adjustment.pctMultiplier) < LB_PLAN_STEP
  ) {
    return null;
  }
  const weightKg =
    exercise.weightUnit === 'lb'
      ? droppedKg(weight * adjustment.pctMultiplier, 'lb')
      : mroundCut(weight * adjustment.pctMultiplier, exercise.equipment);
  return adjustment.note && adjustment.pctMultiplier < 1 && weightKg < weight
    ? { weightKg, note: adjustment.note }
    : null;
}

export function cappedTarget(
  exercise: Pick<WorkoutExercise, 'exerciseType' | 'estimated1rm' | 'equipment'>,
  set: WorkoutSet,
) {
  if (exercise.exerciseType === 'bodyweight' || !exercise.estimated1rm || !set.planned)
    return null;
  return barIsCapped((exercise.estimated1rm * set.planned.percent) / 100)
    ? MAX_BAR_KG
    : null;
}

export function loadBasis(exercise: WorkoutExercise, set: WorkoutSet) {
  if (exercise.exerciseType === 'bodyweight') {
    return 'Bodyweight reps; positive load is added weight and negative load is assistance. Strength is a rep-max estimate.';
  }
  const lb = exercise.weightUnit === 'lb';
  const step = lb ? '2.5 lb' : `${weightStep(exercise.equipment)} kg`;
  const basis =
    set.plannedWeight !== null && exercise.estimated1rm !== null && set.planned
      ? `Suggested from the previous strength estimate (${oneRmTextIn(exercise.estimated1rm, exercise.exerciseType, exercise.weightUnit)}), prescribed ${set.planned.percent}%, rounded up to ${step} increments.`
      : exercise.target80 !== null || exercise.estimated1rm !== null
        ? `Suggested from the saved strength target, rounded to ${step} increments.`
        : exercise.latestWeight !== null
          ? `Starting suggestion from the last saved load (${loadLabel(exercise.latestWeight, exercise.weightUnit)}), rounded to ${lb ? '2.5 lb increments, rounded up' : 'equipment increments'}.`
          : 'Default starting load; no personalised strength or previous-load basis is available. Choose a suitable load.';
  return `${basis} Your edits change this workout's entered load; the original prescription stays saved.`;
}
