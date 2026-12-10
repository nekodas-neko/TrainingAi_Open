import type { WorkoutResources } from '../../workouts/data/WorkoutResources';

// A saved workout (or a program or profile edit) already expires these and reads them again, so a
// pull leaves them on their own life (#4468). A ring or scale sync changes everything else.
const writtenByWorkouts = [
  '/api/user/profile',
  '/api/workout-templates',
  '/api/calendar-data',
  '/api/streak-data',
  '/api/workout-data',
  '/api/ai-periodization',
  '/api/next-session',
  '/api/day-log',
  '/api/workout-sessions/day',
  '/api/exercise-history',
  '/api/strength-trend',
  '/api/personal-records',
  '/api/weekly-stats',
];

export function pullHome(resources: WorkoutResources | null | undefined) {
  return resources?.refreshScreen(
    (spec) => !writtenByWorkouts.some((prefix) => spec.path.startsWith(prefix)),
  );
}
