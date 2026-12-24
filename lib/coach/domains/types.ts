import type { getDb } from '@/lib/data/postgres/client'
import { type CoachPatch, type PatchChange } from '../patch'

export type Db = ReturnType<typeof getDb>

export type ConsequenceKind = 'warn' | 'info' | 'good'
export interface Consequence {
  kind: ConsequenceKind
  text: string
}

/** A field whose stored value no longer matches the patch's `from`. */
export interface Drift {
  changeId: string
  field: string
  expected: string
  actual: string
}

export interface PreviewResult {
  consequences: Consequence[]
  drift: Drift[]
  /** Null when the target is gone or is not the caller's. */
  target: { id: string | null; label: string } | null
  /** #3896: the change cannot be made as asked (a rep range or rest outside the limits), in plain
   *  words. The card shows it and offers no Apply. Absent for every domain that cannot refuse. */
  refusal?: string
  /** #3896 F1: each relative request the preview worked out (`more_reps` → `"12-15"`). Apply carries
   *  these instead of the word, so what is stored is what the card showed. */
  resolved?: { changeId: string; to: string }[]
  /** #5029: what a change row reads where the stored values make it differ from the patch's own
   *  `from` and `to` (an injury note). Display only: Apply does not carry it. */
  shown?: { changeId: string; from: string | null; to: string }[]
}

export type ApplyOutcome =
  | { ok: true; changeId: string; summary: string }
  | { ok: false; reason: 'not_found'; /** Undo only (#5122): the change's target was deleted, so there is nothing left to put back. */ targetGone?: true }
  | { ok: false; reason: 'stale'; drift: Drift[] }
  | { ok: false; reason: 'invalid'; detail: string }
  /** Gave up waiting for a lock another writer held (#4080). Nothing was written; the same request can be sent again. */
  | { ok: false; reason: 'busy'; /** What to tell the person instead of the lock-wait sentence (#4547). */ detail?: string }

/**
 * Every reason an Undo can be refused as `invalid`, each marked. `undo` can return no other (`UndoInvalid`),
 * so a new reason is added here and marked, or it does not type-check. The Undo route answers `never` with 409,
 * which the phone closes the row on, and the rest with 400, which keeps its button.
 * The other refusals say this by their status: `not_found` and `stale` close, `busy` is sent again.
 */
export const UNDO_REFUSALS = {
  /** The program a phase change or early deload was made on. */
  programDeleted: 'never',
  /** The exercise a swap or edit was made on, gone before the write. */
  exerciseGone: 'never',
  /** The session or program a removal came out of. */
  removalTargetGone: 'never',
  /** A program edit dropped the removed row, so it cannot be put back. */
  removalOverwritten: 'never',
  oneShotSpent: 'never',
  /** A record this code cannot put back. */
  unreadableChange: 'never',
  /** Another injury holds the area: it passes once that one is recovered. */
  injuryAreaTaken: 'later',
  /** Already the end state asked for. Stays a 400: the phone reads that sentence as success. */
  alreadyUndone: 'done',
} as const satisfies Record<string, 'never' | 'later' | 'done'>

export type UndoInvalid = { ok: false; reason: 'invalid'; detail: string; refusal: keyof typeof UNDO_REFUSALS }
export type UndoRefused = Exclude<ApplyOutcome, { ok: true } | { reason: 'invalid' }> | UndoInvalid
export type UndoOutcome = Extract<ApplyOutcome, { ok: true }> | UndoRefused

export const undoRefused = (refusal: UndoInvalid['refusal'], detail: string): UndoInvalid =>
  ({ ok: false, reason: 'invalid', refusal, detail })

/** A change not yet undone, as the history read has it. */
export interface UndoCandidate {
  id: string
  targetId: string
  beforeState: Record<string, unknown>
}

/**
 * One of these per writable domain.
 *
 * `apply` receives only the changes the user accepted and must write **nothing** if it is going to
 * refuse — a half-applied patch is worse than a rejected one, because the confirmation the user
 * saw no longer describes what happened.
 *
 * `undo` restores from the `beforeState` that `apply` captured in the same request. Re-deriving it
 * later would read a row that may already have moved.
 */
