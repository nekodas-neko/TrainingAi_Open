import { usePassiveResource } from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { useHealthClock } from '../../health/data/HealthDataProvider';
import { useJournalSelector } from '../../workouts/logging/WorkoutJournalProvider';
import { selectWorkouts } from '../../workouts/logging/journal-selectors';
import { BREAK_CHOICE_PREFIX, breakChoiceKey, breakChoiceOf, trainedToday } from './after-break';
import { useHome } from './HomeProvider';
import { trainingDaySpecs } from './training-days';

/**
 * Today's answer to the break question (#5090), for the pre-workout screen. It applies until the
 * first workout of the day is completed. `change` keeps the answer in step when the person changes
 * their mind on that screen, and does nothing on a day the question was never answered.
 */
export function useBreakChoice() {
  const { today, timezone } = useHealthClock();
  const { markers, moods, store } = useHome();
  const workouts = useJournalSelector(selectWorkouts);
  const { catalog } = useWorkoutContext();
  // Passive: whatever this phone already knows; the screen asks for nothing extra.
  const calendar = usePassiveResource(trainingDaySpecs(today).calendar);
  const trained = trainedToday({
    today,
    timezone,
    workouts,
    calendar: calendar.data?.completedDays,
    sessionDays: catalog?.program?.sessions.map((session) => session.lastTrained) ?? [],
  });
  const choice = trained ? undefined : breakChoiceOf(markers, today);
  const mood = moods[today];
  return {
    choice,
    sick: !!mood?.bodyState.includes('sick'),
    sore: mood?.soreMuscles ?? [],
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
