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
import type { ProgramPhaseView } from './program-phase'
import type { Program } from '../types/program'
import type { WorkoutRepository } from '@/lib/data/repository'

type Repo = Pick<WorkoutRepository, 'getSessionReadLogs' | 'getExerciseEquipment' | 'listSessionPeriodizationForProgram'>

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

export async function loadPlanProgress(
  repo: Repo,
  userId: string,
  program: Pick<Program, 'id' | 'sessions' | 'trainingGoal'>,
  view: ProgramPhaseView,
  tz: string,
  now: Date,
  opts: { includeAccessories?: boolean; withNextBars?: boolean } = {},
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
  const [logs, equipment, states] = await Promise.all([
    repo.getSessionReadLogs(userId, from, now),
    repo.getExerciseEquipment(names),
    opts.withNextBars ? repo.listSessionPeriodizationForProgram(userId, program.id) : Promise.resolve([]),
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
    nextBars = new Map()
    nextSets = new Map()
    for (const st of states) {
      const served = servePrescriptionState(st, now, null)
      const plan = served.prescription
      if (!plan || served.prescriptionAgedOut === true) continue
      for (const ex of plan.exercises) {
        const bar = prescribedBar(latest.get(ex.name), ex.pct, equipment?.[ex.name])
        if (bar != null) {
          nextBars.set(ex.name, bar)
          if (Number.isFinite(ex.sets) && Number.isFinite(ex.reps) && ex.sets > 0 && ex.reps > 0) nextSets!.set(ex.name, { sets: ex.sets, reps: ex.reps })
        }
      }
    }
  }

  return readPlanProgress({
    view, tz, now,
    sessionTypeIds: program.sessions.map(s => s.id),
    lifts,
    logs: logs ?? [],
    includeAccessories: opts.includeAccessories,
    nextBars,
    nextSets,
  })
}
