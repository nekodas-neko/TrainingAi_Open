/**
 * #3901: the one plan-progress reader. The Preview screen (2A), the recap card (3A) and the prescription
 * prompt's tracking block all read THIS, so no two places can disagree about where the program is.
 *
 * A pure function over stored rows: it reads nothing and writes nothing. Everything it returns is
 * computed by code from stored prescriptions, logs and estimates; no figure is a model's.
 *
 * Reused, never re-derived:
 *  - the phase, week and window: `ProgramPhaseView` (`programPhaseView`) and `effectivePhaseWindows`;
 *  - a session's reason and reps: the session read (`readLog`, `classifySets`) and its direction words
 *    (`directionOf`, `againstPlan`) from the weekly check-in's summary, which reads the same shadow rule;
 *  - the strength trend: `computeRm1Trend`, the one comparison (#3891);
 *  - the share of reps done: `repCompletionFromSetLogs`;
 *  - dates: `weekStartForDay`, `shiftDateStr`, `daysBetweenDateStrs` and the view's own training weeks.
 *
 * What "the block" means here: the CURRENT PHASE, from the day the program moved into it. The app keeps
 * no history of earlier phases, so the timeline marks the phases before the current one as past (by
 * order in the cycle) without dates, and adherence, effort and the e1RM series run from this phase's
 * start. A phase set's `duration_cycles` is converted to training weeks by the program's sessions per cycle and type count (`phaseWindowsFromSet`).
 */
import { daysBetweenDateStrs, shiftDateStr, toAestDay } from '../date-utils'
import { computeRm1Trend } from './signals'
import { repCompletionFromSetLogs } from './rep-completion'
import { plannedLoad } from '../workout/load-rounding'
import {
  classifySets, countedEffort, isReadableLog, readLog, REST_FULL_RATIO,
  type SessionReadLog, type SessionVerdict,
} from './session-read'
import {
  effectivePhaseWindows, NEXT_PROGRAM_PHASE, trainingWeekOf, type ProgramPhaseView,
} from './program-phase'
import { againstPlan, directionOf, notComparedWhy, type LastSessionAgainstPlan, type LiftDirection, type LiftWhy, type NotComparedWhy } from '../weekly-checkin/summary'
import type { PeriodizationPhase } from '../types/ai-periodization'

type CyclePhase = Exclude<PeriodizationPhase, 'baseline'>

/** The cycle, in the order a program moves through it. */
export const PLAN_CYCLE: readonly CyclePhase[] = ['accumulation', 'intensification', 'realisation', 'deload']

/** The sessions of a lift the screen shows (#3901, D1: its last four). */
export const PLAN_PROGRESS_LAST_SESSIONS = 4

/** The most finished weeks the adherence lists: a phase that has run on for longer shows its latest. */
export const PLAN_PROGRESS_MAX_WEEKS = 26

/** A lift of the program, as the reader needs it. Matched to logs by name, as the session read is. */
export interface PlanProgressLift {
  exerciseName: string
  /** 'primary' | 'secondary' | 'accessory' (`program_exercises.exercise_role`). */
  role: string
  /** The equipment's plate step (`weightStepFor`) and the goal's top rep for its role, as `readLog` takes them. */
  weightStepKg: number
  repCeiling?: number | null
}

/**
 * `lastDay` is the last local day before the break (`lastDayBeforeTrainingBreak`) and `workoutIds` the
 * workouts of that day or earlier. Both are needed (#5327): a set logged after midnight is dated a day later
 * than its unfinished workout, and the list does not hold a workout begun before the read starts.
 */
export interface BeforeBreak {
  lastDay: string
  workoutIds: ReadonlySet<string>
}

