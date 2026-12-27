// #5255: the server skipped an edit because the food had been deleted elsewhere. The upload runs
// behind the screen that made the edit, so this is how that screen hears to drop the row.
import { FOOD_LOG_DELETED_NOTICE } from '@trainingai/shared/errors';

type Listener = (ids: ReadonlySet<string>) => void;
const listeners = new Set<Listener>();

export function subscribeDroppedFoodLogs(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** `tell` is false where this phone was deleting the food anyway. */
export function announceDroppedFoodLogs(ids: ReadonlySet<string>, tell: boolean): void {
  for (const listener of listeners) listener(ids);
  // Dynamic imports keep sonner and the cache out of the sync engine's static graph.
  void import('@/lib/cache-groups').then(c => c.invalidateNutritionWrite()).catch(() => {});
  if (tell) {
    void import('sonner')
      .then(({ toast }) => toast.info(FOOD_LOG_DELETED_NOTICE, { id: 'food-log-deleted' }))
      .catch(() => {});
  }
}
