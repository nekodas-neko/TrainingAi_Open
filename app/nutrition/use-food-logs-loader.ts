import { useCallback, useEffect, type Dispatch, type SetStateAction, type MutableRefObject } from 'react'
import type { FoodLogWithItem } from '@trainingai/shared/types/nutrition'
import { cachedFetch } from '@/lib/sqlite/cache'
import { NUTRITION_FOOD_LOGS_TTL } from '@trainingai/shared/cache-ttl'
import { getLocalStore } from '@/lib/local-store'
import { subscribeDroppedFoodLogs } from '@/lib/local-store/deleted-elsewhere-signal'
import { decideLogsApplication } from './food-log-application'
import { toLocalFoodItems, toLocalFoodLogs } from './food-log-hydration'
import { pendingDeletedIds, withoutPendingDeletes } from '@trainingai/shared/sync/pending-deletes'

/**
 * Load one day's food logs, local-first, and hydrate the local store from the server copy.
 *
 * Moved out of `nutrition-content.tsx` unchanged (Q-406), which sat at **exactly the 800-line
 * ceiling** and so could not take a single line of the Q-395 rework. Sixty-nine lines of it were
 * this one function, and it is the file's most self-contained piece: four inputs, no JSX, no other
 * state.
 *
 * **Every comment below is load-bearing and was moved with the code.** This is the path behind the
 * "logged food vanished on reload" reports — the ordering of local render, server fetch and
 * hydrate, and the rule that a local-store failure must never blank the list, are the fixes for
 * those. Do not reorder them to make the function read more neatly.
 */
export function useFoodLogsLoader({ userId, logsDateRef, selectedDateRef, setLogs }: {
  userId: string | undefined
  /** Which date `logs` currently holds, so a late response for another day can be dropped. */
  logsDateRef: MutableRefObject<string | null>
  selectedDateRef: MutableRefObject<string>
  setLogs: Dispatch<SetStateAction<FoodLogWithItem[]>>
}) {
  // #5255: a food an upload found deleted elsewhere leaves the list and its total at once. A reload
  // cannot do it: an empty day is not allowed to replace a list that has rows.
  useEffect(() => subscribeDroppedFoodLogs(
    ids => setLogs(prev => prev.filter(l => !ids.has(l.id))),
  ), [setLogs])

  return useCallback(async (today: string) => {
    const applyLogs = (next: FoodLogWithItem[]) => {
      // Read outside the updater: reading the ref *inside* would let React's dev-mode double-invoke
      // see its own write and flip 'replace' to 'keep' on the second pass.
      const logsDate = logsDateRef.current;
      const selectedDate = selectedDateRef.current;
      setLogs(prev => {
        const decision = decideLogsApplication({
          fetchDate: today, selectedDate, logsDate,
          nextIsEmpty: next.length === 0, prevIsEmpty: prev.length === 0,
        });
        if (decision === 'drop') return prev;
        logsDateRef.current = today;
        return decision === 'keep' ? prev : next;
      });
    };
    const store = userId ? getLocalStore(userId) : null;
    if (!store) {
      await cachedFetch<FoodLogWithItem[]>(
        `nutrition-food-logs-${today}`, `/api/nutrition/food-logs?date=${today}`, NUTRITION_FOOD_LOGS_TTL,
        d => applyLogs(Array.isArray(d) ? d : []),
      );
      return;
    }
    // Best-effort instant local render (offline-first; includes unsynced adds).
    try {
      applyLogs(await store.getFoodLogsWithItems(today));
    } catch { /* local store not ready — the server render below still runs */ }

    // The server copy is authoritative and MUST render whenever we're online —
    // a local-store error must never blank the list. (A local read/hydrate that
    // threw here previously left the page empty, so logged food "vanished on
    // reload" even though the server had it.) Fetch it, hydrate the local store
    // for offline use, and if that hydration/read fails, render the server copy.
    let server: FoodLogWithItem[] | null = null;
    try {
      const res = await fetch(`/api/nutrition/food-logs?date=${today}`);
      if (res.ok) {
        const d = await res.json();
        if (Array.isArray(d)) server = d as FoodLogWithItem[];
      }
    } catch { /* offline — keep whatever the local render above produced */ }
    if (!server) return;

    // BF-47. The server copy is authoritative about everything EXCEPT a row the user has already
    // deleted here and whose delete is still in the outbox. `pushMutations` has not run yet, so the
    // server still holds it — and both uses of `server` below would put it back: `applyDelta`
    // re-inserts it locally when this device never held the row (a log created on web or another
    // device), and the `catch` fallback renders it outright. The owner sees the row vanish, come
    // back, and then go for good on the next screen swap, which is when the push has landed.
    //
    // This is the screen-level twin of the `sync_status = 'synced'` gate `applyDelta` already
    // applies to pulls. Inverting the authority instead is the fix NOT to make: that line's comment
    // records the bug it exists to prevent — a local read that threw once left the page blank, so
    // logged food "vanished on reload" even though the server had it. Both failures are real.
    //
    // Best-effort: an outbox read that throws leaves the previous behaviour rather than blanking
    // the list, which is the same trade every other step in this function makes.
    try {
      const deleted = pendingDeletedIds(await store.getQueuedMutationsForDomain(userId!, 'food_logs'), 'food_logs');
      server = withoutPendingDeletes(server, deleted, l => l.id);
    } catch { /* outbox unreadable — fall through with the unfiltered server copy */ }

    try {
      const nowIso = new Date().toISOString();
      // BF-72: both payloads are built by `food-log-hydration.ts` rather than inline here. The
      // defect this fixes was a *missing field in an object literal* — `savedMealId` and
      // `mealGroupId` were absent, the local upsert wrote NULL over them, and the next line
      // re-read and rendered the stripped copy. Nothing typed catches that, because every field is
      // optional going in; a named function with a test that lists the columns does.
      await store.applyDelta({
        foodItems: toLocalFoodItems(server, nowIso, await store.getRetiredFoodIds()),
        foodLogs: toLocalFoodLogs(server, today, nowIso),
      });
      applyLogs(await store.getFoodLogsWithItems(today));
    } catch {
      // Local hydrate/read failed (e.g. the on-device table isn't there yet) —
      // render the authoritative server copy so food always shows when online.
      applyLogs(server);
    }
  }, [userId, logsDateRef, selectedDateRef, setLogs]);
}
