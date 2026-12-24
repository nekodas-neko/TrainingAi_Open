// #3890 (decision 8, "Heavy holds the lift by itself"): the weekly check-in's hold on a plan.
//
// A lift the saved check-in for a week answered "Heavy" for is held for that week (its local Monday to
// Sunday): no prescribed bar of it is heavier than the bar the person last used for it. A ceiling,
// never a floor, and only on the load: sets and reps are not changed by it, and no other lift is held.
// The lifts capped by a held main lift follow it, since the main lift is the heaviest of a session
// (`capLoadToAnchor`). Enforced in code after the model, as the preference clamp is.
//
// The hold arrives through the one per-lift reader (`loadLiftPreferences`, `checkinHold` on the lift's
// preference). It is applied:
//   - at generation, after the model and every load rule (`generate-prescription.ts`), and in the rules
//     fallback, through `holdPlanRows`;
//   - on a session reader's style (`liftPreferenceOnStyle` in `workout/session-data.ts`: the static path
//     through `applyLiftPreferenceToStyle`, and an AI-driven row), the one step the session screen and the
//     Next workout card both run;
//   - where a STORED plan is served (`holdStoredPlanUnderCheckin`, run by `fitStoredPlanToCheckinBudget`
//     in the four read paths). A save or an undo of the check-in touches no stored plan, so a plan stored
//     before the save is held here when it is served inside the week, and given its own load back when
//     it is served after an undo or in a later week (`AiPrescription.checkinHold` keeps that load);
//   - after the consumption-day re-evaluation (`rehold`), whose deload revert puts an unheld load back.
// The "last bar" is the heaviest working weight logged in the lift's most recent session
// (`lastSessionBarKg`). A lift lowered by the check-in gets the lower of: one step under the plan, and
// its last bar.
// Not in a deload or a baseline, not on a row a deload cut, not on a bodyweight lift.
import { readPlanningRecords } from '@trainingai/shared/workout/planning-reads'
import { formatInTimeZone } from 'date-fns-tz'
import { capLoadToAnchor, sessionAnchorRole } from '@trainingai/shared/ai-periodization/role-plausibility'
import { weekStartForDay } from '@trainingai/shared/date-utils'
import { checkinHoldBar, pctUnderBar, type LiftPreference } from '@trainingai/shared/ai-periodization/lift-preference'
import { liftPreferenceBases, loadLiftPreferences } from '@trainingai/shared/ai-periodization/lift-preference-read'
import type { AiPrescription, SessionPeriodization } from '@trainingai/shared/types/ai-periodization'
import type { WorkoutRepository } from '@/lib/data/repository'

/** What the hold needs to know about one row's lift. Absent: the row is not held. */
export interface HoldRowCtx {
  preference: LiftPreference
  basisKg: number | null
  equipment: string[] | null | undefined
  bodyweight: boolean
}

export type CheckinHoldRecord = NonNullable<AiPrescription['checkinHold']>

/**
 * Pure: the held pct of each row the hold lowers, and the record a stored plan keeps of it. Rows the
 * hold does not lower are not in `pct`. `record` is absent when no row was lowered.
 */
export function holdPlanRows(
  rows: readonly { id: string; pct: number }[],
  ctxFor: (id: string) => HoldRowCtx | undefined,
): { pct: Map<string, number>; record?: CheckinHoldRecord } {
  const pct = new Map<string, number>()
  const recorded: CheckinHoldRecord['rows'] = {}
  let weekStart: string | null = null
  for (const row of rows) {
    const ctx = ctxFor(row.id)
    const bar = ctx ? checkinHoldBar(ctx.preference, ctx) : null
    if (bar == null) continue
    const held = pctUnderBar(row.pct, ctx!.basisKg, ctx!.equipment, bar)
    if (held >= row.pct) continue
    pct.set(row.id, held)
    recorded[row.id] = { pct: row.pct, heldPct: held }
    weekStart = ctx!.preference.checkinHold!.weekStart
  }
  return weekStart ? { pct, record: { weekStart, rows: recorded } } : { pct }
}

/**
 * #5051: the role cap, applied to plan rows once the hold has lowered them. A row the held main lift caps
 * is lowered to it and recorded in `record.capped` with the load it had, so it gets that load back when
 * the main lift is no longer held there. Rewrites `rows` and `record` in place.
 */
