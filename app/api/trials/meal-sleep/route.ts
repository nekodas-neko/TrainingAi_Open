import { NextResponse } from 'next/server'
import { withNoStore } from '@/lib/api/no-store'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { DEFAULT_TZ, shiftDateStr, toAestDay, todayInTz, localClockTimeToDate, msToHHMMInTz } from '@trainingai/shared/date-utils'
import { nightSessions } from '@trainingai/shared/health/sleep-night'
import { nightsWithDuration } from '@trainingai/shared/health/partial-night'
import { reportServerError } from '@/lib/observability'
import { rateLimit } from '@/lib/rate-limit'
import { singleValuedQuery } from '@/lib/api/query-params'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const MAX_NIGHTS = 60
const DEFAULT_NIGHTS = 30
const query = z.object({ nights: z.coerce.number().int().min(1).max(MAX_NIGHTS).default(DEFAULT_NIGHTS) }).strict()

/**
 * The read behind the last-meal-to-bedtime trial (#4738): each measured night of the window with its sleep
 * start, the latest food eaten that evening and the night's sleep onset latency, lowest heart rate and HRV.
 *
 * The eaten time is `food_logs.logged_at`, which the server resolves through `resolveEatenAt` when a log is
 * written (Q-413), never when the row was created. A night belongs to the evening before its sleep start in
 * the person's zone: the sleep start's own day when it is at or after 12:00 there, else the day before. The
 * food counts when it was eaten between 12:00 that day and the sleep start; with none, `lastMealAt` is null
 * and the phone leaves the night out and says why. The latest time is the latest live `logged_at` in that
 * window (`latestMealInWindows`), not a per-diary-day maximum, so a snack after midnight is not hidden by a
 * breakfast on the same diary day and a log eaten after bed is never used.
 * Naps and daytime sleep never make a night (`nightSessions`), and a night marked partial is dropped
 * (`nightsWithDuration`). Read-only; the owner is the session's user; `nights` is capped at 60.
 */
async function handleGet(req: Request) {
  let userId: string | undefined
  try {
    const session = await auth()
    userId = session?.user?.id
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
    if (!rateLimit(`trials-meal-sleep:${userId}`, 20, 60 * 1000)) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429, headers: NO_STORE })
    }
    const params = singleValuedQuery(req)
    const parsed = params && query.safeParse(params)
    if (!parsed?.success) return NextResponse.json({ error: 'Invalid nights' }, { status: 400, headers: NO_STORE })
    const { nights } = parsed.data
    const tz = session?.user?.timezone ?? DEFAULT_TZ
    const today = todayInTz(tz)
    const from = shiftDateStr(today, -nights)
    const repo = await getRepository()
    // The sleep list reads from the evening before the first wake day, so that day's night is whole.
    const sleep = await repo.listSleepSessions(userId, shiftDateStr(from, -1), today)
    const measured = nightsWithDuration(nightSessions(sleep, tz)).filter((n) => n.date > from && n.date <= today)
    const windows = measured.map((n) => {
      const start = n.sleepStart
      const startDay = toAestDay(start, tz)
      const hour = Number(msToHHMMInTz(start, tz).slice(0, 2))
      const evening = hour >= 12 ? startDay : shiftDateStr(startDay, -1)
      return { from: localClockTimeToDate(evening, '12:00', tz) ?? start, to: start }
    })
    // One read for every night: the latest log eaten from 12:00 the evening before to sleep start.
    const latest = await repo.latestMealInWindows(userId, windows)
    const out = measured.map((n, i) => ({
      date: n.date,
      sleepStart: n.sleepStart.toISOString(),
      lastMealAt: latest[i] ? latest[i]!.toISOString() : null,
      onsetLatencySec: n.onsetLatencySec ?? null,
      lowestHeartRate: n.lowestHeartRate ?? null,
      averageHrvMs: n.averageHrvMs ?? null,
    }))
    return NextResponse.json({ nights: out }, { headers: NO_STORE })
  } catch (e: unknown) {
    reportServerError(e, { userId, url: '/api/trials/meal-sleep' })
    return NextResponse.json({ error: 'Could not load your nights' }, { status: 500, headers: NO_STORE })
  }
}

export const GET = withNoStore(handleGet)
