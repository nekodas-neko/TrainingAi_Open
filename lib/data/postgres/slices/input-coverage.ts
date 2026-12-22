import { and, eq, gte, isNull, lt, sql } from 'drizzle-orm'
import { dateStrMidnightInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import type { getDb } from '../client'
import * as s from '../schema'

type Db = ReturnType<typeof getDb>

/**
 * #4766: how many local days in [from, to] carry a rated set, and how many carry a tapped "how it felt"
 * answer. Counts only, so no rating and no answer leaves the database. Owner-scoped through the workout; a
 * deleted workout, exercise or set is not counted; a day is the workout's start in the user's own zone.
 * An untouched pre-filled RPE (`expected`) and an answer left on its starting value (`default`) are not the
 * person's own and are not counted.
 */
export async function countRatedSetAndFeltDays(
  db: Db, userId: string, from: string, to: string, tz: string,
): Promise<{ ratedSetDays: number; feltDays: number }> {
  const day = sql`to_char(${s.workoutSessions.startedAt} AT TIME ZONE ${tz}, 'YYYY-MM-DD')`
  const inRange = and(
    eq(s.workoutSessions.userId, userId),
    isNull(s.workoutSessions.deletedAt),
    isNull(s.exerciseLogs.deletedAt),
    gte(s.workoutSessions.startedAt, dateStrMidnightInTz(from, tz)),
    lt(s.workoutSessions.startedAt, dateStrMidnightInTz(shiftDateStr(to, 1), tz)),
  )
  const [rated] = await db.select({ n: sql<number>`count(distinct ${day})::int` })
    .from(s.setLogs)
    .innerJoin(s.exerciseLogs, eq(s.setLogs.exerciseLogId, s.exerciseLogs.id))
    .innerJoin(s.workoutSessions, eq(s.exerciseLogs.workoutSessionId, s.workoutSessions.id))
    .where(and(inRange, isNull(s.setLogs.deletedAt), eq(s.setLogs.rpeSource, 'rated')))
  const [felt] = await db.select({ n: sql<number>`count(distinct ${day})::int` })
    .from(s.exerciseLogs)
    .innerJoin(s.workoutSessions, eq(s.exerciseLogs.workoutSessionId, s.workoutSessions.id))
    .where(and(inRange, eq(s.exerciseLogs.effortSource, 'tapped'), sql`${s.exerciseLogs.effortVsPlan} IS NOT NULL`))
  return { ratedSetDays: rated?.n ?? 0, feltDays: felt?.n ?? 0 }
}
