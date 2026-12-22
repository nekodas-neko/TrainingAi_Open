import type { WorkoutSession } from '@trainingai/shared/types'
import type { SessionVolume } from '@/lib/data/repository'

export interface PeriodSummary {
  sessionCount: number
  totalVolumeKg: number
}

// Reusable "sessions within [from, to)" summary — used by getProgressVsPast today;
// /api/weekly-digest computes its own equivalent inline (see that route's history)
// and is a candidate to migrate onto this helper in a future pass, not forced here.
export function summarizePeriod(sessions: WorkoutSession[], from: Date, to: Date): PeriodSummary {
  const inWindow = sessions.filter(ws => ws.startedAt >= from && ws.startedAt < to && ws.exercises.length > 0)
  const totalVolumeKg = Math.round(
    inWindow.reduce((s, ws) => s + ws.exercises.reduce((e, ex) => e + (ex.volume ?? 0), 0), 0),
  )
  return { sessionCount: inWindow.length, totalVolumeKg }
}

/**
 * `summarizePeriod`'s answer from each workout's SQL total (`getSessionVolumesFrom`), so a Coach tool
 * need not load every exercise and set row to add up a few numbers. Same filter (the window, and at
 * least one exercise logged) and the same sum, in the same order.
 */
export function summarizeVolumes(sessions: SessionVolume[], from: Date, to: Date): PeriodSummary {
  const inWindow = sessions.filter(ws => ws.startedAt >= from && ws.startedAt < to && ws.exerciseCount > 0)
  return { sessionCount: inWindow.length, totalVolumeKg: Math.round(inWindow.reduce((s, ws) => s + ws.volume, 0)) }
}
