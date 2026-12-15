// Where each completed lifting session's time went, rolled up for the "Where the session time goes" Trial (#4767).
// It adds no timing rule of its own: the split of a session is `decomposeSessions` (pauses honoured through
// `sessionActiveMin`, a session under two minutes dropped), the sanity limits that spot a runaway timer are
// `detectSessionAnomalies`' (a session with a runaway set or rest is left out and counted, as the planner's margin
// does), the per-lift rest is `robustStats` over the logged rests, and the planned rest is the one
// `restAdherenceSets` chooses (the logged snapshot first, the live style only where a set has none). Pure: the
// route reads the rows, this turns them into figures. Nothing is stored.

import type { WorkoutSession } from '@trainingai/shared/types/log'
import { toAestDay } from '@trainingai/shared/date-utils'
import { median } from '@trainingai/shared/stats'
import {
  decomposeSessions, robustStats,
  type TimingExerciseRow, type TimingSessionRow, type TimingSetRow,
} from './time-audit'
import { restAdherenceSets } from './rest-adherence'

export interface SessionTimeRow {
  /** The local day the session started on, `YYYY-MM-DD`. */
  date: string
  startedAt: string
  /** Whole minutes: the session's time under way (pauses taken off), under load, resting between sets, between exercises, the rest. */
  totalMin: number
  loadMin: number
  restMin: number
  betweenMin: number
  otherMin: number
}

export interface LiftRestRow {
  exerciseName: string
  /** Rests the median is taken from (runaway timers dropped). */
  restSets: number
  medianRestSec: number | null
  /** Sets that carried a planned rest, and its median. */
  plannedSets: number
  medianPlannedSec: number | null
}

export interface SessionTimeRollup {
  sessions: SessionTimeRow[]
  lifts: LiftRestRow[]
  /** The latest sessions looked at, before any were left out. */
  considered: number
  /** Of those, sessions left out because a set or a rest ran past the sanity limit (a timer left running). */
  runaway: number
}

export const MAX_LIFTS = 12
const toMin = (sec: number) => Math.round((sec / 60) * 10) / 10

export function sessionTimeRollup(
  workouts: readonly WorkoutSession[],
  restSecByStyleSet: Map<string, number>,
  tz: string,
  limit: number,
): SessionTimeRollup {
  const done = workouts.filter(w => w.completedAt && w.exercises.length > 0)
  const byId = new Map(done.map(w => [w.id, w]))
  const sessions: TimingSessionRow[] = done.map(w => ({
    workoutSessionId: w.id, startedAt: w.startedAt.getTime(), completedAt: w.completedAt!.getTime(),
    warmupEndedAt: null, pausedSec: w.pausedSec ?? null,
  }))
  const sets: TimingSetRow[] = done.flatMap(w => w.exercises.flatMap(ex => ex.sets.map(s => ({
    workoutSessionId: w.id, exerciseName: ex.exerciseName, equipment: [], setNumber: s.setNumber, reps: s.reps,
    setTimeSec: s.setTimeSec ?? null, restTimeSec: s.restTimeSec ?? null, setStartMs: s.setStartMs ?? null,
  }))))
  const exercises: TimingExerciseRow[] = done.flatMap(w => w.exercises.map(ex => ({
    workoutSessionId: w.id, exerciseName: ex.exerciseName, equipment: [], interExerciseRestSec: ex.interExerciseRestSec ?? null,
  })))
  // Newest first; the latest `limit` that were long enough to be a real session.
  const latest = decomposeSessions(sessions, sets, exercises).slice(0, limit)
  const kept = latest.filter(d => !d.anomalies.some(a => a.type === 'runaway_set' || a.type === 'runaway_rest'))
  const rows: SessionTimeRow[] = kept.map(d => ({
    date: toAestDay(new Date(d.startedAt), tz),
    startedAt: new Date(d.startedAt).toISOString(),
    totalMin: toMin(d.totalSec),
    loadMin: toMin(d.workSec),
    restMin: toMin(d.restSec),
    betweenMin: toMin(d.transitionSec),
    otherMin: toMin(Math.max(0, d.unaccountedSec + (d.warmupSec ?? 0))),
  }))

  const keptIds = new Set(kept.map(d => d.workoutSessionId))
  const restBy = new Map<string, number[]>()
  const plannedBy = new Map<string, number[]>()
  for (const id of keptIds) {
    for (const ex of byId.get(id)!.exercises) {
      const rests = restBy.get(ex.exerciseName) ?? []
      for (const s of ex.sets) if (s.restTimeSec != null && s.restTimeSec > 0) rests.push(s.restTimeSec)
      restBy.set(ex.exerciseName, rests)
      const planned = plannedBy.get(ex.exerciseName) ?? []
      for (const p of restAdherenceSets([ex], restSecByStyleSet)) {
        if (p.prescribedRestSec != null && p.prescribedRestSec > 0) planned.push(p.prescribedRestSec)
      }
      plannedBy.set(ex.exerciseName, planned)
    }
  }
  const lifts: LiftRestRow[] = [...restBy.entries()]
    .map(([exerciseName, rests]) => {
      const stats = robustStats(rests)
      const planned = plannedBy.get(exerciseName) ?? []
      return {
        exerciseName,
        restSets: stats.count,
        medianRestSec: stats.median,
        plannedSets: planned.length,
        medianPlannedSec: median(planned),
      }
    })
    .filter(l => l.restSets > 0)
    .sort((a, b) => b.restSets - a.restSets || a.exerciseName.localeCompare(b.exerciseName))
    .slice(0, MAX_LIFTS)

  return { sessions: rows, lifts, considered: latest.length, runaway: latest.length - kept.length }
}