export function capHeldFollowers<R extends { session_exercise_id: string; pct: number; deloaded?: boolean }>(
  rows: R[],
  record: CheckinHoldRecord | undefined,
  roleOf: (id: string) => string | undefined,
  anchorPctOf: (id: string) => number | undefined,
  // A row being generated that soreness has lightened, where the row does not carry `deloaded` yet.
  lightened: (id: string) => boolean = () => false,
): void {
  if (!record) return
  const priced = rows.flatMap(r => {
    const id = r.session_exercise_id
    const role = roleOf(id)
    return role ? [{ id, role, pct: r.pct, anchorPct: anchorPctOf(id) }] : []
  })
  const anchor = sessionAnchorRole(priced.map(p => p.role))
  // The anchors the hold reached: each is at the load its record says it was held to. One lightened for
  // a sore muscle anchors at its fresh-day load (`anchorPct`), so that is the figure looked at (#5050).
  const held = priced.flatMap(p => {
    const m = p.role === anchor ? record.rows[p.id] : undefined
    const at = p.anchorPct ?? p.pct
    return m && (p.anchorPct != null ? m.soreHeld : m.heldPct) === at ? [{ id: p.id, pct: at }] : []
  })
  if (held.length === 0) return
  const capped = new Map(capLoadToAnchor(priced).map(p => [p.id, p.pct]))
  // The cap as it would be with nothing held, and the held main lift that would set it.
  const unheld = priced.filter(p => p.role === anchor).map(p => {
    const m = held.some(h => h.id === p.id) ? record.rows[p.id] : undefined
    return { id: p.id, held: m != null, pct: (m && (p.anchorPct != null ? m.soreFrom : m.pct)) ?? p.anchorPct ?? p.pct }
  }).sort((a, b) => b.pct - a.pct)
  const heaviestHeld = unheld.find(p => p.held)!
  for (const row of rows) {
    const id = row.session_exercise_id
    // A lift lightened for soreness has its own numbers: recorded here it would stay capped after the hold.
    if (row.deloaded) continue
    const next = capped.get(id)
    if (next == null || next >= row.pct) continue
    // The hold's doing when the cap is a held load, or (two main lifts) when without the hold the cap
    // would be higher: then it is the other main lift's load the row stops at.
    const by = held.find(p => p.pct === next)?.id ?? (unheld[0].pct > next && heaviestHeld.pct === unheld[0].pct ? heaviestHeld.id : undefined)
    if (!by) continue
    // A sore-day load is never recorded as the lift's own (`record.capped` gives that back as its Full
    // load): the row is capped, and its own load stays in `preDeload`.
    if (lightened(id)) { row.pct = next; continue }
    const anchors = priced.filter(p => p.role === anchor && p.id !== by).map(p => p.id)
    record.capped = { ...record.capped, [id]: { pct: row.pct, heldPct: next, by, ...(anchors.length > 0 && { anchors }) } }
    row.pct = next
  }
}

/**
 * The hold on a plan being generated: each held row lowered, then noted in the record at the load it ends
 * with. `unrounded` is a cut row's load without its plate step, which the hold can take lower than the
 * rounded one; that lower pct is what the other lifts are capped against, so it is recorded too.
 * Rewrites `rows` in place; absent when the hold lowered nothing.
 */
export function holdGeneratedRows(
  rows: { session_exercise_id: string; pct: number }[],
  unrounded: ReadonlyMap<string, number>,
  ctxFor: (id: string) => HoldRowCtx | undefined,
): CheckinHoldRecord | undefined {
  const held = holdPlanRows(rows.map(r => ({ id: r.session_exercise_id, pct: r.pct })), ctxFor)
  const other = holdPlanRows([...unrounded].map(([id, pct]) => ({ id, pct })), ctxFor)
  const weekStart = (held.record ?? other.record)?.weekStart
  const recorded = { ...held.record?.rows }
  for (const row of rows) {
    const id = row.session_exercise_id
    const next = Math.min(held.pct.get(id) ?? row.pct, other.pct.get(id) ?? Infinity)
    if (next >= row.pct) continue
    row.pct = next
    // Lowered by the unrounded pass alone: the load it ends with is its own, on the bar it already had.
    if (recorded[id]?.heldPct !== next) recorded[id] = { pct: recorded[id]?.pct ?? next, heldPct: next }
  }
  return weekStart && Object.keys(recorded).length > 0 ? { weekStart, rows: recorded } : undefined
}

