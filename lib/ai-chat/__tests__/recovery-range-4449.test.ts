// #4449 item 3. `getRecoveryData` reads at most 90 days (both ends counted) and checks both dates as real days.
// A year of it was about 168,000 characters, carried by every later step and turn. The repository is a stub that
// records the dates it is asked for; no model, no database.
import { describe, it, expect } from 'vitest'
import { shiftDateStr } from '@trainingai/shared/date-utils'
import type { WorkoutRepository } from '@/lib/data/repository'
import { buildChatTools } from '@/lib/ai-chat/tools'

const TZ = 'Australia/Brisbane'
const TODAY = '2026-12-09'

function setup() {
  const asked: Array<[string, string]> = []
  const repo = {
    getOuraDaily: async (_u: string, from: string, to: string) => { asked.push([from, to]); return [] },
    listSleepSessions: async () => [],
    listBodyMetrics: async () => [],
    getOuraDailyDerived: async () => [],
    listActivityLogs: async () => [],
    getOuraCloudSwitchDay: async () => null,
  } as unknown as WorkoutRepository
  const tool = buildChatTools(repo, 'u1', TZ, TODAY).getRecoveryData
  const run = (fromDate: string, toDate: string) => tool.execute!({ fromDate, toDate } as never, { toolCallId: 't', messages: [] }) as unknown as Promise<Record<string, unknown>>
  return { asked, run }
}
const span = (from: string, days: number) => [from, shiftDateStr(from, days - 1)] as const

describe('getRecoveryData range', () => {
  it('serves 90 days, both ends counted, and reads that range', async () => {
    const { asked, run } = setup()
    const [from, to] = span('2026-09-10', 90)
    expect(to).toBe('2026-12-08')
    const out = await run(from, to)
    expect(out).not.toHaveProperty('error')
    expect(out).toHaveProperty('daily')
    expect(asked).toEqual([[from, to]])
  })

  it('refuses 91 days with an error that names the limit, and reads nothing', async () => {
    const { asked, run } = setup()
    const [from, to] = span('2026-09-09', 91)
    const out = await run(from, to)
    expect(out).toEqual({ error: 'That range is 91 days; recovery data reads at most 90. Ask for a shorter range.' })
    expect(asked).toEqual([])
  })

  it('refuses a 365-day span cleanly, never throwing', async () => {
    const { asked, run } = setup()
    const [from, to] = span('2025-12-10', 365)
    await expect(run(from, to)).resolves.toEqual({ error: 'That range is 365 days; recovery data reads at most 90. Ask for a shorter range.' })
    expect(asked).toEqual([])
  })

  it('takes slash dates, and reads them in the dash form the repository keys by', async () => {
    const { asked, run } = setup()
    const out = await run('2026/09/10', '2026/12/08')
    expect(out).toHaveProperty('daily')
    expect(asked).toEqual([['2026-09-10', '2026-12-08']])
    expect(await run('2026/09/09', '2026-12-08')).toHaveProperty('error')
  })

  it('refuses a date that is not a real day, and one that is not a date, as an error', async () => {
    const { asked, run } = setup()
    for (const [f, t] of [['2026-02-31', '2026-03-01'], ['2026-13-01', '2026-12-01'], ['yesterday', '2026-12-01'], ['2026-12-01', '']]) {
      expect(await run(f, t)).toEqual({ error: 'fromDate and toDate must be real days, YYYY-MM-DD.' })
    }
    expect(asked).toEqual([])
  })

  it('a day, a week and a month are served as before', async () => {
    const { asked, run } = setup()
    for (const n of [1, 7, 30]) expect(await run(...span('2026-11-01', n))).toHaveProperty('daily')
    expect(asked).toHaveLength(3)
  })
})
