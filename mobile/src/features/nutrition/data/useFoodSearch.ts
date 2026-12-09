import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { librarySearchSpec } from './food-library';
import { scanSchema } from './models';

// The server answers 12 food searches a minute and each can reach two upstream databases, so a
// term is sent only once typing has paused, and only at this length. The on-phone filter of saved
// foods reads the live text and is not held back by either.
export const SEARCH_PAUSE_MS = 600;
export const SERVER_SEARCH_MIN_CHARS = 3;

export const foodSearchSpec = (q: string, region: string) => ({
  path: '/api/nutrition/food-search',
  query: { q, region },
  ttl: 3600000,
  schema: z.object({ results: z.array(scanSchema), unavailable: z.boolean().optional() }),
});

/** `value` as it stood when the typing last paused. */
export function useSearchTerm(value: string) {
  const [term, setTerm] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setTerm(value), SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return term;
}

// A term the server has not answered yet starts empty; the last rows stay up until it does.
function useHeld<T>(data: T | null, drop: boolean): T | null {
  const held = useRef<T | null>(null);
  if (drop) {
    held.current = null;
  } else if (data) {
    held.current = data;
  }
  return drop ? null : (data ?? held.current);
}

/**
 * The server half of a food search as someone types: saved foods the phone does not hold, and the
 * food database. A read starts only for a settled term of three or more characters that the box
 * still holds, so a superseded term never costs a request (the connection takes no abort signal).
 * The previous term's rows stay until the new term's arrive; a failed read shows its error with no
 * rows, and clearing the box clears them.
 */
export function useFoodSearch(query: string, enabled: boolean, region: string) {
  const term = useSearchTerm(query).trim();
  const show = enabled && query.trim().length >= SERVER_SEARCH_MIN_CHARS;
  const reading = show && term.length >= SERVER_SEARCH_MIN_CHARS;
  const savedRead = useWorkoutResource(librarySearchSpec(term), reading);
  const databaseRead = useWorkoutResource(foodSearchSpec(term, region), reading);
  const saved = useHeld(savedRead.data, !show);
  const database = useHeld(databaseRead.data, !show || !!databaseRead.error);
  return {
    saved,
    database,
    busy: reading && databaseRead.loading,
    error: show ? databaseRead.error : null,
    retry: databaseRead.refresh,
  };
}
