import { deadLettered, type Rejection } from './set-aside.ts';

// Which queued change an ordered outbox sends next (#4720). A change set aside is passed over. One
// the server refused waits out its back-off (`rejected.retryAt`, from `countRefusal`); changes for
// other records go ahead of it, but a later change that `related` says belongs with a waiting one
// never overtakes it: an edit and the delete behind it, a log and its undo.
export function nextToSend<T extends { rejected?: Rejection }>(
  operations: readonly T[],
  now: number,
  related: (earlier: T, later: T) => boolean,
): T | null {
  const waiting: T[] = [];
  for (const operation of operations) {
    if (deadLettered(operation)) {
      continue;
    }
    if (operation.rejected?.retryAt !== undefined && operation.rejected.retryAt > now) {
      waiting.push(operation);
    } else if (!waiting.some((earlier) => related(earlier, operation))) {
      return operation;
    }
  }
  return null;
}

// An op saved before refusals were kept as a `Rejection` carried only a count.
export function refusalBefore(operation: {
  rejected?: Rejection;
  attempts?: number;
}): Rejection | undefined {
  return (
    operation.rejected ??
    (operation.attempts ? { error: '', at: 0, attempts: operation.attempts } : undefined)
  );
}
