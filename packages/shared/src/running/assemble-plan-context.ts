// Shared signal-assembly helpers for the running-plan API routes (GET/POST `/api/running-plan`
// and POST `/api/running-plan/override`) — extracted so the override route can reuse the exact
// same recovery-gate inputs/fitness-snapshot resolution instead of drifting a second copy.
import { completedAsRun } from './run-completion'
import { READ } from '../health/read-names'
import { getRepository } from '@/lib/data'
import {
  todayInTz, todayMidnightUtc, toAestDay, startOfWeekInTz, shiftDateStr, dateStrMidnightInTz, ageFromDob, localClockTimeToDate,
} from '@trainingai/shared/date-utils'
import { computeVolumeAcwr, computeMonotonyStrain, acwrBaselineDaysRemaining } from '@trainingai/shared/ai-periodization/acwr'
import { hrMaxFromAge, zoneMaxFromTests } from '@trainingai/shared/health/hr-zones'
import { resolveFitnessSnapshot } from '@trainingai/shared/running/fitness-snapshot'
import { isLowerBodyMuscle } from '@trainingai/shared/running/lower-body'
import { isPushSession, inferEnvironment } from '@trainingai/shared/running/push-sessions'
import { liveReadinessReadingForDay, isOwnReadinessSource } from '@trainingai/shared/health/live-readiness'
import { BASELINE_MIN_NIGHTS, storedReadinessLearning } from '@trainingai/shared/health/readiness-composite'
import { meanRestingHr, restingHrWindow } from '@trainingai/shared/health/resting-hr-mean'
import { nightAlgorithmVersion } from '@trainingai/shared/health/per-device-normal'
import { prescribeNextRun } from '@trainingai/shared/running/prescription'
import { weekIndexSince } from '@trainingai/shared/running/week-index'
import { nightSessions } from '@trainingai/shared/health/sleep-night'
import { nightsWithDuration } from '@trainingai/shared/health/partial-night'
import type { RecoveryGateInputs } from '@trainingai/shared/running/recovery-gate'
import type { FitnessSnapshot, RunType, RunningGoal } from '@trainingai/shared/running/types'
import type { RunningPlan } from '@/lib/data/repository'
import { errorLog } from '@trainingai/shared/logger'

/**
 * #4546: called with the name of a read that failed and the error, when the caller can answer with
 * a part missing and knows to keep that answer out of anything it stores. Without one, a failed
 * read throws, so a caller that stores (plan create, override) never builds on it by accident.
 */
export type OnDegraded = (read: string, err: unknown) => void

/** Collects the reads that failed during one request; each is also written to the server log. */
export function trackDegraded(route: string) {
  const reads = new Set<string>()
  const report: OnDegraded = (read, err) => {
    reads.add(read)
    errorLog(err instanceof Error ? err : new Error(String(err)), route, { read })
  }
  return { reads, report }
}

// Quality run types — kept in sync with the gate's HARD set; used to find the last completed hard run.
export const HARD_RUN_TYPES = new Set(['interval', 'tempo', 'long'])

/** #4305: when a hard run ended. The linked activity's end clock time when it has one (rolling past
 *  midnight when it is earlier than the start, or from start + duration when there is no end);
 *  otherwise the end of the run's local day, the latest it could have been. */
export function hardRunEnd(
  runDate: string,
  log: { date: string; startTime?: string | null; endTime?: string | null; durationMin?: number | null } | null,
  tz: string,
): Date {
  const endOfDay = dateStrMidnightInTz(shiftDateStr(runDate, 1), tz)
  if (!log) return endOfDay
  const clock = (v?: string | null) => {
    const m = v ? /^(\d{1,2}):(\d{2})/.exec(v) : null
    return m ? Number(m[1]) * 60 + Number(m[2]) : null
  }
  // A link to an activity on another day says nothing about when this run ended.
  if (log.date && log.date !== runDate) return endOfDay
  // Postgres hands `time` columns back as HH:MM:SS; the clock helper takes HH:MM.
  const hhmm = (v?: string | null) => (v ? v.slice(0, 5) : null)
  const startClock = hhmm(log.startTime), endClock = hhmm(log.endTime)
  const start = clock(startClock), end = clock(endClock)
  // Wall clock to instant through the profile timezone, never midnight + minutes: on a 25-hour
  // fall-back day that sum lands an hour early, which reads the gap as longer than it was.
  if (end != null) {
    const endDay = start != null && end < start ? shiftDateStr(runDate, 1) : runDate
    return localClockTimeToDate(endDay, endClock, tz) ?? endOfDay
  }
  if (start != null && log.durationMin != null && log.durationMin > 0) {
    const startedAt = localClockTimeToDate(runDate, startClock, tz)
    // Elapsed minutes are real minutes, so adding them to the start instant is DST-safe.
    return startedAt ? new Date(startedAt.getTime() + log.durationMin * 60_000) : endOfDay
  }
  return endOfDay
}

