import { z } from 'zod';

/**
 * The path segments an exercise-media request may name, checked by both routes that serve it
 * (`/exercise-media/…` and `/api/exercise-media/…`). A segment never starts with a dot, so `.` and
 * `..` are refused. It may start with `-`: `mediaKey` (`lib/exercise-storage.ts`) writes that for a
 * name that opens with punctuation, such as "(Smith) Squat".
 */
export const ExerciseMediaKey = z
  .array(z.string().regex(/^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,250}$/))
  .min(1)
  .max(8);
