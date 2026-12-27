// #5235 — a ring wearer whose phone also sends Health Connect: every finished day's stored scores are
// the same before and after the imports. All numbers are made up.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { shiftDateStr } from '@trainingai/shared/date-utils'
import { buildReadinessPayload } from '@/lib/health/readiness-payload'
import { whenBackgroundFinaliseIdle } from '@/lib/health/activity-finalise'
import type { WorkoutRepository } from '@/lib/data/repository'
import { getPool, ensureSchema } from '../client'
import { at, importBatch, newPerson, night, realToday, setClock, steps } from './native-finished-day-scores-5235.helpers'

const url = process.env.DATABASE_URL
const canRun = !!url && ['localhost', '127.0.0.1', '::1'].includes(new URL(url).hostname)
const TZ = 'Australia/Brisbane'
const users: string[] = []
let repo: WorkoutRepository

beforeAll(async () => {
  if (!canRun) return
  await ensureSchema()
  repo = await (await import('@/lib/data')).getRepositoryAsync()
})
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }) })
afterEach(() => { vi.useRealTimers() })
afterAll(async () => {
  if (canRun) await getPool().query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users])
})

async function ouraNight(user: string, day: string, i: number) {
  await getPool().query(
    `INSERT INTO sleep_sessions(user_id,date,oura_id,sleep_start,sleep_end,duration_hours,source_map)
     VALUES($1,$2,$3,$4,$5,$6,'{"duration_hours":"oura_cloud"}')`,
    [user, day, `oura:${day}`, at(shiftDateStr(day, -1), '22:40', TZ), at(day, '06:20', TZ), 7 + (i % 3) * 0.3])
  await getPool().query(
    `INSERT INTO body_metrics(user_id,date,hrv_ms,resting_heart_rate,source_map)
     VALUES($1,$2,$3,$4,'{"hrv_ms":"oura_cloud","resting_heart_rate":"oura_cloud"}')`,
    [user, day, 50 + (i % 5), 49 + (i % 3)])
}

const stored = async (user: string, before: string) => (await getPool().query(
  `SELECT day::text AS day, readiness_score, readiness_contributors, readiness_source, sleep_score,
          sleep_contributors, activity_score, activity_contributors, model_versions, updated_at
     FROM oura_daily_derived WHERE user_id=$1 AND day<$2 ORDER BY day`, [user, before])).rows

describe.skipIf(!canRun)('a ring wearer who also sends Health Connect', () => {
  it('has the same stored scores on every finished day, before and after', async () => {
    const today = realToday(TZ)
    const days = Array.from({ length: 18 }, (_, i) => shiftDateStr(today, i - 18))
    const user = await newPerson(users, TZ)
    for (const [i, day] of days.entries()) {
      setClock(day, '07:30', TZ)
      await ouraNight(user, day, i)
      await buildReadinessPayload(user, TZ)
      await whenBackgroundFinaliseIdle(user)
    }
    setClock(today, '07:00', TZ)
    const before = await stored(user, today)
    expect(before.filter(r => r.readiness_score != null).length).toBeGreaterThanOrEqual(17)

    // The phone's whole history arrives: its own cut of each night, different readings, steps.
    await importBatch(repo, user, TZ, days.flatMap((day, i) => [
      steps(day, TZ, 9000 + i), ...night(day, TZ, i + 2, { from: '23:10', to: '05:50', hrv: 80 }),
    ]))
    expect(await stored(user, today)).toEqual(before)
  }, 90_000)
})