// Build the deterministic recovery-gate inputs + framework context from persisted signals.
// Every signal degrades to neutral (null) on absence — the gate never fabricates.
export async function assembleInputs(
  repo: Awaited<ReturnType<typeof getRepository>>,
  userId: string, tz: string, fitness: FitnessSnapshot, plan: RunningPlan, onDegraded?: OnDegraded,
): Promise<{ ctx: Parameters<typeof prescribeNextRun>[0]; gate: RecoveryGateInputs }> {
  const todayIso = todayInTz(tz)
  const todayMid = todayMidnightUtc(tz)
  const weekStartIso = startOfWeekInTz(tz)
  const from28dDate = dateStrMidnightInTz(shiftDateStr(todayIso, -28), tz)

  const [derivedRows, summaries, sessionLoads, recentSessions, sleepSessions, weekRuns, activeProgram] = await Promise.all([
    repo.getOuraDailyDerived(userId, todayIso, todayIso),
    repo.getOuraDailySummary(userId, todayIso, todayIso),
    repo.getSessionLoadsFrom(userId, from28dDate),
    repo.getWorkoutSessionsFrom(userId, dateStrMidnightInTz(shiftDateStr(todayIso, -3), tz)),
    // Last night only — the gate's short-sleep guard is "last night", not the week's best night (E2-5/J-4).
    repo.listSleepSessions(userId, shiftDateStr(todayIso, -1), todayIso),
    // #4305: from the day before the week starts, so on a Monday the previous Sunday's hard run is seen
    // by the gate. The week's own sequence below is still cut at `weekStartIso`.
    repo.getPrescribedRuns(userId, shiftDateStr(weekStartIso, -1), todayIso),
    repo.getActiveProgram(userId),
  ])

  // Readiness + provisional flag. Readiness is the own BLE-derived composite (source-checked).
  // #3824: with the version that scored it — today's row can predate #3778 on release day.
  const reading = liveReadinessReadingForDay(todayIso, derivedRows)
  const readiness = reading?.score ?? null
  // "Provisional" means the baseline is genuinely still LEARNING (a summary row exists but n_history
  // is immature) — NOT that today's summary is simply absent (rollup not run yet). Absent data must
  // degrade to neutral, not silently soften the run (E2-8).
  //
  // #3169: learning is read from our stored composite's own contributors, as training stress does
  // (#2992), so an Oura Cloud day (no ring summary) is judged on its own normals. A row that cannot
  // say keeps the ring-summary rule.
  const today = derivedRows.find(r => r.day === todayIso)
  const readinessProvisional =
    (isOwnReadinessSource(today?.readinessSource) ? storedReadinessLearning(today?.readinessContributors) : null) ??
    (summaries.length > 0 && (summaries[0]?.nHistory ?? 0) < BASELINE_MIN_NIGHTS)

  // Concurrent-training interference: most recent heavy lower-body strength session.
  let hoursSinceLowerBodyStrength: number | null = null
  let lastLowerBodyVolumeKg = 0
  const legSessions = recentSessions
    .filter(ws => ws.exercises.some(e => (e.muscleGroups ?? []).some(isLowerBodyMuscle)))
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
  const lastLeg = legSessions[0]
  if (lastLeg) {
    // Elapsed hours to NOW (the prescription is being read now) — not to tonight's midnight, which
    // made every pre-today leg session read ≥24h and never trip the interference gate (E2-6/J-3).
    hoursSinceLowerBodyStrength = (Date.now() - lastLeg.startedAt.getTime()) / 3_600_000
    lastLowerBodyVolumeKg = lastLeg.exercises
      .filter(e => (e.muscleGroups ?? []).some(isLowerBodyMuscle))
      .reduce((sum, e) => sum + (e.volume ?? 0), 0)
  }

  // ACWR + Foster monotony over the 28-day / 7-day windows.
  const load = computeVolumeAcwr(sessionLoads.map(ws => ({ startedAt: ws.startedAt, volumeKg: ws.volume })), todayMid, { tz })
  const loadByDay = new Map(Array.from({ length: 7 }, (_, i) => [shiftDateStr(todayIso, -i), 0]))
  for (const ws of sessionLoads) {
    const day = toAestDay(ws.startedAt, tz)
    if (loadByDay.has(day)) loadByDay.set(day, (loadByDay.get(day) ?? 0) + ws.volume)
  }
  const { monotony } = computeMonotonyStrain([...loadByDay.values()])

  // Hours since the most recent COMPLETED hard (quality) run, measured from where it really ended:
  // the linked activity's end time when it has one, otherwise the end of the run's local day (#4305).
  // Both err conservative: a later end means a shorter gap, so the gate holds longer. Gives the gate
  // real no-back-to-back-quality protection.
  const lastHardRun = weekRuns
    // LB-179: a walk that satisfied a hard prescription is not a hard run.
    .filter(r => completedAsRun(r) && HARD_RUN_TYPES.has(r.runType))
    .sort((a, b) => b.date.localeCompare(a.date))[0]
  let hoursSinceLastHardRun: number | null = null
  if (lastHardRun) {
    const log = lastHardRun.activityLogId
      // A lost read here shortens the gap since the hard run, which holds the gate longer: safe for
      // the run, but not a value to store as the day's plan, so it is reported (#4546).
      ? await repo.getActivityLogById(userId, lastHardRun.activityLogId).catch(err => {
        if (!onDegraded) throw err
        onDegraded(READ.lastHardRunActivity, err)
        return null
      })
      : null
    const endedAt = hardRunEnd(lastHardRun.date, log, tz)
    hoursSinceLastHardRun = Math.max(0, (Date.now() - endedAt.getTime()) / 3_600_000)
  }

  // Sleep hours last night: the longest session whose wake date is today. The week's best night is
  // the wrong signal for a "last night" guard (E2-5/J-4); absent → neutral (null), never softens.
  // Over nights, not rows (Q-76). `Math.max` already made a nap harmless here, but the reverse case
  // is not: a night split by a wake-up reads as its longer half (4.0 h of a real 6.5 h night on
  // 2026-05-29), which trips the short-sleep guard and softens a run that needed no softening.
  const lastNight = nightsWithDuration(nightSessions(sleepSessions, tz)).filter(s => s.date === todayIso).map(s => s.durationHours ?? 0)
  const sleepHoursLastNight = lastNight.length ? Math.max(...lastNight) || null : null

  // Only COMPLETED runs count toward the week's 80/20 sequence — a never-run pending row (created
  // just by opening the tab) must not advance the framework toward an interval day (E2-7).
  // LB-179: a walk that satisfied the prescription does not advance the sequence either.
  const runsThisWeek = weekRuns.filter(r => r.date >= weekStartIso && completedAsRun(r))
  const ctx = {
    fitness,
    weekIndex: weekIndexSince(plan.createdAt, todayIso, tz),
    runsThisWeek: runsThisWeek.map(r => ({ type: r.runType as RunType, durationMin: r.durationMin })),
    goal: {
      kind: plan.goalKind as RunningGoal['kind'],
      targetDistanceKm: plan.targetDistanceKm,
      targetDate: plan.targetDate,
      timePerSessionMinutes: plan.timePerSessionMinutes,
    } as RunningGoal,
  }
  // The gate itself applies the heavy-leg volume threshold — pass the raw computed volume.
  const gate: RecoveryGateInputs = {
    readiness,
    readinessModelVersion: reading?.modelVersion ?? null,
    readinessProvisional,
    hoursSinceLowerBodyStrength,
    lastLowerBodyVolumeKg,
    monotony: monotony ?? null,
    // OR-210: withheld while the active program is too young for its chronic baseline.
    acwr: acwrBaselineDaysRemaining(activeProgram, todayMid) > 0 ? null : load.acwr,
    hoursSinceLastHardRun,
    sleepHoursLastNight,
  }
  return { ctx, gate }
}

