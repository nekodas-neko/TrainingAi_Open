import { useMemo } from 'react';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { useJournalSelector } from '../../workouts/logging/WorkoutJournalProvider';
import { selectWorkouts } from '../../workouts/logging/journal-selectors';
import { programDays, trainingDays } from './models';
import { trainingDaySpecs } from './training-days';

/** Home's trained days: the calendars and streak above, and the journal's completed workouts. */
export function useTrainingDays(today: string) {
  const specs = trainingDaySpecs(today);
  const calendar = useWorkoutResource(specs.calendar);
  const lastCalendar = useWorkoutResource(specs.lastCalendar);
  const streakData = useWorkoutResource(specs.streak);
  const streakDays = streakData.data?.trainedDays;
  const lastDays = lastCalendar.data?.trainedDays;
  const thisDays = calendar.data?.trainedDays;
  const workouts = useJournalSelector(selectWorkouts);
  // The same object until one of its sources changes, so the sections that take it can skip.
  const days = useMemo(
    () => trainingDays([streakDays, lastDays, thisDays], workouts),
    [streakDays, lastDays, thisDays, workouts],
  );
  const matched = useMemo(() => programDays(days, workouts), [days, workouts]);
  return { days, matched, calendar, lastCalendar, streakData };
}