export interface PlanProgressInput {
  /** The program's phase (`syncProgramPhase`'s answer). */
  view: ProgramPhaseView
  tz: string
  now: Date
  /** The program's session types (`program_sessions.id`): each is planned once a training week. */
  sessionTypeIds: readonly string[]
  lifts: readonly PlanProgressLift[]
  /** The program's logs, oldest or newest first (`getSessionReadLogs`); the reader keeps this phase's. */
  logs: readonly SessionReadLog[]
  /** Include accessories (D3: primary and secondary by default). */
  includeAccessories?: boolean
  /** #5136: what was trained before a break. Reps hit and effort answers leave it out. Only the prompt's
   *  tracking block passes it. */
  beforeBreak?: BeforeBreak | null
  /** The bar the NEXT prescription gives each lift, by exercise name, for "what changes next time". */
  nextBars?: ReadonlyMap<string, number>
  /** Sets and reps of the same stored prescription, by lift name. */
  nextSets?: ReadonlyMap<string, { sets: number; reps: number }>
}

// ── Output ───────────────────────────────────────────────────────────────────────────────────

export interface PlanTimelinePhase {
  phase: CyclePhase
  windowWeeks: number
  state: 'past' | 'current' | 'upcoming'
}

export interface PlanTimeline {
  phases: PlanTimelinePhase[]
  currentPhase: CyclePhase
  phaseStartedAt: Date
  /** The program's training week in the phase (`ProgramPhaseView.weekNumber`) and the weeks it has done. */
  weekNumber: number
  trainingWeeksDone: number
  windowWeeks: number
  /** Weeks past the window: `weekNumber - windowWeeks`, 0 when not past. */
  overrunWeeks: number
  nextPhase: CyclePhase
  /** The local day the next phase is due ("YYYY-MM-DD"): the Monday after the window's last training
   *  week, or today when the window is already used up. Assumes each remaining week is trained. */
  nextPhaseDue: string
}

export interface PlanWeek {
  /** The local Monday of the week. */
  weekStart: string
  done: number
  planned: number
  /** Session types with no completed session that week. */
  missedTypeIds: string[]
}

export interface EffortWeek {
  weekStart: string
  easier: number
  asExpected: number
  harder: number
}

export interface PlanAdherence {
  /** Over the phase's finished local weeks: session types trained against planned (each type counts once a week, however many times it was trained). */
  sessions: { done: number; planned: number }
  /** The current local week, still running. */
  thisWeek: { done: number; planned: number }
  weeks: PlanWeek[]
  /** Reps done ÷ reps the plan asked, over every planned set; null when no set carries a planned figure. */
  repsHitShare: number | null
  /** #5136: true when the phase has logs of the program and `beforeBreak` left all of them out. */
  nothingLoggedSinceBreak?: boolean
  /** Sets whose rest before them was a full rest (`REST_FULL_RATIO`) ÷ sets with a measured rest; null when none. */
  restKeptShare: number | null
  /** The tapped effort answers per week (#3745), oldest first. */
  effortByWeek: EffortWeek[]
}

export type LiftStatus = 'on-plan' | 'holding' | 'behind'

export interface LiftSessionRow {
  workoutSessionId: string
  /** The local day of the workout. */
  day: string
  /** The heaviest planned set, and the heaviest set done, as load × reps. Null when the log carries no planned figure. */
  planned: { kg: number; reps: number } | null
  done: { kg: number; reps: number } | null
  /** Reps done ÷ reps planned over the planned sets; null when none was planned. */
  repShare: number | null
  against: LastSessionAgainstPlan | 'not_compared'
  notComparedWhy: NotComparedWhy | null
}

export interface PlanLiftProgress {
  exerciseName: string
  role: string
  /** The last `PLAN_PROGRESS_LAST_SESSIONS` sessions of the lift in this phase, oldest first. */
  sessions: LiftSessionRow[]
  /** From the session read of the lift's newest comparable session; null when it cannot judge. */
  status: LiftStatus | null
  verdict: SessionVerdict | null
  e1rm: {
    /** The estimates through the phase, oldest first. */
    points: Array<{ day: string; kg: number }>
    /** The latest estimate in the phase against the one before it (`computeRm1Trend`). Null, with a null
     *  `changeKg`, when the phase has fewer than two estimates: there is nothing to compare, and "flat"
     *  would be a claim. */
    trend: 'up' | 'flat' | 'down' | null
    changeKg: number | null
  }
}

