import { formatKcal, formatVolumeKg } from '@trainingai/shared/format/number';
import { beatsPersonalRecord, bestSetOneRm, estimateOneRm, withPrescribedBars } from '@trainingai/shared/1rm';
import { computeSetAggregates } from '@trainingai/shared/workout/set-aggregates';
import { bodyweightSetLoadKg } from '@trainingai/shared/workout/bodyweight-load';
import { setValues, type WorkoutExercise, type WorkoutRecord } from './workout';
import { loadLabel, weightUnitOf } from './preferences';
import { formatSetLoad, isUnloadedSet, uploadedPlannedWeight } from './targets';

/**
 * One exercise's volume in kg, as the server stores it: `computeSetAggregates`, rounded to 0.1.
 * The finish screen and the history list both read this, so they show the figure that is saved
 * (#3756). An assisted set's negative weight subtracts, because that is what the stored figure does.
 */
export function exerciseVolume(
  weights: readonly number[],
  reps: readonly number[],
  /**
   * A bodyweight exercise, priced as the server prices it (`logExerciseCore`): body mass times the
   * movement's share, plus the added weight. `bodyweightKg` is the latest weigh-in on this phone,
   * or null when there is none, which then reads exactly as the server does with no weigh-in.
   */
  bodyweight?: { name: string; bodyweightKg: number | null | undefined },
) {
  if (!weights.length || !reps.length) return 0;
  const priced = bodyweight
    ? weights.map((weight) =>
        bodyweightSetLoadKg(bodyweight.name, bodyweight.bodyweightKg, weight),
      )
    : [...weights];
  return computeSetAggregates(priced, [...reps]).volume;
}

/**
 * A history entry's volume. The stored figure when the entry carries one, because the server prices
 * a bodyweight set by body mass and the raw weights alone read a pull-up session as about 0 (#4255).
 * An entry with no stored volume (a cached payload, or one edited on this device and not yet
 * re-read) falls back to the raw weights.
 */
export function entryVolume(
  entry: {
    volume?: number | null;
    name?: string;
    exerciseType?: string | null;
    setWeights: readonly number[];
    reps: readonly number[];
  },
  bodyweightKg: number | null | undefined = null,
) {
  return (
    entry.volume ??
    exerciseVolume(
      entry.setWeights,
      entry.reps,
      entry.exerciseType === 'bodyweight' && entry.name
        ? { name: entry.name, bodyweightKg }
        : undefined,
    )
  );
}

export function exerciseResult(
  workout: WorkoutRecord,
  exercise: WorkoutExercise,
  bodyweightKg: number | null | undefined = null,
) {
  const recorded = exercise.sets.filter((set) => set.completedAt !== null);
  const values = recorded.flatMap((set) => {
    try {
      return [setValues(set)];
    } catch {
      return [];
    }
  });
  const estimate =
    values.length === recorded.length &&
    values.length &&
    (!exercise.deloaded || workout.isBaseline)
      ? estimateOneRm(
          values.map((set) => ({ weightKg: set.weight, reps: set.reps })),
          {
            exerciseType: exercise.exerciseType,
            isBaseline: workout.isBaseline,
            style: withPrescribedBars(
              recorded.every((set) => set.planned !== null)
                ? recorded.map((set) => ({
                    pct: set.planned!.percent,
                    reps: set.planned!.reps,
                    useFor1rm: set.planned!.useFor1rm,
                  }))
                : undefined,
              recorded.map((set) => uploadedPlannedWeight(set, exercise.weightUnit)),
              exercise.estimated1rm,
            ),
          },
        ).estimated1rm
      : null;
  const rated = recorded.filter((set) => set.rpeSource === 'rated' && set.rpe !== null);
  return {
    sets: recorded.length,
    reps: values.reduce((sum, set) => sum + set.reps, 0),
    loadVolume: exerciseVolume(
      values.map((set) => set.weight),
      values.map((set) => set.reps),
      exercise.exerciseType === 'bodyweight' ? { name: exercise.name, bodyweightKg } : undefined,
    ),
    estimate: estimate && estimate > 0 ? estimate : null,
    repMax:
      exercise.exerciseType === 'bodyweight' && values.length
        ? Math.max(...values.map((set) => set.reps))
        : null,
    ratedRpe: rated.length
      ? rated.reduce((sum, set) => sum + set.rpe!, 0) / rated.length
      : null,
  };
}

