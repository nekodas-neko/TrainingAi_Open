import { shiftDateStr } from '../date-utils'

/**
 * #4762 / #4766: Data coverage counts the days, in the last 30, that carry each input the Trials lean on. The 30
 * days end yesterday, as the other Trials' windows do. This is the one definition of that window: the
 * app draws it and `GET /api/behaviour-days` counts over it.
 */
export const COVERAGE_DAYS = 30

export const coverageWindow = (today: string) => ({ from: shiftDateStr(today, -COVERAGE_DAYS), to: shiftDateStr(today, -1) })

/** What `GET /api/behaviour-days` answers beside its days: counts of local days over `from`..`to`, never a value. */
export interface InputCoverageCounts {
  from: string
  to: string
  /** Days with a saved morning check-in. */
  morningCheckinDays: number
  /** Days with at least one live set whose RPE the lifter rated (`rpe_source = 'rated'`). */
  ratedSetDays: number
  /** Days with at least one live exercise whose "how it felt" answer the lifter tapped. */
  feltDays: number
}
