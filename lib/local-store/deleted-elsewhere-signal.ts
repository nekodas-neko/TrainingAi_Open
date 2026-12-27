// #5255: the server skipped an edit because the row had been deleted elsewhere. The upload runs
// behind the screen that made the edit, so this is how the person and that screen hear of it.
import { ACTIVITY_DELETED_NOTICE, FOOD_LOG_DELETED_NOTICE, SLEEP_NIGHT_REMOVED_NOTICE, SUPPLEMENT_DELETED_NOTICE } from '@trainingai/shared/errors';

type Listener = (ids: ReadonlySet<string>) => void;
const listeners = new Set<Listener>();

export function subscribeDroppedFoodLogs(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// Dynamic imports keep sonner and the cache out of the sync engine's static graph.
function say(notice: string, id: string): void {
  void import('sonner').then(({ toast }) => toast.info(notice, { id })).catch(() => {});
}

/** `tell` is false where this phone was deleting the food anyway. */
export function announceDroppedFoodLogs(ids: ReadonlySet<string>, tell: boolean): void {
  for (const listener of listeners) listener(ids);
  void import('@/lib/cache-groups').then(c => c.invalidateNutritionWrite()).catch(() => {});
  if (tell) say(FOOD_LOG_DELETED_NOTICE, 'food-log-deleted');
}

const supplementListeners = new Set<Listener>();

export function subscribeDroppedSupplements(listener: Listener): () => void {
  supplementListeners.add(listener);
  return () => { supplementListeners.delete(listener); };
}

export function announceDroppedSupplements(ids: ReadonlySet<string>, tell: boolean): void {
  for (const listener of supplementListeners) listener(ids);
  // Today's reminder was scheduled while the supplement was still there.
  void import('@/lib/supplement-reminders')
    .then(r => Promise.all([...ids].map(id => r.cancelSupplementReminder(id))))
    .catch(() => {});
  void import('@/lib/cache-groups').then(c => c.invalidateSupplements()).catch(() => {});
  if (tell) say(SUPPLEMENT_DELETED_NOTICE, 'supplement-deleted');
}

export function announceDroppedActivities(tell: boolean): void {
  void import('@/lib/cache-groups').then(c => c.invalidateActivityWrites()).catch(() => {});
  if (tell) say(ACTIVITY_DELETED_NOTICE, 'activity-deleted');
}

export function announceRemovedNight(tell: boolean): void {
  void import('@/lib/cache-groups').then(c => c.invalidateManualSleepWrite()).catch(() => {});
  if (tell) say(SLEEP_NIGHT_REMOVED_NOTICE, 'sleep-night-removed');
}