export interface NextTimeChange {
  exerciseName: string
  direction: 'up' | 'hold' | 'down'
  fromKg: number
  toKg: number
  /** The stored prescription's sets and reps for the lift's next session; null when it has none. */
  sets: number | null
  reps: number | null
  /** The session read's reason, in machine words and in one short line. */
  why: LiftWhy
  reason: string
}

export interface PlanProgress {
  timeline: PlanTimeline | null
  adherence: PlanAdherence
  lifts: PlanLiftProgress[]
  nextTime: NextTimeChange[]
}

// ── Words ────────────────────────────────────────────────────────────────────────────────────

/** One line for each reason the session read can give. Code-built; never a model's. */
export const REASON_TEXT: Record<Exclude<LiftWhy, null>, string> = {
  more_load: 'You beat the plan, so the bar goes up',
  more_reps: 'Every rep was easy, so the reps go up',
  short_rest: 'Reps were lost to short rests, so the weight holds and the rest goes back up',
  heart_rate: 'Your heart rate had not settled between sets, so the weight holds',
  felt_hard: 'It felt hard, so the weight holds',
  missed_reps: 'Reps were missed, so the weight does not go up',
  logging_slip: 'You rated it easy but missed reps, which looks like a logging slip, so the weight holds',
}

/**
 * The bar movements each reason can sit under (#4258). A reason is a claim about what the bar does, so it
 * prints only beside a bar that does it: "the weight does not go up" never under a bar that went up, and
 * "so the bar goes up" never under one that held. `weekly-checkin/summary.ts` follows the same rule.
 */
const REASON_DIRECTIONS: Record<Exclude<LiftWhy, null>, readonly NextTimeChange['direction'][]> = {
  more_load: ['up'],
  more_reps: ['hold'],
  short_rest: ['hold'],
  heart_rate: ['hold'],
  felt_hard: ['hold'],
  missed_reps: ['hold', 'down'],
  logging_slip: ['hold'],
}

/** The reason when it agrees with where the bar goes; null when it would contradict the bar. */
export function agreeingWhy(why: LiftWhy, direction: NextTimeChange['direction']): LiftWhy {
  return why != null && REASON_DIRECTIONS[why].includes(direction) ? why : null
}

export function reasonLine(why: LiftWhy, direction: NextTimeChange['direction']): string {
  const agreed = agreeingWhy(why, direction)
  if (agreed != null) return REASON_TEXT[agreed]
  return direction === 'up' ? 'The plan moves the bar up' : direction === 'down' ? 'The plan brings the bar down' : 'The plan holds the bar'
}

// ── Pieces ───────────────────────────────────────────────────────────────────────────────────

export function planTimeline(view: ProgramPhaseView, now: Date, tz: string): PlanTimeline | null {
  if (!view.aligned || view.phase == null || view.phase === 'baseline' || view.phaseStartedAt == null) return null
  const phase = view.phase
  const windows = effectivePhaseWindows(view)
  const windowWeeks = view.capWeeks ?? windows[phase]
  const at = PLAN_CYCLE.indexOf(phase)
  const phases = PLAN_CYCLE.map((p, i): PlanTimelinePhase => ({
    phase: p,
    windowWeeks: p === phase ? windowWeeks : windows[p],
    state: i < at ? 'past' : i === at ? 'current' : 'upcoming',
  }))
  const weeksLeft = windowWeeks - view.trainingWeeksDone
  return {
    phases,
    currentPhase: phase,
    phaseStartedAt: view.phaseStartedAt,
    weekNumber: view.weekNumber,
    trainingWeeksDone: view.trainingWeeksDone,
    windowWeeks,
    overrunWeeks: Math.max(0, view.weekNumber - windowWeeks),
    nextPhase: NEXT_PROGRAM_PHASE[phase] as CyclePhase,
    nextPhaseDue: weeksLeft > 0 ? shiftDateStr(view.currentWeek, 7 * weeksLeft) : toAestDay(now, tz),
  }
}

/** The workout's own local week, by when its first exercise was logged. */
function logWeek(log: SessionReadLog, tz: string): string {
  return trainingWeekOf(log.loggedAt, tz)
}

