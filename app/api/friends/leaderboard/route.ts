import { nameFaultPerson, withFaultAnswers } from '@/lib/api/fault-answers'
import { noStore, noStoreJson, withNoStore } from '@/lib/api/no-store'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { getDb } from '@/lib/data/postgres/client'
import * as s from '@/lib/data/postgres/schema'
import { inArray, eq, and, gte, countDistinct, isNull, isNotNull } from 'drizzle-orm'
import { sql } from 'drizzle-orm'
import type { LeaderboardEntry, LeaderboardResponse } from '@trainingai/shared/types/friends'
import { DEFAULT_TZ, todayInTz, dateStrMidnightInTz, weekStartForDay, shiftDateStr } from '@trainingai/shared/date-utils'
import { STREAK_LOOKBACK_DAYS } from '@trainingai/shared/workout/streak-window'
import { computeDayStreak, streakRestGapFor } from '@trainingai/shared/workout/day-streak'
import { longestWeeklyStreak } from '@trainingai/shared/workout/year-review'
import { profileDisplayName } from '@trainingai/shared/greeting'
import { rateLimit } from '@/lib/rate-limit'
import { tooManyRequests } from '@/lib/api/route-errors'
import { activeProgramIdsSql } from '@/lib/data/postgres/slices/active-program'

function getMondayUtc(tz: string): Date {
  return dateStrMidnightInTz(weekStartForDay(todayInTz(tz)), tz)
}

