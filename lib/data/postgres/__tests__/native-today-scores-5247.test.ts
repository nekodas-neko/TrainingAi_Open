// #5247 — an import later in the day clears only the scores whose inputs it changed, and a day left
// cleared is scored once it is finished. All numbers are made up.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { shiftDateStr } from '@trainingai/shared/date-utils'
import { buildReadinessPayload } from '@/lib/health/readiness-payload'
import { whenBackgroundFinaliseIdle } from '@/lib/health/activity-finalise'
import type { AcceptedHealthConnectRecord } from '@trainingai/shared/validation/health-connect-import'
import type { WorkoutRepository } from '@/lib/data/repository'
import { getPool, ensureSchema } from '../client'
import {
  at, importBatch, newPerson, night, realToday, setClock, steps, storedDays, WATCH,
} from './native-finished-day-scores-5235.helpers'

const url = process.env.DATABASE_URL
const canRun = !!url && ['localhost', '127.0.0.1', '::1'].includes(new URL(url).hostname)
const users: string[] = []
let repo: WorkoutRepository

beforeAll(async () => {
  if (!canRun) return
  await ensureSchema()
  repo = await (await import('@/lib/data')).getRepositoryAsync()
})
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }) })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })
afterAll(async () => {
  if (canRun) await getPool().query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users])
})

const walk = (id: string, day: string, time: string, count: number, tz: string): AcceptedHealthConnectRecord => ({
  id, sourcePackage: WATCH, type: 'Steps', value: count, recordingMethod: 2,
  start: at(day, time, tz), end: at(day, time.replace(/:00$/, ':30'), tz), modifiedAt: at(day, time.replace(/:00$/, ':30'), tz),
})
const shortened = (day: string, tz: string, seed: number, time: string) =>
  ({ ...night(day, tz, seed, { to: '03:00' })[0], modifiedAt: at(day, time, tz) })

async function read(user: string, tz: string) {
  await buildReadinessPayload(user, tz)
  await whenBackgroundFinaliseIdle(user)
}
const stored = async (user: string, day: string) => (await storedDays(user)).find(r => r.day === day)!

/** Eight mornings of import and read; the last is `today`, read at 07:30 with a short walk in. */
async function morningOf(today: string, tz: string) {
  const user = await newPerson(users, tz)
  for (let i = 7; i >= 0; i--) {
    const day = shiftDateStr(today, -i)
    setClock(day, '07:30', tz)
    await importBatch(repo, user, tz, [
      steps(shiftDateStr(day, -1), tz, 5000 + i * 100), walk(`early-${day}`, day, '07:00', 900, tz), ...night(day, tz, 7 - i),
    ])
    await read(user, tz)
  }
  // The morning read keeps no Activity score for a day still under way (#2435), so one is stored
  // here as another writer would have left it.
  await getPool().query('UPDATE oura_daily_derived SET activity_score=21 WHERE user_id=$1 AND day=$2', [user, today])
  const before = await stored(user, today)
  expect(before.sleep).not.toBeNull()
  expect(before.readiness).not.toBeNull()
  return { user, before }
}

async function nextMorning(user: string, today: string, tz: string) {
  const tomorrow = shiftDateStr(today, 1)
  setClock(tomorrow, '07:00', tz)
  await importBatch(repo, user, tz, night(tomorrow, tz, 8))
  return stored(user, today)
}

describe.skipIf(!canRun).each([
  ['Australia/Brisbane', () => realToday('Australia/Brisbane')],
  // The day the clocks go forward, and the day they go back.
  ['Australia/Sydney', () => '2026-10-04'],
  ['America/New_York', () => '2026-11-01'],
])('an import later in the day in %s', (tz, todayOf) => {
  it('keeps the Sleep Score and readiness when only steps arrive', async () => {
    const today = todayOf()
    const { user, before } = await morningOf(today, tz)
    setClock(today, '20:00', tz)
    await importBatch(repo, user, tz, [walk('evening', today, '19:00', 9000, tz)])
    const evening = await stored(user, today)
    expect([evening.sleep, evening.readiness]).toEqual([before.sleep, before.readiness])
    expect(evening.activity).toBeNull()
    const after = await nextMorning(user, today, tz)
    expect([after.sleep, after.readiness]).toEqual([before.sleep, before.readiness])
    expect(after.activity!).toBeGreaterThan(before.activity!)
  }, 60_000)

  it('clears both when the night changes, and scores the day the next morning', async () => {
    const today = todayOf()
    const { user, before } = await morningOf(today, tz)
    setClock(today, '20:00', tz)
    await importBatch(repo, user, tz, [shortened(today, tz, 7, '19:00')])
    const evening = await stored(user, today)
    expect([evening.sleep, evening.readiness]).toEqual([null, null])
    expect(evening.activity).toBe(before.activity)
    const after = await nextMorning(user, today, tz)
    expect(after.sleep).not.toBeNull()
    expect(after.sleep).not.toBe(before.sleep)
    expect(after.readiness).not.toBeNull()
  }, 60_000)
})

describe.skipIf(!canRun)('a reading no score takes, arriving for a night already stored', () => {
  const TZ = 'Australia/Brisbane'
  it.each([
    ['a breathing rate', 'RespiratoryRate', 14],
    ['an oxygen figure', 'OxygenSaturation', 96],
  ] as const)('keeps today\'s scores when it is only %s', async (_, type, value) => {
    const today = realToday(TZ)
    const { user, before } = await morningOf(today, TZ)
    setClock(today, '20:00', TZ)
    await importBatch(repo, user, TZ, [{
      id: 'unscored', sourcePackage: WATCH, type, value, recordingMethod: 2,
      start: at(today, '02:00', TZ), end: at(today, '02:00', TZ), modifiedAt: at(today, '19:00', TZ),
    }])
    const evening = await stored(user, today)
    expect([evening.sleep, evening.readiness]).toEqual([before.sleep, before.readiness])
  }, 60_000)
})

