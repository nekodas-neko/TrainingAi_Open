import { ACCESSORY_REST_SEC } from '@trainingai/shared/workout/rest-target';
import { expectedRpe } from './targets.ts';
import type { WorkoutExercise, WorkoutRecord, WorkoutSet } from './workout.ts';

/** A lift's last session that was not a deload, as the phone's saved history holds it. */
export type NormalSession = { reps: number[]; weightKg: number[]; plannedReps?: (number | null)[] };

/** The newest entry that was not a deload (the history list is newest first), or null. */
export function lastNormalSession(
  entries: readonly (NormalSession & { isDeload: boolean; noProgram?: boolean })[],
): NormalSession | null {
  const entry = entries.find((x) => !x.isDeload && !x.noProgram && x.reps.length > 0);
  if (!entry) return null;
  const { reps, weightKg, plannedReps } = entry;
  return { reps, weightKg, ...(plannedReps ? { plannedReps } : {}) };
}

/**
 * The sets a swap leaves to be done (#4059). A lift swapped in with no load takes the reps of its
 * own last normal session and an accessory's rest; with no such session the slot's reps stay. A lift
 * with a load keeps the slot's plan, and so does the slot's own lift when it is swapped back: the
 * slot's plan is kept on the set for that.
 *
 * In a deload the slot's plan stands, so a lighter day is not turned back into a full one.
 *
 * `done` is the sets of this entry already logged and set aside by an earlier swap: `source` holds only
 * what was left, and each set reads the history set at its own place in the slot.
 */
export function swappedSet(
  workout: Pick<WorkoutRecord, 'intensityMode' | 'phase'>,
  source: WorkoutExercise,
  set: WorkoutSet,
  alternative: Pick<WorkoutExercise, 'name' | 'exerciseType'>,
  history: NormalSession | null,
  done = 0,
): Pick<WorkoutSet, 'planned' | 'slotPlanned' | 'reps' | 'rpe' | 'rpeSource'> {
  const slot = set.slotPlanned === undefined ? set.planned : set.slotPlanned;
  const index = source.sets.findIndex((x) => x.id === set.id);
  const extra = source.lastSetMode && index === source.sets.length - 1 ? 1 : 0;
  const unloaded =
    alternative.exerciseType === 'bodyweight' &&
    alternative.name !== (source.slotName ?? source.name) &&
    !history?.weightKg.some((kg) => kg !== 0);
  const deload =
    workout.intensityMode === 'deload' || workout.phase === 'deload' || source.deloaded;
  // Nothing to change and nothing to put back: what is on the set, typed reps included, stays.
  if ((!unloaded || deload) && set.slotPlanned === undefined) {
    return { planned: set.planned, reps: set.reps, rpe: set.rpe, rpeSource: set.rpeSource };
  }
  let reps =
    unloaded && !deload ? (history?.reps[done + index] ?? history?.reps.at(-1)) : undefined;
  // A "plus one" last set adds its rep on screen. A history last set done a rep above its plan has that
  // rep already, so it is taken off the planned figure (#5066). Where the history holds no plan for it,
  // level sets with a last one a rep above them are read the same way; a single rise (10, 11) says
  // nothing about a planned extra rep, so it keeps its own number (#5057).
  if (
    extra &&
    source.lastSetMode === 'plus1' &&
    reps !== undefined &&
    reps === history?.reps.at(-1) &&
    // The set read is the history's own last one, or stands in for a place past it.
    done + index >= history.reps.length - 1
  ) {
    const planned = history.plannedReps?.[history.reps.length - 1];
    const before = history.reps.slice(0, -1);
    if (planned != null) {
      if (reps === planned + 1) reps = planned;
    } else if (before.length > 1 && before.every((x) => x === before[0]) && reps === before[0] + 1) {
      reps = before[0];
    }
  }
  const planned =
    slot && unloaded && !deload
      ? {
          ...slot,
          reps: reps ?? slot.reps,
          // Never longer than the slot's own rest.
          restSeconds: Math.min(slot.restSeconds, ACCESSORY_REST_SEC),
        }
      : slot;
  const shown = (reps ?? slot?.reps ?? 8) + extra;
  return {
    planned,
    slotPlanned: slot,
    reps: String(shown),
    rpe: expectedRpe(
      alternative.exerciseType === 'weighted' ? planned?.percent : undefined,
      planned?.reps,
    ),
    rpeSource: 'expected',
  };
}