/** Two hold records alike, whatever their key order (a stored plan comes back from `jsonb` reordered). */
export function sameHoldRecord(a: CheckinHoldRecord | undefined, b: CheckinHoldRecord | undefined): boolean {
  if (!a || !b) return !a && !b
  const alike = (x: CheckinHoldRecord['rows'] = {}, y: CheckinHoldRecord['rows'] = {}) => {
    const ids = Object.keys(x)
    return ids.length === Object.keys(y).length
      && ids.every(id => y[id] != null && y[id].pct === x[id].pct && y[id].heldPct === x[id].heldPct
        && y[id].soreFrom === x[id].soreFrom && y[id].soreHeld === x[id].soreHeld)
  }
  return a.weekStart === b.weekStart && alike(a.rows, b.rows) && alike(a.capped, b.capped)
}

/**
 * Pure: a stored plan as served in the week starting `weekStart`, with `ctxFor` giving each row's hold
 * for that week (absent: not held). With `roleOf` (the program's role per row), the lifts a held main
 * lift caps are capped here too and recorded, so they get their own load back with the main lift (#5085). A row the hold lowered before starts again from the pct it had (a
 * row whose pct has been rewritten since is taken as it now is); a held row is lowered from there, any
 * other row gets that pct back. Returns the same object when nothing changes.
 */