function inPhase(log: SessionReadLog, since: Date): boolean {
  const s = log.session
  // #5186: an automatic program's scheduled deload is left out as an early week is. An AI-planned deload has
  // a `phaseType` and no `phaseId`, and belongs to its own block.
  const scheduledDeload = s.phaseType === 'deload' && s.phaseId != null
  return log.loggedAt.getTime() >= since.getTime() && s.completed && !s.isEarlyDeload && !scheduledDeload
}

interface SessionKey { id: string; programSessionId: string | null; week: string }

function sessionsOf(logs: readonly SessionReadLog[], tz: string): SessionKey[] {
  const seen = new Map<string, SessionKey>()
  for (const l of logs) {
    const prev = seen.get(l.workoutSessionId)
    const week = logWeek(l, tz)
    // #4258: a session belongs to the week it was completed in, as `programPhaseView` buckets it (by
    // `completedAt`), not the week its first lift was logged in: the last log is the nearest read of it.
    if (!prev || week > prev.week) seen.set(l.workoutSessionId, { id: l.workoutSessionId, programSessionId: l.programSessionId, week })
  }
  return [...seen.values()]
}

/** The distinct program session types trained in a local week. A session with no type (`programSessionId`
 *  null) or one the program no longer has counts for none, so `done + missed === planned`. */
function typesTrainedIn(sessions: readonly SessionKey[], week: string, types: ReadonlySet<string>): Set<string> {
  const out = new Set<string>()
  for (const s of sessions) if (s.week === week && s.programSessionId != null && types.has(s.programSessionId)) out.add(s.programSessionId)
  return out
}

export function planAdherence(
  view: ProgramPhaseView, logs: readonly SessionReadLog[], sessionTypeIds: readonly string[],
  tz: string, stepFor: (name: string) => number, beforeBreak?: BeforeBreak | null,
): PlanAdherence {
  const since = view.phaseStartedAt
  const blockLogs = since ? logs.filter(l => inPhase(l, since)) : []
  const sessions = sessionsOf(blockLogs, tz)
  const typeSet = new Set(sessionTypeIds)
  const planned = typeSet.size
  // Reps, rest and effort read the same sessions the counts do: the program's own types. A freestyle
  // workout, or one of a type the program no longer has, is in none of them.
  const programLogs = blockLogs.filter(l => l.programSessionId != null && typeSet.has(l.programSessionId))

  // Finished weeks: from the phase's first local week up to the one before the current week.
  const weeks: PlanWeek[] = []
  if (since && planned > 0 && view.firstCountedWeek) {
    // The view's own decision on the phase's first week: it counts unless an earlier session of the
    // week came before the move, so the timeline and these rows agree (#4249).
    const phaseWeek = view.firstCountedWeek
    const oldest = shiftDateStr(view.currentWeek, -7 * PLAN_PROGRESS_MAX_WEEKS)
    const startWeek = phaseWeek < oldest ? oldest : phaseWeek
    const span = Math.round(daysBetweenDateStrs(startWeek, view.currentWeek) / 7)
    for (let i = 0; i < span; i++) {
      const weekStart = shiftDateStr(startWeek, 7 * i)
      const trained = typesTrainedIn(sessions, weekStart, typeSet)
      weeks.push({
        weekStart,
        done: trained.size,
        planned,
        missedTypeIds: sessionTypeIds.filter(id => !trained.has(id)),
      })
    }
  }
  const thisWeekDone = typesTrainedIn(sessions, view.currentWeek, typeSet).size

  // #5136: after a break, old missed reps and effort answers are no evidence; every other figure keeps them.
  const evidenceLogs = beforeBreak
    ? programLogs.filter(l => toAestDay(l.loggedAt, tz) > beforeBreak.lastDay && !beforeBreak.workoutIds.has(l.workoutSessionId))
    : programLogs

  // Reps and rest, from the planned sets and the set-by-set classes the session read already makes.
  const allSets: Array<{ exerciseName: string; reps: number; plannedReps: number | null }> = []
  let restMeasured = 0
  let restKept = 0
  for (const l of evidenceLogs) {
    for (const s of l.sets) allSets.push({ exerciseName: l.exerciseName, reps: s.reps, plannedReps: s.plannedReps })
  }
  for (const l of programLogs) {
    if (l.session.wasOverride) continue
    for (const { result } of classifySets(l.sets, stepFor(l.exerciseName))) {
      if (result.restBeforeRatio == null) continue
      restMeasured++
      if (result.restBeforeRatio >= REST_FULL_RATIO) restKept++
    }
  }

  const weekOfSession = new Map(sessions.map(x => [x.id, x.week]))
  const byWeek = new Map<string, EffortWeek>()
  for (const l of evidenceLogs) {
    const effort = countedEffort({ vsPlan: l.effortVsPlan, source: l.effortSource })
    if (effort == null) continue
    const w = weekOfSession.get(l.workoutSessionId) ?? logWeek(l, tz)
    const row = byWeek.get(w) ?? { weekStart: w, easier: 0, asExpected: 0, harder: 0 }
    if (effort === -1) row.easier++
    else if (effort === 0) row.asExpected++
    else row.harder++
    byWeek.set(w, row)
  }

  return {
    sessions: { done: weeks.reduce((n, w) => n + w.done, 0), planned: weeks.reduce((n, w) => n + w.planned, 0) },
    thisWeek: { done: thisWeekDone, planned },
    weeks,
    repsHitShare: repCompletionFromSetLogs(allSets).rate,
    ...(programLogs.length > 0 && evidenceLogs.length === 0 && { nothingLoggedSinceBreak: true }),
    restKeptShare: restMeasured > 0 ? restKept / restMeasured : null,
    effortByWeek: [...byWeek.values()].sort((a, b) => a.weekStart.localeCompare(b.weekStart)),
  }
}

