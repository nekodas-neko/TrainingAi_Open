// #4256: the digest's week starts were `local midnight − k × 86 400 000`. On the Monday after the
// clocks go forward the recap week's start lands at 23:00 on the Sunday before it, and the week key
// (`isoWeekKey`, formatted from that instant) names a Sunday instead of the Monday that opens the
// week. The weeks must start on local Mondays, at local midnight, whatever the change did to the
// day count between them.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ calls: [] as { name: string; args: unknown[] }[] }))
vi.mock('@/lib/data', () => {
  const repo = new Proxy({}, {
    get: (_t, name: string) => name === 'then' ? undefined : async (...args: unknown[]) => {
      state.calls.push({ name, args })
      return name === 'getOuraCloudSwitchDay' ? null : []
    },
  })
  return { getRepository: async () => repo }
})

import { computeWeeklyDigestMetrics } from '@/app/api/weekly-digest/metrics'

// Each clock is local midday on the Monday after the clocks went forward (Brisbane has no change).
const CASES = [
  { tz: 'America/New_York', now: '2026-03-09T12:00:00-04:00', key: '2026-03-02', prior: '2026-02-23', end: '2026-03-08', current: '2026-03-09' },
  { tz: 'Australia/Sydney', now: '2026-10-05T12:00:00+11:00', key: '2026-09-28', prior: '2026-09-21', end: '2026-10-04', current: '2026-10-05' },
  { tz: 'Australia/Brisbane', now: '2026-03-09T12:00:00+10:00', key: '2026-03-02', prior: '2026-02-23', end: '2026-03-08', current: '2026-03-09' },
]
const localDate = (d: Date, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d)
const localClock = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)

describe.each(CASES)('weekly digest week starts — $tz', ({ tz, now, key, prior, end, current }) => {
  beforeEach(() => {
    state.calls = []
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(now))
  })
  afterEach(() => vi.useRealTimers())

  it('keys the recap week by its Monday and starts every window at local midnight', async () => {
    const { isoWeekKey } = await computeWeeklyDigestMetrics('u-4256', tz)
    expect(isoWeekKey).toBe(key)

    const call = (name: string) => state.calls.find(c => c.name === name)!.args
    const priorStart = call('getWorkoutSessionsFrom')[1] as Date
    expect(localDate(priorStart, tz)).toBe(prior)
    expect(localClock(priorStart, tz)).toBe('00:00')

    const [, recapStart, recapEnd] = call('listRecentPersonalRecords') as [string, Date, Date]
    expect(localDate(recapStart, tz)).toBe(key)
    expect(localClock(recapStart, tz)).toBe('00:00')
    expect(localDate(recapEnd, tz)).toBe(current)
    expect(localClock(recapEnd, tz)).toBe('00:00')

    expect(call('listBodyMetrics').slice(1)).toEqual([prior, end])
  })
})
