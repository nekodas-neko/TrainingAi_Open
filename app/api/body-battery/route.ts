import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { DEFAULT_TZ, toAestDay } from '@trainingai/shared/date-utils'
import { rateLimit } from '@/lib/rate-limit'
import { reportServerError } from '@/lib/observability'
import { computeBodyBatteryDay } from '@/lib/health/body-battery-day'
import { reportWithheldOnce } from '@/lib/health/withheld-write-report'
import { withNoStore } from '@/lib/api/no-store'

export type { BodyBatteryPoint, BodyBatteryResponse } from '@/lib/health/body-battery-day'

async function getHandler() {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:body-battery`, 20, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  try {
    const tz = session.user?.timezone ?? DEFAULT_TZ
    const repo = await getRepository()
    // One instant for the day, the end of the walk and the row's `computed_at` (#3925).
    const now = new Date()
    const date = toAestDay(now, tz)
    const { response, snapshot, degraded } = await computeBodyBatteryDay({
      repo, userId, tz, date, until: now, computeReadinessIfMissing: true,
    })
    // Write-through: every read updates today's row, so the last read of the day captures the
    // end-of-day value. Fire-and-forget so the read never waits on it (the 499 path under the
    // home/health burst), with a catch so a rejection cannot surface as an unhandledRejection.
    // #4548: a pass that lost a read (workouts, goals, treadmill logs, readiness, the stress model)
    // computed its level from less than the day holds, so it is answered, marked, and not stored: a
    // finished day left at its last write would not heal. The next clean read stores what it always did.
    // A failed write is not a lost read, so the answer is not marked for it, but it is reported.
    if (!degraded) {
      repo.upsertBodyBatteryDaily(userId, snapshot, now).catch(err => {
        reportServerError(err, { userId, url: '/api/body-battery#store' }) // best-effort: never fail the read
      })
    } else {
      // A lasting fault would otherwise turn every new day into a day with no row without a trace. Once
      // per person and day, so a read that keeps failing leaves one report, not one per open of the app.
      reportWithheldOnce(userId, date, 'body-battery', degraded)
    }
    return NextResponse.json(response, { headers: { "Cache-Control": "private, no-store" } })
  } catch (err) {
    // This route 500'd in production on 2026-08-03 and left no trace: it had no catch, so nothing
    // reached error_events and there was no stack to work from. It reproduces on neither the seeded
    // local DB nor any test. Reporting is the only way the next occurrence is diagnosable.
    reportServerError(err, { userId, url: '/api/body-battery' })
    return NextResponse.json({ error: 'Body battery unavailable' }, { status: 500 })
  }
}

export const GET = withNoStore(getHandler)
