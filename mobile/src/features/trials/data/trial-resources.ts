import type { WorkoutResources } from '../../workouts/data/WorkoutResources';
import { yearRowsSpec } from './year-rows';
import type { TrialId } from '../registry';

type View = Parameters<WorkoutResources['forgetViews']>[0][number];

/**
 * The saved views that belong to a trial alone: what turning it off removes from the phone. A view the
 * rest of the app reads too (the muscle sets Training reads, the feed Community reads) is not listed;
 * it is theirs, and a trial leaves it as it found it. The year of body rows is read only by trials.
 */
const yearRows = (): View[] => {
  const { path, query } = yearRowsSpec('1970-01-01');
  return [{ path, query }];
};
export const TRIAL_VIEWS: Record<TrialId, () => View[]> = {
  'movement-balance': () => [],
  'friends-pr-wall': () => [],
  'tape-measurements': yearRows,
  'behaviour-insights': yearRows,
  'self-experiments': yearRows,
};

/** Removes the trial's saved copies from the phone, whatever day each was taken on. */
export async function forgetTrialViews(resources: Pick<WorkoutResources, 'forgetViews'> | null, id: TrialId) {
  await resources?.forgetViews(TRIAL_VIEWS[id]());
}