describe.skipIf(!canRun)('a restart between the rebuild and today\'s clear', () => {
  const TZ = 'Australia/Brisbane'
  it('still scores the day from the new night once it is finished', async () => {
    const today = realToday(TZ)
    const { user, before } = await morningOf(today, TZ)
    setClock(today, '20:00', TZ)
    vi.spyOn(repo, 'getOuraDailyDerived').mockRejectedValueOnce(new Error('made-up failure'))
    await importBatch(repo, user, TZ, [shortened(today, TZ, 7, '19:00')])
    expect((await stored(user, today)).sleep).toBe(before.sleep)
    const after = await nextMorning(user, today, TZ)
    expect(after.sleep).not.toBe(before.sleep)
  }, 60_000)
})

describe.skipIf(!canRun)('a read after a clear that never ran', () => {
  const TZ = 'Australia/Brisbane'
  it('keeps the scores it stored through a later import of steps', async () => {
    const today = realToday(TZ)
    const { user, before } = await morningOf(today, TZ)
    setClock(today, '20:00', TZ)
    vi.spyOn(repo, 'getOuraDailyDerived').mockRejectedValueOnce(new Error('made-up failure'))
    await importBatch(repo, user, TZ, [shortened(today, TZ, 7, '19:00')])
    await read(user, TZ)
    const fresh = await stored(user, today)
    expect(fresh.sleep).not.toBe(before.sleep)
    await importBatch(repo, user, TZ, [walk('evening', today, '19:00', 9000, TZ)])
    const later = await stored(user, today)
    expect([later.sleep, later.readiness]).toEqual([fresh.sleep, fresh.readiness])
    const after = await nextMorning(user, today, TZ)
    expect([after.sleep, after.readiness]).toEqual([fresh.sleep, fresh.readiness])
  }, 60_000)
})

describe.skipIf(!canRun)('a day holding a Sleep Score and no readiness', () => {
  const TZ = 'Australia/Brisbane'
  // Today's clear is for our own composite (#2992), so this score stands until a read or the day ends.
  it('is scored from the new night once the day is finished', async () => {
    const today = realToday(TZ)
    const { user, before } = await morningOf(today, TZ)
    await getPool().query(
      `UPDATE oura_daily_derived SET readiness_score=NULL, readiness_source=NULL, readiness_contributors=NULL
        WHERE user_id=$1 AND day=$2`, [user, today])
    setClock(today, '20:00', TZ)
    await importBatch(repo, user, TZ, [shortened(today, TZ, 7, '19:00')])
    expect((await stored(user, today)).sleep).toBe(before.sleep)
    const after = await nextMorning(user, today, TZ)
    expect(after.sleep).not.toBe(before.sleep)
  }, 60_000)
})

describe.skipIf(!canRun)('an import that starts at 23:59 and ends at 00:01', () => {
  const TZ = 'Australia/Brisbane'
  it('scores the day it straddled, from what it brought', async () => {
    const today = realToday(TZ)
    const { user, before } = await morningOf(today, TZ)
    setClock(today, '23:59', TZ)
    const list = repo.listSleepSessions.bind(repo)
    vi.spyOn(repo, 'listSleepSessions').mockImplementationOnce(async (...args) => {
      const rows = await list(...args)
      setClock(shiftDateStr(today, 1), '00:01', TZ)
      return rows
    })
    await importBatch(repo, user, TZ, [shortened(today, TZ, 7, '19:00'), walk('evening', today, '19:00', 9000, TZ)])
    const after = await stored(user, today)
    expect(after.sleep).not.toBeNull()
    expect(after.sleep).not.toBe(before.sleep)
    expect(after.readiness).not.toBeNull()
    expect(after.activity!).toBeGreaterThan(before.activity!)
  }, 60_000)
})

describe.skipIf(!canRun)('a ring wearer whose phone also sends Health Connect, on the day itself', () => {
  const TZ = 'Australia/Brisbane'
  it('keeps every stored score of today', async () => {
    const today = realToday(TZ)
    const user = await newPerson(users, TZ)
    for (let i = 7; i >= 0; i--) {
      const day = shiftDateStr(today, -i)
      setClock(day, '07:30', TZ)
      await getPool().query(
        `INSERT INTO sleep_sessions(user_id,date,oura_id,sleep_start,sleep_end,duration_hours,source_map)
         VALUES($1,$2,$3,$4,$5,$6,'{"duration_hours":"oura_cloud"}')`,
        [user, day, `oura:${day}`, at(shiftDateStr(day, -1), '22:40', TZ), at(day, '06:20', TZ), 7 + (i % 3) * 0.3])
      await getPool().query(
        `INSERT INTO body_metrics(user_id,date,hrv_ms,resting_heart_rate,steps,source_map)
         VALUES($1,$2,$3,$4,1200,'{"hrv_ms":"oura_cloud","resting_heart_rate":"oura_cloud","steps":"oura_cloud"}')`,
        [user, day, 50 + (i % 5), 49 + (i % 3)])
      await read(user, TZ)
    }
    const before = await stored(user, today)
    expect(before.readiness).not.toBeNull()
    setClock(today, '20:00', TZ)
    await importBatch(repo, user, TZ, [
      walk('evening', today, '19:00', 9000, TZ), ...night(today, TZ, 3, { from: '23:10', to: '05:50', hrv: 80 }),
    ])
    expect(await stored(user, today)).toEqual(before)
  }, 60_000)
})
