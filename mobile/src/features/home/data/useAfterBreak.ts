import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { injurySpec } from '../../workouts/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { useJournalSelector } from '../../workouts/logging/WorkoutJournalProvider';
import { selectWorkouts } from '../../workouts/logging/journal-selectors';
import { useHealthClock } from '../../health/data/HealthDataProvider';
import { breakDays, lastCompletedDay } from './after-break';
import type { RecommendationModel } from './recommendation-model';
import { trainingDaySpecs } from './training-days';

/** How many days to name on Home's card after a break (#5090), or null to say nothing. */
export function useAfterBreak(
  model: RecommendationModel,
  signals: { sick: boolean; alreadyChanged: boolean },
) {
  const { today, timezone } = useHealthClock();
  const { catalog } = useWorkoutContext();
  const specs = trainingDaySpecs(today);
  const calendar = useWorkoutResource(specs.calendar);
  const lastCalendar = useWorkoutResource(specs.lastCalendar);
  const streak = useWorkoutResource(specs.streak);
  const injuries = useWorkoutResource(injurySpec);
  const workouts = useJournalSelector(selectWorkouts);
  const lastDay = lastCompletedDay({
    today,
    timezone,
    calendars: [calendar.data?.completedDays, lastCalendar.data?.completedDays],
    startedDays: streak.data?.trainedDays,
    sessionDays: catalog?.program?.sessions.map((session) => session.lastTrained) ?? [],
    workouts,
  });
  // Only the AI plan has a Deload choice before a workout for "Lighter session" to be.
  if (catalog?.program?.phaseMode !== 'ai_dynamic') {
    return null;
  }
  return breakDays({ model, lastDay, today, injuries: injuries.data ?? undefined, ...signals });
}
