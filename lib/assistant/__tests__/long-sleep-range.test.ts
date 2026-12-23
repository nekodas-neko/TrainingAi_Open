// #5019: weekly sleep means look each day's week up a fixed number of times. Once per week asked for
// as well, ten years of nights held the whole server for over twenty seconds.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { todayInTz, shiftDateStr, weekStartForDay } from '@trainingai/shared/date-utils'
import { call, makeAccount, makeKey, raw } from './helpers'

vi.mock('@trainingai/shared/date-utils', async original => {
  const real = await original<typeof import('@trainingai/shared/date-utils')>()
  return { ...real, weekStartForDay: vi.fn(real.weekStartForDay) }
})

const canRun = !!process.env.DATABASE_URL?.includes('localhost')
const USER = '00000000-0000-4000-8000-0000000501b1'
const DAYS = 210

describe.skipIf(!canRun)('weekly sleep means over a long range', () => {
  let key: string

  beforeAll(async () => {
    await makeAccount(USER)
    const today = todayInTz('Australia/Brisbane')
    const days = Array.from({ length: DAYS }, (_, i) => shiftDateStr(today, -1 - i))
    // Another source's score on every day, so every day has a reading and no readiness.
    await raw(
      `INSERT INTO oura_daily_derived (user_id, day, readiness_score, readiness_source) SELECT $1, unnest($2::date[]), 33, 'oura-cloud'`,
      [USER, days])
    key = (await makeKey(USER)).key
  })

  afterAll(async () => { await raw(`DELETE FROM users WHERE id = $1`, [USER]) })

  it('does not go back over every day for every week', async () => {
    vi.mocked(weekStartForDay).mockClear()
    const { data } = await call(key, 'sleep_and_recovery', { group: 'week' })
    const calls = vi.mocked(weekStartForDay).mock.calls.length
    const counted = data.records.flatMap((r: { readiness_days_without_score: Record<string, number> }) => Object.values(r.readiness_days_without_score))
    expect(counted.reduce((a: number, b: number) => a + b, 0)).toBe(DAYS)
    expect(calls).toBeGreaterThanOrEqual(DAYS)
    expect(calls).toBeLessThanOrEqual(DAYS * 3)
  })
})
