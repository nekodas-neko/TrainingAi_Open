import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import {
  isStaleWorkout,
  lastActivityAt,
  STALE_WORKOUT_MS,
  type WorkoutRecord,
} from '../logging/workout';

/**
 * Whether the active workout has gone stale (#3664). Checked when the workout changes, when the app
 * returns to the foreground, and once at the moment it would cross the line, so the screens that
 * read it do not re-render every second to find out.
 */
export function useStaleWorkout(workout: WorkoutRecord | undefined): boolean {
  const [now, setNow] = useState(Date.now);
  const due = workout?.status === 'active' ? lastActivityAt(workout) + STALE_WORKOUT_MS : null;
  useEffect(() => {
    setNow(Date.now());
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        setNow(Date.now());
      }
    });
    const wait = due === null ? null : due - Date.now() + 1;
    const timer =
      wait !== null && wait > 0 && wait < 2 ** 31 - 1
        ? setTimeout(() => setNow(Date.now()), wait)
        : null;
    return () => {
      listener.remove();
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [due]);
  return workout !== undefined && isStaleWorkout(workout, now);
}
