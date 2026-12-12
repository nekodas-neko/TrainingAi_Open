import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  EXPERIMENT_DAYS,
  INSIGHT_WINDOW_DAYS,
  MIN_DAYS_EACH_SIDE,
  aboveBelowOwnMedian,
  behaviourInsight,
  compareGroups,
  experimentResult,
  morningsByDate,
  nextMorningGroups,
  windowDates,
} from '../behaviour-insights'
import { shiftDateStr, todayInTz } from '../../date-utils'

const run = (from: string, count: number) => Array.from({ length: count }, (_, i) => shiftDateStr(from, i))

describe('compareGroups: the 5-and-5 rule', () => {
  it('shows nothing but the counts under five on either side', () => {
    expect(compareGroups([50, 51, 52, 53], [60, 61, 62, 63, 64, 65])).toEqual({ enough: false, withCount: 4, withoutCount: 6 })
    expect(compareGroups([50, 51, 52, 53, 54], [60, 61, 62, 63])).toEqual({ enough: false, withCount: 5, withoutCount: 4 })
    expect(compareGroups([], [])).toEqual({ enough: false, withCount: 0, withoutCount: 0 })
  })
  it('shows both means, the difference and the counts at exactly five and five', () => {
    expect(MIN_DAYS_EACH_SIDE).toBe(5)
    expect(compareGroups([50, 52, 54, 56, 58], [60, 60, 60, 60, 62])).toEqual({
      enough: true,
      withCount: 5,
      withoutCount: 5,
      withMean: 54,
      withoutMean: 60.4,
      difference: -6.4,
    })
  })
  it('rounds each mean to one decimal for display', () => {
    const result = compareGroups([1, 1, 1, 1, 1.07], [2, 2, 2, 2, 2])
    expect(result.enough && [result.withMean, result.withoutMean]).toEqual([1, 2])
  })
  it('takes the difference from the unrounded means', () => {
    const result = compareGroups([1, 1, 1, 1, 2], [1, 1, 1, 1, 1.04])
    expect(result.enough && result.difference).toBe(0.2)
  })
})

describe('next-morning pairing', () => {
  const mornings = morningsByDate(
    [['2026-12-02', 50], ['2026-12-03', 60], ['2026-12-05', 70]].map(([date, value]) => ({ date: date as string, value: value as number })),
  )
  it('pairs a day with the reading dated the day after it', () => {
    const groups = nextMorningGroups([{ date: '2026-12-01', did: true }, { date: '2026-12-02', did: false }], mornings)
    expect(groups).toEqual({ withValues: [50], withoutValues: [60] })
  })
  it('skips a day whose next morning has no reading, and never zero-fills it', () => {
    const groups = nextMorningGroups([{ date: '2026-12-03', did: true }, { date: '2026-12-04', did: true }], mornings)
    expect(groups).toEqual({ withValues: [70], withoutValues: [] })
  })
  it('skips a day whose behaviour is unknown', () => {
    expect(nextMorningGroups([{ date: '2026-12-01', did: null }], mornings)).toEqual({ withValues: [], withoutValues: [] })
  })
  it('drops missing and non-finite readings instead of keeping them as numbers', () => {
    const map = morningsByDate([
      { date: '2026-12-02', value: null },
      { date: '2026-12-03', value: undefined },
      { date: '2026-12-04', value: Number.NaN },
      { date: '2026-12-05', value: 0 },
    ])
    expect([...map.entries()]).toEqual([['2026-12-05', 0]])
  })
  it('pairs one local day to the next across DST changes, a leap day and a year end', () => {
    // Sydney springs forward on 2026-10-04 (a 23-hour day); New York falls back on 2026-11-01 (25 hours).
    for (const [day, next] of [
      ['2026-10-03', '2026-10-04'],
      ['2026-10-04', '2026-10-05'],
      ['2026-10-31', '2026-11-01'],
      ['2026-11-01', '2026-11-02'],
      ['2028-02-28', '2028-02-29'],
      ['2028-02-29', '2028-03-01'],
      ['2026-12-31', '2027-01-01'],
    ]) {
      const groups = nextMorningGroups([{ date: day, did: true }], new Map([[next, 61]]))
      expect(groups.withValues, `${day} → ${next}`).toEqual([61])
      // And a reading dated the same day, or two days on, is not the next morning.
      expect(nextMorningGroups([{ date: day, did: true }], new Map([[day, 61], [shiftDateStr(next, 1), 62]])).withValues).toEqual([])
    }
  })
})

