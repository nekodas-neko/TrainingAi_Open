// #5104: a check-in save writes only the answers it was given. An absent key keeps the stored value,
// an explicit null clears it. Both ways in: POST /api/day-checkin and the sync push.
//
// Runs only against a real local dev Postgres — skips cleanly in CI without one.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'

const USER = '00000000-0000-4000-8000-000000005104'
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: USER, timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

const canRun = !!process.env.DATABASE_URL
const DAY = '2026-07-09'

// The whole rows the released apps send, with made-up values.
const WEB_MORNING = {
  phase: 'morning', perceivedRecovery: null, perceivedRecoveryTouched: false,
  sleepQualityFeel: 3, sleepQualityFeelTouched: false, illnessContext: null,
  vsNormal: null, vsNormalTouched: false, motivation: null, restingSoreness: null, wakeMood: null,
  soreMuscles: [], journal: null,
}
const APP_EVENING = {
  phase: 'evening', physicalTiredness: 3, mentalDrain: 3, barelyMoved: 3, hydration: 4,
  lateHeavyMeal: 3, eveningAnswered: ['hydration'], soreMuscles: ['chest'], journal: null,
}

describe.skipIf(!canRun)('check-in saves leave the rest alone (#5104)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let POST: (req: Request) => Promise<Response>
  let foodDone: (req: import('next/server').NextRequest) => Promise<Response>
  let n = 0

  const stored = async (phase = 'morning') => (await repo.getDayCheckin(USER, DAY, phase))!
  const web = async (body: Record<string, unknown>) => {
    const res = await POST(new Request('http://x/api/day-checkin', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date: DAY, ...body }),
    }))
    expect(res.status).toBe(201)
  }
  const push = async (payload: Record<string, unknown>) => {
    const res = await repo.pushMutations(USER, [{ id: `m-${n++}`, domain: 'day_checkins', date: DAY, payload }])
    expect(res.errors).toEqual([])
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    POST = (await import('@/app/api/day-checkin/route')).POST
    foodDone = (await import('@/app/api/food-logging-complete/route')).POST
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane')
       ON CONFLICT (id) DO NOTHING`, [USER, `checkin-partial-${USER}@example.com`])
  })
  afterAll(async () => { await pool.query(`DELETE FROM day_checkins WHERE user_id = $1`, [USER]) })
  beforeEach(async () => { await pool.query(`DELETE FROM day_checkins WHERE user_id = $1`, [USER]) })

  for (const [name, save] of [['route', web], ['push', push]] as const) {
    describe(name, () => {
      it('keeps every answer a save does not carry', async () => {
        await save({ phase: 'morning', sleepQualityFeel: 2, sleepQualityFeelTouched: true, illnessContext: 'alcohol' })
        await save({ phase: 'morning', vsNormal: 'worse', vsQuestion: 2, vsNormalTouched: true })
        expect(await stored()).toMatchObject({
          sleepQualityFeel: 2, sleepQualityFeelTouched: true, illnessContext: 'alcohol',
          vsNormal: 'worse', vsQuestion: 2, vsNormalTouched: true,
        })
        await save({ phase: 'morning', sleepQualityFeelTouched: false })
        expect(await stored()).toMatchObject({ sleepQualityFeel: 2, sleepQualityFeelTouched: true, vsNormal: 'worse' })
      })

      it('clears what is sent as null, and takes the newest value of an answer', async () => {
        await save({ phase: 'morning', sleepQualityFeel: 2, sleepQualityFeelTouched: true, illnessContext: 'sick' })
        await save({ phase: 'morning', illnessContext: null, sleepQualityFeel: 5, sleepQualityFeelTouched: true })
        expect(await stored()).toMatchObject({ illnessContext: null, sleepQualityFeel: 5 })
        await save({ phase: 'morning', sleepQualityFeel: null, sleepQualityFeelTouched: false })
        expect(await stored()).toMatchObject({ sleepQualityFeel: null, sleepQualityFeelTouched: false })
      })

      it('creates a whole row on the first save of a day, even with no answer', async () => {
        await save({ phase: 'morning', sleepQualityFeelTouched: false })
        expect(await stored()).toMatchObject({
          sleepQualityFeel: null, sleepQualityFeelTouched: false, illnessContext: null, soreMuscles: [], journal: null,
        })
      })

      it('keeps unlisted evening scales, the journal and sore muscles', async () => {
        await save({ phase: 'evening', hydration: 1, mentalDrain: 5, eveningAnswered: ['hydration', 'mentalDrain'], journal: 'A note', soreMuscles: ['chest'] })
        await save({ phase: 'evening', barelyMoved: 4, eveningAnswered: ['barelyMoved'] })
        expect(await stored('evening')).toMatchObject({
          hydration: 1, mentalDrain: 5, barelyMoved: 4, journal: 'A note', soreMuscles: ['chest'],
        })
      })

      it('a morning save leaves the evening answers, and the other way round', async () => {
        await save({ phase: 'evening', hydration: 1, eveningAnswered: ['hydration'] })
        await save({ phase: 'morning', sleepQualityFeel: 4, sleepQualityFeelTouched: true })
        await save({ phase: 'evening', mentalDrain: 2, eveningAnswered: ['mentalDrain'] })
        expect(await stored('evening')).toMatchObject({ hydration: 1, mentalDrain: 2 })
        expect(await stored()).toMatchObject({ sleepQualityFeel: 4, sleepQualityFeelTouched: true })
      })

      it('takes a released app’s whole row as it always has: null clears', async () => {
        await save({ phase: 'morning', sleepQualityFeel: 2, sleepQualityFeelTouched: true, illnessContext: 'sick', vsNormal: 'better', vsNormalTouched: true })
        await save(WEB_MORNING)
        expect(await stored()).toMatchObject({
          sleepQualityFeel: null, sleepQualityFeelTouched: false, illnessContext: null,
          vsNormal: null, vsQuestion: null, vsNormalTouched: null,
        })
        await save({ phase: 'evening', journal: 'A note', mentalDrain: 5, eveningAnswered: ['mentalDrain'] })
        await save(APP_EVENING)
        expect(await stored('evening')).toMatchObject({
          mentalDrain: null, hydration: 4, journal: null, soreMuscles: ['chest'],
        })
      })

      it('two saves racing each keep their own answer', async () => {
        await save({ phase: 'morning', sleepQualityFeelTouched: false })
        await Promise.all([
          save({ phase: 'morning', illnessContext: 'poor_sleep' }),
          save({ phase: 'morning', vsNormal: 'same', vsQuestion: 2, vsNormalTouched: true }),
        ])
        expect(await stored()).toMatchObject({ illnessContext: 'poor_sleep', vsNormal: 'same' })
      })
    })
  }

  it('marking food logging complete writes no answer', async () => {
    await push({ phase: 'evening', hydration: 2, eveningAnswered: ['hydration'], journal: 'A note' })
    const read = repo.getDayCheckin.bind(repo)
    // The check-in lands between the route's read and its write.
    const spy = vi.spyOn(repo, 'getDayCheckin').mockImplementationOnce(async (...args) => {
      const before = await read(...args)
      await push({ phase: 'evening', hydration: 5, eveningAnswered: ['hydration'] })
      return before
    })
    const res = await foodDone(new Request('http://x/api/food-logging-complete', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date: DAY, complete: true }),
    }) as import('next/server').NextRequest)
    spy.mockRestore()
    expect(res.status).toBe(200)
    expect(await stored('evening')).toMatchObject({ hydration: 5, journal: 'A note' })
    expect((await stored('evening')).foodLoggingCompletedAt).not.toBeNull()
  })
})
