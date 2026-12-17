import { useEffect } from 'react';
import { resourceKey, type ResourceSpec } from '../../workouts/data/WorkoutResources';
import { useWorkoutResource, useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { trialMayRead, type TrialGate } from './trial-state';

/**
 * The one way a trial reads data. It asks for the network only while the trial is on; off, or not yet
 * known to be on, it returns the copy already on the phone at most and sends no request. Every trial
 * screen reads through this, so "off means off" is wired in one place.
 *
 * `dropOnLeave`: for a view of someone else's figures that is never saved (`cache: () => false`). When the
 * screen (or section) is left, what is held in memory is dropped, so the next visit reads afresh and never paints
 * the last visit's figures first, not even for a friend or trainee removed since (#4874). It runs after the
 * read's own cleanup, so the reader is released first, and it is synchronous, so a reader mounted straight after
 * is never blanked by a late reset (#4834).
 */
export function useTrialResource<T>(spec: ResourceSpec<T>, gate: TrialGate, options?: { dropOnLeave?: boolean }) {
  const read = useWorkoutResource(spec, trialMayRead(gate));
  const resources = useWorkoutResources();
  const key = resourceKey(spec);
  const drop = options?.dropOnLeave === true;
  // `spec` is described by `key`.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => (drop ? () => resources?.dropUnread(spec) : undefined), [resources, key, drop]);
  return read;
}
