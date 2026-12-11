import { todayInTz } from '@trainingai/shared/date-utils';
import { manualHealthWritePaths } from './manual-write-paths.ts';
import { expireInBackground } from '../../../core/sync/health-invalidation.ts';

type Resources = {
  invalidate: (paths: string[], keep?: undefined, options?: { background?: boolean }) => void;
  clearDraft: (key: string) => Promise<unknown>;
  refreshVisible: () => unknown;
} | null;

/**
 * What the Health store's "a change is confirmed" callback does: expire the views the change feeds,
 * clear today's insight drafts, re-read what is on screen, and ask for the workout catalogue unless
 * the change cannot alter it (`workouts: false`).
 */
export function healthChanged(
  resources: Resources,
  timezone: () => string,
  invalidateWorkouts: (options?: { background?: boolean }) => void,
) {
  return (change?: { workouts: boolean }) => {
    // With `change` this is an upload confirming a write made earlier (which already ended any hold when
    // it was made), not a new one (#4547).
    if (change) expireInBackground(resources, manualHealthWritePaths);
    else resources?.invalidate(manualHealthWritePaths);
    const day = todayInTz(timezone());
    for (const section of ['sleep', 'readiness', 'activity', 'heart-rate']) {
      void resources?.clearDraft(`health-insight:${section}:${day}`).catch(() => {});
    }
    void resources?.refreshVisible();
    if (change?.workouts !== false) {
      invalidateWorkouts(change ? { background: true } : undefined);
    }
  };
}