export function holdStoredPrescription(
  stored: AiPrescription,
  weekStart: string,
  ctxFor: (row: AiPrescription['exercises'][number]) => HoldRowCtx | undefined,
  roleOf?: (id: string) => string | undefined,
): AiPrescription {
  const marker = stored.checkinHold
  const recorded: CheckinHoldRecord['rows'] = {}
  let lowered = false
  // #5086: on a row lightened for a sore muscle, what the hold and the cap act on is the load `Full` puts
  // back (`preDeload`). It is taken here as the row's load and written back at the end.
  const full = new Set(stored.deload ? [] : stored.exercises.filter(e => e.deloaded && e.preDeload).map(e => e.sessionExerciseId))
  const rows = stored.exercises.map(ex =>
    full.has(ex.sessionExerciseId) ? { ...ex, pct: ex.preDeload!.pct, deloaded: false } : ex)
  const exercises = rows.map(ex => {
    const m = marker?.rows[ex.sessionExerciseId]
    // A row a deload cut with no load to put back keeps its record: a revert, and the week's end, still
    // know the load it had of its own.
    if (ex.deloaded) {
      if (m) recorded[ex.sessionExerciseId] = m
      return ex
    }
    const c = marker?.capped?.[ex.sessionExerciseId]
    // A lightened row's own record comes first: a plan stored earlier can hold its sore-day load as `capped`.
    const own = full.has(ex.sessionExerciseId) && m && m.pct > m.heldPct && ex.pct === m.heldPct
    const uncapped = !own && c && ex.pct === c.heldPct ? c.pct : ex.pct
    const base = m && uncapped === m.heldPct ? m.pct : uncapped
    const ctx = stored.deload ? undefined : ctxFor(ex)
    const bar = ctx ? checkinHoldBar(ctx.preference, ctx) : null
    const next = bar != null ? pctUnderBar(base, ctx!.basisKg, ctx!.equipment, bar) : base
    // A row held onto the bar it already had (`pct` === `heldPct`) stays held while its lift is.
    const standing = bar != null && m != null && m.pct === m.heldPct && next === m.heldPct
    if (next < base || standing) { recorded[ex.sessionExerciseId] = { pct: base, heldPct: next }; lowered = true }
    if (next === ex.pct) return ex
    return { ...ex, pct: next }
  })
  // #5050: the fresh-day load of a lightened row, which caps the other lifts, is held like any load, so
  // they follow a sore main lift down as they would on a fresh day.
  const soreFrom = new Map<string, number>()
  for (const ex of stored.exercises) {
    const id = ex.sessionExerciseId
    if (!full.has(id) || ex.soreFromPct == null) continue
    const m = marker?.rows[id]
    const own = m?.soreFrom != null && ex.soreFromPct === m.soreHeld ? m.soreFrom : ex.soreFromPct
    const ctx = ctxFor(ex)
    const bar = ctx ? checkinHoldBar(ctx.preference, ctx) : null
    const next = bar != null ? pctUnderBar(own, ctx!.basisKg, ctx!.equipment, bar) : own
    soreFrom.set(id, next)
    if (next >= own) continue
    const pct = rows.find(r => r.sessionExerciseId === id)!.pct
    recorded[id] = { ...(recorded[id] ?? { pct, heldPct: pct }), soreFrom: own, soreHeld: next }
    lowered = true
  }
  // #5051: a lift the held main lift capped stays with it while that hold stands at the same load.
  const capped: NonNullable<CheckinHoldRecord['capped']> = {}
  for (const [id, c] of Object.entries(marker?.capped ?? {})) {
    const i = exercises.findIndex(e => e.sessionExerciseId === id)
    if (i < 0) continue
    // A row a deload cut keeps its record, as a held one does above.
    if (exercises[i].deloaded) { capped[id] = c; continue }
    if ((recorded[c.by]?.soreHeld ?? recorded[c.by]?.heldPct) !== c.heldPct) continue
    // The heaviest main lift caps the others. When another one is above this load now (its hold went, or a
    // preference raised it), the row goes back to its own load and the reader's role cap has the say.
    if (exercises.some(e => c.anchors?.includes(e.sessionExerciseId) && e.pct > c.heldPct)) continue
    // The load it has of its own as it now stands: its own hold may have gone while the cap stays.
    const recordedOwn = full.has(id) ? recorded[id]?.pct : undefined
    capped[id] = exercises[i].pct > c.heldPct ? { ...c, pct: exercises[i].pct }
      : recordedOwn != null && recordedOwn > c.heldPct ? { ...c, pct: recordedOwn } : c
    if (exercises[i].pct > c.heldPct) exercises[i] = { ...exercises[i], pct: c.heldPct }
  }
  if (roleOf && !stored.deload) {
    const priced = exercises.map(e => ({ session_exercise_id: e.sessionExerciseId, pct: e.pct, deloaded: e.deloaded }))
    const record: CheckinHoldRecord = { weekStart, rows: recorded, capped }
    capHeldFollowers(priced, record, roleOf, id => soreFrom.get(id) ?? stored.exercises.find(x => x.sessionExerciseId === id)?.soreFromPct)
    Object.assign(capped, record.capped)
    priced.forEach((r, i) => { if (r.pct !== exercises[i].pct) exercises[i] = { ...exercises[i], pct: r.pct } })
  }
  const served = exercises.map((e, i) => {
    const was = stored.exercises[i]
    if (!full.has(e.sessionExerciseId)) return e
    const sore = soreFrom.get(e.sessionExerciseId) ?? was.soreFromPct
    if (e.pct === was.preDeload!.pct && sore === was.soreFromPct) return was
    return { ...was, preDeload: { ...was.preDeload!, pct: e.pct }, ...(sore != null && { soreFromPct: sore }) }
  })
  const changed = served.some((e, i) => {
    const was = stored.exercises[i]
    return e.pct !== was.pct || e.preDeload?.pct !== was.preDeload?.pct || e.soreFromPct !== was.soreFromPct
  })
  // Only carried records (deloaded rows) left: they keep the week they were made in.
  const record = Object.keys(recorded).length > 0 || Object.keys(capped).length > 0
    ? { weekStart: lowered ? weekStart : marker!.weekStart, rows: recorded, ...(Object.keys(capped).length > 0 && { capped }) }
    : undefined
  if (!changed && sameHoldRecord(record, marker)) return stored
  const { checkinHold: _previous, ...rest } = stored
  return { ...rest, exercises: served, ...(record && { checkinHold: record }) }
}

/**
 * Pure: a held row rewritten by another no-model rule (the Coach's restate of a preference), so the hold's
 * record stays true. The rule is run on the row's own load (`pct` in the record), and the hold's ceiling
 * (`heldPct`, which depends only on the bar it holds to) is put back over the result: a result at or
 * under it needs no hold and drops its record. A row the hold did not lower is rewritten as it is.
 * Returns the new row and the new record for it (absent: none). `capped` is the same for a row a held
 * main lift capped (`record.capped`, #5051): the rule runs on the row's own load too.
 */