async function handleGet(_req: Request) {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  nameFaultPerson(session.user.id)
  if (!rateLimit(`${session.user.id}:friends-leaderboard`, 30, 60_000)) return noStore(tooManyRequests())

  const tz = session.user.timezone ?? DEFAULT_TZ
  const repo = await getRepositoryAsync()
  const friendIds = await repo.getFriendIds(session.user.id)
  const allIds = [...friendIds, session.user.id]

  const db = getDb()
  const monday = getMondayUtc(tz)

  const [userRows, weeklyRows, allTimeRows, streakRows, scheduleRows, ownDayRows, lastTrainedRows] = await Promise.all([
    db.select({
      id: s.users.id,
      displayName: s.users.displayName,
      name: s.users.name,
      avatar: s.users.avatar,
      equippedTitle: s.users.equippedTitle,
      timezone: s.users.timezone,
    }).from(s.users).where(inArray(s.users.id, allIds)),

    db.select({
      userId: s.workoutSessions.userId,
      sessions: countDistinct(s.workoutSessions.id),
      // #4315: the stored, priced volume (bodyweight sets at body mass), not raw weight x reps.
      volumeKg: sql<number>`coalesce(sum(${s.exerciseLogs.volume}), 0)`.as('volumeKg'),
    }).from(s.workoutSessions)
      .leftJoin(s.exerciseLogs, and(eq(s.exerciseLogs.workoutSessionId, s.workoutSessions.id), isNull(s.exerciseLogs.deletedAt)))
      .where(and(inArray(s.workoutSessions.userId, allIds), gte(s.workoutSessions.startedAt, monday), isNull(s.workoutSessions.deletedAt), isNotNull(s.workoutSessions.completedAt)))
      .groupBy(s.workoutSessions.userId),

    db.select({
      userId: s.workoutSessions.userId,
      sessions: countDistinct(s.workoutSessions.id),
      // #4315: the stored, priced volume (bodyweight sets at body mass), not raw weight x reps.
      volumeKg: sql<number>`coalesce(sum(${s.exerciseLogs.volume}), 0)`.as('volumeKg'),
    }).from(s.workoutSessions)
      .leftJoin(s.exerciseLogs, and(eq(s.exerciseLogs.workoutSessionId, s.workoutSessions.id), isNull(s.exerciseLogs.deletedAt)))
      .where(and(inArray(s.workoutSessions.userId, allIds), isNull(s.workoutSessions.deletedAt), isNotNull(s.workoutSessions.completedAt)))
      .groupBy(s.workoutSessions.userId),

    // Every trained day per user, unbounded (a "trained day" = a session with a non-deleted
    // exercise log, matching getRecentTrainedDays / the user's own streak card), as 'YYYY-MM-DD' in
    // the user's tz. Streaks are computed from these via the canonical helpers.
    //
    // LA-117 — this used to stop at 90 days, which capped BOTH streaks below at a property of the
    // window rather than of the lifter: `allTimeStreak` could not exceed 90 against a real 102, and
    // `weeklyStreak` could not exceed ~12. Dropping the bound is what makes the names true. It was
    // measured before it was chosen, because it turns a bounded read into a scan of every friend's
    // whole history on each load: `workout_sessions` holds 133 rows in 96 kB across the whole
    // database (2026-09-18, `pg_stat_user_tables`), and the table is indexed on
    // (user_id, started_at). If this app ever grows a real user base, bound it again on rows and
    // rename the field — do not quietly reinstate a day window under a name that promises all-time.
    db.selectDistinct({
      userId: s.workoutSessions.userId,
      day: sql<string>`to_char(${s.workoutSessions.startedAt} AT TIME ZONE ${tz}, 'YYYY-MM-DD')`,
    }).from(s.workoutSessions)
      .innerJoin(s.exerciseLogs, and(eq(s.exerciseLogs.workoutSessionId, s.workoutSessions.id), isNull(s.exerciseLogs.deletedAt)))
      .where(and(inArray(s.workoutSessions.userId, allIds), isNull(s.workoutSessions.deletedAt))),

    // BF-122a — every user's active schedule in ONE query, so the streak's rest-day allowance is
    // read off their plan rather than hardcoded. Batched with `inArray` like every other query in
    // this block: a per-user fetch here would be an N+1 over the whole friends list.
    db.select({
      userId: s.programs.userId,
      type: s.schedules.type,
      restAfterN: s.schedules.restAfterN,
      dayOfWeek: s.scheduleDays.dayOfWeek,
      sessionId: s.scheduleDays.sessionId,
    }).from(s.programs)
      .innerJoin(s.schedules, eq(s.schedules.programId, s.programs.id))
      .leftJoin(s.scheduleDays, eq(s.scheduleDays.scheduleId, s.schedules.id))
      .where(sql`${s.programs.id} IN ${activeProgramIdsSql(allIds)}`),

    // #4635 — the same trained days as above, but bucketed in EACH USER'S OWN timezone. The rows
    // above use the caller's, which is right for the ranking the caller compares; a friend's
    // CURRENT streak and "last trained" are facts about the friend's own days, and a friend ahead
    // of the caller would otherwise be read a day behind. Kept apart so `allTimeStreak` and
    // `weeklyStreak` do not move. Bounded like Home's own streak read (`STREAK_LOOKBACK_DAYS`, cut
    // exactly per friend below); the two days' margin covers any timezone's local midnight.
    db.selectDistinct({
      userId: s.workoutSessions.userId,
      day: sql<string>`to_char(${s.workoutSessions.startedAt} AT TIME ZONE ${s.users.timezone}, 'YYYY-MM-DD')`,
    }).from(s.workoutSessions)
      .innerJoin(s.users, eq(s.users.id, s.workoutSessions.userId))
      .innerJoin(s.exerciseLogs, and(eq(s.exerciseLogs.workoutSessionId, s.workoutSessions.id), isNull(s.exerciseLogs.deletedAt)))
      .where(and(
        inArray(s.workoutSessions.userId, allIds),
        isNull(s.workoutSessions.deletedAt),
        gte(s.workoutSessions.startedAt, dateStrMidnightInTz(shiftDateStr(todayInTz(tz), -(STREAK_LOOKBACK_DAYS + 2)), tz)),
      )),

    // #4635 — the local date of each user's latest finished session (what the feed shows).
    db.select({
      userId: s.workoutSessions.userId,
      day: sql<string | null>`to_char(max(${s.workoutSessions.completedAt}) AT TIME ZONE ${s.users.timezone}, 'YYYY-MM-DD')`,
    }).from(s.workoutSessions)
      .innerJoin(s.users, eq(s.users.id, s.workoutSessions.userId))
      .where(and(inArray(s.workoutSessions.userId, allIds), isNull(s.workoutSessions.deletedAt), isNotNull(s.workoutSessions.completedAt)))
      .groupBy(s.workoutSessions.userId, s.users.timezone),
  ])

  const weeklyMap = new Map(weeklyRows.map(r => [r.userId, r]))
  const allTimeMap = new Map(allTimeRows.map(r => [r.userId, r]))
  const daysByUser = new Map<string, string[]>()
  for (const r of streakRows) {
    const arr = daysByUser.get(r.userId)
    if (arr) arr.push(r.day)
    else daysByUser.set(r.userId, [r.day])
  }

  const ownDaysByUser = new Map<string, string[]>()
  for (const r of ownDayRows) {
    const arr = ownDaysByUser.get(r.userId)
    if (arr) arr.push(r.day)
    else ownDaysByUser.set(r.userId, [r.day])
  }
  const lastTrainedByUser = new Map(lastTrainedRows.map(r => [r.userId, r.day]))

  // BF-122a — one Schedule per user, rebuilt from the flat join above.
  const scheduleByUser = new Map<string, { type: 'rotation' | 'weekly'; restAfterN?: number; days: { dayOfWeek: number; sessionId?: string }[] }>()
  for (const r of scheduleRows) {
    let entry = scheduleByUser.get(r.userId)
    if (!entry) {
      entry = {
        type: r.type === 'weekly' ? 'weekly' : 'rotation',
        restAfterN: r.restAfterN ?? undefined,
        days: [],
      }
      scheduleByUser.set(r.userId, entry)
    }
    // A day with no session is a configured rest day — carried through rather than dropped, since
    // the helper is what decides that, not this loop.
    if (r.dayOfWeek != null) entry.days.push({ dayOfWeek: r.dayOfWeek, sessionId: r.sessionId ?? undefined })
  }

  // The friend's current streak exactly as their own Home counts it: the same lookback, from the
  // friend's own today.
  const currentStreakOf = (ownDays: string[], friendToday: string, restGap: number) => {
    const from = shiftDateStr(friendToday, -STREAK_LOOKBACK_DAYS)
    return computeDayStreak(ownDays.filter(d => d >= from), friendToday, restGap).current
  }

  const entries = userRows.map((u): LeaderboardEntry => {
    const w = weeklyMap.get(u.id)
    const a = allTimeMap.get(u.id)
    const days = daysByUser.get(u.id) ?? []
    const restGap = streakRestGapFor(scheduleByUser.get(u.id))
    return {
      userId: u.id,
      displayName: profileDisplayName(u) ?? 'Unknown',
      avatar: u.avatar,
      equippedTitle: u.equippedTitle,
      isSelf: u.id === session.user.id,
      weeklySessions: w?.sessions ?? 0,
      weeklyVolumeKg: Number(w?.volumeKg ?? 0),
      // Best consecutive-week / consecutive-day training streaks (canonical helpers, One-Formula).
      weeklyStreak: longestWeeklyStreak(days),
      allTimeSessions: a?.sessions ?? 0,
      allTimeVolumeKg: Number(a?.volumeKg ?? 0),
      // BF-122a — the allowance comes from each user's own schedule. A literal 1 here was right
      // only for a rotation: someone training Mon+Tue is compliant across a five-day hole, and
      // their leaderboard streak broke every week.
      // RV-216: calendar days, the same formula Home and the achievements use — a leaderboard
      // comparing users cannot be the one surface counting a different quantity.
      allTimeStreak: computeDayStreak(days, todayInTz(tz), restGap).best,
      // #4635 — the friend's streak running up to today, counted exactly as Home counts the
      // person's own (same helper, their own schedule's allowance) in THEIR timezone.
      currentStreak: currentStreakOf(ownDaysByUser.get(u.id) ?? [], todayInTz(u.timezone), restGap),
      lastTrainedDate: lastTrainedByUser.get(u.id) ?? null,
    }
  })

  return noStoreJson({ entries } satisfies LeaderboardResponse)
}

export const GET = withNoStore(withFaultAnswers('/api/friends/leaderboard', handleGet))
