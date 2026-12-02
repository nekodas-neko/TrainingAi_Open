import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutJournalOptional } from '../../workouts/logging/WorkoutJournalProvider';
import { liftUnitLookup, planProgressOf, planProgressSpec, type UnitOf } from './plan-progress-view';

/**
 * The plan-progress read, through the same resource layer as the other Health cards: it paints from
 * the saved copy at once and revalidates behind it. `progress` is null when the person has no AI
 * program, and both surfaces then show nothing.
 */
export function usePlanProgress(opts: { all?: boolean; next?: boolean }, enabled = true) {
  const state = useWorkoutResource(planProgressSpec(opts), enabled);
  const journal = useWorkoutJournalOptional();
  const unitOf: UnitOf = journal
    ? liftUnitLookup(journal.data.workouts, journal.data.preferences.units)
    : () => 'kg';
  return { ...state, progress: planProgressOf(state.data), raw: state.data, unitOf };
}
