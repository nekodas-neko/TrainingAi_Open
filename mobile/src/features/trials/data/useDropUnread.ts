import { useEffect } from 'react';
import { resourceKey, type ResourceSpec } from '../../workouts/data/WorkoutResources';
import { useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';

/**
 * For a view of someone else's figures that is never saved (`cache: () => false`): when the screen (or the
 * section) is left, what is held in memory is dropped, so the next visit reads afresh and never paints the last
 * visit's figures first, not even for a friend or trainee removed since (#4874). Call it AFTER the read hook, so
 * the reader is released before this runs; the drop is synchronous, so a reader mounted straight after is never
 * blanked by a late reset (#4834).
 */
export function useDropUnreadOnLeave(spec: Pick<ResourceSpec<unknown>, 'path' | 'query' | 'partition'>) {
  const resources = useWorkoutResources();
  const key = resourceKey(spec);
  // `spec` is described by `key`.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => resources?.dropUnread(spec), [resources, key]);
}
