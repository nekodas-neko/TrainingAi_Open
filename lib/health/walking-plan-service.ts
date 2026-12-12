import type { PrescribedRun, RunningPlan, WorkoutRepository } from '@/lib/data/repository'
import { READ } from '@trainingai/shared/health/read-names'
import { daysBetweenDateStrs, DEFAULT_TZ, shiftDateStr, todayInTz, toAestDay, weekStartForDay } from '@trainingai/shared/date-utils'
import { resolveHrProfile, maxHrIsUnread } from '@trainingai/shared/health/hr-profile'
import { getDailyGoals } from '@trainingai/shared/health/daily-goals'
import { dayStepCountsByDate } from '@trainingai/shared/health/activity-steps'
import { budgetActivityLogs } from '@trainingai/shared/health/health-connect-workouts'
import { resolveSelfReportedSick } from '@trainingai/shared/ai-periodization/signals'
import { activityLogWindow, heartHealthFloorBpm } from '@trainingai/shared/running/heart-health'
import { cardioPlanKind } from '@trainingai/shared/running/cardio-goals'
import {
  activeMinutesForActivity, dayActiveMinutes,
  type ActiveMinuteBasis, type ActiveMinutesBySource, type ActivityActiveMinutes,
} from '@trainingai/shared/running/walking-minutes'
import {
  dailyMinutesShare, initialWalkingState, MINUTES_BASELINE_WEEKS, MINUTES_CEILING_PLUS, parseWalkingState,
  settleWeeks, stepBackOffers, stepsCeiling, STEPS_BASELINE_DAYS, walkingDayRationale, walkingDayVerdict, walkingWeekStatus, weeksInGrace, weeksToJudge,
  type DayExclusion, type StepBackOffer, type WalkingDayMeasure, type WalkingPlanState, type WalkingWeekRecord, type WalkingWeekStatus,
} from '@trainingai/shared/running/walking-plan'
import { readEveningBefore } from '@/lib/health/oura-budget-activities'
import { logWarn } from '@/lib/observability/log-error'
import { reportServerError } from '@/lib/observability'
import { errorLog } from '@trainingai/shared/logger'

/**
 * Issue 3779. The server half of the walking plan: measures each day's steps and active minutes,
 * judges every week that has ended (re-judged through its two-day grace, then frozen into the
 * stored state, which is what moves the targets), and marks the plan's days done
 * itself — on the server, whenever it runs, so a walked day is done without a screen being open
 * (#3801 item 4: the heart-health completion only ever ran while the Cardio screen was mounted).
 *
 * It runs from the running-plan GET and, through `settleWalkingPlanSoon`, after the routes where a
 * day's data lands (the device sync push, Health Connect, the Oura webhook).
 *
 * State lives on the plan row (`running_plans.fitness_snapshot.walkingPlan`), so no migration. A
 * day is a `prescribed_runs` row with `run_type = 'walk'`, linked to the plan, so the existing
 * sync and history carry it; a completion is never taken back and a skipped day stays skipped.
 *
 * The rules themselves live once in `packages/shared/src/running/walking-plan.ts` and
 * `walking-minutes.ts`; this file only reads, measures and writes.
 */

/** The stored day row's run type. Not a `RunType`: nothing that prescribes runs reads it. */
export const WALK_DAY_RUN_TYPE = 'walk'
/** The snapshot key the walking state is kept under. */
export const WALKING_STATE_KEY = 'walkingPlan'
/** Weeks judged in one pass at most. A plan left idle longer moves only on its last eight weeks,
 *  which bounds the heart-rate reads one request can make. */
export const MAX_WEEKS_JUDGED_PER_PASS = 8

type Repo = WorkoutRepository

export interface MeasuredWalkingDay extends WalkingDayMeasure {
  basis: ActiveMinuteBasis | null
  bySource: ActiveMinutesBySource
  creditedId: string | null
  activities: ActivityActiveMinutes[]
}