describe('behaviourInsight over the window', () => {
  const today = '2026-12-12'
  it('uses the last 90 local days only', () => {
    const dates = windowDates(today)
    expect(INSIGHT_WINDOW_DAYS).toBe(90)
    expect(dates).toHaveLength(90)
    expect(dates[0]).toBe('2026-09-14')
    expect(dates[89]).toBe(today)
    const old = run('2026-06-01', 10).map((date) => ({ date, did: true }))
    const mornings = new Map(old.map((day) => [shiftDateStr(day.date, 1), 50]))
    expect(behaviourInsight(old, mornings, today)).toEqual({ enough: false, withCount: 0, withoutCount: 0 })
  })
  it('reports a difference once there are enough days on each side', () => {
    const days = run('2026-11-01', 12).map((date, index) => ({ date, did: index % 2 === 0 }))
    const mornings = new Map(days.map((day) => [shiftDateStr(day.date, 1), day.did ? 55 : 60]))
    expect(behaviourInsight(days, mornings, today)).toEqual({
      enough: true, withCount: 6, withoutCount: 6, withMean: 55, withoutMean: 60, difference: -5,
    })
  })
  it('does not count today’s own morning-after, which has not happened', () => {
    const result = behaviourInsight([{ date: today, did: true }], new Map(), today)
    expect(result).toEqual({ enough: false, withCount: 0, withoutCount: 0 })
  })
})

describe('aboveBelowOwnMedian', () => {
  const today = '2026-12-12'
  it('splits days at the person’s own median and leaves days at the median out', () => {
    const values = [10, 20, 30, 40, 50].map((value, index) => ({ date: shiftDateStr('2026-12-01', index), value }))
    const { days, median } = aboveBelowOwnMedian(values, today)
    expect(median).toBe(30)
    expect(days.map((day) => day.did)).toEqual([false, false, null, true, true])
  })
  it('leaves out days with no value and days older than the window', () => {
    const { days, median } = aboveBelowOwnMedian(
      [{ date: '2026-12-01', value: null }, { date: '2026-01-01', value: 99 }, { date: '2026-12-02', value: 5 }],
      today,
    )
    expect(days.map((day) => day.date)).toEqual(['2026-12-02'])
    expect(median).toBe(5)
  })
  it('has no split when nothing was logged', () => {
    expect(aboveBelowOwnMedian([], today)).toEqual({ days: [], median: null })
  })
})

describe('experimentResult', () => {
  const start = '2026-11-01'
  const mornings = (before: number, during: number) => {
    const map = new Map<string, number>()
    for (let i = -EXPERIMENT_DAYS; i < EXPERIMENT_DAYS; i++) map.set(shiftDateStr(start, i + 1), i < 0 ? before : during)
    return map
  }
  it('is running until 14 days have passed, counting the day', () => {
    expect(experimentResult(start, '2026-11-01', new Map())).toEqual({ state: 'running', day: 1 })
    expect(experimentResult(start, '2026-11-14', new Map())).toEqual({ state: 'running', day: 14 })
    expect(experimentResult('2026-11-20', '2026-11-12', new Map())).toEqual({ state: 'running', day: 0 })
  })
  it('compares the 14 days before with the 14 during, by the same rule and wording of counts', () => {
    const result = experimentResult(start, '2026-11-15', mornings(60, 56))
    expect(result).toEqual({
      state: 'finished',
      comparison: { enough: true, withCount: 14, withoutCount: 14, withMean: 56, withoutMean: 60, difference: -4 },
      before: { from: '2026-10-18', to: '2026-10-31' },
      during: { from: '2026-11-01', to: '2026-11-14' },
    })
  })
  it('skips days with no reading and shows counts only when a side is short', () => {
    const map = mornings(60, 56)
    for (let i = 0; i < 10; i++) map.delete(shiftDateStr(start, i + 1)) // 10 of the 14 "during" mornings missing
    const result = experimentResult(start, '2026-11-15', map)
    expect(result.state === 'finished' && result.comparison).toEqual({ enough: false, withCount: 4, withoutCount: 14 })
  })
  it('stays finished on later days with the same two windows', () => {
    const later = experimentResult(start, '2026-12-12', mornings(60, 56))
    expect(later.state === 'finished' && later.during).toEqual({ from: '2026-11-01', to: '2026-11-14' })
  })
})

describe('the window follows the person’s own local day', () => {
  afterEach(() => vi.useRealTimers())
  it('ends on a different date for two zones at one instant, and pairs the same way in each', () => {
    // 14:30 UTC on 4 Oct 2026: already the 5th in Sydney (daylight time began that morning), still the 4th in Los Angeles.
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-04T14:30:00Z'))
    const sydney = todayInTz('Australia/Sydney')
    const losAngeles = todayInTz('America/Los_Angeles')
    expect([sydney, losAngeles]).toEqual(['2026-10-05', '2026-10-04'])
    expect(windowDates(sydney).at(-1)).toBe('2026-10-05')
    expect(windowDates(losAngeles).at(-1)).toBe('2026-10-04')
    // The 4th's behaviour is paired with the 5th's morning in both, and is in both windows.
    for (const today of [sydney, losAngeles]) {
      const days = [{ date: '2026-10-03', did: true }, { date: '2026-10-04', did: false }]
      const mornings = new Map([['2026-10-04', 61], ['2026-10-05', 64]])
      expect(nextMorningGroups(days.filter((day) => windowDates(today).includes(day.date)), mornings)).toEqual({
        withValues: [61],
        withoutValues: [64],
      })
    }
  })
})