export function workoutResult(workout: WorkoutRecord, bodyweightKg: number | null | undefined = null) {
  const exercises = workout.exercises.map((exercise) =>
    exerciseResult(workout, exercise, bodyweightKg),
  );
  const sets = workout.exercises.flatMap((exercise) => exercise.sets);
  const timed = sets.filter((set) => set.completedAt !== null && set.startedAt !== null);
  const rests = sets.filter((set) => set.restAfterSec !== null);
  return {
    exercises: new Set(
      workout.exercises
        .filter((exercise) => exercise.sets.some((set) => set.completedAt !== null))
        .map((exercise) => exercise.relogOf ?? exercise.id),
    ).size,
    sets: exercises.reduce((sum, exercise) => sum + exercise.sets, 0),
    reps: exercises.reduce((sum, exercise) => sum + exercise.reps, 0),
    loadVolume: exercises.reduce((sum, exercise) => sum + exercise.loadVolume, 0),
    warmupSeconds:
      workout.warmupEndedAt === null
        ? null
        : Math.max(0, (workout.warmupEndedAt - workout.startedAt) / 1000),
    timedSetSeconds: timed.length
      ? timed.reduce(
          (sum, set) => sum + Math.max(0, (set.completedAt! - set.startedAt!) / 1000),
          0,
        )
      : null,
    restSeconds: rests.length ? rests.reduce((sum, set) => sum + set.restAfterSec!, 0) : null,
  };
}

/**
 * #3671. Whether this exercise's estimate is a new personal record, as the current app's exercise
 * summary badge decides it (`beatsPersonalRecord`, against the all-time record the catalog
 * carried). A deloaded exercise has no estimate, and a deload session's sets never count, baseline
 * excepted, as the server's own record gate.
 */
export function newPersonalRecord(workout: WorkoutRecord, exercise: WorkoutExercise): boolean {
  if (workout.intensityMode === 'deload' && !workout.isBaseline) return false;
  return beatsPersonalRecord(
    exerciseResult(workout, exercise).estimate,
    exercise.allTimePr1rm,
    exercise.estimated1rm,
  );
}

/** The done screen's "Personal Records": each exercise that set one, once, in session order. */
export function personalRecordNames(workout: WorkoutRecord): string[] {
  return [
    ...new Set(
      workout.exercises
        .filter((exercise) => newPersonalRecord(workout, exercise))
        .map((exercise) => exercise.name),
    ),
  ];
}

/**
 * The share line for one record. The text the current app writes, plus (#4878) the figure when the
 * set that set the record is known: "New personal record on Back squat, 100 kg × 5!". `lift` is a
 * weight in kg and its reps; it is printed in the unit the person logs that lift in, and never
 * relative to body weight.
 */
export function personalRecordShareText(
  name: string,
  lift?: { weightKg: number; reps: number; unit?: 'kg' | 'lb' } | null,
) {
  const figure =
    lift && lift.weightKg > 0 && lift.reps > 0
      ? `, ${loadLabel(lift.weightKg, lift.unit ?? 'kg')} × ${lift.reps}`
      : '';
  return `🏆 New personal record on ${name}${figure}! #TrainingAI`;
}

/** The recorded set with the best estimate: the one that set this exercise's record, or null. */
export function personalRecordSet(exercise: WorkoutExercise): { weightKg: number; reps: number } | null {
  let best: { weightKg: number; reps: number } | null = null;
  let bestEstimate = 0;
  for (const set of exercise.sets) {
    if (set.completedAt === null) continue;
    let values: { weight: number; reps: number };
    try {
      values = setValues(set);
    } catch {
      continue;
    }
    const candidate = { weightKg: values.weight, reps: values.reps };
    const estimate = bestSetOneRm([candidate], { exerciseType: exercise.exerciseType });
    if (estimate > bestEstimate) {
      bestEstimate = estimate;
      best = candidate;
    }
  }
  return best;
}

/** Each record's share text by exercise name, with the figure, in the person's unit for that lift. */
export function personalRecordShareTexts(
  workout: WorkoutRecord,
  units: Record<string, 'kg' | 'lb'>,
): Record<string, string> {
  const texts: Record<string, string> = {};
  for (const exercise of workout.exercises) {
    if (exercise.name in texts || !newPersonalRecord(workout, exercise)) continue;
    const set = personalRecordSet(exercise);
    texts[exercise.name] = personalRecordShareText(
      exercise.name,
      set && { ...set, unit: weightUnitOf(units, exercise.relogOf ?? exercise.id) },
    );
  }
  return texts;
}

