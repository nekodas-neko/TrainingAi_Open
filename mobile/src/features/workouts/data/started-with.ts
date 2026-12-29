import type { SessionPreview } from '../catalog';
import type { WorkoutRecord } from '../logging/workout';

/**
 * #5309: a session as the workout under way for it was started: the phase and the planned sets from the
 * phone's own copy. An automatic program's count includes a workout from its first set, so mid-workout the
 * server answers with the next phase and its weights. `active` is that workout, or undefined for none or a
 * stale one. Display only: Start, and what is sent or stored, never read this.
 */
export function startedWith(session: SessionPreview, active: WorkoutRecord | undefined): SessionPreview {
  const phaseDetail = active?.phaseDetail ?? active?.phase;
  // A copy with no phase has nothing better to say than the server.
  if (!active || active.sessionId !== session.id || !phaseDetail) return session;
  // Ticks for what is logged come from the server's rows; the copy does not keep them.
  const logged = new Map(session.exercises.map((exercise) => [exercise.id, exercise.loggedDate]));
  return {
    ...session,
    phase: active.phase,
    phaseDetail,
    isBaseline: active.isBaseline,
    exercises: active.exercises
      .filter((exercise) => !exercise.retired && !exercise.relogOf)
      .map((exercise) => {
        // A swap part-way moves the sets already logged to a retired entry; they are still this slot's.
        // Oldest swap first, which is the order the entries were added in.
        const swapped = active.exercises.filter((entry) => entry.retired && entry.swappedFrom === exercise.id);
        const sets = [...swapped.flatMap((entry) => entry.sets), ...exercise.sets];
        return {
          ...exercise,
          loggedDate: logged.get(exercise.id),
          setCount: sets.length,
          sets: sets.flatMap((set) => (set.planned ? [set.planned] : [])),
        };
      }),
  };
}
