/**
 * #3901: the stored rows `readPlanProgress` takes, read from the repository. A read: nothing here
 * writes. Shared by the plan-progress route (the screen and the recap card) and by generation (the
 * prompt's tracking block), so both see the same inputs.
 */
import { dateStrMidnightInTz, shiftDateStr, toAestDay } from '../date-utils'
import { prescribedBar, weightStepFor } from '../workout/load-rounding'
import { isReadableLog } from './session-read'
import { SESSION_READ_LOOKBACK_DAYS } from './session-read-plan'
import { goalRange } from './goal-ranges'
import { PLAN_PROGRESS_MAX_WEEKS, readPlanProgress, type PlanProgress, type PlanProgressLift } from './plan-progress'
import { servePrescriptionState } from './prescription-expiry'
import { lastDayBeforeTrainingBreak } from './training-break'
import type { ProgramPhaseView } from './program-phase'
import type { Program } from '../types/program'
import type { WorkoutRepository } from '@/lib/data/repository'

type Repo = Pick<WorkoutRepository, 'getSessionReadLogs' | 'getExerciseEquipment' | 'listSessionPeriodizationForProgram'>
  // Read only with `sinceBreak`, so a caller without it need not have it.
  & Partial<Pick<WorkoutRepository, 'getBudgetWorkoutsFrom'>>

/** The program's lifts, once each by name (a lift in two session types is one lift): the role it is
 *  first listed with, its plate step and the top rep of its role's band. */
export function planProgressLifts(
  program: Pick<Program, 'sessions' | 'trainingGoal'>, equipment: Record<string, string[]>,
): PlanProgressLift[] {
  const seen = new Map<string, PlanProgressLift>()
  for (const s of program.sessions) {
    for (const ex of s.exercises) {
      if (seen.has(ex.exerciseName)) continue
      seen.set(ex.exerciseName, {
        exerciseName: ex.exerciseName,
        role: ex.exerciseRole,
        weightStepKg: weightStepFor(equipment[ex.exerciseName]),
        repCeiling: goalRange(program.trainingGoal, ex.exerciseRole).repMax,
      })
    }
  }
  return [...seen.values()]
}

/**
 * The session type whose stored plan "next time" reads for a lift that sits in more than one: the
 * type trained next (the first, in program order, not yet trained this week), else the one trained
 * most recently this week. A type with no plan for the lift is not a candidate.
 */
function typeForLift(
  sessions: ReadonlyArray<{ id: string; exercises: ReadonlyArray<{ exerciseName: string }> }>,
  name: string,
  planned: ReadonlyMap<string, ReadonlyMap<string, unknown>>,
  view: ProgramPhaseView,
): string | null {
  const candidates = sessions.filter(s => s.exercises.some(e => e.exerciseName === name) && planned.get(s.id)?.has(name))
  const next = candidates.find(s => !view.trainedThisWeek.has(s.id))
  if (next) return next.id
  let latest: { id: string; at: number } | null = null
  for (const s of candidates) {
    const at = view.lastTrainedThisWeek.get(s.id)?.getTime() ?? 0
    if (!latest || at > latest.at) latest = { id: s.id, at }
  }
  return latest?.id ?? null
}

