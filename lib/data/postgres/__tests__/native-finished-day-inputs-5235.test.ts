// #5235 — what an import may and may not change on a finished day. All numbers are made up.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { shiftDateStr } from '@trainingai/shared/date-utils'
import { buildReadinessPayload } from '@/lib/health/readiness-payload'
import { whenBackgroundFinaliseIdle } from '@/lib/health/activity-finalise'
import type { AcceptedHealthConnectRecord } from '@trainingai/shared/validation/health-connect-import'
import type { WorkoutRepository } from '@/lib/data/repository'
import { getPool, ensureSchema } from '../client'
import {
  at, importBatch, newPerson, night, realToday, scored, setClock, steps, storedDays, WATCH,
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
afterEach(() => { vi.useRealTimers() })
afterAll(async () => {
  if (canRun) await getPool().query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users])
})

async function liveThrough(user: string, days: string[], tz = TZ) {
  for (const [i, day] of days.entries()) {
    setClock(day, '07:30', tz)
    await importBatch(repo, user, tz, [steps(shiftDateStr(day, -1), tz, 4000 + i * 100), ...night(day, tz, i)])
    await buildReadinessPayload(user, tz)
    await whenBackgroundFinaliseIdle(user)
  }
}
const run = (last: string, n: number) => Array.from({ length: n }, (_, i) => shiftDateStr(last, i - (n - 1)))
const byDay = async (user: string) => new Map((await storedDays(user)).map(r => [r.day, r]))

describe.skipIf(!canRun)('a finished day after a later import', () => {
  const yesterday = () => shiftDateStr(realToday(TZ), -1)
  const person = async (length = 8) => {
    const days = run(yesterday(), length)
    const user = await newPerson(users, TZ)
    await liveThrough(user, days)
    setClock(realToday(TZ), '07:00', TZ)
    return { user, days, day: days[4] }
  }

  it('keeps readiness and Sleep Score when only its steps change, and re-scores its activity', async () => {
    const { user, day } = await person()
    const before = (await byDay(user)).get(day)!
    await importBatch(repo, user, TZ, [steps(day, TZ, 14000, 'walk')])
    const after = (await byDay(user)).get(day)!
    expect([after.readiness, after.sleep]).toEqual([before.readiness, before.sleep])
    expect(after.activity!).toBeGreaterThan(before.activity!)
  }, 60_000)

  it('scores readiness again when its HRV changes, and keeps the Sleep Score', async () => {
    // Long enough for HRV to have its own normal (14 nights), or a new value moves nothing.
    const { user, days } = await person(19)
    const day = days[17]
    const before = (await byDay(user)).get(day)!
    await importBatch(repo, user, TZ, [{
      id: `hrv-${day}`, sourcePackage: WATCH, type: 'HeartRateVariabilityRmssd', value: 90, recordingMethod: 2,
      start: at(day, '02:00', TZ), end: at(day, '02:00', TZ), modifiedAt: at(day, '09:00', TZ),
    }])
    const after = (await byDay(user)).get(day)!
    expect(after.readiness).not.toBeNull()
    expect(after.readiness).not.toBe(before.readiness)
    expect(after.sleep).toBe(before.sleep)
  }, 60_000)

  it('follows a night edited twice, and clears it when the night is deleted', async () => {
    const { user, day, days } = await person()
    const first = (await byDay(user)).get(day)!
    const record = (to: string, edit: number) => ({
      ...night(day, TZ, 4, { to })[0], modifiedAt: at(day, `1${edit}:00`, TZ),
    })
    await importBatch(repo, user, TZ, [record('04:00', 0)])
    const once = (await byDay(user)).get(day)!
    expect(once.sleep).not.toBe(first.sleep)
    await importBatch(repo, user, TZ, [record('07:15', 1)])
    const twice = (await byDay(user)).get(day)!
    expect(twice.sleep).not.toBe(once.sleep)
    expect(twice.readiness).not.toBeNull()
    await importBatch(repo, user, TZ, [], [`sleep-${day}`, `hrv-${day}`, `rhr-${day}`])
    const gone = (await byDay(user)).get(day)!
    expect([gone.sleep, gone.readiness]).toEqual([null, null])
    const others = await byDay(user)
    for (const other of days.filter(d => d !== day)) expect(others.get(other)!.sleep).not.toBeNull()
  }, 60_000)

  const activity = async (user: string) => (await storedDays(user)).map(r => [r.day, r.activity])

  // A new step goal would move any day scored again, so it shows which days were.
  it.each([
    ['a weight record dated 14 days ago', (day: string): AcceptedHealthConnectRecord => ({
      id: 'late-weight', sourcePackage: WATCH, type: 'Weight', value: 70, recordingMethod: 2,
      start: at(day, '07:00', TZ), end: at(day, '07:00', TZ), modifiedAt: at(day, '07:00', TZ),
    })],
    ['steps for a day older than the re-score window', (day: string) => steps(day, TZ, 14000, 'late-walk')],
  ])('moves no stored Activity score after importing %s', async (_, record) => {
    const { user, days } = await person(16)
    const old = days[2] // 14 days before today
    await repo.updateUserGoals(user, { stepsGoal: 4000 })
    const before = await activity(user)
    expect((await byDay(user)).get(old)!.activity).not.toBeNull()
    await importBatch(repo, user, TZ, [record(old)])
    expect(await activity(user)).toEqual(before)
  }, 120_000)

  it('scores a week that arrives late, and nothing older', async () => {
    const user = await newPerson(users, TZ)
    setClock(realToday(TZ), '07:00', TZ)
    const days = run(yesterday(), 12)
    await importBatch(repo, user, TZ, days.flatMap((day, i) => night(day, TZ, i)))
    expect(scored(await storedDays(user))).toEqual({ sleep: days.slice(-7), readiness: days.slice(-7) })
  }, 60_000)
})

describe.skipIf(!canRun).each([
  // The clocks go back on the morning of 1 November 2026, in a zone west of UTC.
  ['America/New_York', '2026-11-01'],
  // And forward on 4 October 2026, in a zone east of it.
  ['Australia/Sydney', '2026-10-04'],
  ['America/Los_Angeles', '2026-09-15'],
])('a person in %s around %s', (tz, change) => {
  it('keeps every day its scores', async () => {
    const days = run(shiftDateStr(change, 2), 5)
    const user = await newPerson(users, tz)
    await liveThrough(user, days, tz)
    expect(scored(await storedDays(user))).toEqual({ sleep: days, readiness: days })
  }, 60_000)
})
