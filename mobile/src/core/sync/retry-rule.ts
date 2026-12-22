import { deadLettered, type Rejection } from './set-aside.ts';

// The one rule Retry follows in every outbox (#4726): a set-aside change is never sent again when
// a later change to the same row is already live (queued, waiting out a back-off, or in flight; an
// in-flight change stays in its queue until the server's copy is confirmed). Sending it after the
// newer one would put the older value over it. The caller drops it with the "replaced" notice.
export function supersededOnRetry<T extends { id: string; rejected?: Rejection }>(
  queue: readonly T[],
  id: string,
  sameRow: (older: T, newer: T) => boolean,
): T | null {
  const at = queue.findIndex((op) => op.id === id);
  const target = queue[at];
  if (!target || !deadLettered(target)) {
    return null;
  }
  return queue.slice(at + 1).some((op) => !deadLettered(op) && sameRow(target, op)) ? target : null;
}
