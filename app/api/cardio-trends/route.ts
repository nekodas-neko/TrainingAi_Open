import { NextResponse } from 'next/server'
import { READ } from '@trainingai/shared/health/read-names'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { DEFAULT_TZ, todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { resolveHrProfile, hasHrSource } from '@trainingai/shared/health/hr-profile'
import { lostReads } from '@/lib/degraded-reads'
import { bucketZoneMinutesByWeek, buildEfficiencyCurve, buildCadenceTrend } from '@trainingai/shared/health/cardio-trends'
import { withNoStore } from '@/lib/api/no-store'

const ZONE_WEEKS = 8
const RUN_LOOKBACK_DAYS = 90

async function getHandler() {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:cardio-trends`, 30, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const tz = session.user?.timezone ?? DEFAULT_TZ
  const repo = await getRepository()

  const today = todayInTz(tz)
  const zoneFrom = shiftDateStr(today, -ZONE_WEEKS * 7)
  const runFrom = shiftDateStr(today, -RUN_LOOKBACK_DAYS)

  const profile = await resolveHrProfile(repo, userId, tz)

  // #4547: a lost read is named on the answer rather than drawn as empty weeks and no run charts.
  const reads = lostReads({ userId, route: 'cardio-trends', tz })
  const [days, logs] = await Promise.all([
    reads.settle(READ.zoneMinutes, repo.getZoneMinutesRange(userId, zoneFrom, today, tz, profile), [] as Awaited<ReturnType<typeof repo.getZoneMinutesRange>>),
    reads.settle(READ.runs, repo.listActivityLogs(userId, runFrom, today), [] as Awaited<ReturnType<typeof repo.listActivityLogs>>),
  ])

  const runLogs = logs.filter((l) => l.activityType === 'run')

  return NextResponse.json(
    {
      weeklyZoneStacks: bucketZoneMinutesByWeek(days),
      // #2337: all-zero stacks from a user with nothing recording HR are absence, not eight idle weeks.
      hasHrSource: hasHrSource(profile),
      efficiencyCurve: buildEfficiencyCurve(runLogs),
      cadenceTrend: buildCadenceTrend(runLogs),
      ...reads.mark(),
    },
    { headers: { 'Cache-Control': 'private, no-store' } },
  )
}

export const GET = withNoStore(getHandler)