/** The line the workout's own share adds when it set records, as the current app writes it. */
export function personalRecordsLine(names: readonly string[]) {
  return names.length ? `🏆 New PRs: ${names.join(', ')}` : null;
}

/** Differing sets beyond this many collapse to the first six and "+N more" so the row fits 384 px. */
export const REPS_SUMMARY_LIMIT = 6;

/** An exercise row's reps: "3 × 8" when every set matched, "8, 8, 7, 6" when they did not (#4346). */
export function repsSummary(reps: readonly number[], sets?: number | null) {
  if (reps.length === 0) return '—';
  if (reps.every((rep) => rep === reps[0])) return `${sets ?? reps.length} × ${reps[0]}`;
  return reps.length > REPS_SUMMARY_LIMIT
    ? `${reps.slice(0, REPS_SUMMARY_LIMIT).join(', ')} +${reps.length - REPS_SUMMARY_LIMIT} more`
    : reps.join(', ');
}

/** A day-log workout card's three counts and its optional energy sentence, as drawn. */
export function workoutDaySummary(
  entries: readonly { reps: readonly number[]; setWeights: readonly number[]; volume?: number | null; name?: string; exerciseType?: string | null }[],
  bodyweightKg: number | null | undefined,
  energy?: { kcal: number; source: 'hr' | 'met' } | null,
) {
  return {
    counts: [
      {
        label: 'Volume',
        value: formatVolumeKg(entries.reduce((n, e) => n + entryVolume(e, bodyweightKg), 0)),
      },
      { label: 'Exercises', value: String(entries.length) },
      { label: 'Sets', value: String(entries.reduce((n, e) => n + e.reps.length, 0)) },
    ],
    energy:
      energy && energy.kcal > 0
        ? `~${formatKcal(energy.kcal)} estimated ${energy.source === 'hr' ? 'from heart rate' : 'from the exercises'}`
        : null,
  };
}

/** The finished workout's share lists this many lifts, then "+N more", so a long session stays short. */
export const SHARE_LIFT_LIMIT = 10;

/**
 * One lift's line in the shared text: "Back squat: 3 × 5 at 100 kg". Equal loads print the load once
 * through `repsSummary`; differing loads keep a load on each set (`formatSetLoad`). Null when the
 * lift was skipped, retired or has no recorded set. The load is in the unit the person logs it in.
 */
export function workoutShareLiftLine(
  exercise: WorkoutExercise,
  units: Record<string, 'kg' | 'lb'>,
): string | null {
  if (exercise.skipped || exercise.retired) return null;
  const sets = exercise.sets.filter((set) => set.completedAt !== null);
  if (!sets.length) return null;
  const shown = { ...exercise, weightUnit: weightUnitOf(units, exercise.relogOf ?? exercise.id) };
  if (sets.every((set) => set.weight === sets[0].weight)) {
    const reps = repsSummary(sets.map((set) => Number(set.reps)));
    return isUnloadedSet(shown, sets[0])
      ? `${exercise.name}: ${reps} reps`
      : `${exercise.name}: ${reps} at ${formatSetLoad(shown, sets[0]).split(' × ')[0]}`;
  }
  const listed = sets.slice(0, REPS_SUMMARY_LIMIT).map((set) => formatSetLoad(shown, set));
  const rest = sets.length - listed.length;
  return `${exercise.name}: ${listed.join(', ')}${rest > 0 ? ` +${rest} more` : ''}`;
}

/** The lift lines after the totals line, in session order, capped at `SHARE_LIFT_LIMIT`. */
export function workoutShareLiftLines(
  workout: WorkoutRecord,
  units: Record<string, 'kg' | 'lb'>,
): string[] {
  const lines = workout.exercises.flatMap((exercise) => {
    const line = workoutShareLiftLine(exercise, units);
    return line ? [line] : [];
  });
  return lines.length > SHARE_LIFT_LIMIT
    ? [...lines.slice(0, SHARE_LIFT_LIMIT), `+${lines.length - SHARE_LIFT_LIMIT} more`]
    : lines;
}
