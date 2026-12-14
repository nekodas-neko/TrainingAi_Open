import { NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { DEFAULT_TZ, shiftDateStr, toAestDay, todayInTz, localClockTimeToDate, msToHHMMInTz } from '@trainingai/shared/date-utils'
import { nightSessions } from '@trainingai/shared/health/sleep-night'
import { nightsWithDuration } from '@trainingai/shared/health/partial-night'
import { reportServerError } from '@/lib/observability'
import { rateLimit } from '@/lib/rate-limit'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const MAX_NIGHTS = 60
const DEFAULT_NIGHTS = 30
const query = z.object({ nights: z.coerce.number().int().min(1).max(MAX_NIGHTS).default(DEFAULT_NIGHTS) })

/**
 * The read behind the last-meal-to-bedtime trial (#4738): each measured night of the window with its sleep
 * start, the latest food eaten that evening and the night's sleep onset latency, lowest heart rate and HRV.
 *
 * The eaten time is `food_logs.logged_at`, which the server resolves through `resolveEatenAt` when a log is
 * written (Q-413), never when the row was created. A night belongs to the evening before its sleep start in
 * the person's zone: the sleep start's own day when it is at or after 12:00 there, else the day before. The
 * food counts when it was eaten between 12:00 that day and the sleep start; with none, `lastMealAt` is null
 * and the phone leaves the night out and says why. The latest time is read per diary day (`listLatestMealTimes`,
 * as the meal-timing trend reads it), so a log on the wake day's diary that was eaten after bed is not used.
 * Naps and daytime sleep never make a night (`nightSessions`), and a night marked partial is dropped
 * (`nightsWithDuration`). Read-only; the owner is the session's user; `nights` is capped at 60.
 */
export async function GET(req: Request) {
  let userId: string | undefined
  try {
    const session = await auth()
    userId = session?.user?.id
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
    if (!rateLimit(`trials-meal-sleep:${userId}`, 20, 60 * 1000)) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429, headers: NO_STORE })
    }
    const raw = new URL(req.url).searchParams.get('nights')
    const parsed = query.safeParse(raw === null ? {} : { nights: raw })
    if (!parsed.success) return NextResponse.json({ error: 'Invalid nights' }, { status: 400, headers: NO_STORE })
    const { nights } = parsed.data
    const tz = session?.user?.timezone ?? DEFAULT_TZ
    const today = todayInTz(tz)
    const from = shiftDateStr(today, -nights)
    const repo = await getRepository()
    const [sleep, meals] = await Promise.all([
      // The sleep list reads from the evening before the first wake day, so that day's night is whole.
      repo.listSleepSessions(userId, shiftDateStr(from, -1), today),
      repo.listLatestMealTimes(userId, shiftDateStr(from, -2), today),
    ])
    const mealByDate = new Map(meals.map((m) => [m.date, new Date(m.latestLoggedAt)]))
    const out = nightsWithDuration(nightSessions(sleep, tz))
      .filter((n) => n.date > from && n.date <= today)
      .map((n) => {
        const start = n.sleepStart
        const startDay = toAestDay(start, tz)
        const hour = Number(msToHHMMInTz(start, tz).slice(0, 2))
        const evening = hour >= 12 ? startDay : shiftDateStr(startDay, -1)
        const noon = localClockTimeToDate(evening, '12:00', tz)
        const eaten = [mealByDate.get(evening), mealByDate.get(shiftDateStr(evening, 1))]
          .filter((d): d is Date => d != null && noon != null && d.getTime() >= noon.getTime() && d.getTime() <= start.getTime())
          .sort((a, b) => b.getTime() - a.getTime())[0]
        return {
          date: n.date,
          sleepStart: start.toISOString(),
          lastMealAt: eaten ? eaten.toISOString() : null,
          onsetLatencySec: n.onsetLatencySec ?? null,
          lowestHeartRate: n.lowestHeartRate ?? null,
          averageHrvMs: n.averageHrvMs ?? null,
        }
      })
    return NextResponse.json({ nights: out }, { headers: NO_STORE })
  } catch (e: unknown) {
    reportServerError(e, { userId, url: '/api/trials/meal-sleep' })
    return NextResponse.json({ error: 'Could not load your nights' }, { status: 500, headers: NO_STORE })
  }
}
