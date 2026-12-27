// #5235 — without Oura, a finished day keeps its readiness and Sleep Score through the next imports.
// The real import and the real morning read, on a moved clock. All numbers are made up.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { shiftDateStr } from '@trainingai/shared/date-utils'
import { buildReadinessPayload } from '@/lib/health/readiness-payload'
import { whenBackgroundFinaliseIdle } from '@/lib/health/activity-finalise'
import type { WorkoutRepository } from '@/lib/data/repository'
import { getPool, ensureSchema } from '../client'
import {
  importBatch, newPerson, night, realToday, scored, setClock, steps, storedDays,
} from './native-finished-day-scores-5235.helpers'

const url = process.env.DATABASE_URL
const canRun = !!url && ['localhost', '127.0.0.1', '::1'].includes(new URL(url).hostname)
const TZ = 'Australia/Brisbane'
const DAYS = 18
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

async function morningRead(user: string) {
  await buildReadinessPayload(user, TZ)
  await whenBackgroundFinaliseIdle(user)
}

/** Each morning: yesterday's evening steps and last night arrive, then the app is opened. */
async function liveThrough(user: string, days: string[]) {
  for (const [i, day] of days.entries()) {
    setClock(day, '07:30', TZ)
    await importBatch(repo, user, TZ, [steps(shiftDateStr(day, -1), TZ, 4000 + i * 100), ...night(day, TZ, i)])
    await morningRead(user)
  }
}

describe.skipIf(!canRun)('a person with no ring, over eighteen days', () => {
  const lastDay = () => shiftDateStr(realToday(TZ), -1)

  it('keeps every day its readiness and Sleep Score', async () => {
    const days = Array.from({ length: DAYS }, (_, i) => shiftDateStr(lastDay(), i - (DAYS - 1)))
    const user = await newPerson(users, TZ)
    await liveThrough(user, days)
    const held = scored(await storedDays(user))
    expect(held.sleep).toEqual(days)
    expect(held.readiness).toEqual(days)
  }, 60_000)

  it('does not move a stored score when the same records arrive again', async () => {
    const days = Array.from({ length: 6 }, (_, i) => shiftDateStr(lastDay(), i - 5))
    const user = await newPerson(users, TZ)
    await liveThrough(user, days)
    const before = await storedDays(user)
    await importBatch(repo, user, TZ, days.flatMap((day, i) => night(day, TZ, i)))
    const after = await storedDays(user)
    // Today clears for the next read; every finished day is untouched.
    expect(after.slice(0, -1)).toEqual(before.slice(0, -1))
  }, 60_000)
})