export interface WalkingDayView {
  date: string
  runId: string | null
  status: 'pending' | 'completed' | 'skipped' | null
  excluded: DayExclusion | null
  steps: number | null
  stepsMet: boolean
  activeMinutes: number
  minutesMet: boolean
  /** The rules say the day is done (either share met, not left out). */
  done: boolean
  /** Which rule the day's minutes came from: "from heart rate", "from cadence", "from pace", "estimated". */
  basis: ActiveMinuteBasis | null
  bySource: ActiveMinutesBySource
  creditedId: string | null
  isToday: boolean
}

/** The `walking` block of the running-plan payload: what a screen reads. */
export interface WalkingPlanView {
  kind: 'walking'
  targets: {
    stepsPerDay: number
    activeMinutesPerWeek: number
    /** One-seventh of the week's minutes: the day's share, and the length of the day's walk. */
    activeMinutesPerDay: number
    stepsCeiling: number
    minutesCeiling: number
    heartHealthPlus: boolean
  }
  start: WalkingPlanState['startLevels'] & { date: string }
  week: {
    from: string
    to: string
    stepsToday: number | null
    activeMinutes: number
    /** The rule that counted the most of the week's minutes. */
    activeMinutesBasis: ActiveMinuteBasis | null
    stepDaysMet: number
    daysDone: number
    days: WalkingDayView[]
    /** Rule B (#3779): where the week stands. Null when the plan has no counted day this week. */
    status: WalkingWeekStatus | null
  }
  /** Judged weeks, oldest first (the last twelve). */
  history: WalkingWeekRecord[]
  stepBackOffers: StepBackOffer[]
}

function datesBetween(from: string, to: string): string[] {
  const n = daysBetweenDateStrs(from, to)
  const out: string[] = []
  for (let i = 0; i <= n; i++) out.push(shiftDateStr(from, i))
  return out
}

/** #4546: called with the name of a read that failed (and the error) when a day is measured from less than it should be. */
export type OnDegraded = (read: string, err?: unknown) => void

/**
 * Every local day in [from, to] with its steps, active minutes and whether it is left out.
 *
 * A read that fails here is not an empty answer: a rest day read as a day with nothing logged counts
 * as a missed day. The measurement still comes back, built on what was read, and `onDegraded` is told
 * which read failed, so a caller that judges or stores from it can withhold that (#4546).
 */
