import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import { shiftDateStr } from '@trainingai/shared/date-utils'
import { promptSafeLine } from '@trainingai/shared/ai/untrusted-text'
import * as s from '@/lib/data/postgres/schema'
import { excludeInjuredExercises } from '@trainingai/shared/workout/injury-substitution'
import { INJURY_AREA_WHITESPACE, INJURY_NOTE_MAX, injuryAreaKey, injuryAreaTakenMessage, isBlankInjuryArea, mergeInjuryNote, normalizeInjuryArea } from '@trainingai/shared/injury-area'
import type { Consequence, DomainHandler, Db, Drift, HandlerApplyResult, PreviewResult } from './types'
import { REPLACES_NOTE, type CoachPatch, type PatchChange } from '../patch'
import { driftAgainst, undoRefused } from './types'
import { withBoundedLockWait, withDomainLock } from '../lock-wait'
import { activeProgramIdSql } from '@/lib/data/postgres/slices/active-program'

/**
 * Logging an injury, and nothing else.
 *
 * **Coach deliberately does not act on the injury.** The owner asked that it behave exactly as
 * manual injury entry does, and that behaviour already exists end to end:
 *
 *   - `packages/shared/src/ai-periodization/signals.ts` derives `activeInjuredMusclesInSession`
 *     from active injuries;
 *   - the periodization prompt weighs it and can return `session_swap_recommended` or
 *     `deload_recommended`;
 *   - `emergency-deload.ts` deliberately excludes injuries as a *blunt standalone* trigger (AI-4)
 *     so severity and muscle get weighed instead — that comment is a decision, not an oversight;
 *   - `injurySafeAlternatives` drives per-exercise substitutions at workout time.
 *
 * So the write here is a single row, and everything downstream happens because the row exists.
 * The round-3 mockup drew a "flag N exercises" toggle; that was a second implementation of
 * machinery the app already has, and it is not built.
 */

/**
 * What `apply` writes when the proposal carries no severity — which, since Q-227, is the normal case
 * rather than the exception: the model is told to leave the field out instead of guessing. Named
 * once because `preview` has to tell the user this exact value before `apply` writes it; two copies
 * of the literal would let the confirmation screen promise one thing and the row record another.
 */
const ASSUMED_SEVERITY = 'moderate'

// #4426: the whitespace set and the normal form live in `packages/shared/src/injury-area.ts`, where the phone
// can import them too. `normalizeInjuryArea` is re-exported so existing importers keep working.
export { normalizeInjuryArea }

/**
 * The same key in SQL, for the stored column and for the proposed value alike, so a stored row and a
 * proposal are always compared by one rule. Collapse first (any whitespace becomes one space), then trim.
 * The pattern travels as a query parameter, so Postgres' regex engine reads the same escapes JavaScript does.
 * The outer replace is `injuryAreaKey`'s `core` → `abs` (#5013).
 */
export function injuryAreaKeySql(value: unknown) {
  return sql`regexp_replace(lower(btrim(regexp_replace((${value})::text, ${INJURY_AREA_WHITESPACE}, ' ', 'g'), ' ')), '^core$', 'abs')`
}

/**
 * #4420: take the per-user, per-area lock of an injury's row and read the row under it, for the resolve and
 * the Undo alike (a create and an update take the same lock, so nothing of one injury interleaves). The caller
 * already holds the injury's own domain lock; this is the second lock, always after it.
 *
 * The lock is keyed on the SQL key, computed where the lock is taken: Postgres and JavaScript lower-case a few
 * letters differently, so a JavaScript key could call a renamed area "already held". If the area was edited
 * between the unlocked read that named the lock and the locked one, the lock for the area the row has now is
 * taken as well and the row read again; each wait is bounded, so a cycle ends as `busy`. When the area keeps
 * changing under it, throws a lock timeout (55P03), which the caller answers `busy`. A row that is gone comes
 * back as `row: undefined`, not an error.
 */
/**
 * #4426: THE per-user, per-area advisory lock of an injury, written once. The Coach's create, update, resolve
 * and Undo and `POST /api/injuries` (`logActiveInjury`) all take it through here, so a hand-logged injury and
 * a Coach-logged one for one area queue behind each other. `areaKey` is the SQL form of the key
 * (`injuryAreaKeySql(...)`, or a key read from a row). Bounded by `withBoundedLockWait`: a wait past it throws 55P03.
 */
