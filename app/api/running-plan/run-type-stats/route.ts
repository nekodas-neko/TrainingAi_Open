import { completedAsRun } from '@trainingai/shared/running/run-completion'
import { READ } from '@trainingai/shared/health/read-names'
import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { DEFAULT_TZ, todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { lostReads, unreadResponse } from '@/lib/degraded-reads'
import { computeRunTypeStats, type CompletedRunForStats } from '@trainingai/shared/running/run-type-stats'
import { withNoStore } from '@/lib/api/no-store'

// ~3 years — mirrors running-bests' lookback; there's no dedicated unbounded
// "all activity logs ever" query, so this stands in for "all-time".
const RUN_LOOKBACK_DAYS = 1095

async function getHandler() {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:run-type-stats`, 30, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const tz = session.user?.timezone ?? DEFAULT_TZ
  const repo = await getRepository()
  const today = todayInTz(tz)
  const from = shiftDateStr(today, -RUN_LOOKBACK_DAYS)

  // Run type is only known for runs completed via the running-plan "prescribed run" flow
  // (prescribed_runs.runType) — a freeform run logged outside that flow has no type
  // recorded anywhere yet, so it can't contribute here (see 2026-07-31 scoping decision).
  // #4547: a lost read is not shown as "no runs of this type". This answer is a record of objects
  // the installed phone parses whole (`RunningScreen.tsx` statsSpec), so it cannot carry a `degraded`
  // key: a lost read is a retryable 503 instead.
  const reads = lostReads({ userId, route: 'run-type-stats', tz })
  const [prescribedRuns, logs] = await Promise.all([
    reads.settle(READ.prescribedRuns, repo.getPrescribedRuns(userId, from, today), [] as Awaited<ReturnType<typeof repo.getPrescribedRuns>>),
    reads.settle(READ.runs, repo.listActivityLogs(userId, from, today), [] as Awaited<ReturnType<typeof repo.listActivityLogs>>),
  ])

  if (reads.names()) return unreadResponse('Could not read your runs. Try again in a moment.')

  const logById = new Map(logs.map((l) => [l.id, l]))
  const completed: CompletedRunForStats[] = prescribedRuns
    // LB-179: a walk's pace filed under the prescribed run type would corrupt that type's stats.
    .filter((r) => completedAsRun(r) && r.activityLogId != null)
    .map((r) => {
      const log = logById.get(r.activityLogId!)
      return {
        runType: r.runType,
        distanceKm: log?.distanceKm ?? null,
        avgPaceSecPerKm: log?.avgPaceSecPerKm ?? null,
        avgHr: log?.avgHr ?? null,
      }
    })

  return NextResponse.json(computeRunTypeStats(completed), {
    headers: { 'Cache-Control': 'private, no-store' },
  })
}

export const GET = withNoStore(getHandler)
