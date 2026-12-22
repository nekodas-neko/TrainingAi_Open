import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireAdmin, adminErrorResponse } from '@/lib/admin'
import { getRepositoryAsync } from '@/lib/data'
import { DEFAULT_TZ, toAestDay, dateStrMidnightInTz, secondsSinceLocalMidnight } from '@trainingai/shared/date-utils'
import { daytimeHrvCurve, type SleepInterval } from '@trainingai/shared/health/daytime-hrv'
import { intradayTempCurve } from '@trainingai/shared/health/intraday-temp'
import { intradaySpo2Curve } from '@trainingai/shared/health/intraday-spo2'
import { mean as avg } from '@trainingai/shared/stats'
import { completenessForDay } from '@trainingai/shared/health/wear-confidence'
import type { OuraRawSampleRow } from '@/lib/data/repository'
import { withNoStore } from '@/lib/api/no-store'

const HRV_TAG = 0x5d
const TEMP_TAGS = [0x46, 0x69]
const SPO2_TAG = 0x8b
// on-finger signals the wear/completeness gate counts (mirror the rollup's worn-bin set)
const BIOMETRIC_TAGS = [0x5d, 0x80, 0x60, 0x6f, 0x8b, 0x86, 0x46, 0x69, 0x72, 0x75, 0x4b, 0x4e, 0x5a]
const WEAR_BIN_MIN = 15
const WEAR_BIN_SEC = WEAR_BIN_MIN * 60

export interface DeviceMetricsResponse {
  days: {
    date: string
    daytimeHrv: { tSec: number; rmssd: number }[]
    intradayTemp: { tSec: number; tempC: number }[]
    intradaySpo2: { tSec: number; spo2: number }[]
    completeness: { wornBins: number; expectedBins: number; pct: number; longestGapMin: number; lastSampleAgeMin: number }
  }[]
}

const numArr = (decoded: unknown, key: string): number[] => {
  const v = (decoded as Record<string, unknown> | null)?.[key]
  return Array.isArray(v) ? (v.filter(n => typeof n === 'number') as number[]) : []
}

async function getHandler(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    await requireAdmin(session.user.id, session.user.isAdmin)
  } catch (err) {
    return adminErrorResponse(err)
  }

  const userId = session.user.id
  const tz = session.user?.timezone ?? DEFAULT_TZ
  // `Number.isFinite` first: `Math.min(14, Math.max(1, NaN))` is NaN, so a non-numeric `?days=`
  // used to survive BOTH this clamp and the adapter's, reaching `Date.now() - NaN * 86_400_000`.
  // The panel then read empty — a diagnostic answering "no data" where the truth is three days of it.
  const rawDays = Number(new URL(req.url).searchParams.get('days') ?? '3')
  const days = Number.isFinite(rawDays) ? Math.min(14, Math.max(1, rawDays)) : 3

  const repo = await getRepositoryAsync()
  const rows = await repo.getOuraRawSamplesForTags(userId, BIOMETRIC_TAGS, days, 'device-metrics')

  // Bucket by user-local day using the already-stamped measured_at.
  //
  // DV-13: `toAestDay` is `formatInTimeZone`, measured at 11.2 us per call. This window really holds
  // 58,856 rows for the owner at the default `?days=3`, so calling it per row was 656 ms of
  // SYNCHRONOUS work before any decoding began, and ~3.1 s at `?days=14` — and nothing else can run
  // on this process while it does, which is why sibling routes with no such loop (a single-row
  // `rollup-state`, the database-free `/api/version`) appeared to hang alongside it.
  //
  // A zone's UTC offset is never finer than a minute, so keying the lookup by minute returns exactly
  // what a per-row call returns, for every timezone, while collapsing tens of thousands of calls to
  // at most 1,440 per day of window. Correctness is pinned in the sibling test rather than argued.
  const dayByMinute = new Map<number, string>()
  const localDay = (ms: number): string => {
    const key = Math.floor(ms / 60_000)
    const hit = dayByMinute.get(key)
    if (hit !== undefined) return hit
    const day = toAestDay(new Date(ms), tz)
    dayByMinute.set(key, day)
    return day
  }

  const byDay = new Map<string, OuraRawSampleRow[]>()
  for (const r of rows) {
    if (!r.measuredAt) continue
    const day = localDay(new Date(r.measuredAt).getTime())
    const bucket = byDay.get(day) ?? []
    if (!byDay.has(day)) byDay.set(day, bucket)
    bucket.push(r)
  }

  const todayIso = toAestDay(new Date(), tz)
  // Load the window's sleep sessions once, to exclude sleep from the daytime-HRV curve.
  const fromIso = [...byDay.keys()].sort()[0] ?? todayIso
  const sleepSessions = await repo.listSleepSessions(userId, fromIso, todayIso)

  const out: DeviceMetricsResponse['days'] = []
  for (const [date, dayRows] of [...byDay.entries()].sort((a, b) => b[0].localeCompare(a[0]))) {
    const midnightMs = dateStrMidnightInTz(date, tz).getTime()
    const secOfDay = (r: OuraRawSampleRow) =>
      Math.max(0, Math.floor((new Date(r.measuredAt as string).getTime() - midnightMs) / 1000))

    const hrvSamples = dayRows
      .filter(r => r.tag === HRV_TAG)
      .map(r => ({ tSec: secOfDay(r), rmssd: avg(numArr(r.decoded, 'rmssd_ms')) }))
      .filter((x): x is { tSec: number; rmssd: number } => x.rmssd != null)
    const tempSamples = dayRows
      .filter(r => TEMP_TAGS.includes(r.tag))
      .map(r => ({ tSec: secOfDay(r), tempC: avg(numArr(r.decoded, 'temps_c')) }))
      .filter((x): x is { tSec: number; tempC: number } => x.tempC != null)
    const spo2Samples = dayRows
      .filter(r => r.tag === SPO2_TAG)
      .map(r => ({ tSec: secOfDay(r), r: avg(numArr(r.decoded, 'r')) }))
      .filter((x): x is { tSec: number; r: number } => x.r != null)

    // Sleep intervals for this day, in seconds-since-local-midnight (clamped to the day).
    const sleep: SleepInterval[] = sleepSessions
      .filter(s => s.date === date)
      .map(s => ({
        startSec: Math.max(0, Math.floor((s.sleepStart.getTime() - midnightMs) / 1000)),
        endSec: Math.min(86_400, Math.floor((s.sleepEnd.getTime() - midnightMs) / 1000)),
      }))
      .filter(iv => iv.endSec > iv.startSec)

    const wornBinIndices = [...new Set(dayRows.map(r => Math.floor(secOfDay(r) / WEAR_BIN_SEC)))]
    const expectedBins = date === todayIso
      ? Math.ceil(secondsSinceLocalMidnight(tz) / WEAR_BIN_SEC)
      : Math.ceil(86_400 / WEAR_BIN_SEC) // 96

    out.push({
      date,
      daytimeHrv: daytimeHrvCurve(hrvSamples, sleep),
      intradayTemp: intradayTempCurve(tempSamples),
      intradaySpo2: intradaySpo2Curve(spo2Samples),
      completeness: completenessForDay({ wornBinIndices, expectedBins, binMinutes: WEAR_BIN_MIN }),
    })
  }

  return NextResponse.json({ days: out } satisfies DeviceMetricsResponse)
}

export const GET = withNoStore(getHandler)