const topSet = <T extends { weightKg: number }>(sets: readonly T[]): T | null =>
  sets.reduce<T | null>((best, s) => (best == null || s.weightKg > best.weightKg ? s : best), null)

function sessionRow(log: SessionReadLog, lift: PlanProgressLift, tz: string): LiftSessionRow {
  const plannedSets = log.sets.filter(s => s.plannedReps != null && s.plannedReps > 0 && s.plannedWeightKg != null && s.plannedWeightKg > 0)
  const plannedTop = topSet(plannedSets.map(s => ({ weightKg: s.plannedWeightKg!, reps: s.plannedReps! })))
  const doneTop = topSet(log.sets)
  const why = notComparedWhy(log, lift.weightStepKg)
  return {
    workoutSessionId: log.workoutSessionId,
    day: toAestDay(log.loggedAt, tz),
    planned: plannedTop ? { kg: plannedTop.weightKg, reps: plannedTop.reps } : null,
    done: doneTop ? { kg: doneTop.weightKg, reps: doneTop.reps } : null,
    repShare: repCompletionFromSetLogs(log.sets.map(s => ({ exerciseName: log.exerciseName, reps: s.reps, plannedReps: s.plannedReps }))).rate,
    against: why ? 'not_compared' : againstPlan(log, lift.weightStepKg),
    notComparedWhy: why,
  }
}

function statusOf(direction: LiftDirection): LiftStatus | null {
  if (direction === 'up' || direction === 'steady') return 'on-plan'
  if (direction === 'held') return 'holding'
  if (direction === 'down') return 'behind'
  return null
}

