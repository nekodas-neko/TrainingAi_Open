// #5236: the arithmetic of the count, on the shipped rule and formulas. No bpm and no date leaves it.
import { CORROBORATION, PLAUSIBLE_MAX_BPM, observedHrFromCounts, resolveMaxHr } from '../../packages/shared/src/health/observed-hr'
import { moderateIntensityBpm, zoneMaxFromTests } from '../../packages/shared/src/health/hr-zones'

export interface MaxHrExport {
  expectedMax: number
  restingHr: number
  /** 0 when no test sets the ceiling. */
  cooperPeak: number | null
  /** [local day, bpm, readings, seconds] */
  rows: [string, number, number, number][]
}

export interface TwoDayReport {
  daysOverExpected: number
  maximumChanges: boolean
  daysGainingAtLeast1: number
  daysGainingAtLeast5: number
}

export function countTwoDayRule(data: MaxHrExport): TwoDayReport {
  const { expectedMax, restingHr, rows } = data
  if (![expectedMax, restingHr, data.cooperPeak].every((v) => Number.isFinite(v))) {
    throw new Error('set expected_max, resting_hr and cooper_peak (0 if none) in the SQL params first')
  }
  // An unset time zone selects nothing, which would read as "nothing moves".
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('the export holds no readings: check tz in the SQL params')
  }
  const counts = rows.map(([day, bpm, n]) => [bpm, n, day] as const)
  const tests = data.cooperPeak
    ? [{ testType: 'cooper12', date: '', durationSec: 720, maxHr: data.cooperPeak }]
    : []
  const ceiling = zoneMaxFromTests(expectedMax, tests).maxHr
  const before = resolveMaxHr(observedHrFromCounts(counts), ceiling).maxUsed
  const after = resolveMaxHr(observedHrFromCounts(counts, { expectedMax }), ceiling).maxUsed

  const floorBefore = moderateIntensityBpm({ maxHr: before, restingHr })
  const floorAfter = moderateIntensityBpm({ maxHr: after, restingHr })
  const above = new Map<string, number>()
  const gained = new Map<string, number>()
  for (const [day, bpm, n, sec] of rows) {
    if (bpm > expectedMax && bpm <= PLAUSIBLE_MAX_BPM) above.set(day, (above.get(day) ?? 0) + n)
    if (bpm >= floorAfter && bpm < floorBefore) gained.set(day, (gained.get(day) ?? 0) + sec)
  }
  const gaining = (minutes: number) => [...gained.values()].filter((s) => s >= minutes * 60).length
  return {
    daysOverExpected: [...above.values()].filter((n) => n >= CORROBORATION).length,
    maximumChanges: before !== after,
    daysGainingAtLeast1: gaining(1),
    daysGainingAtLeast5: gaining(5),
  }
}