export function rewriteHeldRow<R extends { sessionExerciseId: string; pct: number }>(
  row: R,
  record: CheckinHoldRecord | undefined,
  rewrite: (row: R) => R,
): { row: R; held?: { pct: number; heldPct: number }; capped?: NonNullable<CheckinHoldRecord['capped']>[string] } {
  const c = record?.capped?.[row.sessionExerciseId]
  if (c && row.pct === c.heldPct) {
    const input = { ...row, pct: c.pct }
    const own = rewriteHeldRow(input, { ...record!, capped: undefined }, rewrite)
    if (own.row === input) return { row, held: record!.rows[row.sessionExerciseId], capped: c }
    if (own.row.pct <= c.heldPct) return { row: own.row, held: own.held }
    return { row: { ...own.row, pct: c.heldPct }, held: own.held, capped: { ...c, pct: own.row.pct } }
  }
  const m = record?.rows[row.sessionExerciseId]
  if (!m || row.pct !== m.heldPct) return { row: rewrite(row) }
  const input = { ...row, pct: m.pct }
  const own = rewrite(input)
  // Held onto the bar it already had, and the rule leaves it there: still held.
  if (m.pct === m.heldPct && own.pct === m.heldPct) return { row: own === input ? row : own, held: m }
  if (own.pct <= m.heldPct) return { row: own }
  return { row: { ...own, pct: m.heldPct }, held: { pct: own.pct, heldPct: m.heldPct } }
}

/**
 * #3890: a plan another serve-time rule has just rewritten (the consumption-day re-evaluation, whose
 * revert puts a deloaded row's pre-deload load back), held again by the same pure rule
 * (`holdStoredPrescription`), from the preferences the caller already read for `weekStart` through the
 * one per-lift reader. No query: `lift` gives a row's basis, equipment and type from what the caller
 * has. Returns the same object when the week holds no lift and the plan carries no hold.
 */
export function rehold(
  prescription: AiPrescription,
  phase: string,
  weekStart: string,
  prefs: ReadonlyMap<string, LiftPreference>,
  lift: (name: string) => Omit<HoldRowCtx, 'preference'>,
  roleOf?: (id: string) => string | undefined,
): AiPrescription {
  const anyHeld = [...prefs.values()].some(p => p.checkinHold?.weekStart === weekStart)
  if (!anyHeld && !prescription.checkinHold) return prescription
  const inPhase = phase !== 'deload' && phase !== 'baseline' && !prescription.deload
  return holdStoredPrescription(prescription, weekStart, ex => {
    const preference = prefs.get(ex.name)
    if (!inPhase || preference?.checkinHold?.weekStart !== weekStart || preference.checkinHold.barKg == null) return undefined
    return { preference, ...lift(ex.name) }
  }, roleOf)
}

/** The statuses whose plan is still the one the lifter is about to train (the re-fit's set). */
const SERVABLE = new Set(['pending', 'accepted', 'auto_applied'])

/**
 * The hold of each of `names` for the week starting `weekStart`, read through the one per-lift reader,
 * keyed by name. A lift with no hold, or whose hold has no last bar, is absent (it caps nothing).
 */
async function loadHoldCtx(
  repo: WorkoutRepository, userId: string, names: readonly string[], weekStart: string,
): Promise<Map<string, HoldRowCtx>> {
  const out = new Map<string, HoldRowCtx>()
  if (names.length === 0) return out
  const prefs = await loadLiftPreferences(repo, userId, names, { checkinWeekStart: weekStart })
  const held = new Map([...prefs].filter(([, p]) => p.checkinHold?.barKg != null))
  if (held.size === 0) return out
  const heldNames = [...held.keys()]
  const [prMap, equipment, types] = await Promise.all([
    readPlanningRecords(repo, userId, heldNames),
    repo.getExerciseEquipment(heldNames),
    repo.getExerciseTypes(heldNames),
  ])
  const bases = await liftPreferenceBases(repo, userId, held, prMap)
  for (const [name, preference] of held) {
    out.set(name, {
      preference, basisKg: bases.get(name) ?? null, equipment: equipment[name] ?? [], bodyweight: types[name] === 'bodyweight',
    })
  }
  return out
}

/**
 * The program's role per row of a session, for the lifts a held main lift caps. A failed read leaves them
 * to the reader's role cap, which shows the same loads.
 */
async function loadRoles(repo: WorkoutRepository, userId: string, programSessionId: string): Promise<(id: string) => string | undefined> {
  try {
    const program = await repo.getActiveProgram(userId)
    const session = program?.sessions.find(s => s.id === programSessionId)
    const roles = new Map(session?.exercises.map(e => [e.id, e.exerciseRole]))
    return id => roles.get(id)
  } catch (err) {
    console.error('[weekly-checkin] reading the roles for the held plan failed:', err)
    return () => undefined
  }
}