export async function lockInjuryAreaKey(db: Db, userId: string, areaKey: unknown): Promise<void> {
  await withBoundedLockWait(db, () => db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('injuries:muscle'), hashtext(${userId}::text || ':' || ${areaKey}::text))`))
}

export async function lockInjuryArea(db: Db, userId: string, id: string, alsoArea?: string) {
  const readRow = async () => (await db
    .select({
      id: s.injuries.id, muscleName: s.injuries.muscleName, resolvedDate: s.injuries.resolvedDate,
      areaKey: sql<string>`${injuryAreaKeySql(s.injuries.muscleName)}`,
    })
    .from(s.injuries)
    .where(and(eq(s.injuries.id, id), eq(s.injuries.userId, userId)))
    .limit(1))[0]
  // #4453: a rename touches two areas, the one the injury has and the one it is going to. Both locks are taken in
  // one fixed order (the keys sorted), so two renames crossing each other queue instead of each holding one lock
  // and waiting for the other's. A key found later (the row's area moved while the first was taken) is taken as
  // before, bounded, so a cycle that way ends as `busy`.
  const alsoKey = alsoArea === undefined ? null
    : String((await db.execute(sql`SELECT ${injuryAreaKeySql(alsoArea)} AS k`)).rows[0]?.k ?? '')
  let row = await readRow()
  const held = new Set<string>()
  for (let i = 0; row && i < 3; i++) {
    const wanted = [row.areaKey, ...(alsoKey === null ? [] : [alsoKey])].filter(k => !held.has(k))
    if (wanted.length === 0) break
    for (const key of [...new Set(wanted)].sort()) {
      held.add(key)
      await lockInjuryAreaKey(db, userId, key)
    }
    row = await readRow()
  }
  if (row && !held.has(row.areaKey)) throw Object.assign(new Error('injury: the area changed while its lock was taken'), { code: '55P03' })
  return { row, held }
}

/**
 * #4453: the other active injury of an area, under the area's lock (the caller holds it): not recovered, not
 * deleted, not `exceptId`, matched by the one area key. The most recently updated, as `activeInjury` picks.
 */
export async function otherActiveInjury(db: Db, userId: string, area: string, exceptId: string) {
  const [row] = await db
    .select({ id: s.injuries.id, muscleName: s.injuries.muscleName })
    .from(s.injuries)
    .where(and(
      eq(s.injuries.userId, userId),
      sql`${injuryAreaKeySql(s.injuries.muscleName)} = ${injuryAreaKeySql(area)}`,
      isNull(s.injuries.resolvedDate),
      isNull(s.injuries.deletedAt),
      sql`${s.injuries.id} <> ${exceptId}`,
    ))
    .orderBy(desc(s.injuries.updatedAt), desc(s.injuries.id))
    .limit(1)
  return row ?? null
}

async function activeInjury(db: Db, userId: string, muscleName: string) {
  const [row] = await db
    .select({
      id: s.injuries.id,
      muscleName: s.injuries.muscleName,
      severity: s.injuries.severity,
      notes: s.injuries.notes,
      resolvedDate: s.injuries.resolvedDate,
    })
    .from(s.injuries)
    .where(and(
      eq(s.injuries.userId, userId),
      sql`${injuryAreaKeySql(s.injuries.muscleName)} = ${injuryAreaKeySql(muscleName)}`,
      isNull(s.injuries.resolvedDate),
      isNull(s.injuries.deletedAt),
    ))
    // Two active rows for one area can exist; the most recently updated one is the one looked up, every time.
    .orderBy(desc(s.injuries.updatedAt), desc(s.injuries.id))
    .limit(1)
  return row ?? null
}

const MOVE_REFUSED = 'The area of a logged injury is changed in Health → Injuries'
const NOTE_FULL = `The new detail does not fit in the logged note (${INJURY_NOTE_MAX} characters). Shorten the note in Health → Injuries, or leave the note off`

/** #4452: true when the proposed note would be added to the stored one and the two do not fit. */
function noteTooLong(stored: string | null, added: string | undefined): boolean {
  const merged = mergeInjuryNote(stored, added)
  return merged !== stored && (merged?.length ?? 0) > INJURY_NOTE_MAX
}

/** #4452: true when a proposal names one logged injury's area as `from` and another area as `to`. */
async function movesLoggedInjury(db: Db, userId: string, from: unknown, to: string): Promise<boolean> {
  if (typeof from !== 'string' || injuryAreaKey(from) === injuryAreaKey(to)) return false
  return !!await activeInjury(db, userId, from)
}

/** One owner-scoped injury row by id, resolved or not (a recovered injury is still the one asked about). */
async function injuryRow(db: Db, userId: string, id: string) {
  const [row] = await db
    .select({ id: s.injuries.id, resolvedDate: s.injuries.resolvedDate })
    .from(s.injuries)
    .where(and(eq(s.injuries.id, id), eq(s.injuries.userId, userId), isNull(s.injuries.deletedAt)))
    .limit(1)
  return row ?? null
}

/**
 * The stored injury as the patch's fields name it (#4411), so the preview and the apply of a create
 * measure every field against the same row. The row was found by the proposed area without regard to
 * case and surrounding spaces, so the area is reported as the change names it: its `from` when that
 * is the same area, otherwise the proposed `to`. A reader that compares `actual` with `to` then reads
 * the area as holding, and a differently typed row is not out of date for that alone.
 */
function storedFields(
  row: { muscleName: string; severity: string; notes: string | null },
  changes: { field: string; from?: unknown; to?: unknown }[],
): Record<string, unknown> {
  const area = changes.find(c => c.field === 'muscleName')
  // #4425: the row was found through the SQL key of `to`, so `to` names this area whatever JavaScript's lower
  // case makes of it (a dotted capital I folds differently in Postgres). A `from` that is the same area as
  // either the row or `to`, by the JavaScript key, is that area too.
  const toKey = typeof area?.to === 'string' ? injuryAreaKey(area.to) : null
  const same = (v: unknown): v is string =>
    typeof v === 'string' && (injuryAreaKey(v) === injuryAreaKey(row.muscleName) || (toKey !== null && injuryAreaKey(v) === toKey))
  const muscleName = same(area?.from) ? area.from : typeof area?.to === 'string' ? area.to : row.muscleName
  return { muscleName, severity: row.severity, notes: row.notes }
}

/** #5029: a note change marked as a correction of the stored note, with a note to put there. */
const isCorrection = (c: PatchChange | undefined) =>
  c?.field === 'notes' && c.correction === true && !isBlankInjuryArea(String(c.to))

/** #5029: a correction with nothing a person can see in it: refused, not stored as the note. */
const isBlankCorrection = (c: PatchChange | undefined) =>
  c?.field === 'notes' && c.correction === true && isBlankInjuryArea(String(c.to))
const BLANK_CORRECTION = 'The corrected note is empty'

/** The injury a proposal names as its target, recovered or removed since: the person's own, or nothing. */
async function goneTarget(db: Db, userId: string, patch: CoachPatch): Promise<boolean> {
  if (!patch.targetId) return false
  const [row] = await db
    .select({ resolvedDate: s.injuries.resolvedDate, deletedAt: s.injuries.deletedAt })
    .from(s.injuries)
    .where(and(eq(s.injuries.id, patch.targetId), eq(s.injuries.userId, userId)))
    .limit(1)
  return !!row && (row.resolvedDate != null || row.deletedAt != null)
}

/**
 * #5029: with no active injury of the area, true when the proposal was written against one that is gone, so
 * applying it would log a new one with a severity and note the card never showed. The one rule of the preview
 * and the apply. It takes evidence: the card said it updates an injury that has since been recovered or
 * removed, or every severity and note the changes name is what a recovered injury of the area holds, and
 * that one has a note in common or was recovered in the last week. A `from` alone proves nothing: someone
 * hurt again where they once recovered must be able to log it, whatever `from` the model filled in.
 */
async function writtenForGoneInjury(db: Db, userId: string, patch: CoachPatch, muscleName: string, today: string): Promise<boolean> {
  if (patch.updatesShown && await goneTarget(db, userId, patch)) return true
  const named = patch.changes.filter(c => (c.field === 'severity' || c.field === 'notes') && String(c.from ?? '').trim() !== '')
  if (named.length === 0) return false
  const gone = await db
    .select({ severity: s.injuries.severity, notes: s.injuries.notes, resolvedDate: s.injuries.resolvedDate })
    .from(s.injuries)
    .where(and(
      eq(s.injuries.userId, userId),
      sql`${injuryAreaKeySql(s.injuries.muscleName)} = ${injuryAreaKeySql(muscleName)}`,
      isNotNull(s.injuries.resolvedDate),
    ))
  const recent = shiftDateStr(today, -GONE_RECENTLY_DAYS)
  return gone.some(row =>
    named.every(c => String(c.from).trim() === String((c.field === 'severity' ? row.severity : row.notes) ?? '').trim())
    && (named.some(c => c.field === 'notes') || row.resolvedDate! >= recent))
}

/** A severity alone is one of three words, so it only points at an injury recovered this recently. */
const GONE_RECENTLY_DAYS = 7

const goneDrift = (changeId: string, muscleName: string): Drift =>
  ({ changeId, field: 'muscleName', expected: muscleName, actual: '—' })

/**
 * The one rule for a proposal against an active injury, used by the preview and by the apply so they
 * cannot disagree. A change that names its `from` is checked against what is stored; one that names
 * no stored area is a repeat, and only then out of date, when the stored injury already holds
 * everything it would write. Anything else is an update and reports nothing.
 */
function injuryDrift(
  existing: { muscleName: string; severity: string; notes: string | null },
  changes: PatchChange[],
): Drift[] {
  const stored = storedFields(existing, changes)
  // #4452: a note is added to the stored one, not put in its place. One that would add nothing is held
  // already, so it reads as holding: the phone asks this after an apply whose answer it lost.
  const note = changes.find(c => c.field === 'notes')
  const correcting = isCorrection(note)
  // #5029: a correction is held only when the note reads exactly it.
  const noteHeld = note != null && !!existing.notes
    && (correcting ? String(note.to) : mergeInjuryNote(existing.notes, String(note.to ?? ''))) === existing.notes
  if (noteHeld && note.from !== existing.notes) stored.notes = note.to
  const drifted = driftAgainst(changes.filter(c => c.field !== 'resolved' && c.from != null), stored)
  // #5029: a correction replaces the note, so it has to name the note it replaces.
  if (correcting && note!.from == null && existing.notes && !noteHeld) {
    drifted.push({ changeId: note!.id, field: 'notes', expected: '—', actual: existing.notes })
  }
  if (drifted.length > 0) return drifted
  const area = changes.find(c => c.field === 'muscleName')
  const severity = changes.find(c => c.field === 'severity')?.to as string | undefined
  const repeat = area != null && area.from == null
    && (severity === undefined || severity === existing.severity)
    && (note === undefined || noteHeld || (note.to ?? null) === (existing.notes ?? null))
  return repeat ? driftAgainst(changes, stored, c => c.field === 'resolved') : []
}

/**
 * The program's exercises the injury keeps out of the builders and the swap lists, by the filter those
 * use (`excludeInjuredExercises` over the exercise library), so the card's count can promise nothing the
 * filter will not do. An area no library muscle is named after, and an exercise not in the library,
 * count nothing (#4452).
 */
async function affectedExercises(db: Db, userId: string, muscleName: string): Promise<string[]> {
  const rows = await db
    .select({ name: s.sessionExercises.exerciseName })
    .from(s.sessionExercises)
    .innerJoin(s.programSessions, eq(s.sessionExercises.sessionId, s.programSessions.id))
    .innerJoin(s.programs, eq(s.programSessions.programId, s.programs.id))
    .where(and(
      eq(s.programs.userId, userId),
      eq(s.programs.id, activeProgramIdSql(userId)),
      isNull(s.programs.deletedAt),
      isNull(s.sessionExercises.deletedAt),
      isNull(s.programSessions.deletedAt),
    ))
  if (rows.length === 0) return []
  const library = await db
    .select({ name: s.exerciseLibrary.name, muscles: s.exerciseLibrary.muscles, equipment: s.exerciseLibrary.equipment })
    .from(s.exerciseLibrary)
    .where(inArray(s.exerciseLibrary.name, rows.map(r => r.name)))
  const entries = library.map(e => ({ name: e.name, muscles: (e.muscles ?? []) as { muscle: string; role: string }[], equipment: e.equipment ?? [] }))
  const kept = new Set(excludeInjuredExercises(entries, [muscleName]).map(e => e.name))
  const removed = new Set(entries.filter(e => !kept.has(e.name)).map(e => e.name))
  return rows.filter(r => removed.has(r.name)).map(r => promptSafeLine(r.name))
}

/** #5141: this person's injury, deleted. Another account's id and a row that was never there are not "gone". */
async function injuryGone(db: Db, userId: string, id: string): Promise<boolean> {
  return (await goneInjuries(db, userId, [id])).has(id)
}

async function goneInjuries(db: Db, userId: string, ids: string[]): Promise<Set<string>> {
  const rows = await db.select({ id: s.injuries.id }).from(s.injuries)
    .where(and(inArray(s.injuries.id, ids), eq(s.injuries.userId, userId), isNotNull(s.injuries.deletedAt)))
  return new Set(rows.map(r => r.id))
}

// `today` is the person's day in their own zone (see `handlerFor`), never computed here.
export const injuryHandler = (today: string): DomainHandler => ({
  targetGone: injuryGone,
  async undoGone(db, userId, changes) {
    // Undoing a create removes the row, so a row already deleted is what that Undo wanted: it still works.
    const updates = changes.filter(c => c.beforeState.existed !== false)
    if (updates.length === 0) return new Map()
    const gone = await goneInjuries(db, userId, updates.map(c => c.targetId))
    return new Map(updates.filter(c => gone.has(c.targetId)).map(c => [c.id, { ok: false, reason: 'not_found' }]))
  },
  // Keyed by row id, not by muscle: undo addresses the injury the change created or updated, and
  // `activeInjury` looks one up by muscle — which is the wrong question on the way back, because
  // the muscle may since have a different active injury.
  async currentState(db, userId, targetId) {
    const [row] = await db
      .select({ severity: s.injuries.severity, notes: s.injuries.notes, resolvedDate: s.injuries.resolvedDate })
      .from(s.injuries)
      .where(and(eq(s.injuries.id, targetId), eq(s.injuries.userId, userId), isNull(s.injuries.deletedAt)))
      .limit(1)
    return row ? (row as unknown as Record<string, unknown>) : null
  },

  async preview(db, userId, patch): Promise<PreviewResult> {
    const muscle = patch.changes.find(c => c.field === 'muscleName')?.to as string | undefined
    const resolving = patch.changes.find(c => c.field === 'resolved')
    if (resolving && patch.targetId && await injuryGone(db, userId, patch.targetId)) return { consequences: [], drift: [], target: null }
    const existing = muscle ? await activeInjury(db, userId, muscle) : null

    const consequences: Consequence[] = []
    // #5029: what the note's change row reads, so it agrees with the line under it.
    let shown: PreviewResult['shown']
    let refusal: string | undefined
    // Said on the card, so the person is not left to find out by holding to apply.
    const area = patch.changes.find(c => c.field === 'muscleName')
    if (!resolving && muscle && await movesLoggedInjury(db, userId, area?.from, muscle)) {
      consequences.push({ kind: 'warn', text: `This cannot be applied. ${MOVE_REFUSED}` })
    }
    if (resolving) {
      consequences.push({ kind: 'good', text: 'Your program stops working around it from your next session' })
      // #4411: whether the injury is recovered is compared like every other field, so a lost answer to
      // the apply can be settled. Owner-scoped: another person's id reads as no row, so no drift.
      const row = patch.targetId ? await injuryRow(db, userId, patch.targetId) : null
      return {
        consequences,
        drift: row ? driftAgainst([resolving], { resolved: row.resolvedDate != null }) : [],
        target: { id: existing?.id ?? patch.targetId, label: muscle ? `${muscle} injury` : 'injury' },
      }
    }

    let gone: Drift[] = []
    if (muscle) {
      const severity = patch.changes.find(c => c.field === 'severity')?.to as string | undefined
      const noteChange = patch.changes.find(c => c.field === 'notes')
      const notes = noteChange?.to as string | undefined
      if (isBlankCorrection(noteChange)) {
        refusal = BLANK_CORRECTION
        consequences.push({ kind: 'warn', text: `This cannot be applied. ${BLANK_CORRECTION}` })
      }
      if (!existing && area && !isBlankInjuryArea(muscle)) {
        if (await writtenForGoneInjury(db, userId, patch, normalizeInjuryArea(muscle), today)) {
          gone = [goneDrift(area.id, muscle)]
        } else if (await goneTarget(db, userId, patch)) {
          consequences.push({ kind: 'warn', text: 'This logs a new injury. The earlier one is no longer active' })
        }
      }
      // #4452: one active injury per area, so a second one there updates the first. The card says so,
      // with the severity and the note as they will be stored.
      if (existing) {
        const kept = severity && severity !== existing.severity
          ? `: severity goes from ${existing.severity} to ${severity}`
          : `. Severity stays ${existing.severity}`
        consequences.push({ kind: 'warn', text: `This updates your logged ${muscle} injury${kept}` })
        const correcting = isCorrection(noteChange)
        if (!correcting && noteTooLong(existing.notes, notes)) {
          refusal = NOTE_FULL
          consequences.push({ kind: 'warn', text: `This cannot be applied. ${NOTE_FULL}` })
        } else {
          const note = correcting ? notes! : mergeInjuryNote(existing.notes, notes)
          if (note) {
            const replaces = correcting && !!existing.notes && existing.notes !== note
            consequences.push({ kind: 'info', text: `${replaces ? REPLACES_NOTE : ''}Note will read: ${promptSafeLine(note)}` })
            if (noteChange) shown = [{ changeId: noteChange.id, from: existing.notes, to: note }]
          }
        }
      }
      const affected = await affectedExercises(db, userId, muscle)
      if (affected.length > 0) {
        consequences.push({
          kind: 'warn',
          text: `${affected.length} exercise${affected.length === 1 ? '' : 's'} in your program train${affected.length === 1 ? 's' : ''} this: ${affected.slice(0, 3).join(', ')}${affected.length > 3 ? '…' : ''}`,
        })
      }
      // The prompt now tells the model to leave `severity` out rather than guess one (Q-227). When
      // it does, `apply` writes ASSUMED_SEVERITY — so the assumption moves from the model to us, and
      // it would otherwise be silent. Severity feeds real prescription decisions, and the manual
      // injury sheet has always made the user tap it, so the confirmation has to say what it is
      // about to record. A supplied severity needs no line: it is already a visible change row.
      if (!existing && !severity) {
        consequences.push({
          kind: 'info',
          text: `Recorded as ${ASSUMED_SEVERITY} — change it in Health → Injuries if that is not right`,
        })
      }
      // Stating what happens next rather than doing it — the periodization engine owns this.
      consequences.push({
        kind: 'info',
        text: 'Your next session will weigh this when it decides load, and can suggest swaps or a lighter session',
      })
      consequences.push({ kind: 'good', text: 'Nothing is removed from your program, and no logged history changes' })
    }

    return {
      consequences,
      drift: existing ? injuryDrift(existing, patch.changes) : gone,
      target: { id: existing?.id ?? null, label: muscle ? `${muscle} injury` : 'injury' },
      ...(refusal ? { refusal } : {}),
      ...(shown ? { shown } : {}),
    }
  },

  async apply(db, userId, patch, accepted) {
    const muscleChange = accepted.find(c => c.field === 'muscleName')
    const resolving = accepted.find(c => c.field === 'resolved' && c.to === true)
    const severity = accepted.find(c => c.field === 'severity')?.to as string | undefined
    const noteChange = accepted.find(c => c.field === 'notes')
    const notes = noteChange?.to as string | undefined

    if (resolving) {
      const id = patch.targetId
      if (!id) return { ok: false, reason: 'invalid', detail: 'No injury selected to mark recovered' }
      // #4082: the read of the injury's current state and the write under one lock per user and injury, so
      // two taps at once do not both record the same "before" (the second records what the first wrote,
      // and the undo chain is then consistent). A sequential second apply behaves as it always did.
      return withDomainLock<HandlerApplyResult>(db, userId, `injury_resolve:${id}`, async t => {
        // #4420: a create or an update of this injury holds the per-user, per-area lock, not this one, so a resolve
        // and an update of one injury could interleave. The resolve takes the area lock too, after the domain lock
        // (this lock, then the area lock; the create and update take only the area lock, so no one waits for them
        // the other way round), and reads its row under it. The Undo takes it the same way (`lockInjuryArea`).
        const { row } = await lockInjuryArea(t, userId, id)
        // #5141: deleted since the card was drawn, recovered or not.
        if (!row || await injuryGone(t, userId, id)) return { ok: false, reason: 'not_found' }
        // #4411: resolving an injury that is already recovered is a repeat of the same change, refused as out of
        // date like any other, so six taps at once leave one write and one history row.
        if (row.resolvedDate != null) {
          return {
            ok: false,
            reason: 'stale',
            drift: [{ changeId: resolving.id, field: 'resolved', expected: String(resolving.from ?? '—'), actual: 'true' }],
          }
        }

        const marked = await t.update(s.injuries).set({ resolvedDate: today, updatedAt: new Date() })
          // #5141: a delete by hand takes no advisory lock, so the live guard is in the write itself.
          .where(and(eq(s.injuries.id, id), eq(s.injuries.userId, userId), isNull(s.injuries.deletedAt)))
          .returning({ id: s.injuries.id })
        if (marked.length !== 1) return { ok: false, reason: 'not_found' }
        return {
          ok: true,
          summary: `Marked ${row.muscleName} recovered`,
          beforeState: { resolvedDate: row.resolvedDate },
          targetId: id,
        }
      })
    }

    if (!muscleChange) return { ok: false, reason: 'invalid', detail: 'No body area given' }
    const muscleName = normalizeInjuryArea(String(muscleChange.to ?? ''))
    // #4425: an area that is only whitespace normalises to "" and would be stored as an injury with no name.
    if (muscleName === '' || isBlankInjuryArea(muscleName)) return { ok: false, reason: 'invalid', detail: 'The body area is empty' }
    if (isBlankCorrection(noteChange)) return { ok: false, reason: 'invalid', detail: BLANK_CORRECTION }

    // #4076: `injuries` has no unique key on the muscle, so "read, then insert if none" had nothing to
    // stop a double tap stacking two live rows for one muscle. The lock is per user and muscle, taken
    // before the read and held to the end of this transaction, so the second apply waits and then
    // finds the first's row (and, for a repeat of the same proposal, is refused below). (Nested in a caller's transaction this is a savepoint and
    // the lock lasts to the outer commit.)
    return db.transaction(async tx => {
      const t = tx as unknown as Db
      await lockInjuryAreaKey(t, userId, injuryAreaKeySql(muscleName))
      // #4452: an injury's area is not changed here. A proposal from one logged area to another would leave
      // that injury active and add a second one, so it is refused; the person edits it on the injury screen.
      if (await movesLoggedInjury(t, userId, muscleChange.from, muscleName)) {
        return { ok: false, reason: 'invalid', detail: MOVE_REFUSED }
      }
      const existing = await activeInjury(t, userId, muscleName)
      if (existing) {
        // #4411: a repeat is refused, an update is not. A change that names no stored area (`from` null) for an
        // area that is already logged and unresolved is a repeat of the same proposal only when the stored injury
        // already holds everything it would write; then it is out of date, as a stale goal change is, and nothing
        // is written a second time. Otherwise it updates the logged injury, as it always did. A change that does
        // name its `from` values gets the ordinary check against what is stored.
        const drift = injuryDrift(existing, accepted)
        if (drift.length > 0) return { ok: false, reason: 'stale', drift }
        // #4452: the stored note is kept and the new detail added; nothing is cut to make it fit.
        const correcting = isCorrection(noteChange)
        if (!correcting && noteTooLong(existing.notes, notes)) return { ok: false, reason: 'invalid', detail: NOTE_FULL }
        const note = correcting ? notes! : mergeInjuryNote(existing.notes, notes)
        const noteWritten = note !== existing.notes
        // Already logged and unresolved — update rather than stacking a duplicate, which would make
        // `activeInjuredMusclesInSession` count the same problem twice.
        const updated = await t.update(s.injuries)
          .set({ ...(severity ? { severity } : {}), ...(noteWritten ? { notes: note } : {}), updatedAt: new Date() })
          .where(and(eq(s.injuries.id, existing.id), eq(s.injuries.userId, userId), isNull(s.injuries.deletedAt)))
          .returning({ id: s.injuries.id })
        // #5141: deleted by hand between the lookup and this write.
        if (updated.length !== 1) return { ok: false, reason: 'not_found' }
        return {
          ok: true,
          // The same words as the card's: what was updated, and what the note reads now.
          summary: `Updated your logged ${muscleName} injury (${severity ?? existing.severity})${note ? `. Note: ${promptSafeLine(note)}` : ''}`,
          // Undo checks the row against the record, so the record holds the note as it was stored, and no
          // note change at all when nothing was added.
          recorded: accepted.flatMap(c => c.field !== 'notes' ? [c]
            : noteWritten ? [{ ...c, from: existing.notes, to: note ?? '' } as PatchChange] : []),
          // Only the fields this change wrote (#4420). Undo restores what is recorded here, so a field the
          // change did not touch, and the person has since edited, is not put back to an older value.
          beforeState: {
            ...(severity ? { severity: existing.severity } : {}),
            ...(noteWritten ? { notes: existing.notes } : {}),
            existed: true,
          },
          targetId: existing.id,
        }
      }

      if (await writtenForGoneInjury(t, userId, { ...patch, changes: accepted }, muscleName, today)) {
        return { ok: false, reason: 'stale', drift: [goneDrift(muscleChange.id, muscleName)] }
      }

      const [created] = await t
        .insert(s.injuries)
        .values({
          userId,
          muscleName,
          severity: severity ?? ASSUMED_SEVERITY,
          notes: notes ?? null,
          startedDate: today,
        })
        .returning({ id: s.injuries.id })
      if (created === undefined) throw new Error('injury insert wrote no row')

      return {
        ok: true,
        summary: `Logged ${muscleName} injury (${severity ?? ASSUMED_SEVERITY})`,
        beforeState: { existed: false },
        targetId: created.id,
      }
    })
  },

  // #4420: the Undo holds the injury's domain lock (taken by `undoCoachChange`); the update of an injury holds
  // only the area lock. Taking the area lock here, before the drift check, makes an Undo and an update of the
  // same injury land in one order. Domain lock first, then area lock: the resolve's order, so no new cycle.
  async lockForUndo(db, userId, targetId) {
    await lockInjuryArea(db, userId, targetId)
  },

  async undo(db, userId, targetId, before) {
    // An injury Coach created is removed on undo; one it updated is put back as it was. A created
    // row is soft-deleted rather than hard-deleted, because `getSyncDelta` needs a tombstone for
    // the delete to reach other devices.
    //
    // #5122: every write here is to a live row only. A delete by hand takes no advisory lock, so the guard is
    // in the write itself: a write that meets the delete waits for it and then matches nothing.
    const thisRow = and(eq(s.injuries.id, targetId), eq(s.injuries.userId, userId))
    const liveRow = and(thisRow, isNull(s.injuries.deletedAt))
    const deletedByHand = () => injuryGone(db, userId, targetId)
    if (before.existed === false) {
      const removed = await db.update(s.injuries).set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(liveRow)
        .returning({ id: s.injuries.id })
      if (removed.length === 1) return { ok: true }
      // Already deleted: what Undo wanted is so, and the tombstone keeps its stamps. A row that is not there at
      // all (the account or the row was deleted since the record was read) is not found, not a 500.
      return await deletedByHand() ? { ok: true } : { ok: false, reason: 'not_found' }
    }

    // #4453: putting a recovered injury back to active while a newer injury of its area is active would leave two.
    // The area lock is held (`lockForUndo`). Refused cleanly: nothing is written and the change stays undoable
    // once the other injury is recovered. The route answers 400 with this sentence.
    if ('resolvedDate' in before && before.resolvedDate == null) {
      const [row] = await db.select({ muscleName: s.injuries.muscleName, resolvedDate: s.injuries.resolvedDate }).from(s.injuries)
        .where(and(eq(s.injuries.id, targetId), eq(s.injuries.userId, userId), isNull(s.injuries.deletedAt))).limit(1)
      if (row && row.resolvedDate != null) {
        const other = await otherActiveInjury(db, userId, row.muscleName, targetId)
        if (other) return undoRefused('injuryAreaTaken', injuryAreaTakenMessage(other.muscleName))
      }
    }

    const set: Record<string, unknown> = { updatedAt: new Date() }
    if ('severity' in before) set.severity = before.severity
    if ('notes' in before) set.notes = before.notes
    if ('resolvedDate' in before) set.resolvedDate = before.resolvedDate
    const restored = await db.update(s.injuries).set(set)
      .where(liveRow)
      .returning({ id: s.injuries.id })
    if (restored.length === 1) return { ok: true }
    return await deletedByHand() ? { ok: false, reason: 'not_found', targetGone: true } : { ok: false, reason: 'not_found' }
  },
})
