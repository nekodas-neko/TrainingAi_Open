import { NextResponse } from 'next/server'
import { READ } from '@trainingai/shared/health/read-names'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { DEFAULT_TZ, todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { lostReads } from '@/lib/degraded-reads'
import { computeRunningBests } from '@trainingai/shared/health/cardio-trends'
import { withNoStore } from '@/lib/api/no-store'

// ~3 years — there's no dedicated unbounded "all activity logs ever" query, so this
// stands in for "all-time" without adding one.
const RUN_LOOKBACK_DAYS = 1095

async function getHandler() {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:running-bests`, 30, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const tz = session.user?.timezone ?? DEFAULT_TZ
  const repo = await getRepository()
  const today = todayInTz(tz)
  const from = shiftDateStr(today, -RUN_LOOKBACK_DAYS)

  // #4547: a lost read is named, not shown as "no runs".
  const reads = lostReads({ userId, route: 'running-bests', tz })
  const logs = await reads.settle(READ.runs, repo.listActivityLogs(userId, from, today), [] as Awaited<ReturnType<typeof repo.listActivityLogs>>)
  const runLogs = logs.filter((l) => l.activityType === 'run')

  return NextResponse.json({ ...computeRunningBests(runLogs), ...reads.mark() }, {
    headers: { 'Cache-Control': 'private, no-store' },
  })
}

export const GET = withNoStore(getHandler)
