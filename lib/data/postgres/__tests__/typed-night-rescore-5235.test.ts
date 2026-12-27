// #5235 — a night typed late, or edited, scores its own day. All numbers are made up.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { shiftDateStr } from '@trainingai/shared/date-utils'
import { buildReadinessPayload } from '@/lib/health/readiness-payload'
import { whenBackgroundFinaliseIdle } from '@/lib/health/activity-finalise'
import type { WorkoutRepository } from '@/lib/data/repository'
import { getPool, ensureSchema } from '../client'
import {
  at, importBatch, newPerson, night, realToday, scored, setClock, storedDays,
} from './native-finished-day-scores-5235.helpers'

const url = process.env.DATABASE_URL
const canRun = !!url && ['localhost', '127.0.0.1', '::1'].includes(new URL(url).hostname)
const TZ = 'America/New_York'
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

const type = (user: string, day: string, from = '22:30', to = '06:30') => {
  const sleepStart = new Date(at(shiftDateStr(day, -1), from, TZ))
  const sleepEnd = new Date(at(day, to, TZ))
  const hours = Math.round((sleepEnd.getTime() - sleepStart.getTime()) / 36_000) / 100
  return repo.saveManualSleepNight(user, { date: day, sleepStart, sleepEnd, durationHours: hours, timeInBedHours: hours })
}
const sleepOn = async (user: string, day: string) => (await storedDays(user)).find(r => r.day === day)?.sleep ?? null
// Read once, from the real clock: the tests below move it.
const TODAY = realToday(TZ)
const today = () => TODAY
const ago = (n: number) => shiftDateStr(TODAY, -n)
async function person() {
  const user = await newPerson(users, TZ)
  setClock(today(), '12:00', TZ)
  return user
}

describe.skipIf(!canRun)('typed nights only', () => {
  it('scores a night typed for an earlier day', async () => {
    const user = await person()
    await type(user, ago(3))
    expect(await sleepOn(user, ago(3))).not.toBeNull()
  })

  it('scores it again on each of two edits', async () => {
    const user = await person()
    await type(user, ago(2))
    const first = await sleepOn(user, ago(2))
    await type(user, ago(2), '01:00', '05:00')
    const once = await sleepOn(user, ago(2))
    expect(once).not.toBe(first)
    await type(user, ago(2), '22:00', '07:00')
    expect(await sleepOn(user, ago(2))).not.toBe(once)
  })

  it('scores one typed for a day older than the re-score window', async () => {
    const user = await person()
    await type(user, ago(20))
    expect(await sleepOn(user, ago(20))).not.toBeNull()
  })

  it('keeps every other day, and clears the score of a deleted night', async () => {
    const user = await person()
    const days = [ago(4), ago(3), ago(2)]
    const ids: string[] = []
    for (const day of days) ids.push((await type(user, day)).id!)
    expect(scored(await storedDays(user)).sleep).toEqual(days)
    await repo.deleteManualSleepNight(user, ids[1])
    expect(scored(await storedDays(user)).sleep).toEqual([days[0], days[2]])
  })

  it('scores the night the clocks changed', async () => {
    const user = await newPerson(users, TZ)
    setClock('2026-11-03', '12:00', TZ)
    await type(user, '2026-11-01')
    expect(await sleepOn(user, '2026-11-01')).not.toBeNull()
  })
})

describe.skipIf(!canRun)('typed nights beside Health Connect', () => {
  it('keeps both kinds of day, and a typed night the watch already recorded changes nothing', async () => {
    const user = await newPerson(users, TZ)
    for (const n of [4, 3]) {
      setClock(ago(n), '07:30', TZ)
      await importBatch(repo, user, TZ, night(ago(n), TZ, n))
      await buildReadinessPayload(user, TZ)
      await whenBackgroundFinaliseIdle(user)
    }
    setClock(today(), '12:00', TZ)
    const before = await storedDays(user)
    await type(user, ago(3), '23:30', '05:00')
    expect(await storedDays(user)).toEqual(before)
    await type(user, ago(2))
    expect(scored(await storedDays(user)).sleep).toEqual([ago(4), ago(3), ago(2)])
  })
})
