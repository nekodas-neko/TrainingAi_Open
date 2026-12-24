import { toAestDay } from '@trainingai/shared/date-utils';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { injurySpec } from '../../workouts/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { useJournalSelector } from '../../workouts/logging/WorkoutJournalProvider';
import { selectWorkouts } from '../../workouts/logging/journal-selectors';
import { useHealthClock } from '../../health/data/HealthDataProvider';
import type { ResourceSpec, WorkoutResources } from '../../workouts/data/WorkoutResources';
import { breakDays, lastCompletedDay, trainedToday } from './after-break';
import type { RecommendationModel } from './recommendation-model';
import { trainingDaySpecs } from './training-days';

/**
 * How many days to name on Home's card after a break (#5090), or null to say nothing; and whether a
 * workout is already done today, which ends today's answer.
 */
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
  // A copy saved on an earlier day, or one whose re-read failed, cannot know about training done since
  // on the web or another phone, so it names no break. This phone's own workouts only add to it.
  const answeredToday = <T>(
    state: { data: T | null; error: string | null; resources: WorkoutResources | null },
    spec: ResourceSpec<T>,
  ) => {
    const at = state.resources?.readAt(spec);
    return !state.error && at != null && toAestDay(new Date(at), timezone) === today
      ? state.data
      : undefined;
  };
  const lastDay = lastCompletedDay({
    today,
    timezone,
    calendars: [
      answeredToday(calendar, specs.calendar)?.completedDays,
      answeredToday(lastCalendar, specs.lastCalendar)?.completedDays,
    ],
    startedDays: answeredToday(streak, specs.streak)?.trainedDays,
    sessionDays: catalog?.program?.sessions.map((session) => session.lastTrained) ?? [],
    workouts,
  });
  const sessionDays = catalog?.program?.sessions.map((session) => session.lastTrained) ?? [];
  const trained = trainedToday({
    today,
    timezone,
    workouts,
    sessionDays,
    calendar: calendar.data?.completedDays,
  });
  // Only the AI plan has a Deload choice before a workout for "Lighter session" to be.
  const days =
    catalog?.program?.phaseMode === 'ai_dynamic'
      ? breakDays({ model, lastDay, today, injuries: injuries.data ?? undefined, ...signals })
      : null;
  return { days, trained };
}
