import { z } from 'zod';
import { kgToLbs, lbsToKg } from '@trainingai/shared/workout/units';
import { displayOneRm, isEstimatedOneRm, oneRmText } from '@trainingai/shared/1rm';

export const timerPreferencesSchema = z.object({
  warmup: z.boolean().default(true),
  setup: z.boolean().default(true),
  setElapsed: z.boolean().default(true),
  workoutElapsed: z.boolean().default(true),
  restCues: z.boolean().default(true),
  warmupSeconds: z.number().int().min(30).max(3600).nullable().default(null),
  setupSeconds: z.number().int().min(30).max(3600).nullable().default(null),
});
export type TimerPreferences = z.infer<typeof timerPreferencesSchema>;
export const defaultTimers = () => timerPreferencesSchema.parse({});
export const workoutPreferencesSchema = z.object({
  timers: timerPreferencesSchema.default(defaultTimers),
  units: z.record(z.string(), z.enum(['kg', 'lb'])).default({}),
  // The unit each lift NAME was last logged in, by `liftKey` (#4226). Strength and records know a
  // lift only by name, and the workouts it could be read from are pruned after two weeks.
  unitsByName: z.record(z.string(), z.enum(['kg', 'lb'])).default({}),
});
export const defaultWorkoutPreferences = () => workoutPreferencesSchema.parse({});

export function displayLoad(kg: string | number, unit: 'kg' | 'lb') {
  if (String(kg).trim() === '' || !Number.isFinite(Number(kg))) {
    return '';
  }
  const value = unit === 'kg' ? Number(kg) : kgToLbs(Number(kg));
  return String(Math.round(value * 100) / 100);
}

/**
 * A load as read anywhere but the entry wheel, in the unit the lift is logged in (#4072). Stored
 * loads are exact kilograms; a pound lift reads to the nearest tenth of a pound ("22.5 lb", not
 * "10.21 kg" or "22.49 lb"), a kilogram lift to two decimals as before.
 */
export function loadLabel(kg: string | number, unit: 'kg' | 'lb' = 'kg') {
  if (unit === 'kg') {
    const text = displayLoad(kg, 'kg');
    return text === '' ? '' : `${text} kg`;
  }
  if (String(kg).trim() === '' || !Number.isFinite(Number(kg))) {
    return '';
  }
  // Round the magnitude and restore the sign, so an assistance (negative) tie rounds away from
  // zero like a positive one instead of toward it.
  const lb = kgToLbs(Number(kg));
  const tenths = Math.sign(lb) * (Math.round(Math.abs(lb) * 10) / 10);
  return `${tenths === 0 ? 0 : tenths} lb`;
}

/** "80 kg" when the lightest and heaviest read the same, else "80–85 kg": one unit, at the end. */
export function loadRangeLabel(kgs: readonly number[], unit: 'kg' | 'lb' = 'kg') {
  const low = loadLabel(Math.min(...kgs), unit);
  const high = loadLabel(Math.max(...kgs), unit);
  return low === high ? low : `${low.replace(/ (kg|lb)$/, '')}–${high}`;
}

/**
 * #5346. A lift's load in one line of the day's history: its one weight, or the range when its sets
 * differ. A bodyweight lift reads "BW", with what was added or (below zero) taken off by assistance.
 */
export function historyLoadLabel(
  lift: { exerciseType: string | null; weightKg: number | null; setWeights: readonly number[] },
  unit: 'kg' | 'lb' = 'kg',
) {
  const bodyweight = lift.exerciseType === 'bodyweight';
  const kgs = lift.setWeights.length ? lift.setWeights : lift.weightKg === null ? [] : [lift.weightKg];
  if (!kgs.length) return bodyweight ? 'BW' : '—';
  if (!bodyweight) return loadRangeLabel(kgs, unit);
  const low = Math.min(...kgs);
  const high = Math.max(...kgs);
  if (low === 0 && high === 0) return 'BW';
  const signed = (kg: number) => `${kg > 0 ? '+' : ''}${loadLabel(kg, unit)}`;
  if (loadLabel(low, unit) === loadLabel(high, unit)) return `BW ${signed(low)}`;
  return low >= 0 ? `BW +${loadRangeLabel(kgs, unit)}` : `BW ${signed(low)} to ${signed(high)}`;
}

