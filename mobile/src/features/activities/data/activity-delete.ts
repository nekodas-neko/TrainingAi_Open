import type { HistoryOutbox } from '../../workouts/data/HistoryOutbox.ts';
import type { ActivityStore } from './ActivityStore.ts';

// #5256: the activity store is told about a delete so that an edit it overtakes is dropped quietly,
// and a walk still being recorded is not queued again. A delete that never gets saved, or is later
// discarded, takes that back, or the walk would stop queueing its heart rate.
type Activities = Pick<ActivityStore, 'noteDeleting' | 'forgetDeleting'> | null | undefined;

export async function deleteActivity(
  activities: Activities,
  history: Pick<HistoryOutbox, 'enqueue'>,
  date: string,
  id: string,
) {
  // Before the delete can upload.
  await activities?.noteDeleting(id).catch(() => {});
  try {
    await history.enqueue('activity_logs', date, { id, deleted: true });
  } catch (failure) {
    await activities?.forgetDeleting(id).catch(() => {});
    throw failure;
  }
}

/** Sync health's Discard of a queued history change. */
export async function discardHistoryChange(
  history: Pick<HistoryOutbox, 'getSnapshot' | 'discardRejected'>,
  activities: Activities,
  changeId: string,
  unreadable?: boolean,
) {
  const change = history.getSnapshot().operations.find((op) => op.id === changeId);
  await history.discardRejected(changeId, unreadable);
  if (!unreadable && change?.domain === 'activity_logs' && change.payload.deleted === true) {
    // The change is already discarded: a store that cannot open must not report it as kept.
    await activities?.forgetDeleting(String(change.payload.id)).catch(() => {});
  }
}