/** Whether the hold may lower this state's plan at all: not in a deload or a baseline. */
const holdApplies = (state: SessionPeriodization, stored: AiPrescription) =>
  state.phase !== 'deload' && state.phase !== 'baseline' && !stored.deload

/**
 * #3890: a stored plan as it is served on `now`'s local date, under that week's check-in hold. With no
 * hold for that week and no hold on the plan it returns `state` as it came, with no query: the held
 * weeks ride on the stored-plan read itself (`checkinHeldWeeks`). Otherwise the lifts are read through
 * the one per-lift reader for that week, the plan is held (or given its own load back) and served.
 *
 * The plan served is always the one computed here; storing it is only a cache, so it never decides what
 * is served. The store is guarded on the plan being the one read, so a plan remade meanwhile is never
 * overwritten:
 *  - the store throws: the held plan is served all the same;
 *  - the store loses (another read held it first, or the plan was remade): the stored plan is read once
 *    more, held in memory by the same pure rule (`holdStoredPrescription`) and served, with no second
 *    write. Several reads at once therefore all serve the held bar, and exactly one of them writes.
 * A failed read of the lifts (their holds, bars or bases) serves the plan as stored: with no bar there
 * is nothing to hold it to.
 */
export async function holdStoredPlanUnderCheckin<T extends SessionPeriodization>(
  userId: string,
  programSessionId: string,
  repo: WorkoutRepository,
  tz: string,
  state: T,
  now = new Date(),
): Promise<T> {
  const stored = state.prescription
  if (!stored) return state
  const weekStart = weekStartForDay(formatInTimeZone(now, tz, 'yyyy-MM-dd'))
  const heldWeek = state.checkinHeldWeeks?.includes(weekStart) === true
  if (!heldWeek && !stored.checkinHold) return state
  if (!SERVABLE.has(state.prescriptionStatus)) return state
  if (state.prescriptionExpiresAt != null && state.prescriptionExpiresAt <= now) return state
  let ctxByName: Map<string, HoldRowCtx>
  let roleOf: ((id: string) => string | undefined) | undefined
  const asked = new Set<string>()
  try {
    const names = heldWeek && holdApplies(state, stored) ? stored.exercises.map(e => e.name) : []
    names.forEach(nm => asked.add(nm))
    ctxByName = await loadHoldCtx(repo, userId, names, weekStart)
    if (ctxByName.size > 0) roleOf = await loadRoles(repo, userId, programSessionId)
  } catch (err) {
    console.error('[weekly-checkin] reading the hold for the stored plan failed; serving it as stored:', err)
    return state
  }
  const next = holdStoredPrescription(stored, weekStart, ex => ctxByName.get(ex.name), roleOf)
  if (next === stored) return state
  const held = { ...state, prescription: next }
  if (typeof repo.replacePrescriptionIfUnchanged !== 'function') return held
  let won: boolean
  try {
    won = await repo.replacePrescriptionIfUnchanged(userId, programSessionId, stored, next)
  } catch (err) {
    console.error('[weekly-checkin] storing the held plan failed; serving it held, unstored:', err)
    return held
  }
  if (won) return held
  // Lost the swap: serve what is stored now, held by the same rule, and write nothing.
  try {
    const current = await repo.getSessionPeriodization(userId, programSessionId)
    const now2 = current?.prescription
    if (!current || !now2) return held
    const merged = { ...state, ...current, prescription: now2 } as T
    if (!heldWeek && !now2.checkinHold) return merged
    if (heldWeek && holdApplies(current, now2)) {
      const missing = [...new Set(now2.exercises.map(e => e.name))].filter(nm => !asked.has(nm))
      if (missing.length > 0) {
        for (const [nm, ctx] of await loadHoldCtx(repo, userId, missing, weekStart)) ctxByName.set(nm, ctx)
      }
    }
    const ctxNow = heldWeek && holdApplies(current, now2) ? ctxByName : new Map<string, HoldRowCtx>()
    if (ctxNow.size > 0) roleOf ??= await loadRoles(repo, userId, programSessionId)
    return { ...merged, prescription: holdStoredPrescription(now2, weekStart, ex => ctxNow.get(ex.name), roleOf) }
  } catch (err) {
    console.error('[weekly-checkin] re-reading the stored plan after a lost store failed; serving the held plan read first:', err)
    return held
  }
}
