import { useMemo } from 'react';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { useJournalSelector } from '../../workouts/logging/WorkoutJournalProvider';
import { selectWorkouts } from '../../workouts/logging/journal-selectors';
import { programCalendar, programDays, trainingDays } from './models';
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
  // #5150: matched against program sessions without the names that only empty workouts gave. `days` keeps
  // them, since those days were trained.
  const streakAnswer = streakData.data;
  const lastAnswer = lastCalendar.data;
  const thisAnswer = calendar.data;
  const matched = useMemo(
    () =>
      programDays(
        trainingDays([streakAnswer, lastAnswer, thisAnswer].map(programCalendar), workouts),
        workouts,
      ),
    [streakAnswer, lastAnswer, thisAnswer, workouts],
  );
  return { days, matched, calendar, lastCalendar, streakData };
}
