import { remainingDayCheckin } from '@trainingai/shared/validation/day-checkin';

type Queued = { id: string; payload: Record<string, unknown> };

// #5104. A check-in save writes only the answers it carries, so a set-aside one is not obsolete
// just because a newer one for its day exists: it keeps the answers no newer one gave. Returns the
// queue with those trimmed, and the ids with nothing left to send.
export function trimOlderCheckins<T extends Queued>(
  queue: readonly T[],
  older: ReadonlySet<string>,
  newerThan: (op: T) => readonly T[],
): { queue: T[]; emptied: Set<string> } {
  const emptied = new Set<string>();
  const trimmed = queue.map((op) => {
    if (!older.has(op.id)) {
      return op;
    }
    let payload: Record<string, unknown> | null = op.payload;
    for (const newer of newerThan(op)) {
      payload = payload && remainingDayCheckin(payload, newer.payload);
    }
    if (!payload) {
      emptied.add(op.id);
      return op;
    }
    return { ...op, payload };
  });
  return { queue: trimmed.filter((op) => !emptied.has(op.id)), emptied };
}
