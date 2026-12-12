import type { ResourceSpec } from '../../workouts/data/WorkoutResources';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { trialMayRead, type TrialGate } from './trial-state';

/**
 * The one way a trial reads data. It asks for the network only while the trial is on; off, or not yet
 * known to be on, it returns the copy already on the phone at most and sends no request. Every trial
 * screen reads through this, so "off means off" is wired in one place.
 */
export function useTrialResource<T>(spec: ResourceSpec<T>, gate: TrialGate) {
  return useWorkoutResource(spec, trialMayRead(gate));
}