/**
 * An estimated 1RM as `oneRmText` reads it, in the unit the lift is logged in (#4223): a pound lift's
 * "13.75 kg" reads "30.3 lb", next to its sets. A kilogram lift, a bodyweight rep max and a missing
 * estimate read exactly as `oneRmText` gives them.
 */
export function oneRmTextIn(
  oneRm: number | null | undefined,
  exerciseType: string | null | undefined,
  unit: 'kg' | 'lb' = 'kg',
): string | null {
  if (unit === 'kg' || !isEstimatedOneRm(oneRm)) {
    return oneRmText(oneRm, exerciseType);
  }
  const shown = displayOneRm(oneRm, exerciseType);
  return shown.unit === 'kg' ? loadLabel(shown.value, 'lb') : shown.text;
}

/** What follows a lift's estimated 1RM figure wherever it is printed (#4345). */
export const EST_ONE_RM_SUFFIX = 'est. 1RM';

/** "98 kg est. 1RM": the figure in the lift's unit through `oneRmTextIn`, then the one shared suffix. */
export function estimatedOneRmLine(
  oneRm: number | null | undefined,
  exerciseType: string | null | undefined,
  unit: 'kg' | 'lb' = 'kg',
): string | null {
  const figure = oneRmTextIn(oneRm, exerciseType, unit);
  return figure === null ? null : `${figure} ${EST_ONE_RM_SUFFIX}`;
}

/** The unit a lift is logged in: the one its set card's toggle last chose, kilograms until then. */
export function weightUnitOf(
  units: Record<string, 'kg' | 'lb'>,
  exerciseId: string | null | undefined,
): 'kg' | 'lb' {
  return (exerciseId ? units[exerciseId] : undefined) ?? 'kg';
}

/** One key for a lift name everywhere a unit is stored or looked up (#4226): "squat " is "Squat". */
export const liftKey = (name: string) => name.trim().toLowerCase();

type ScannedWorkout = {
  date: string;
  startedAt: number;
  status: 'active' | 'completed' | 'discarded';
  exercises: ReadonlyArray<{
    name: string;
    weightUnit: 'kg' | 'lb';
    retired: boolean;
    skipped: boolean;
  }>;
};

/**
 * The unit each lift name is logged in, read from the workouts saved on this phone (#4226). Only
 * completed workouts count, and a skipped or retired exercise had no sets, so it says nothing. The
 * newest workout wins; same-day workouts are ordered by when they started. This is only the seed
 * and fallback: the durable record is `preferences.unitsByName`, because the phone drops an
 * uploaded workout after two weeks.
 */
export function weightUnitsByName(
  workouts: ReadonlyArray<ScannedWorkout>,
): Record<string, 'kg' | 'lb'> {
  const units: Record<string, 'kg' | 'lb'> = {};
  const newestFirst = workouts
    .filter((workout) => workout.status === 'completed')
    .sort((a, b) =>
      a.date !== b.date ? (a.date < b.date ? 1 : -1) : b.startedAt - a.startedAt,
    );
  for (const workout of newestFirst) {
    for (const exercise of workout.exercises) {
      if (exercise.skipped || exercise.retired) {
        continue;
      }
      units[liftKey(exercise.name)] ??= exercise.weightUnit;
    }
  }
  return units;
}

/** A lift's unit by name: the durable map first, the saved workouts only as a fallback. */
export function weightUnitForName(
  name: string,
  saved: Record<string, 'kg' | 'lb'>,
  scanned: Record<string, 'kg' | 'lb'>,
): 'kg' | 'lb' {
  const key = liftKey(name);
  return saved[key] ?? scanned[key] ?? 'kg';
}

export function storedLoad(value: string, unit: 'kg' | 'lb') {
  if (!/^-?\d+(\.\d+)?$/.test(value.trim())) {
    return value;
  }
  return String(unit === 'kg' ? Number(value) : lbsToKg(Number(value)));
}
