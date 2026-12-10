import { onReconnect, onResume } from '../../../core/sync/resume';
import type { NutritionStore } from './NutritionStore';

/** The kinds a day screen reads. */
export const dayKinds = [
  'mealTypes',
  'foods',
  'meals',
  'supplements',
  'targets',
  'logs',
  'answers',
  'checkin',
  'mealStatuses',
] as const;

/**
 * #3913: a day that failed offline reloads once the connection is back. Not a manual refresh, so a
 * kind that is still fresh stays put and only a voided backoff sends anything.
 */
export function reloadDayOnReconnect(store: Pick<NutritionStore, 'refresh'> | null, today: string) {
  return onReconnect(() => {
    for (const kind of dayKinds) void store?.refresh(kind, today);
  });
}

/**
 * #4468: back in the app with the Nutrition tab in view, the day is read again when its views are
 * older than their life. Not a manual refresh, so returning after 30 seconds sends nothing. The
 * screen mounts this only while it is shown, so a hidden tab never reads.
 */
export function reloadDayOnResume(store: Pick<NutritionStore, 'refresh'> | null, day: string) {
  return onResume(() => {
    for (const kind of dayKinds) void store?.refresh(kind, day);
  });
}
