// #5019: a long range is read in a handful of queries, and a batched week or month still gives the
// app's own figures.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import pg from 'pg'
import { dateStrMidnightInTz, shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
import { getRepository } from '@/lib/data'
import { call, makeAccount, makeKey, raw } from './helpers'

const canRun = !!process.env.DATABASE_URL?.includes('localhost')
const USER = '00000000-0000-4000-8000-0000000501ae'
const TZ = 'Australia/Brisbane'
const d = (back: number) => shiftDateStr(todayInTz(TZ), -back)

describe.skipIf(!canRun)('long ranges', () => {
  let key: string

  beforeAll(async () => {
    await makeAccount(USER)
    // Thirty weeks, one workout each.
    for (let back = 1; back < 210; back += 7) {
      const start = new Date(`${d(back)}T12:00:00+10:00`)
      const ws = await raw(`INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at) VALUES ($1, 'Lower', $2, $3) RETURNING id`,
        [USER, start, new Date(start.getTime() + 45 * 60_000)])
      const el = await raw(
        `INSERT INTO exercise_logs (workout_session_id, exercise_name, volume, muscle_groups, logged_at) VALUES ($1, 'Madeup Squat', 500, ARRAY['Quads'], $2) RETURNING id`,
        [ws.rows[0].id, start])
      await raw(`INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps) VALUES ($1, 1, 100, 5)`, [el.rows[0].id])
    }
    key = (await makeKey(USER)).key
  })

  afterAll(async () => { await raw(`DELETE FROM users WHERE id = $1`, [USER]) })

  async function queries(name: string, args: Record<string, unknown>) {
    const spy = vi.spyOn(pg.Client.prototype, 'query')
    const res = await call(key, name, args)
    const n = spy.mock.calls.length
    spy.mockRestore()
    expect(res.isError, res.text).toBe(false)
    return { n, data: res.data }
  }

  it.each(['week', 'month'])('totals food by %s over ten years without a query per month', async group => {
    expect((await queries('nutrition_totals', { group })).n).toBeLessThan(20)
  })

  it('totals 26 weeks in a handful of queries, as the app\'s own reads do week by week', async () => {
    const { n, data } = await queries('training_summary', { limit: 26 })
    expect(data.periods).toHaveLength(26)
    expect(n).toBeLessThan(20)
    const repo = await getRepository()
    for (const period of [data.periods[0], data.periods[25]]) {
      const next = shiftDateStr(period.period_start, 7)
      const totals = await repo.getYearReviewTotals(USER, dateStrMidnightInTz(period.period_start, TZ), dateStrMidnightInTz(next, TZ))
      expect(period).toMatchObject({
        sessions: totals.sessionCount, sets: totals.totalSets, volume_kg: totals.totalVolumeKg, training_minutes: Math.round(totals.totalMinutes),
        weighted_sets_by_muscle: await repo.getSetsByMuscleInWindow(USER, period.period_start, shiftDateStr(next, -1), TZ),
      })
    }
  })

  it('gives the same weighted sets by month', async () => {
    const { data } = await queries('training_summary', { group: 'month', limit: 1 })
    const start = data.periods[0].period_start
    expect(data.periods[0].weighted_sets_by_muscle)
      .toEqual(await (await getRepository()).getSetsByMuscleInWindow(USER, start, shiftDateStr(start, 31), TZ))
  })
})