/** One lift: its last sessions, planned against done, its status, and its estimate through the phase. */
export function liftProgress(lift: PlanProgressLift, logs: readonly SessionReadLog[], since: Date | null, tz: string): PlanLiftProgress {
  const mine = logs
    .filter(l => l.exerciseName === lift.exerciseName && l.session.completed)
    .sort((a, b) => a.loggedAt.getTime() - b.loggedAt.getTime())
  const inBlock = since ? mine.filter(l => inPhase(l, since)) : []
  const newest = [...inBlock].reverse().find(l => notComparedWhy(l, lift.weightStepKg) == null) ?? null
  const read = newest ? readLog(newest, lift.weightStepKg, lift.repCeiling) : null
  const { direction } = directionOf(read)

  // The trend is the card's one comparison, read over the phase's own estimates (the same ones as
  // `points`): the latest against the one before it. Fewer than two in the phase: no trend, not "flat".
  const points = inBlock.filter(isReadableLog)
  const [latest, previous] = [...points].reverse()
  const { trend, changeKg } = previous
    ? computeRm1Trend({ latest: latest.estimated1rm!, previous: previous.estimated1rm! })
    : { trend: null, changeKg: null }
  return {
    exerciseName: lift.exerciseName,
    role: lift.role,
    sessions: inBlock.slice(-PLAN_PROGRESS_LAST_SESSIONS).map(l => sessionRow(l, lift, tz)),
    status: statusOf(direction),
    verdict: read?.verdict ?? null,
    e1rm: {
      points: points.map(l => ({ day: toAestDay(l.loggedAt, tz), kg: l.estimated1rm! })),
      trend,
      changeKg,
    },
  }
}

/** Lifts whose next bar is known: where it moves, with the session read's reason. */
export function nextTimeChanges(
  lifts: readonly PlanProgressLift[], logs: readonly SessionReadLog[], since: Date | null,
  nextBars: ReadonlyMap<string, number> | undefined,
  nextSets?: ReadonlyMap<string, { sets: number; reps: number }>,
): NextTimeChange[] {
  if (!nextBars || !since) return []
  const out: NextTimeChange[] = []
  for (const lift of lifts) {
    const toKg = nextBars.get(lift.exerciseName)
    if (toKg == null) continue
    const newest = logs
      .filter(l => l.exerciseName === lift.exerciseName && inPhase(l, since) && notComparedWhy(l, lift.weightStepKg) == null)
      .sort((a, b) => b.loggedAt.getTime() - a.loggedAt.getTime())[0]
    if (!newest) continue
    const plannedKg = topSet(newest.sets.filter(s => s.plannedWeightKg != null && s.plannedWeightKg > 0).map(s => ({ weightKg: s.plannedWeightKg! })))?.weightKg
    const fromKg = plannedKg ?? topSet(newest.sets)?.weightKg
    if (fromKg == null) continue
    // #4231: a pounds lift stores its plan as a 2.5 lb step while the next bar is a kg plate step, so the
    // next bar is compared as that lift would show it. No kg plate step is a whole number of 2.5 lb (#5023).
    const inPounds = plannedKg != null && Math.abs(plannedLoad(plannedKg, 'lb').kg - plannedKg) < 1e-6
    const nextKg = inPounds ? plannedLoad(toKg, 'lb').kg : toKg
    const direction = Math.abs(nextKg - fromKg) < 1e-6 ? 'hold' : nextKg > fromKg ? 'up' : 'down'
    // A reason that disagrees with the bar is dropped, not shown (#4258): the line then falls back to the
    // plan's own direction, and a hold left with no reason is the plan's own bar and is not listed.
    const why = agreeingWhy(directionOf(readLog(newest, lift.weightStepKg, lift.repCeiling)).why, direction)
    out.push({ exerciseName: lift.exerciseName, direction, fromKg, toKg,
      sets: nextSets?.get(lift.exerciseName)?.sets ?? null, reps: nextSets?.get(lift.exerciseName)?.reps ?? null, why, reason: reasonLine(why, direction) })
  }
  return out
}

// ── The reader ───────────────────────────────────────────────────────────────────────────────

export function readPlanProgress(input: PlanProgressInput): PlanProgress {
  const { view, tz, now, logs } = input
  const shown = input.lifts.filter(l => input.includeAccessories || l.role === 'primary' || l.role === 'secondary')
  const stepOf = new Map(input.lifts.map(l => [l.exerciseName, l.weightStepKg]))
  const stepFor = (name: string) => stepOf.get(name) ?? 0
  return {
    timeline: planTimeline(view, now, tz),
    adherence: planAdherence(view, logs, input.sessionTypeIds, tz, stepFor, input.beforeBreak),
    lifts: shown.map(l => liftProgress(l, logs, view.phaseStartedAt, tz)),
    nextTime: nextTimeChanges(shown, logs, view.phaseStartedAt, input.nextBars, input.nextSets),
  }
}
