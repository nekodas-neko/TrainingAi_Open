// Behaviour insights: what a person's own mornings look like after days with a behaviour and after
// days without it. The one place this comparison is made: the Behaviour Insights trial and the
// Self-experiments trial both read it, so a rule changes once.
//
// An association, never a cause, and never an input to a score or a plan. It reads series the
// caller already holds and writes nothing.
//
// Rules, each pinned by a test:
//  - A behaviour day is paired with the NEXT local morning: the reading dated the day after. Dates are
//    local calendar strings, stepped with `shiftDateStr`, so a 23- or 25-hour DST day, a leap day and a
//    year end all pair one day to the next.
//  - A day with no morning reading is skipped. It is never filled with zero, and never carried over.
//  - A result is shown only with at least `MIN_DAYS_EACH_SIDE` days with and as many without (the
//    rule WHOOP's Behavior Insights uses); under that the answer is the counts alone.
import { median, mean } from '../stats'
import { shiftDateStr } from '../date-utils'

/** The least days with, and the least days without, a behaviour before a difference is shown. */
export const MIN_DAYS_EACH_SIDE = 5
/** How many local days back a behaviour insight looks. */
export const INSIGHT_WINDOW_DAYS = 90
/** How many days an experiment compares: the 14 before it started and the 14 since. */
export const EXPERIMENT_DAYS = 14

export type DayFlag = { date: string; did: boolean | null }
export type DayNumber = { date: string; value: number | null | undefined }

export type GroupComparison =
  | { enough: false; withCount: number; withoutCount: number }
  | {
      enough: true
      withCount: number
      withoutCount: number
      withMean: number
      withoutMean: number
      /** with minus without, from the unrounded means, to one decimal. */
      difference: number
    }

const usable = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const tenth = (value: number) => Math.round(value * 10) / 10

/** The two groups' counts, and their means and difference once each holds enough days. */
export function compareGroups(withValues: readonly number[], withoutValues: readonly number[]): GroupComparison {
  const counts = { withCount: withValues.length, withoutCount: withoutValues.length }
  if (counts.withCount < MIN_DAYS_EACH_SIDE || counts.withoutCount < MIN_DAYS_EACH_SIDE) {
    return { enough: false, ...counts }
  }
  const withMean = mean([...withValues])!
  const withoutMean = mean([...withoutValues])!
  return {
    enough: true,
    ...counts,
    withMean: tenth(withMean),
    withoutMean: tenth(withoutMean),
    difference: tenth(withMean - withoutMean),
  }
}

/** Day readings by local date; a missing, non-finite or repeated-date entry is dropped (the last repeat wins). */
export function morningsByDate(readings: readonly DayNumber[]): Map<string, number> {
  const byDate = new Map<string, number>()
  for (const reading of readings) if (usable(reading.value)) byDate.set(reading.date, reading.value)
  return byDate
}

/**
 * Each behaviour day's next-morning reading, split by whether the behaviour happened. A day whose
 * behaviour is unknown, or whose next morning has no reading, is left out.
 */
export function nextMorningGroups(
  days: readonly DayFlag[],
  mornings: ReadonlyMap<string, number>,
): { withValues: number[]; withoutValues: number[] } {
  const withValues: number[] = []
  const withoutValues: number[] = []
  for (const day of days) {
    if (day.did === null) continue
    const morning = mornings.get(shiftDateStr(day.date, 1))
    if (morning === undefined) continue
    ;(day.did ? withValues : withoutValues).push(morning)
  }
  return { withValues, withoutValues }
}

/** The days of the window: `windowDays` local days ending on `today`, oldest first. */
export function windowDates(today: string, windowDays = INSIGHT_WINDOW_DAYS): string[] {
  return Array.from({ length: windowDays }, (_, index) => shiftDateStr(today, index - (windowDays - 1)))
}

/**
 * A behaviour made from a number the person logs: a day counts as "with" when its value is above
 * their own median over the window and "without" when it is below it. Days exactly at the median,
 * and days with no value, are left out, so the split needs no cut-off anyone invented.
 */
export function aboveBelowOwnMedian(
  values: readonly DayNumber[],
  today: string,
  windowDays = INSIGHT_WINDOW_DAYS,
): { days: DayFlag[]; median: number | null } {
  const inWindow = new Set(windowDates(today, windowDays))
  const byDate = morningsByDate(values.filter((entry) => inWindow.has(entry.date)))
  const middle = median([...byDate.values()])
  const days = [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, value]): DayFlag => ({
      date,
      did: middle === null || value === middle ? null : value > middle,
    }))
  return { days, median: middle }
}

/** One behaviour against one next-morning series over the window ending today. */
export function behaviourInsight(
  days: readonly DayFlag[],
  mornings: ReadonlyMap<string, number>,
  today: string,
  windowDays = INSIGHT_WINDOW_DAYS,
): GroupComparison {
  const inWindow = new Set(windowDates(today, windowDays))
  const { withValues, withoutValues } = nextMorningGroups(
    days.filter((day) => inWindow.has(day.date)),
    mornings,
  )
  return compareGroups(withValues, withoutValues)
}

const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000)

export type ExperimentResult =
  | { state: 'running'; day: number }
  | { state: 'finished'; comparison: GroupComparison; before: { from: string; to: string }; during: { from: string; to: string } }

/**
 * A 14-day experiment that began on `start`: day 1 is `start`. Until 14 whole days have passed it is
 * running. After that the 14 days before are compared with the 14 days during, each day paired with
 * its next morning exactly as above ("with" is the during period), by the same rule and the same
 * counts. A start date in the future has not begun: day 0.
 */
export function experimentResult(
  start: string,
  today: string,
  mornings: ReadonlyMap<string, number>,
): ExperimentResult {
  const elapsed = dayNumber(today) - dayNumber(start)
  if (elapsed < EXPERIMENT_DAYS) return { state: 'running', day: Math.max(0, elapsed + 1) }
  const during = Array.from({ length: EXPERIMENT_DAYS }, (_, index) => shiftDateStr(start, index))
  const before = Array.from({ length: EXPERIMENT_DAYS }, (_, index) => shiftDateStr(start, index - EXPERIMENT_DAYS))
  const pick = (dates: string[]) =>
    nextMorningGroups(dates.map((date): DayFlag => ({ date, did: true })), mornings).withValues
  return {
    state: 'finished',
    comparison: compareGroups(pick(during), pick(before)),
    before: { from: before[0], to: before[before.length - 1] },
    during: { from: during[0], to: during[during.length - 1] },
  }
}
