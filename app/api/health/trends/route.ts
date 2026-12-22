import { NextResponse } from 'next/server'
import { READ } from '@trainingai/shared/health/read-names'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { DEFAULT_TZ, todayInTz, toAestDay, secondsSinceLocalMidnight, shiftDateStr, dateStrMidnightInTz } from '@trainingai/shared/date-utils'
import { logWarn } from '@/lib/observability/log-error'
import { rateLimit } from '@/lib/rate-limit'
import { wornHours, wearByDate } from '@trainingai/shared/health/wear-confidence'
import { ouraDailyWear, ouraTemperatureDeviations } from '@/lib/oura/cloud/readiness-signals-map'
import { aggregateWorkoutDay, type DaySession } from '@trainingai/shared/health/workout-density'
import { rollupDailyBestHrr, setHrr60Values } from '@trainingai/shared/workout/hrr-trend'
import { dayStepCountsByDate } from '@trainingai/shared/health/activity-steps'
import { toCurrentReadinessScale } from '@trainingai/shared/health/readiness-scale'
import { dailyProteinG } from '@trainingai/shared/health/daily-protein'
import { sessionHrrFor, sessionHrrKey } from '@/lib/data/postgres/session-hrr-memo'
import { readinessModelVersionOf } from '@trainingai/shared/health/readiness-decision-thresholds'
import { readIndoorSteps } from '@/lib/health/indoor-steps'
import { lostReads } from '@/lib/degraded-reads'
import { withNoStore } from '@/lib/api/no-store'

export interface HealthTrendDay {
  date: string            // YYYY-MM-DD
  readinessScore: number | null
  /** The day's readiness on the current scale (#3824): as stored for a v18 day, converted for an
   *  older one, null when an older row has no contributor map to convert. The "vs your 14-day
   *  average" chip averages this, so a window spanning #3778 does not read the move as a change in
   *  the person. The sparkline keeps `readinessScore`, the number shown that day. */
  readinessScoreCurrentScale: number | null
  sleepScore: number | null
  activityScore: number | null
  hrvMs: number | null
  rhrBpm: number | null
  hrr1Bpm: number | null  // best-session median HRR60 (bpm/min, dense HR only); derived, not stored; null = not measured
  wornHours: number | null
  sessionDurationMin: number | null
  workoutDensity: number | null  // kg lifted per active minute
  proteinPerKg: number | null    // day's protein_g ÷ the latest known bodyweight in range
  steps: number | null
  waterMl: number | null
  temperatureDeviation: number | null  // °C deviation from the source's own baseline (`DailyTemperatureDeviation`)
}

export interface HealthTrendsResponse {
  trends: HealthTrendDay[]  // oldest → newest, up to 14 days
  /** The reads this answer lost and fell back on, sorted; present only when one failed (#4547). */
  degraded?: string[]
}

