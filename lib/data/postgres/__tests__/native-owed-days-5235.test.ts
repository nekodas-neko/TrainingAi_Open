// #5235 — a day the import changed stays owed until it has been scored. All numbers are made up.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { shiftDateStr } from '@trainingai/shared/date-utils'
import type { WorkoutRepository } from '@/lib/data/repository'
import { getPool, ensureSchema } from '../client'
import {
  at, importBatch, newPerson, night, realToday, scored, setClock, storedDays,
} from './native-finished-day-scores-5235.helpers'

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
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })
afterAll(async () => {
  if (canRun) await getPool().query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users])
})

const days = (n: number) => Array.from({ length: n }, (_, i) => shiftDateStr(realToday(TZ), i - n))
const stored = async (user: string, day: string) => (await storedDays(user)).find(r => r.day === day)!

async function person() {
  setClock(realToday(TZ), '07:00', TZ)
  const all = days(8)
  const user = await newPerson(users, TZ)
  await importBatch(repo, user, TZ, all.flatMap((day, i) => night(day, TZ, i)))
  const day = all[4]
  const shorter = { ...night(day, TZ, 4, { to: '03:00' })[0], modifiedAt: at(day, '12:00', TZ) }
  return { user, day, shorter, before: await stored(user, day) }
}

describe.skipIf(!canRun)('a day whose re-score did not happen', () => {
  it.each([
    ['the scorer threw', 'upsertOuraDailyDerived'],
    ['the process stopped after the rebuild committed', 'getOuraDailyDerived'],
  ] as const)('is scored by the next import with nothing new when %s', async (_, method) => {
    const { user, day, shorter, before } = await person()
    vi.spyOn(repo, method).mockRejectedValueOnce(new Error('made-up failure'))
    await importBatch(repo, user, TZ, [shorter])
    expect((await stored(user, day)).sleep).toBe(before.sleep)
    await importBatch(repo, user, TZ, [])
    expect((await stored(user, day)).sleep).not.toBe(before.sleep)
  }, 60_000)

  it('is cleared by the next import when clearing a deleted night failed', async () => {
    const { user, day, before } = await person()
    vi.spyOn(repo, 'clearNightDerivedScores').mockRejectedValueOnce(new Error('made-up failure'))
    await importBatch(repo, user, TZ, [], [`sleep-${day}`, `hrv-${day}`, `rhr-${day}`])
    expect((await stored(user, day)).sleep).toBe(before.sleep)
    await importBatch(repo, user, TZ, [])
    const gone = await stored(user, day)
    expect([gone.sleep, gone.readiness]).toEqual([null, null])
  }, 60_000)

  it('still scores readiness when the Sleep Score fails, and stays owed for it', async () => {
    const { user, day, shorter, before } = await person()
    const upsert = repo.upsertOuraDailyDerived.bind(repo)
    let failed = false
    vi.spyOn(repo, 'upsertOuraDailyDerived').mockImplementation(async (...args) => {
      if (!failed && (args[2].modelVersions as Record<string, unknown> | undefined)?.sleep) {
        failed = true
        throw new Error('made-up failure')
      }
      return upsert(...args)
    })
    await importBatch(repo, user, TZ, [shorter])
    const once = await stored(user, day)
    expect(failed).toBe(true)
    expect(once.sleep).toBe(before.sleep)
    expect(once.readiness).not.toBe(before.readiness)
    await importBatch(repo, user, TZ, [])
    expect((await stored(user, day)).sleep).not.toBe(before.sleep)
  }, 60_000)

  it('is scored from the night it has again when the night went back after half a re-score', async () => {
    const { user, day, shorter, before } = await person()
    const upsert = repo.upsertOuraDailyDerived.bind(repo)
    let failed = false
    vi.spyOn(repo, 'upsertOuraDailyDerived').mockImplementation(async (...args) => {
      if (!failed && (args[2].modelVersions as Record<string, unknown> | undefined)?.readiness) {
        failed = true
        throw new Error('made-up failure')
      }
      return upsert(...args)
    })
    await importBatch(repo, user, TZ, [shorter])
    expect(failed).toBe(true)
    expect((await stored(user, day)).sleep).not.toBe(before.sleep)
    await importBatch(repo, user, TZ, [{ ...night(day, TZ, 4)[0], modifiedAt: at(day, '13:00', TZ) }])
    const back = await stored(user, day)
    expect([back.sleep, back.readiness]).toEqual([before.sleep, before.readiness])
  }, 60_000)

  it('owes nothing once it has been scored', async () => {
    const { user, shorter } = await person()
    await importBatch(repo, user, TZ, [shorter])
    const { rows } = await getPool().query(
      `SELECT day FROM native_health_projection_days WHERE user_id=$1 AND daily ? 'owed'`, [user])
    expect(rows).toEqual([])
  }, 60_000)
})

describe.skipIf(!canRun)('twelve people importing at once on a pool of ten', () => {
  it('fails nobody and scores every day', async () => {
    setClock(realToday(TZ), '07:00', TZ)
    const week = days(7)
    const people = await Promise.all(Array.from({ length: 12 }, () => newPerson(users, TZ)))
    await Promise.all(people.map(user => importBatch(repo, user, TZ, week.flatMap((day, i) => night(day, TZ, i)))))
    for (const user of people) expect(scored(await storedDays(user))).toEqual({ sleep: week, readiness: week })
  }, 180_000)
})

describe.skipIf(!canRun)('one person\'s imports waiting on their own lock', () => {
  it('leave a slot for someone else', async () => {
    setClock(realToday(TZ), '07:00', TZ)
    const [busy, other] = [await newPerson(users, TZ), await newPerson(users, TZ)]
    let release!: () => void
    let held!: () => void
    const isHeld = new Promise<void>(resolve => { held = resolve })
    const lock = repo.withOuraSleepWriteLock(busy, () => new Promise<void>(resolve => { release = resolve; held() }))
    await isHeld
    const waiting = [1, 2, 3].map(() => repo.rebuildHealthConnect(busy, TZ))
    let timer: NodeJS.Timeout
    const outcome = await Promise.race([
      importBatch(repo, other, TZ, night(shiftDateStr(realToday(TZ), -1), TZ)).then(() => 'imported'),
      new Promise(resolve => { timer = setTimeout(() => resolve('waited'), 8_000) }),
    ])
    clearTimeout(timer!)
    release()
    await Promise.all([lock, ...waiting])
    expect(outcome).toBe('imported')
  }, 60_000)
})
