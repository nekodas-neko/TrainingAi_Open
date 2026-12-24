import type { KeptAccount } from '../../workouts/data/WorkoutResources.ts';
import type { TrialId } from '../registry.ts';
import { heldTrialState, readTrialState, trialsAccountKey } from './trial-state.ts';

/**
 * For a view the rest of the app reads too (a badge, a count), which a Trial's switch-off line says it
 * clears: a copy is saved only while one of the Trials that keep it is on (#5083). The held switches come
 * first, as a switch-off changes them before the write lands; after a restart they are read from the phone.
 */
export const keptWhileOn =
  (...ids: TrialId[]) =>
  async ({ storage, origin, userId }: KeptAccount) => {
    const state = heldTrialState(trialsAccountKey(origin, userId)) ?? (await readTrialState(storage));
    return ids.some((id) => state[id].on);
  };
