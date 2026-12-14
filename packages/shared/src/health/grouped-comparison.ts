import { mean } from '../stats'
import { MIN_GROUP_N } from './correlation'

/**
 * Group, average, count, and withhold under a floor: the one helper behind the readiness, time-of-day and
 * last-meal comparisons (#4738). It adds no statistic: the average is `mean` from `stats.ts` and the floor
 * is `MIN_GROUP_N` from `correlation.ts`, the same 5 days `correlationInsight` asks of a bucket.
 *
 * Callers pass one row per day (or per night) and name the group each belongs to. A group with fewer rows
 * than the floor is withheld whole; a figure with fewer values than the floor (a metric recorded on few of
 * the group's days) is withheld on its own. A withheld figure keeps its count and has no average, so a
 * screen can say how many days there were without showing a number built on too few.
 */
export interface GroupedRow<K extends string, M extends string> {
  group: K
  values: Partial<Record<M, number | null | undefined>>
}

export interface GroupFigure {
  /** Days in the group with this figure recorded. */
  n: number
  /** The average, or null when `n` is under the floor. */
  mean: number | null
}

export interface GroupResult<K extends string, M extends string> {
  group: K
  /** Rows in the group. */
  days: number
  /** `days` reached the floor. */
  enough: boolean
  metrics: Record<M, GroupFigure>
}

export function groupedComparison<K extends string, M extends string>(
  rows: readonly GroupedRow<K, M>[],
  groups: readonly K[],
  metrics: readonly M[],
  floor = MIN_GROUP_N,
): GroupResult<K, M>[] {
  return groups.map((group) => {
    const inGroup = rows.filter((row) => row.group === group)
    const enough = inGroup.length >= floor
    const figures = {} as Record<M, GroupFigure>
    for (const metric of metrics) {
      const values = inGroup
        .map((row) => row.values[metric])
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      figures[metric] = { n: values.length, mean: enough && values.length >= floor ? mean(values) : null }
    }
    return { group, days: inGroup.length, enough, metrics: figures }
  })
}