export async function loadPlanProgress(
  repo: Repo,
  userId: string,
  program: Pick<Program, 'id' | 'sessions' | 'trainingGoal'>,
  view: ProgramPhaseView,
  tz: string,
  now: Date,
  /** `sinceBreak` (#5136, the prompt's block): reps hit and effort answers leave out what was logged
   *  before a break. A workout list that cannot be read leaves them counting, as `aggregateSignals` does. */
  opts: { includeAccessories?: boolean; withNextBars?: boolean; sinceBreak?: boolean } = {},
): Promise<PlanProgress> {
  const names = [...new Set(program.sessions.flatMap(s => s.exercises.map(e => e.exerciseName)))]
  // The read starts at the earlier of two days: 90 days back (the session read's lookback) and a week
  // before the phase began (so its first week is whole). A phase that has run on for years is bounded
  // to the weeks the reader lists.
  const today = toAestDay(now, tz)
  const lookback = shiftDateStr(today, -SESSION_READ_LOOKBACK_DAYS)
  const longest = shiftDateStr(today, -(7 * PLAN_PROGRESS_MAX_WEEKS + 14))
  const phaseBegan = view.phaseStartedAt ? shiftDateStr(toAestDay(view.phaseStartedAt, tz), -7) : lookback
  const day = [lookback, phaseBegan < longest ? longest : phaseBegan].sort()[0]
  const from = dateStrMidnightInTz(day, tz)
  const [logs, equipment, states, workouts] = await Promise.all([
    repo.getSessionReadLogs(userId, from, now),
    repo.getExerciseEquipment(names),
    opts.withNextBars ? repo.listSessionPeriodizationForProgram(userId, program.id) : Promise.resolve([]),
    opts.sinceBreak
      ? (async () => repo.getBudgetWorkoutsFrom!(userId, from))()
        .catch(err => { console.error('[plan-progress] workout days read failed, no break applied:', err); return null })
      : Promise.resolve(null),
  ])
  const lifts = planProgressLifts(program, equipment ?? {})

  let nextBars: Map<string, number> | undefined
  let nextSets: Map<string, { sets: number; reps: number }> | undefined
  if (opts.withNextBars) {
    // The bar each lift's stored plan gives, from its latest real estimate (what `prescribedBar` makes of the card).
    const latest = new Map<string, number>()
    for (const l of [...(logs ?? [])].sort((a, b) => a.loggedAt.getTime() - b.loggedAt.getTime())) {
      if (isReadableLog(l)) latest.set(l.exerciseName, l.estimated1rm!)
    }
    // A lift can sit in two session types, each with its own stored plan, so a plan is held per type
    // and name, then one is chosen per lift (#4249).
    const planned = new Map<string, Map<string, { bar: number; sets: { sets: number; reps: number } | null }>>()
    for (const st of states) {
      const served = servePrescriptionState(st, now, null)
      const plan = served.prescription
      if (!plan || served.prescriptionAgedOut === true) continue
      const byName = planned.get(st.programSessionId) ?? new Map()
      for (const ex of plan.exercises) {
        const bar = prescribedBar(latest.get(ex.name), ex.pct, equipment?.[ex.name])
        if (bar == null) continue
        const hasSets = Number.isFinite(ex.sets) && Number.isFinite(ex.reps) && ex.sets > 0 && ex.reps > 0
        byName.set(ex.name, { bar, sets: hasSets ? { sets: ex.sets, reps: ex.reps } : null })
      }
      planned.set(st.programSessionId, byName)
    }
    nextBars = new Map()
    nextSets = new Map()
    for (const name of names) {
      const typeId = typeForLift(program.sessions, name, planned, view)
      const chosen = typeId == null ? undefined : planned.get(typeId)?.get(name)
      if (!chosen) continue
      nextBars.set(name, chosen.bar)
      if (chosen.sets) nextSets.set(name, chosen.sets)
    }
  }

  const lastDay = workouts && lastDayBeforeTrainingBreak(
    workouts, new Set((logs ?? []).filter(l => l.sets.length > 0).map(l => l.workoutSessionId)), today, tz)

  return readPlanProgress({
    view, tz, now,
    // A workout belongs to the day it ended, or started when it never did, as in `signals.ts` (#5327).
    beforeBreak: lastDay ? {
      lastDay,
      workoutIds: new Set(workouts.filter(w => toAestDay(w.completedAt ?? w.startedAt, tz) <= lastDay).map(w => w.id)),
    } : null,
    sessionTypeIds: program.sessions.map(s => s.id),
    lifts,
    logs: logs ?? [],
    includeAccessories: opts.includeAccessories,
    nextBars,
    nextSets,
  })
}
