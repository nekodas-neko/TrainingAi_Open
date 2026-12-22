import { onReconnect, onResume } from '../../../core/sync/resume';
import { dayKinds, type NutritionStore } from './NutritionStore';

export { dayKinds };

/**
 * #3913: a day that failed offline reloads once the connection is back. Not a manual refresh, so a
 * kind that is still fresh stays put and only a voided backoff sends anything.
 */
export function reloadDayOnReconnect(
  store: Pick<NutritionStore, 'refreshAll'> | null,
  today: string,
) {
  return onReconnect(() => {
    void store?.refreshAll(today);
  });
}

/**
 * #4468: back in the app with the Nutrition tab in view, the day is read again when its views are
 * older than their life. Not a manual refresh, so returning after 30 seconds sends nothing. The
 * screen mounts this only while it is shown, so a hidden tab never reads.
 */
export function reloadDayOnResume(
  store: Pick<NutritionStore, 'refreshAll'> | null,
  day: string,
) {
  return onResume(() => {
    void store?.refreshAll(day);
  });
}
