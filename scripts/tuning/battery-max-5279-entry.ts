// #5279: the arithmetic of the count, on the shipped rules. No bpm and no date leaves it.
import {
  batteryDailyPeaks, resolveBatteryHrMax, HR_PEAK_WINDOW_DAYS,
} from '../../packages/shared/src/health/body-battery-inputs'
import { zoneMaxFromTests } from '../../packages/shared/src/health/hr-zones'
import { HR_RETENTION_DAYS } from '../../packages/shared/src/devices/hr-sample-limits'
import { shiftDateStr } from '../../packages/shared/src/date-utils'

export interface BatteryMaxExport {
  expectedMax: number
  /** 0 when no test sets the fallback ceiling. */
  cooperPeak: number | null
  today: string
  /** [local day, stored peak, resting heart rate] */
  stored: [string, number | null, number | null][]
  /** [local day, peak from raw heart rate] */
  raw: [string, number | null][]
}

/** How far the heart-rate drain moves, in percent of what it was. */
export const DRAIN_BANDS = ['under 5%', '5-10%', '10-20%', '20% or more'] as const
type Bands = Record<(typeof DRAIN_BANDS)[number], number>

export interface BatteryMaxReport {
  daysCompared: number
  changed: number
  /** The maximum goes up, so the heart-rate drain goes down. */
  maximumUp: number
  maximumDown: number
  drainLower: Bands
  drainHigher: Bands
}

const bandOf = (percent: number) => DRAIN_BANDS[percent < 5 ? 0 : percent < 10 ? 1 : percent < 20 ? 2 : 3]

export function countBatteryMax(data: BatteryMaxExport): BatteryMaxReport {
  const { expectedMax, today } = data
  if (![expectedMax, data.cooperPeak].every((v) => Number.isFinite(v))) {
    throw new Error('set expected_max and cooper_peak (0 if none) in the SQL params first')
  }
  // An unset time zone selects nothing, which would read as "nothing moves".
  if (!today || !data.raw?.length || !data.stored?.length) {
    throw new Error('the export holds no readings or no stored days: check tz in the SQL params')
  }
  const tests = data.cooperPeak
    ? [{ testType: 'cooper12', date: '', durationSec: 720, maxHr: data.cooperPeak }]
    : []
  const fallback = zoneMaxFromTests(expectedMax, tests).maxHr
  const stored = data.stored.map(([date, hrMaxObserved]) => ({ date, hrMaxObserved }))
  const raw = data.raw.map(([date, peak]) => ({ date, peak }))
  const prunedThrough = shiftDateStr(today, -(HR_RETENTION_DAYS - 1))
  const none = () => Object.fromEntries(DRAIN_BANDS.map((b) => [b, 0])) as Bands
  const report: BatteryMaxReport = {
    daysCompared: 0, changed: 0, maximumUp: 0, maximumDown: 0, drainLower: none(), drainHigher: none(),
  }

  for (const [date, , restingHr] of data.stored) {
    if (restingHr == null || date < shiftDateStr(today, -HR_PEAK_WINDOW_DAYS) || date > today) continue
    const from = shiftDateStr(date, -HR_PEAK_WINDOW_DAYS)
    const inWindow = <T extends { date: string }>(rows: T[]) => rows.filter((r) => r.date >= from && r.date <= date)
    const resolve = (peaks: (number | null)[], ageMax: number) => {
      const first = resolveBatteryHrMax(peaks, expectedMax, restingHr, ageMax)
      return first.source === 'estimated' ? resolveBatteryHrMax(peaks, fallback, restingHr, ageMax).hrMax : first.hrMax
    }
    // Before: the stored peaks alone, with no two-day rule.
    const before = resolve(inWindow(stored).map((r) => r.hrMaxObserved), Infinity)
    const after = resolve(batteryDailyPeaks(inWindow(stored), inWindow(raw), date, prunedThrough), expectedMax)
    report.daysCompared++
    if (before === after || before <= restingHr || after <= restingHr) continue
    report.changed++
    // The heart-rate drain is inversely proportional to the reserve.
    const percent = Math.abs((before - restingHr) / (after - restingHr) - 1) * 100
    if (after > before) { report.maximumUp++; report.drainLower[bandOf(percent)]++ }
    else { report.maximumDown++; report.drainHigher[bandOf(percent)]++ }
  }
  return report
}
