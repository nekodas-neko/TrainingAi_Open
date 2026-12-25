import { useEffect } from 'react';
import { toAestDay } from '@trainingai/shared/date-utils';
import { hidePrescriptionAgedOutOnScreen } from '@trainingai/shared/ai-periodization/prescription-expiry';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { injurySpec, periodizationSpec } from '../../workouts/data/models';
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
  const readToday = <T>(
    state: { resources: WorkoutResources | null },
    spec: ResourceSpec<T>,
  ) => {
    const at = state.resources?.readAt(spec);
    return at == null ? undefined : toAestDay(new Date(at), timezone) === today;
  };
  const answeredToday = <T>(
    state: { data: T | null; error: string | null; resources: WorkoutResources | null },
    spec: ResourceSpec<T>,
  ) => (!state.error && readToday(state, spec) ? state.data : undefined);
  // A copy from before midnight can still be within its lifetime (the streak's is six hours), so
  // nothing would ask again on its own.
  const stale = [
    readToday(calendar, specs.calendar) === false,
    readToday(lastCalendar, specs.lastCalendar) === false,
    readToday(streak, specs.streak) === false,
  ];
  useEffect(() => {
    [calendar, lastCalendar, streak].forEach((state, index) => {
      if (stale[index]) state.refresh();
    });
    // The reads are asked once per change of day or of what is stale, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [today, ...stale]);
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
  // Today's plan as this phone already has it: the session screen's own read, from its saved copy
  // only. A deload already waiting there, applied or not, is not asked about twice.
  const periodization = useWorkoutResource(
    periodizationSpec((model.kind === 'session' && model.session?.id) || 'missing'),
    false,
  );
  const stored = periodization.data?.state;
  const deloadWaiting =
    !!stored &&
    stored.prescriptionStatus !== 'consumed' &&
    !!hidePrescriptionAgedOutOnScreen(stored).prescription?.deload;
  // Only the AI plan has a Deload choice before a workout for "Lighter session" to be.
  const days =
    catalog?.program?.phaseMode === 'ai_dynamic' && !deloadWaiting
      ? breakDays({ model, lastDay, today, injuries: injuries.data ?? undefined, ...signals })
      : null;
  return { days, trained };
}
