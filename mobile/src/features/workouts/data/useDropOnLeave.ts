import { useEffect } from 'react';
import { resourceKey, type ResourceSpec } from './WorkoutResources';
import { useWorkoutResources } from './WorkoutDataProvider';

/**
 * For a view of someone else's figures that is never saved (`cache: () => false`). When the screen (or
 * section) is left, what is held in memory is dropped, so the next visit reads afresh and never paints the
 * last visit's figures first, not even for a friend or trainee removed since (#4874, #4884). It runs after the
 * read's own cleanup, so the reader is released first, and it is synchronous, so a reader mounted straight
 * after is never blanked by a late reset (#4834). Nothing saved is touched.
 */
export function useDropOnLeave(spec: Pick<ResourceSpec<unknown>, 'path' | 'query' | 'partition'>, drop = true) {
  const resources = useWorkoutResources();
  const key = resourceKey(spec);
  // `spec` is described by `key`.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => (drop ? () => resources?.dropUnread(spec) : undefined), [resources, key, drop]);
}
