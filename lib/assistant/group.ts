// #5019. A long range is answered in weeks or months: the mean of the days that recorded each
// figure, with how many did. A day without the figure is left out of its mean, never counted as 0.
import { weekStartForDay } from '@trainingai/shared/date-utils'

export type Group = 'day' | 'week' | 'month'

/** The first day of the week or month `date` (`YYYY-MM-DD`) is in. */
export function periodStart(date: string, group: 'week' | 'month'): string {
  return group === 'week' ? weekStartForDay(date) : `${date.slice(0, 7)}-01`
}

/** Rows gathered under their week or month, newest period first. */
export function byPeriod<T>(rows: readonly T[], dateOf: (row: T) => string, group: 'week' | 'month'): [string, T[]][] {
  const out = new Map<string, T[]>()
  for (const row of rows) {
    const key = periodStart(dateOf(row), group)
    const list = out.get(key)
    if (list) list.push(row)
    else out.set(key, [row])
  }
  return [...out].sort(([a], [b]) => b.localeCompare(a))
}

export const round = (n: number, places = 2): number => Math.round(n * 10 ** places) / 10 ** places

/** Mean of the values that exist, or null when none does. */
export function mean(values: readonly (number | null | undefined)[], places = 2): number | null {
  const real = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  return real.length ? round(real.reduce((a, b) => a + b, 0) / real.length, places) : null
}

/**
 * One record per week or month from one record per day. `fields` are the keys to average, and
 * `days_in_mean` says how many days each mean came from: they differ from one figure to the next.
 */
export function meanRecords<T extends { date: string }>(
  records: readonly T[], group: 'week' | 'month', fields: readonly (keyof T & string)[],
): Record<string, unknown>[] {
  return byPeriod(records, r => r.date, group).map(([start, rows]) => {
    const values = fields.map(f => [f, rows.map(r => r[f] as number | null | undefined)] as const)
    return {
      period_start: start,
      days_recorded: rows.length,
      ...Object.fromEntries(values.map(([f, v]) => [f, mean(v)])),
      days_in_mean: Object.fromEntries(values.flatMap(([f, v]) => {
        const n = v.filter(x => typeof x === 'number' && Number.isFinite(x)).length
        return n ? [[f, n]] : []
      })),
    }
  })
}
