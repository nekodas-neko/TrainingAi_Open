// Bundled by `sleep-score-overnight-hrv-3374.cjs`. Nothing here scores anything itself: the nights are
// built, and scored, by the shipped functions.
import { pickMainSleepRows, toSleepSessions, type SleepSessionRow } from '@/lib/data/postgres/sleep-session-rows'
import { overnightHrvFromSeries } from '@trainingai/shared/health/oura-sleep-detail'
import { nightSessions } from '@trainingai/shared/health/sleep-night'
import { scoreSleepForDate } from '@trainingai/shared/health/sleep-score-for-date'

/** One exported row of either view, values already typed. */
export type ExportRow = Record<string, unknown>

export interface ScoreMoveCount {
  scored: number
  /** Scored nights that hold our figure after the change. */
  withOurs: number
  moved: number
  up: number
  down: number
  largestMove: number
  medianMoveOfMoved: number
  medianMoveOfAll: number
}

const median = (xs: number[]): number => {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

export function countScoreMoves(
  sessionRows: ExportRow[], periodRows: ExportRow[], opts: { tz: string; switchDay: string | null },
): ScoreMoveCount {
  const periods = new Map(periodRows.map(p => [p.oura_id as string, p]))
  const rows = sessionRows.filter(r => r.deleted_at == null).map(r => {
    const p = r.oura_id != null ? periods.get(r.oura_id as string) : undefined
    return {
      id: r.id, userId: 'owner', date: r.date, createdAt: new Date(0),
      sleepStart: r.sleep_start, sleepEnd: r.sleep_end, durationHours: r.duration_hours,
      deepSleepHours: r.deep_sleep_hours, remSleepHours: r.rem_sleep_hours, lightSleepHours: r.light_sleep_hours,
      awakHours: r.awake_hours, ouraId: r.oura_id, efficiency: r.efficiency, onsetLatencySec: r.onset_latency_sec,
      averageHrvMs: r.average_hrv_ms, overnightHrvMs: null, avgHeartRate: r.avg_heart_rate,
      restlessPeriods: r.restless_periods, sourceMap: r.source_map, manualEntry: r.manual_entry === true,
      partialNightAt: r.partial_night_at,
      ouraSleepType: p?.sleep_type ?? null, sleepPhase30Sec: p?.sleep_phase_30_sec ?? null,
      bedtimeStart: p?.bedtime_start ?? null, movement30Sec: p?.movement_30_sec ?? null,
      lowBatteryAlert: p?.low_battery_alert ?? null, sleepAlgorithmVersion: p?.sleep_algorithm_version ?? null,
      hrvSeries: p?.hrv ?? null,
    } as unknown as SleepSessionRow & { hrvSeries: Parameters<typeof overnightHrvFromSeries>[0] }
  })

  // What the backfill would write: the series median on each date's main period, nothing elsewhere.
  const main = pickMainSleepRows(rows.filter(r => !r.manualEntry && r.ouraSleepType != null).map(r => ({
    row: r, date: r.date, sleep_type: r.ouraSleepType, sleep_start: r.sleepStart, sleep_end: r.sleepEnd,
    duration_hours: r.durationHours,
  })), opts.tz)
  const ours = new Map(main.map(m => [m.row.id, overnightHrvFromSeries(m.row.hrvSeries)]))

  const before = toSleepSessions(rows, opts.switchDay)
  const after = toSleepSessions(rows.map(r => ({ ...r, overnightHrvMs: ours.get(r.id) ?? null })), opts.switchDay)

  const moves: number[] = []
  let withOurs = 0
  for (const date of new Set(nightSessions(before, opts.tz).map(n => n.date))) {
    const was = scoreSleepForDate(before, date, opts.tz)
    const is = scoreSleepForDate(after, date, opts.tz)
    if (!was || !is) continue
    moves.push(is.result.score - was.result.score)
    if (is.night.overnightHrvMs != null) withOurs++
  }
  const moved = moves.filter(m => m !== 0)
  return {
    scored: moves.length, withOurs, moved: moved.length,
    up: moved.filter(m => m > 0).length, down: moved.filter(m => m < 0).length,
    largestMove: moved.reduce((a, m) => Math.max(a, Math.abs(m)), 0),
    medianMoveOfMoved: median(moved.map(Math.abs)), medianMoveOfAll: median(moves.map(Math.abs)),
  }
}
