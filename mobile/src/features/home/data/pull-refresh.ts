import type { WorkoutResources } from '../../workouts/data/WorkoutResources';

// A saved workout or activity on this phone already expires these and reads them again, so a
// pull leaves them on their own life (#4468). A ring or scale sync changes everything else.
// The profile and the programs are NOT here: only an edit on this phone expires them, and they
// live an hour and six hours, so a pull is the one way to see a change made on another device.
const writtenByWorkouts = [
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