export async function resolveSnapshot(
  repo: Awaited<ReturnType<typeof getRepository>>, userId: string, tz: string, onDegraded?: OnDegraded,
): Promise<FitnessSnapshot> {
  const todayIso = todayInTz(tz)
  const restingWindow = restingHrWindow(todayIso)
  const [user, metrics, sleepSessions] = await Promise.all([
    repo.getUserById(userId),
    repo.listBodyMetrics(userId, restingWindow.from, restingWindow.to),
    // #3612: the same window's sleep, for each reading's algorithm version, as `resolveHrProfile` reads
    // it. A failed read keys the mean by source only, as before this read existed.
    Promise.resolve().then(() => repo.listSleepSessions(userId, restingWindow.from, restingWindow.to)).catch(err => {
      if (!onDegraded) throw err
      onDegraded(READ.sleep, err)
      return []
    }),
  ])
  // #3216, option A: the 28-day mean, the value `resolveHrProfile` counts zone minutes with, so the
  // zones a run is prescribed in are the zones its minutes are counted in. This used to read the
  // OLDEST reading in 90 days (`.reverse().find()` over date-DESC rows). No reading gives null, and
  // `resolveFitnessSnapshot` then assumes the default of 60, as before.
  const restingHr = meanRestingHr(metrics, nightAlgorithmVersion(sleepSessions))
  const age = ageFromDob(user?.dateOfBirth, todayMidnightUtc(tz))
  // The cardio-baseline results feed VO₂max / max-HR / threshold-HR when present. No tests is no
  // baseline (age-based zones). A read that FAILED is not the same thing (#4546): the zones then come
  // from the age formula, and a caller that stores them would keep those zones all day.
  let baseline = null
  try {
    // #4304: no 90-day window, newest first. maxHr is `zoneMaxFromTests`, the max the zones use (#4307),
    // null with no full Cooper test; vo2max is the newest test of any type with an estimate. The two are
    // picked independently, so a later 6MWT's estimate never drags the peak with it.
    const tests = await repo.listFitnessTests(userId, '2000-01-01', todayIso)
    const zone = zoneMaxFromTests(hrMaxFromAge(age), tests)
    const testedMax = zone.cooperPeak != null ? zone.maxHr : null
    const vo2 = tests
      .filter(t => t.vo2maxEst != null && Number.isFinite(t.vo2maxEst) && t.vo2maxEst > 0)
      .reduce<(typeof tests)[number] | null>((b, t) => (b == null || t.date >= b.date ? t : b), null)
    if (testedMax != null || vo2) baseline = { vo2max: vo2?.vo2maxEst ?? null, maxHr: testedMax, thresholdHr: null, weeklyBaseMinutes: null }
  } catch (err) {
    if (!onDegraded) throw err
    onDegraded(READ.fitnessTests, err)
    baseline = null
  }
  return resolveFitnessSnapshot({ age, restingHr, baseline })
}

