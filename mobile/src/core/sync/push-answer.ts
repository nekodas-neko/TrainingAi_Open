import {
  ACTIVITY_DELETED_WARNING,
  SLEEP_NIGHT_REMOVED_WARNING,
  FOOD_LOG_DELETED_WARNING,
  SAVED_MEAL_DELETED_WARNING,
  SUPPLEMENT_DELETED_WARNING,
  VALUE_DISCARDED_WARNING_PREFIX,
} from '@trainingai/shared/errors';
import { SUPERSEDED_WARNING } from '@trainingai/shared/sync/edited-at';
import {
  MAX_MUTATION_ATTEMPTS,
  resolveFailedOutboxIds,
  type PushErrorRecord,
} from '@trainingai/shared/sync/push-retry';

/**
 * What a queue should do with the one mutation it sent to `/api/sync/push`. The rules are the
 * shared ones (`resolveFailedOutboxIds`, `MAX_MUTATION_ATTEMPTS`), the same ActivityStore applies:
 * `accepted` (done), `hold` (the server could not write, or the answer says nothing settled; try
 * again, count nothing), `refused` with the attempt number this refusal makes, and `final` once
 * that reaches MAX_MUTATION_ATTEMPTS, when the caller sets the op aside.
 */
export type PushVerdict =
  /** `superseded`: the server kept a newer copy of this record (its `superseded` warning named this change). */
  | { kind: 'accepted'; superseded?: true; deletedMeal?: true; deletedRow?: true }
  | { kind: 'hold'; error: string }
  | { kind: 'refused'; error: string; attempts: number; final: boolean };

/** Whether the answer's `warnings` name this change as skipped for a newer server copy. Other warnings are ignored. */
export function wasSuperseded(id: string, answer: { warnings?: unknown }): boolean {
  return (
    Array.isArray(answer.warnings) &&
    answer.warnings.some(
      (entry) =>
        !!entry &&
        typeof entry === 'object' &&
        (entry as { id?: unknown }).id === id &&
        (entry as { warning?: unknown }).warning === SUPERSEDED_WARNING,
    )
  );
}

/** Whether the answer's `warnings` say the server skipped this saved-meal write because that meal is deleted (#4312). */
export function wasSkippedForDeletedMeal(id: string, answer: { warnings?: unknown }): boolean {
  return (
    Array.isArray(answer.warnings) &&
    answer.warnings.some(
      (entry) =>
        !!entry &&
        typeof entry === 'object' &&
        (entry as { id?: unknown }).id === id &&
        (entry as { warning?: unknown }).warning === SAVED_MEAL_DELETED_WARNING,
    )
  );
}

/** Whether the server skipped this food-log, supplement, activity or bedtime edit because its row is deleted. */
export function wasSkippedForDeletedRow(id: string, answer: { warnings?: unknown }): boolean {
  return (
    Array.isArray(answer.warnings) &&
    answer.warnings.some((entry) => {
      const w = entry as { id?: unknown; warning?: unknown } | null;
      return (
        w?.id === id &&
        (w.warning === FOOD_LOG_DELETED_WARNING ||
          w.warning === SUPPLEMENT_DELETED_WARNING ||
          w.warning === ACTIVITY_DELETED_WARNING ||
          w.warning === SLEEP_NIGHT_REMOVED_WARNING)
      );
    })
  );
}

/** Whether the server stored this change without a value it does not accept (#5012). */
export function lostValue(id: string, answer: { warnings?: unknown }): boolean {
  return (
    Array.isArray(answer.warnings) &&
    answer.warnings.some((entry) => {
      const w = entry as { id?: unknown; warning?: unknown } | null;
      return w?.id === id && typeof w.warning === 'string' && w.warning.startsWith(VALUE_DISCARDED_WARNING_PREFIX);
    })
  );
}

export function readPushAnswer(
  op: { id: string; domain: string; date: string; attempts?: number },
  answer: { processed?: unknown; errors?: unknown; warnings?: unknown },
): PushVerdict {
  const errors = (Array.isArray(answer.errors) ? answer.errors : []).filter(
    (entry): entry is PushErrorRecord =>
      !!entry && typeof entry === 'object' && typeof (entry as PushErrorRecord).domain === 'string',
  );
  const failure = resolveFailedOutboxIds([op], errors).get(op.id);
  if (failure?.retryable) {
    return { kind: 'hold', error: failure.error };
  }
  if (failure) {
    const attempts = (op.attempts ?? 0) + 1;
    return {
      kind: 'refused',
      error: failure.error,
      attempts,
      final: attempts >= MAX_MUTATION_ATTEMPTS,
    };
  }
  if (answer.processed !== 1 || (Array.isArray(answer.errors) && answer.errors.length)) {
    return { kind: 'hold', error: 'Upload not confirmed.' };
  }
  if (wasSkippedForDeletedMeal(op.id, answer)) {
    return { kind: 'accepted', deletedMeal: true };
  }
  if (wasSkippedForDeletedRow(op.id, answer)) {
    return { kind: 'accepted', deletedRow: true };
  }
  return wasSuperseded(op.id, answer) ? { kind: 'accepted', superseded: true } : { kind: 'accepted' };
}

/**
 * The same rules for a push that carried several mutations: one verdict per mutation, read from
 * the server's per-id answers. A mutation the answer names as failed is `hold` (a write the server
 * could not make: counts against nothing) or `refused`. One it does not name is `accepted` only
 * when the answer accounts for the whole batch (`processed` plus the named failures equals what
 * was sent); otherwise nothing says which of them settled, so each is `hold` and is sent again,
 * which the server takes as it took the first (an upsert by id, or a delete of a tombstone).
 */
export function readBatchAnswer(
  ops: { id: string; domain: string; date: string }[],
  answer: { processed?: unknown; errors?: unknown; warnings?: unknown },
): Map<string, PushVerdict> {
  const errors = (Array.isArray(answer.errors) ? answer.errors : []).filter(
    (entry): entry is PushErrorRecord =>
      !!entry && typeof entry === 'object' && typeof (entry as PushErrorRecord).domain === 'string',
  );
  const failures = resolveFailedOutboxIds(ops, errors);
  const named = ops.filter((op) => failures.has(op.id)).length;
  const accounted =
    typeof answer.processed === 'number' &&
    Array.isArray(answer.errors) &&
    answer.errors.length === errors.length &&
    answer.processed + named === ops.length;
  const verdicts = new Map<string, PushVerdict>();
  for (const op of ops) {
    const failure = failures.get(op.id);
    if (failure?.retryable) {
      verdicts.set(op.id, { kind: 'hold', error: failure.error });
    } else if (failure) {
      verdicts.set(op.id, { kind: 'refused', error: failure.error, attempts: 1, final: false });
    } else {
      verdicts.set(
        op.id,
        !accounted
          ? { kind: 'hold', error: 'Upload not confirmed.' }
          : wasSkippedForDeletedRow(op.id, answer)
            ? { kind: 'accepted', deletedRow: true }
            : { kind: 'accepted' },
      );
    }
  }
  return verdicts;
}