export async function measureWalkingDays(
  repo: Repo, userId: string, tz: string, from: string, to: string, floorBpm: number, onDegraded: OnDegraded,
): Promise<Map<string, MeasuredWalkingDay>> {
  const lost = <T>(read: string, empty: T) => (err: unknown): T => { onDegraded(read, err); return empty }
  const [metrics, logs, restDays, checkins, moods] = await Promise.all([
    repo.listBodyMetrics(userId, from, to),
    repo.listActivityLogs(userId, from, to),
    repo.listRestDays(userId, from, to).catch(lost(READ.restDays, [] as string[])),
    repo.listDayCheckins(userId, from, to, 'morning').catch(lost(READ.morningCheckIns, [])),
    repo.listMoodLogs(userId, from, to).catch(lost(READ.moodLogs, [])),
  ])
  const steps = dayStepCountsByDate(metrics, logs)

  const rest = new Set(restDays.map((d) => d.replace(/\//g, '-')))
  const sick = new Set<string>()
  for (const c of checkins) if (resolveSelfReportedSick(undefined, c.illnessContext)) sick.add(c.logDate.replace(/\//g, '-'))
  for (const m of moods) if (resolveSelfReportedSick(m.bodyState, null)) sick.add(m.logDate.replace(/\//g, '-'))

  // #3646, as the heart-health service: a copy of an in-app log imported from another source is the
  // same workout, so it is measured once (`budgetActivityLogs` decides which logs are copies). The
  // evening before is always read rather than only when some log names a given source: one more
  // query a pass, and no source id in this file.
  const eveningBefore = await readEveningBefore(repo, userId, from, () => onDegraded(READ.eveningBefore))
  const counted = budgetActivityLogs(logs, [], tz, eveningBefore)
  const measured = await Promise.all(counted.map(async (l): Promise<[string, ActivityActiveMinutes]> => {
    const window = activityLogWindow(l, tz)
    const rows = window ? await repo.getHrForWindow(userId, window.from, window.to).catch(lost(READ.heartRateTrace, [])) : []
    const readings = rows.map((r) => ({
      timestamp: (r.timestamp instanceof Date ? r.timestamp : new Date(r.timestamp)).getTime(),
      bpm: r.bpm,
    }))
    return [l.date, activeMinutesForActivity({
      id: l.id,
      activityType: l.activityType,
      durationMin: l.durationMin ?? null,
      distanceKm: l.distanceKm ?? null,
      cadenceSpm: l.cadenceSpm ?? null,
      cadenceSeries: l.cadenceSeries ?? null,
      window: window ? { fromMs: window.from.getTime(), toMs: window.to.getTime() } : null,
    }, readings, floorBpm)]
  }))
  const byDate = new Map<string, ActivityActiveMinutes[]>()
  for (const [date, a] of measured) byDate.set(date, [...(byDate.get(date) ?? []), a])

  const out = new Map<string, MeasuredWalkingDay>()
  for (const date of datesBetween(from, to)) {
    const excluded: DayExclusion | null = rest.has(date) ? 'rest' : sick.has(date) ? 'sick' : null
    const activities = byDate.get(date) ?? []
    const day = dayActiveMinutes(activities)
    out.set(date, {
      date,
      steps: steps.get(date) ?? null,
      activeMinutes: day.minutes,
      excluded,
      basis: day.basis,
      bySource: day.bySource,
      creditedId: day.creditedId,
      activities,
    })
  }
  return out
}

/** The plan's first local day: the day it was created, in the user's timezone. */
export function walkingPlanStartDate(plan: Pick<RunningPlan, 'createdAt'>, tz: string): string {
  return toAestDay(plan.createdAt instanceof Date ? plan.createdAt : new Date(plan.createdAt), tz)
}

/** The starting state, from the 28 days and the 4 full weeks before the plan began. */
async function initialState(
  repo: Repo, userId: string, tz: string, startDate: string, floorBpm: number,
  ownStepsGoal: number | null, fallbackStepGoal: number, onDegraded: OnDegraded,
): Promise<WalkingPlanState> {
  const firstMonday = weekStartForDay(startDate)
  const from = shiftDateStr(firstMonday, -7 * MINUTES_BASELINE_WEEKS)
  const to = shiftDateStr(startDate, -1)
  const days = from <= to ? await measureWalkingDays(repo, userId, tz, from, to, floorBpm, onDegraded) : new Map<string, MeasuredWalkingDay>()
  const stepsFrom = shiftDateStr(startDate, -STEPS_BASELINE_DAYS)
  const recentDailySteps: number[] = []
  for (const d of days.values()) {
    if (d.date >= stepsFrom && d.excluded == null && d.steps != null) recentDailySteps.push(d.steps)
  }
  const recentWeeklyMinutes: number[] = []
  for (let w = 0; w < MINUTES_BASELINE_WEEKS; w++) {
    const weekFrom = shiftDateStr(from, 7 * w)
    let sum = 0
    for (let i = 0; i < 7; i++) {
      const d = days.get(shiftDateStr(weekFrom, i))
      if (d && d.excluded == null) sum += d.activeMinutes
    }
    recentWeeklyMinutes.push(sum)
  }
  return initialWalkingState({ startDate, ownStepsGoal, recentDailySteps, recentWeeklyMinutes, fallbackStepGoal })
}

// One settle per user at a time in this process: two at once could both create the same day's row,
// or one could write the state another had just changed. Across processes the state write is a
// compare-and-set on the plan's `updated_at` (`writeSnapshot`).
const inFlight = new Map<string, Promise<unknown>>()

function serialized<T>(userId: string, run: () => Promise<T>): Promise<T> {
  const prev = inFlight.get(userId) ?? Promise.resolve()
  const next = prev.catch(() => undefined).then(run)
  inFlight.set(userId, next)
  return next.finally(() => { if (inFlight.get(userId) === next) inFlight.delete(userId) })
}

function snapshotOf(plan: RunningPlan): Record<string, unknown> {
  return (plan.fitnessSnapshot && typeof plan.fitnessSnapshot === 'object' ? plan.fitnessSnapshot : {}) as Record<string, unknown>
}

function updatedAtOf(plan: RunningPlan): Date {
  return plan.updatedAt instanceof Date ? plan.updatedAt : new Date(plan.updatedAt)
}

async function readWalkingPlan(repo: Repo, userId: string): Promise<RunningPlan | null> {
  const plan = await repo.getActiveRunningPlan(userId)
  return plan && plan.isActive && cardioPlanKind(plan) === 'walking' ? plan : null
}

/**
 * Write the walking state onto the plan only if the row is unchanged since `plan` was read. On a
 * conflict, re-read and rebuild once (`rebuild` gets the fresh plan; null from it means nothing to
 * write). Returns the plan as written, or null when it was not (no plan, or a second conflict).
 */
async function writeSnapshot(
  repo: Repo, userId: string, plan: RunningPlan, state: WalkingPlanState,
  rebuild: (fresh: RunningPlan) => Promise<WalkingPlanState | null>,
): Promise<RunningPlan | null> {
  let current = plan
  let next: WalkingPlanState | null = state
  for (let attempt = 0; attempt < 2 && next; attempt++) {
    const written = await repo.updateRunningPlanSnapshot(
      userId, current.id, { ...snapshotOf(current), [WALKING_STATE_KEY]: next }, { ifUpdatedAt: updatedAtOf(current) },
    )
    if (written) return written
    if (attempt === 1) break
    const fresh = await readWalkingPlan(repo, userId)
    if (!fresh || fresh.id !== current.id) return null
    current = fresh
    next = await rebuild(fresh)
  }
  return null
}

/**
 * Bring the active walking plan up to date and return what a screen shows. Null when the user has
 * no active walking plan. The plan is always read inside the per-user lock, so a settle queued
 * behind another never writes from a stale copy. Writes: the stored (frozen) state when a week
 * passed its grace (or on its first run), a pending day row for each day of this and last week that
 * has none and was never deleted, and `completed` on each pending day the rules say is done.
 */
export function settleWalkingPlan(repo: Repo, userId: string, tz: string): Promise<WalkingPlanView | null> {
  return serialized(userId, async () => (await settle(repo, userId, tz)).walking)
}

/**
 * `settleWalkingPlan`, and whether a read it depends on was lost in this pass (#4546). When it was,
 * the view is built on less than it should be and nothing was stored from it; the caller marks its
 * answer `degraded` so a screen does not keep it as the day's.
 */
export function settleWalkingPlanMarked(repo: Repo, userId: string, tz: string): Promise<{ walking: WalkingPlanView | null; degraded: boolean }> {
  return serialized(userId, () => settle(repo, userId, tz))
}

export type WalkingChoiceResult =
  | { ok: true; walking: WalkingPlanView | null }
  | { ok: false; reason: 'no_plan' | 'not_on_offer' | 'conflict' }

/**
 * Apply one of the person's choices (`choose` returns the new state, or null when it is not on
 * offer) to the settled state, inside the same lock as every settle, with the same compare-and-set.
 */
export function applyWalkingChoice(
  repo: Repo, userId: string, tz: string, choose: (state: WalkingPlanState) => WalkingPlanState | null,
): Promise<WalkingChoiceResult> {
  return serialized(userId, async (): Promise<WalkingChoiceResult> => {
    // Settle first, so the choice applies to the state with every frozen week judged.
    await settle(repo, userId, tz)
    const plan = await readWalkingPlan(repo, userId)
    const state = plan ? parseWalkingState(snapshotOf(plan)[WALKING_STATE_KEY]) : null
    if (!plan || !state) return { ok: false, reason: 'no_plan' }
    const next = choose(state)
    if (!next) return { ok: false, reason: 'not_on_offer' }
    let refused = false
    const written = await writeSnapshot(repo, userId, plan, next, async (fresh) => {
      const freshState = parseWalkingState(snapshotOf(fresh)[WALKING_STATE_KEY])
      const again = freshState ? choose(freshState) : null
      if (!again) refused = true
      return again
    })
    if (!written) return { ok: false, reason: refused ? 'not_on_offer' : 'conflict' }
    return { ok: true, walking: (await settle(repo, userId, tz)).walking }
  })
}

interface SettleContext {
  today: string
  ownStepsGoal: number | null
  fallbackStepGoal: number
  floorBpm: number
  /** Reads `settle` itself lost (the goals, the profile): they shape every week judged this pass. */
  lost: readonly string[]
}

/** The frozen state to store and the current one to show, for one read of the plan. */
async function judgeOnPlan(
  repo: Repo, userId: string, tz: string, plan: RunningPlan, ctx: SettleContext,
): Promise<{
  frozen: WalkingPlanState; current: WalkingPlanState; changed: boolean; days: Map<string, MeasuredWalkingDay>; completeFrom: string
  /** The reads that failed in this pass. When any did, no week was judged and nothing is to be stored. */
  lost: string[]
  /** The week (or, for a plan with no state yet, its first day) whose judgement was held back; null when nothing was. */
  withheld: string | null
}> {
  const startDate = walkingPlanStartDate(plan, tz)
  const lost = new Set(ctx.lost)
  const onDegraded: OnDegraded = (read, err) => {
    lost.add(read)
    if (err !== undefined) errorLog(err instanceof Error ? err : new Error(String(err)), '[walking-plan] a read failed', { read })
  }
  let state = parseWalkingState(snapshotOf(plan)[WALKING_STATE_KEY])
  let changed = false
  let hadState = true
  if (!state) {
    hadState = false
    state = await initialState(repo, userId, tz, startDate, ctx.floorBpm, ctx.ownStepsGoal, ctx.fallbackStepGoal, onDegraded)
    changed = true
  }

  const pending = weeksToJudge(state, ctx.today)
  if (pending.length > MAX_WEEKS_JUDGED_PER_PASS) {
    state = { ...state, nextWeekToJudge: pending[pending.length - MAX_WEEKS_JUDGED_PER_PASS] }
    changed = true
  }

  // One measurement covers the weeks to judge, the week in its grace, and the days to complete.
  const currentWeek = weekStartForDay(ctx.today)
  const completeFrom = [state.startDate, shiftDateStr(currentWeek, -7)].sort().at(-1)!
  const toJudge = [...weeksToJudge(state, ctx.today), ...weeksInGrace(state, ctx.today)]
  const measureFrom = toJudge.length > 0 && toJudge[0] < completeFrom ? toJudge[0] : completeFrom
  const days = await measureWalkingDays(repo, userId, tz, measureFrom, ctx.today, ctx.floorBpm, onDegraded)

  // Days before the plan began are not the plan's: they count as having no reading.
  const planStart = state.startDate
  const planDays = [...days.values()].filter((d) => d.date >= planStart)
  // #4546: a week is judged once and frozen for good, so a read that failed in this pass must not be
  // the one that judges it. Nothing is judged or stored; the next pass judges from a good read.
  const withhold = lost.size > 0
  const settled = settleWeeks(state, planDays, ctx.today, { ownStepsGoal: ctx.ownStepsGoal, withhold })
  const awaiting = !hadState || weeksToJudge(state, ctx.today).length > 0
  return {
    frozen: settled.frozen, current: settled.current,
    changed: withhold ? false : changed || settled.judged.length > 0,
    days, completeFrom, lost: [...lost],
    withheld: withhold && awaiting ? (hadState ? weeksToJudge(state, ctx.today)[0] : startDate) : null,
  }
}

// One report per person and week: a read that keeps failing leaves a week unjudged pass after pass, and
// without this nothing would say so (#4546). In memory, bounded; a restart can report a week once more.
const reportedWithheld = new Set<string>()
const REPORTED_WITHHELD_CAP = 2000

function reportWithheldOnce(userId: string, week: string, reads: readonly string[]): void {
  const key = `${userId}:${week}`
  if (reportedWithheld.has(key)) return
  if (reportedWithheld.size >= REPORTED_WITHHELD_CAP) reportedWithheld.clear()
  reportedWithheld.add(key)
  errorLog(new Error('walking plan week not judged: a read it depends on failed'), '[walking-plan]', { week, reads: [...reads].sort() })
  reportServerError(new Error('walking plan week not judged: a read it depends on failed'), { userId, url: 'walking-plan settle' })
}

/** Test hook: forget which withheld weeks were reported. */
export function resetWalkingWithheldReports(): void {
  reportedWithheld.clear()
}

async function settle(repo: Repo, userId: string, tz: string): Promise<{ walking: WalkingPlanView | null; degraded: boolean }> {
  const plan = await readWalkingPlan(repo, userId)
  if (!plan) return { walking: null, degraded: false }

  const today = todayInTz(tz)
  // #4546: the step target is judged against the person's own goal and the fallback comes from their
  // activity level, so a lost read of either is a lost read for the verdict, not "no goal".
  const lostHere = new Set<string>()
  const lostAt = (read: string) => (err: unknown) => {
    lostHere.add(read)
    errorLog(err instanceof Error ? err : new Error(String(err)), '[walking-plan] a read failed', { read })
    return null
  }
  const [user, goals, profile] = await Promise.all([
    repo.getUserById(userId).catch(lostAt(READ.profile)),
    repo.getUserGoals(userId).catch(lostAt(READ.goals)),
    resolveHrProfile(repo, userId, tz),
  ])
  // The profile guards its own reads and says which it lost; the floor the minutes are counted from
  // comes from them.
  if (maxHrIsUnread(profile) || profile.sleepUnread || profile.restingHrSource === 'unavailable') {
    lostHere.add('heart rate profile')
  }
  const ownStepsGoal = goals?.stepsGoal != null && goals.stepsGoal > 0 ? goals.stepsGoal : null
  const ctx: SettleContext = {
    today,
    ownStepsGoal,
    fallbackStepGoal: getDailyGoals({ activityLevel: user?.activityLevel ?? null, stepsGoal: null }).stepGoal,
    floorBpm: heartHealthFloorBpm({ maxHr: profile.maxHr, restingHr: profile.restingHr }),
    lost: [...lostHere],
  }
  const floorBpm = ctx.floorBpm

  let judged = await judgeOnPlan(repo, userId, tz, plan, ctx)
  if (judged.changed) {
    const written = await writeSnapshot(repo, userId, plan, judged.frozen, async (fresh) => {
      judged = await judgeOnPlan(repo, userId, tz, fresh, ctx)
      return judged.changed ? judged.frozen : null
    })
    // Not written (the plan went, or changed twice under us): show what was judged; the next
    // settle stores it.
    if (!written) console.warn('[walking-plan] state not stored this pass (plan changed or gone)')
  }
  const { current: finalState, days, completeFrom } = judged
  // Whatever was read short of its whole this pass is not written either (#4546): no pending day row
  // for a rest day read as an ordinary one, no day marked done on a count that missed a read. The view
  // below is still given, and the next healthy pass writes them.
  const degraded = judged.lost.length > 0
  if (judged.withheld != null) reportWithheldOnce(userId, judged.withheld, judged.lost)
  const currentWeek = weekStartForDay(today)

  const levelsFor = (date: string) => {
    const rec = finalState.weeks.find((r) => r.weekStart === weekStartForDay(date))
    return rec
      ? { stepsTarget: rec.stepsTarget, minutesTarget: rec.minutesTarget }
      : { stepsTarget: finalState.stepsTarget, minutesTarget: finalState.minutesTarget }
  }

  // Tombstones are read too: a day the person deleted is never recreated.
  const allRows = (await repo.getPrescribedRuns(userId, completeFrom, today, { includeDeleted: true })).filter((r) => r.planId === plan.id)
  const deletedDates = new Set(allRows.filter((r) => r.deletedAt != null).map((r) => r.date))
  const rowByDate = new Map<string, PrescribedRun>(allRows.filter((r) => r.deletedAt == null).map((r) => [r.date, r]))
  const views: WalkingDayView[] = []
  for (const date of completeFrom <= today ? datesBetween(completeFrom, today) : []) {
    const d = days.get(date)!
    const levels = levelsFor(date)
    const verdict = walkingDayVerdict(d, levels)
    let row = rowByDate.get(date) ?? null
    if (!row && !degraded && d.excluded == null && !deletedDates.has(date)) {
      const share = dailyMinutesShare(levels.minutesTarget)
      row = await repo.upsertPrescribedRun(userId, {
        id: crypto.randomUUID(), planId: plan.id, date, runType: WALK_DAY_RUN_TYPE,
        durationMin: share, distanceKm: null,
        targetHrLow: floorBpm, targetHrHigh: null, targetZoneIds: [],
        rationale: walkingDayRationale(share, levels.stepsTarget),
        gateAction: 'proceed', status: 'pending', activityLogId: null,
      })
    }
    if (row && !degraded && row.status === 'pending' && verdict.done) {
      // Only over a live pending row: a skip or delete since the read is never overwritten.
      const completed = await repo.updatePrescribedRun(userId, row.id, {
        status: 'completed', activityLogId: verdict.minutesMet ? d.creditedId : null, completedAs: 'walk',
      }, { onlyIfPending: true })
      if (completed) row = completed
    }
    if (date >= currentWeek) {
      views.push({
        date,
        runId: row?.id ?? null,
        status: row?.status ?? null,
        excluded: d.excluded,
        steps: d.steps,
        stepsMet: verdict.stepsMet,
        activeMinutes: d.excluded == null ? d.activeMinutes : 0,
        minutesMet: verdict.minutesMet,
        done: verdict.done || row?.status === 'completed',
        basis: d.basis,
        bySource: d.bySource,
        creditedId: d.creditedId,
        isToday: date === today,
      })
    }
  }

  const counted = views.filter((v) => v.excluded == null)
  const weekBySource = counted.reduce<ActiveMinutesBySource>((s, v) => ({
    heartRate: s.heartRate + v.bySource.heartRate,
    cadence: s.cadence + v.bySource.cadence,
    speed: s.speed + v.bySource.speed,
    estimated: s.estimated + v.bySource.estimated,
  }), { heartRate: 0, cadence: 0, speed: 0, estimated: 0 })
  const basisOrder: [ActiveMinuteBasis, number][] = [
    ['heart_rate', weekBySource.heartRate], ['cadence', weekBySource.cadence],
    ['speed', weekBySource.speed], ['estimated', weekBySource.estimated],
  ]
  const top = basisOrder.reduce<[ActiveMinuteBasis, number] | null>((best, cur) => cur[1] > 0 && (!best || cur[1] > best[1]) ? cur : best, null)

  const walking: WalkingPlanView = {
    kind: 'walking',
    targets: {
      stepsPerDay: finalState.stepsTarget,
      activeMinutesPerWeek: finalState.minutesTarget,
      activeMinutesPerDay: dailyMinutesShare(finalState.minutesTarget),
      stepsCeiling: stepsCeiling(ownStepsGoal),
      minutesCeiling: finalState.minutesCeiling,
      heartHealthPlus: finalState.minutesCeiling === MINUTES_CEILING_PLUS,
    },
    start: { ...finalState.startLevels, date: finalState.startDate },
    week: {
      from: currentWeek,
      to: today,
      stepsToday: days.get(today)?.steps ?? null,
      activeMinutes: counted.reduce((s, v) => s + v.activeMinutes, 0),
      activeMinutesBasis: top?.[0] ?? null,
      stepDaysMet: counted.filter((v) => v.stepsMet).length,
      daysDone: views.filter((v) => v.done).length,
      days: views,
      status: walkingWeekStatus({
        weekStart: currentWeek, today, startDate: finalState.startDate,
        minutesTarget: finalState.minutesTarget, days: views,
      }),
    },
    history: finalState.weeks,
    // Offered from the frozen state: a step back follows two settled weeks, never a provisional one,
    // so what is offered is exactly what `applyWalkingChoice` can apply.
    stepBackOffers: stepBackOffers(judged.frozen),
  }
  return { walking, degraded }
}

// After data lands: at most one settle per user a minute, never awaited by the write it follows.
// Trailing: a call inside the window is not dropped but runs once when the window closes, so the
// last data of a burst (the Oura webhook's heart-rate catch-up after its activity) is always seen.
const SOON_MIN_INTERVAL_MS = 60_000
const lastSoon = new Map<string, number>()
const trailing = new Map<string, { timer: ReturnType<typeof setTimeout>; tz: string | null | undefined }>()

// Settles started here and not yet finished, so a test can wait for them (`whenWalkingSettleIdle`).
const running = new Set<Promise<void>>()

function runSoon(repo: Repo, userId: string, tz: string | null | undefined): void {
  const run = (async () => {
    const plan = await readWalkingPlan(repo, userId)
    if (!plan) return
    // #4546: a lost user read must not settle the person on the default zone's day and store it. Let it
    // fail the pass (the catch below logs and skips); only a user with no row falls back to the default.
    const zone = tz ?? (await repo.getUserById(userId))?.timezone ?? DEFAULT_TZ
    await settleWalkingPlan(repo, userId, zone)
  })().catch((err) => {
    logWarn('[walking-plan] settle after ingest failed:', err)
  })
  running.add(run)
  void run.finally(() => running.delete(run))
}

/**
 * Fire-and-forget settle for the ingest routes, so a walked day is marked done when its steps,
 * activity or heart rate arrive. Never throws and never delays the response; the timezone is the
 * user's own when not given. A user without a walking plan costs one plan read. The first call
 * runs at once; calls within the next minute fold into one run at the end of that minute.
 */
export function settleWalkingPlanSoon(repo: Repo, userId: string, tz?: string | null, now: number = Date.now()): void {
  const last = lastSoon.get(userId)
  if (last != null && now - last < SOON_MIN_INTERVAL_MS) {
    const queued = trailing.get(userId)
    if (queued) { queued.tz = tz ?? queued.tz; return }
    const entry = {
      tz,
      timer: setTimeout(() => {
        trailing.delete(userId)
        lastSoon.set(userId, Date.now())
        runSoon(repo, userId, entry.tz)
      }, Math.max(0, SOON_MIN_INTERVAL_MS - (now - last))),
    }
    // Never hold a server process open for a settle.
    if (typeof entry.timer === 'object' && entry.timer && 'unref' in entry.timer) entry.timer.unref()
    trailing.set(userId, entry)
    return
  }
  lastSoon.set(userId, now)
  runSoon(repo, userId, tz)
}

/**
 * Test hook: resolves once every settle `settleWalkingPlanSoon` has started is finished, its writes
 * included. A settle is fire and forget, so a test that only waits for its first write can go on to
 * clear the tables while the rest is still being written (#4568).
 */
export async function whenWalkingSettleIdle(): Promise<void> {
  while (running.size) await Promise.all([...running])
}

/** Test hook: forget the per-user throttle and any queued trailing settle. */
export function resetWalkingSettleThrottle(): void {
  lastSoon.clear()
  for (const { timer } of trailing.values()) clearTimeout(timer)
  trailing.clear()
}
