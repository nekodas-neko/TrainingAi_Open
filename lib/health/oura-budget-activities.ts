import type { WorkoutRepository } from '@/lib/data/repository'
import { shiftDateStr } from '@trainingai/shared/date-utils'
import { sourceSessionActivities, type CountedMovement, type SourceBudgetActivity } from '@trainingai/shared/health/oura-workout-activities'
import { budgetActivityLogs, HEALTH_CONNECT_SOURCE } from '@trainingai/shared/health/health-connect-workouts'
import type { ActivityLog } from '@trainingai/shared/types/body'

/**
 * The sources' own activity sessions on `[from, to]` as energy-budget activities, minus what the
 * caller already counts (#3087; the rules are `sourceSessionActivities`). Read through the generic
 * shape (#3875), never a source's table. The read is widened a day each side because a source files
 * a session under its own day while the budget keys it by the local day of its start.
 * A failed read costs those sessions, never the budget: it degrades to what was counted before.
 *
 * The logs of the evening before `from` join the overlap check: a 23:30-00:30 log is dated the day
 * it started, outside the caller's range, yet its Oura copy starts after midnight and lands inside
 * it. Read only when there are workouts to check, unless the caller already has them
 * (`eveningBefore`); a log in it is never costed here, only matched.
 */
export async function ouraBudgetActivities(
  repo: Pick<WorkoutRepository, 'getSourceActivitySessions' | 'listActivityLogs'>,
  userId: string,
  from: string,
  to: string,
  tz: string,
  counted: CountedMovement,
  eveningBefore?: CountedMovement['activityLogs'],
  onDegraded?: () => void,
): Promise<SourceBudgetActivity[]> {
  let rows: Awaited<ReturnType<WorkoutRepository['getSourceActivitySessions']>>
  try {
    rows = await repo.getSourceActivitySessions(userId, { from: shiftDateStr(from, -1), to: shiftDateStr(to, 1) })
  } catch {
    onDegraded?.()
    return []
  }
  if (rows.length === 0) return []
  const earlier = eveningBefore ?? await readEveningBefore(repo, userId, from, onDegraded)
  const withEveningBefore = { ...counted, activityLogs: [...earlier, ...counted.activityLogs] }
  return sourceSessionActivities(rows, withEveningBefore, tz).filter(a => a.date >= from && a.date <= to)
}

/** The in-app logs of the day before `from`, matched against a range's first day and never counted
 *  (also read by the heart-health activity, #3646). Empty when the read fails. */
export async function readEveningBefore(repo: Pick<WorkoutRepository, 'listActivityLogs'>, userId: string, from: string, onDegraded?: () => void) {
  const dayBefore = shiftDateStr(from, -1)
  try {
    return await repo.listActivityLogs(userId, dayBefore, dayBefore)
  } catch {
    // Without them only a midnight-crossing log on the range's first night goes unmatched.
    onDegraded?.()
    return []
  }
}

/**
 * Everything the energy budget costs on `[from, to]` beside strength sessions: the logged
 * activities less a Health Connect copy of an in-app workout (`budgetActivityLogs`, #3044), and
 * Oura's own workouts that none of those logs already counts. The Oura check runs on the filtered
 * logs, so a dropped copy cannot also keep out an Oura workout.
 * `onDegraded` is called when a read it swallowed failed (#4480: a caller that keeps its result
 * must not keep a lesser answer).
 */
export async function budgetMovement<T extends ActivityLog>(
  repo: Pick<WorkoutRepository, 'getSourceActivitySessions' | 'listActivityLogs'>,
  userId: string,
  from: string,
  to: string,
  tz: string,
  counted: { activityLogs: readonly T[]; sessions: CountedMovement['sessions'] },
  onDegraded?: () => void,
): Promise<{ logs: T[]; oura: SourceBudgetActivity[] }> {
  // The evening before matters to the Health Connect check only when there is a copy to check.
  const eveningBefore = counted.activityLogs.some(l => l.externalSource === HEALTH_CONNECT_SOURCE)
    ? await readEveningBefore(repo, userId, from, onDegraded)
    : undefined
  const logs = budgetActivityLogs(counted.activityLogs, counted.sessions, tz, eveningBefore)
  const oura = await ouraBudgetActivities(repo, userId, from, to, tz, { activityLogs: logs, sessions: counted.sessions }, eveningBefore, onDegraded)
  return { logs, oura }
}