export interface DomainHandler {
  /**
   * #3896 step 5: apply and undo run in one transaction with the `coach_changes` write, so the
   * domain's own writes and the record of them commit together. The handler receives the
   * transaction as its `db`, and may throw `StaleLiftPreference`-style errors carrying `drift` to
   * roll everything back as stale. Domains without it keep their existing, untransacted path.
   */
  transactional?: boolean
  preview(db: Db, userId: string, patch: CoachPatch): Promise<PreviewResult>
  /**
   * Reads a transactional `apply` needs that go through the connection pool, run BEFORE the
   * transaction opens so that `apply` never holds one connection while waiting on another. Its result
   * is passed to `apply` as `prepared`. Anything that must be checked against the rows the change
   * writes (a `from` value) stays in `apply`, inside the transaction.
   */
  prepare?(db: Db, userId: string, patch: CoachPatch): Promise<unknown>
  apply(
    db: Db,
    userId: string,
    patch: CoachPatch,
    accepted: PatchChange[],
    prepared?: unknown,
  ): Promise<
    | {
        ok: true; summary: string; beforeState: Record<string, unknown>; targetId: string
        /** The accepted changes as they were written, when a `to` differs from the one asked for (#4452). */
        recorded?: PatchChange[]
      }
    | Exclude<ApplyOutcome, { ok: true }>
  >
  /**
   * Locks an undo needs beyond the domain lock `undoCoachChange` already holds, taken after it and before the
   * drift check (#4420). Only for a handler whose apply is serialised on a second lock.
   */
  lockForUndo?(db: Db, userId: string, targetId: string): Promise<void>
  undo(
    db: Db,
    userId: string,
    targetId: string,
    beforeState: Record<string, unknown>,
  ): Promise<{ ok: true; /** Said to the user after the summary when the undo restored nothing. */ note?: string } | UndoRefused>
  /**
   * True only when this person's target was deleted: the one rule for "the target is gone", set by the domain
   * that owns the row (#5141). False for a live row and for another account's. Absent where a domain has
   * nothing that can be deleted under a change, or nobody asks.
   */
  targetGone?(db: Db, userId: string, targetId: string): Promise<boolean>
  /**
   * #5156: of these changes not yet undone, the ones whose Undo can only be refused because the target was
   * deleted, each with that refusal. Built on the same rule as `targetGone`, in one read for the lot. Asked
   * again on every history read, so a target that comes back offers Undo again.
   */
  undoGone?(db: Db, userId: string, changes: UndoCandidate[]): Promise<Map<string, UndoRefused>>
  /**
   * The target's current values, keyed by patch field — what `undoCoachChange` compares against
   * the change's `to` before restoring (Q-468).
   *
   * **The map's keys are the check's scope.** A change whose field is absent is not scalar state
   * on the target and is not compared — `removed`, `newExerciseMuscles` and the rest of the
   * create-on-swap fields describe an action, not a value that can have moved. That is the same
   * distinction apply draws with its per-domain `skip` predicates, expressed once instead of
   * five times.
   *
   * `null` means there is nothing to compare — the target is gone, or was never a row. Undo still
   * runs: a removal's undo re-inserts precisely the row that is missing, so "gone" is the expected
   * state there rather than a reason to refuse.
   */
  currentState(
    db: Db,
    userId: string,
    targetId: string,
  ): Promise<Record<string, unknown> | null>
}

/** What a handler's `apply` returns: the written change, or a refusal. */
export type HandlerApplyResult = Awaited<ReturnType<DomainHandler['apply']>>

/**
 * Shared drift check for scalar fields. Kept in one place so every domain refuses a moved base the
 * same way — and, since Q-468, so that undo refuses one by exactly the same rule.
 *
 * `side` is which end of the change the stored value is compared against:
 *
 * - **`'from'`** (apply) — "is the target still where this suggestion was written against?"
 * - **`'to'`** (undo) — "does the target still hold what this change set?" Without it, undo read
 *   its `beforeState` and wrote it back over whatever was there. Measured entirely inside the
 *   Coach's own flow: change A (Barbell→Dumbbell), change B (Dumbbell→Incline), then undo A →
 *   200 and the row became `Barbell` while the history still claimed B was in effect. Undoing
 *   everything afterwards left `Dumbbell` — a value the user never chose.
 */
export function driftAgainst(
  accepted: PatchChange[],
  current: Record<string, unknown>,
  skip: (c: PatchChange) => boolean = () => false,
  side: 'from' | 'to' = 'from',
): Drift[] {
  const out: Drift[] = []
  for (const c of accepted) {
    if (skip(c)) continue
    const actual = current[c.field]
    const expected = (c as Record<string, unknown>)[side]
    if (String(actual ?? '') !== String(expected ?? '')) {
      out.push({
        changeId: c.id,
        field: c.field,
        expected: String(expected ?? '—'),
        actual: String(actual ?? '—'),
      })
    }
  }
  return out
}

/** What a program undo says when the program was deleted after the change (#4145): both program undos refuse. */
export const DELETED_PROGRAM_UNDO = 'This program was deleted, so the change cannot be undone'
