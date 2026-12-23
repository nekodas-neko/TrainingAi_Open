// #5019: readiness is the figure the app shows: its own score, on the current scale.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { liveReadinessByDayOnCurrentScale } from '@trainingai/shared/health/live-readiness'
import { getRepository } from '@/lib/data'
import { call, makeAccount, makeKey, raw } from './helpers'

const canRun = !!process.env.DATABASE_URL?.includes('localhost')
const USER = '00000000-0000-4000-8000-0000000501a9'
const d = (back: number) => shiftDateStr(todayInTz('Australia/Brisbane'), -back)

// An old-scale day: each re-centred contributor sat at its old centre.
const OLD = { restingHeartRate: { score: 50, input: 0, gap: null }, hrvBalance: { score: 50, input: 0, gap: null }, sleepBalance: { score: 50, input: 0, gap: null } }
const NOTHING = Object.fromEntries(['restingHeartRate', 'hrvBalance', 'temperature', 'sleepBalance']
  .map(k => [k, { score: 50, input: null, gap: 'no_input' }]))

describe.skipIf(!canRun)('readiness from the assistant connection', () => {
  let key: string

  beforeAll(async () => {
    await makeAccount(USER)
    const rows: [number, number | null, object | null, string, string | null][] = [
      [1, 80, {}, 'ble-derived', 'v18:made-up'],
      [2, 50, OLD, 'ble-derived', 'v17:made-up'],
      [3, null, NOTHING, 'generic-derived', 'v18:made-up'],
      [4, 33, null, 'oura-cloud', null],
    ]
    for (const [back, score, contributors, source, version] of rows) {
      await raw(
        `INSERT INTO oura_daily_derived (user_id, day, readiness_score, readiness_contributors, readiness_source, model_versions)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [USER, d(back), score, contributors && JSON.stringify(contributors), source, version && JSON.stringify({ readiness: version })])
    }
    key = (await makeKey(USER)).key
  })

  afterAll(async () => { await raw(`DELETE FROM users WHERE id = $1`, [USER]) })

  const appValues = async () => liveReadinessByDayOnCurrentScale(await (await getRepository()).getOuraDailyDerived(USER, d(9), d(0)))

  it('gives each day as the app shows it, and says why one has none', async () => {
    const app = await appValues()
    expect(app.get(d(2))).toBeGreaterThan(50)
    const { data } = await call(key, 'sleep_and_recovery')
    const byDate = Object.fromEntries(data.records.map((r: { date: string }) => [r.date, r]))
    expect(byDate[d(1)].estimated_readiness_score).toBe(80)
    expect(byDate[d(2)].estimated_readiness_score).toBe(app.get(d(2)))
    expect(byDate[d(3)]).toMatchObject({ estimated_readiness_score: null, estimated_readiness_score_missing_because: 'withheld: too few inputs that night' })
    expect(byDate[d(4)]).toMatchObject({ estimated_readiness_score: null, estimated_readiness_score_missing_because: "the stored score is not this app's own" })
  })

  it('averages the same figures, and counts the days left out', async () => {
    const app = await appValues()
    const { data } = await call(key, 'sleep_and_recovery', { group: 'month' })
    const values = data.records.flatMap((r: { period_start: string; estimated_readiness_score: number | null }) => {
      const days = [...app].filter(([day]) => day.slice(0, 7) === r.period_start.slice(0, 7)).map(([, v]) => v)
      if (!days.length) return []
      expect(r.estimated_readiness_score).toBe(Math.round(days.reduce((a, b) => a + b, 0) / days.length * 100) / 100)
      return days
    })
    expect(values).toHaveLength(2)
    const left = data.records.map((r: { readiness_days_without_score?: Record<string, number> }) => Object.values(r.readiness_days_without_score ?? {}))
    expect(left.flat().reduce((a: number, b: number) => a + b, 0)).toBe(2)
  })
})
