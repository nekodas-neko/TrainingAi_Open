import { toAestDay } from '@trainingai/shared/date-utils';
import { useHealthClock } from '../../health/data/HealthDataProvider';
import { useJournalSelector } from '../../workouts/logging/WorkoutJournalProvider';
import { selectWorkouts } from '../../workouts/logging/journal-selectors';
import { BREAK_CHOICE_PREFIX, breakChoiceKey, breakChoiceOf } from './after-break';
import { useHome } from './HomeProvider';

/**
 * Today's answer to the break question (#5090), for the pre-workout screen. It applies until the
 * first workout of the day is completed. `change` keeps the answer in step when the person changes
 * their mind on that screen, and does nothing on a day the question was never answered.
 */
export function useBreakChoice() {
  const { today, timezone } = useHealthClock();
  const { markers, store } = useHome();
  const workouts = useJournalSelector(selectWorkouts);
  const trained = workouts.some(
    (workout) =>
      workout.status === 'completed' &&
      workout.completedAt !== null &&
      toAestDay(new Date(workout.completedAt), timezone) === today,
  );
  const choice = trained ? undefined : breakChoiceOf(markers, today);
  return {
    choice,
    lighter: choice === 'lighter',
    change: (lighter: boolean) => {
      if (!choice) return;
      // A failed save leaves the earlier answer; the screen already shows what was tapped.
      void store
        ?.markOnly(BREAK_CHOICE_PREFIX, breakChoiceKey(today, lighter ? 'lighter' : 'full'))
        .catch(() => {});
    },
  };
}