async function getHandler() {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:health-trends-summary`, 10, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const repo = await getRepository()
  const tz = session.user?.timezone ?? DEFAULT_TZ
  const todayIso = todayInTz(tz)
  // Step by calendar date, not by 24 h: a DST-change day is 23 or 25 h long.
  const from14dIso = shiftDateStr(todayIso, -14)
  const from14dDate = dateStrMidnightInTz(from14dIso, tz)

  const reads = lostReads({ userId, route: 'health-trends', tz })
  const [ouraRows, derivedRows, bodyRows, workoutSessions, indoor, foodRows] = await Promise.all([
    repo.getOuraDaily(userId, from14dIso, todayIso),
    repo.getOuraDailyDerived(userId, from14dIso, todayIso),
    repo.listBodyMetrics(userId, from14dIso, todayIso),
    // #4338: each workout's total volume summed in SQL, not every exercise and set row hydrated.
    repo.getSessionVolumesFrom(userId, from14dDate),
    // #3095: indoor (treadmill) steps join each day's count, as on the Steps history beside it.
    readIndoorSteps(repo, userId, from14dIso, todayIso),
    // #4328: logged food first, then body_metrics, as /api/body-metadata does (`dailyProteinG`). A
    // failed read leaves the card on the imported figure rather than failing the route, and says so.
    Promise.resolve().then(() => repo.listFoodLogsSummary(userId, from14dIso, todayIso)).catch((err: unknown) => {
      logWarn('[health/trends] food log read failed; protein falls back to body metrics', err)
      reads.lost(READ.food, err)
      return []
    }),
  ])
  if (!indoor.ok) reads.lost(READ.treadmillSteps, indoor.error)
  const activityLogs = indoor.logs
  const foodProteinByDate = new Map(foodRows.map(r => [r.date, r.proteinG]))

  // #3691: wear and temperature through the Oura connector's generic shapes, never its field names.
  // Every deviation is shown, a superseded one included, as the chart always has.
  const wearOn = wearByDate(ouraDailyWear(ouraRows))
  const temperatureOn = new Map(ouraTemperatureDeviations(ouraRows).map(t => [t.date, t.deviationC]))
  // Our own persisted daily scores (oura_daily_derived). The only source for the three score series:
  // Oura's own readiness, sleep and activity scores are never ours (scoring doc rule 5, #3000).
  const derivedByDate = new Map(derivedRows.map(r => [r.day, r]))
  const bodyByDate = new Map(bodyRows.map(r => [r.date, r]))
  const stepsByDate = dayStepCountsByDate(bodyRows, activityLogs)
  const latestWeightKg = bodyRows.find(r => r.weightKg != null)?.weightKg ?? null  // bodyRows is date-descending

  const sessionsByDate = new Map<string, DaySession[]>()
  for (const ws of workoutSessions) {
    const day = toAestDay(ws.startedAt, tz)
    const list = sessionsByDate.get(day) ?? []
    list.push({ startedAt: ws.startedAt, completedAt: ws.completedAt, volumeKg: ws.volume, pausedSec: ws.pausedSec })
    sessionsByDate.set(day, list)
  }

  // HRR trend — re-derive each completed session's per-set HRR60 from its HR window (server-only
  // aggregate, same posture as weekly-stats). HRR60 (`deriveHrr60`, #2457) is the one measured
  // one-minute recovery: it needs dense HR, so a ring-only set is null and its day a gap. #2234: the
  // nearest-reading `hrr1` from analyseHrRecovery turned two idle ring readings a minute apart into
  // a 0-bpm "recovery", which the sparkline plotted as a point. Bounded: one HR-window read + one
  // set-timestamp read per completed session in range (≤ ~14), parallelised, and only for a session
  // not already derived (#4338).
  const completedSessions = workoutSessions.filter(ws => ws.completedAt != null)
  // #4338: a finished workout's result never changes unless its heart rate or sets do, so it is kept
  // per workout (`session-hrr-memo.ts` lists the writers that drop it, and ages it out after 60 s).
  const remembered = await sessionHrrFor(userId)
  const perSessionHrr = await Promise.all(
    completedSessions.map(async ws => {
      const key = sessionHrrKey(ws.id, ws.completedAt!)
      let hrr1Values = remembered.get(key)
      if (!hrr1Values) {
        const from = new Date(ws.startedAt.getTime() - 10 * 60 * 1000)
        const to   = new Date(ws.completedAt!.getTime() + 10 * 60 * 1000)
        hrr1Values = Promise.all([
          repo.getHrForWindow(userId, from, to),
          repo.getSetTimestampsForSession(userId, ws.id),
        ]).then(([readings, sets]) => setHrr60Values(readings, sets))
        remembered.set(key, hrr1Values)
        // A failed derivation is not kept: the next request tries again.
        hrr1Values.catch(() => { if (remembered.get(key) === hrr1Values) remembered.delete(key) })
      }
      return { day: toAestDay(ws.startedAt, tz), hrr1Values: await hrr1Values }
    }),
  )
  const hrrByDay = rollupDailyBestHrr(perSessionHrr)

  const trends: HealthTrendDay[] = []
  for (let i = 13; i >= 0; i--) {
    const d = shiftDateStr(todayIso, -i)
    const derived = derivedByDate.get(d)
    const body = bodyByDate.get(d)
    const { sessionDurationMin, workoutDensity } = aggregateWorkoutDay(sessionsByDate.get(d) ?? [])
    const proteinG = dailyProteinG(foodProteinByDate.get(d), body?.proteinG)
    trends.push({
      date: d,
      readinessScore: derived?.readinessScore ?? null,
      readinessScoreCurrentScale: derived
        ? toCurrentReadinessScale(derived.readinessScore, readinessModelVersionOf(derived.modelVersions), derived.readinessContributors)
        : null,
      sleepScore: derived?.sleepScore ?? null,
      activityScore: derived?.activityScore ?? null,
      hrvMs: body?.hrvMs ?? null,
      rhrBpm: body?.restingHeartRate ?? null,
      hrr1Bpm: hrrByDay.get(d) ?? null,
      wornHours: wornHours(wearOn.get(d)?.nonWearSec, d === todayIso ? secondsSinceLocalMidnight(tz) : 86400),
      sessionDurationMin,
      workoutDensity,
      proteinPerKg: proteinG != null && latestWeightKg != null
        ? Math.round((proteinG / latestWeightKg) * 10) / 10
        : null,
      steps: stepsByDate.get(d) ?? null,
      waterMl: body?.waterMl ?? null,
      temperatureDeviation: temperatureOn.get(d) ?? null,
    })
  }

  return NextResponse.json({ trends, ...reads.mark() } satisfies HealthTrendsResponse, { headers: { "Cache-Control": "private, no-store" } })
}

export const GET = withNoStore(getHandler)