export interface PushContext {
  isPush: boolean
  bestDistanceKm: number | null
}

// Push/adherence split (D-3) + environment-aware "beat your best" (D-5) — both derived at read
// time from completed prescribed_runs + their linked activity_logs, never stored (see
// lib/running/push-sessions.ts).
export async function resolvePushContext(
  repo: Awaited<ReturnType<typeof getRepository>>,
  userId: string, plan: RunningPlan, todayIso: string, tz: string,
): Promise<PushContext> {
  const planStartIso = toAestDay(plan.createdAt, tz)
  const completed = (await repo.getPrescribedRuns(userId, planStartIso, todayIso))
    .filter(r => r.status === 'completed' && r.planId === plan.id)
  const isPush = isPushSession(completed.length)
  if (!isPush) return { isPush, bestDistanceKm: null }

  const logIds = completed.map(r => r.activityLogId).filter((id): id is string => id != null)
  if (logIds.length === 0) return { isPush, bestDistanceKm: null }

  const logs = await repo.listActivityLogs(userId, planStartIso, todayIso)
  const matchingLogs = logs.filter(l => logIds.includes(l.id))
  const outdoorLogs = matchingLogs.filter(l => inferEnvironment(l.routePolyline ?? null) === 'outdoor')
  const distances = outdoorLogs.map(l => l.distanceKm).filter((d): d is number => d != null)
  const bestDistanceKm = distances.length > 0 ? Math.max(...distances) : null
  return { isPush, bestDistanceKm }
}
