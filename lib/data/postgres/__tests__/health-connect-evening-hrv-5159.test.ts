// #5159: night HRV recorded before local midnight reaches its night when it arrives late or is deleted,
// and the day the night ends is scored again only when that value changes (#5235). All numbers are made up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { getDb, getPool, ensureSchema } from '../client'
import { applyHealthConnectBatch } from '../slices/health-connect'
import { applyAppleHealthBatch, rebuildAppleHealth } from '../slices/apple-health'
import type { AcceptedHealthConnectRecord } from '@trainingai/shared/validation/health-connect-import'
import type { AppleImportBatch } from '@trainingai/shared/validation/apple-health-import'
import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
import { buildDayAudit } from '@trainingai/shared/health/score-audit/build-day-audit'
import type { WorkoutRepository } from '@/lib/data/repository'

const url = process.env.DATABASE_URL
const canRun = !!url && ['localhost', '127.0.0.1', '::1'].includes(new URL(url).hostname)
const TZ = 'Australia/Brisbane'
const WATCH = 'com.test.watch'
const PAD = 'com.test.pad'
const users: string[] = []

// Recent days, so their stored scores are ones an import scores again.
const MORNING = shiftDateStr(todayInTz(TZ), -3)
const EVENING = shiftDateStr(MORNING, -1)
const at = (day: string, time: string) => `${day}T${time}:00+10:00`

let db: ReturnType<typeof getDb>
let repo: WorkoutRepository
async function person() {
  const user = randomUUID()
  users.push(user)
  await getPool().query('INSERT INTO users(id,email) VALUES($1,$2)', [user, `${user}@example.invalid`])
  return user
}
/** Both mornings' HRV as stored, and whether each day still has the score seeded on it. */
const hrv = async (user: string) => (await getPool().query(
  `SELECT date::text AS date, hrv_ms, source_map->>'hrv_ms' AS source FROM body_metrics
    WHERE user_id=$1 AND hrv_ms IS NOT NULL ORDER BY date`, [user])).rows
const seedScore = (user: string, day = MORNING) => getPool().query(
  `INSERT INTO oura_daily_derived(user_id,day,readiness_score,readiness_source) VALUES($1,$2,70,'generic-derived')
    ON CONFLICT (user_id,day) DO UPDATE SET readiness_score=70, readiness_source='generic-derived'`, [user, day])
const score = async (user: string, day = MORNING) => (await getPool().query(
  'SELECT readiness_score FROM oura_daily_derived WHERE user_id=$1 AND day=$2', [user, day])).rows[0].readiness_score
/** The finished-day scorer's own answer for the day, from what is stored now. */
const rescored = async (user: string) => (await buildDayAudit({ repo, userId: user, date: MORNING, tz: TZ }))
  .pillars.find(p => p.pillar === 'readiness')!.persist!.score
/** A night HRV a higher-ranked source already holds. */
const ringHrv = (user: string) => getPool().query(
  `INSERT INTO body_metrics(user_id,date,hrv_ms,source_map) VALUES($1,$2,60,'{"hrv_ms":"oura_ble"}')`, [user, MORNING])

beforeAll(async () => {
  if (!canRun) return
  await ensureSchema()
  db = getDb()
  repo = await (await import('@/lib/data')).getRepositoryAsync()
})
afterAll(async () => {
  if (canRun) await getPool().query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users])
})

describe.skipIf(!canRun)('Health Connect HRV recorded before local midnight', () => {
  const base = (id: string, sourcePackage: string, start: string, end = start) =>
    ({ id, sourcePackage, start, end, recordingMethod: 2, modifiedAt: end })
  const sleep: AcceptedHealthConnectRecord =
    { ...base('night', WATCH, at(EVENING, '22:00'), at(MORNING, '06:00')), type: 'SleepSession', stages: [] }
  const reading = (id: string, when: string, value: number, app = WATCH): AcceptedHealthConnectRecord =>
    ({ ...base(id, app, when), type: 'HeartRateVariabilityRmssd', value })
  const evening = reading('evening', at(EVENING, '23:00'), 45)

  async function rebuild(user: string) {
    // Through the repository: the re-score after a rebuild is its half (#5235).
    while (((await repo.rebuildHealthConnect(user, TZ)) as { pending?: boolean }).pending);
  }
  async function send(user: string, records: AcceptedHealthConnectRecord[], deleted: string[] = []) {
    await applyHealthConnectBatch(db, user, { records, deleted }, TZ)
    await rebuild(user)
  }
  const night = [{ date: MORNING, hrv_ms: 45, source: 'health_connect_native' }]
  // A second reading the day is scored on, so it can still be scored once the HRV is gone.
  const resting: AcceptedHealthConnectRecord =
    { ...base('resting', WATCH, at(MORNING, '03:00')), type: 'RestingHeartRate', value: 55 }

  it('reaches its night when it arrives after the sleep, and the day is rescored', async () => {
    const user = await person()
    await send(user, [sleep, resting])
    await seedScore(user)
    await send(user, [evening])
    expect(await hrv(user)).toEqual(night)
    expect(await score(user)).toBe(await rescored(user))
    expect(await score(user)).not.toBe(70)
  })

  it('leaves its night with its record, and the day is rescored', async () => {
    const user = await person()
    await send(user, [sleep, resting, evening])
    expect(await hrv(user)).toEqual(night)
    await seedScore(user)
    await send(user, [], ['evening'])
    expect(await hrv(user)).toEqual([])
    expect(await score(user)).toBe(await rescored(user))
    expect(await score(user)).not.toBe(70)
  })

  it('rebuilds to what a first import gives', async () => {
    const late = await person()
    await send(late, [sleep])
    await send(late, [evening])
    const atOnce = await person()
    await send(atOnce, [sleep, evening])
    expect(await hrv(late)).toEqual(await hrv(atOnce))
    await seedScore(late)
    await getPool().query('UPDATE native_health_projection_days SET pending=true WHERE user_id=$1', [late])
    await rebuild(late)
    expect(await hrv(late)).toEqual(await hrv(atOnce))
  })

  it('changes nothing on a night a ring already filled', async () => {
    const user = await person()
    await ringHrv(user)
    await send(user, [sleep])
    await seedScore(user)
    const ring = [{ date: MORNING, hrv_ms: 60, source: 'oura_ble' }]
    await send(user, [evening])
    expect(await hrv(user)).toEqual(ring)
    await send(user, [], ['evening'])
    expect(await hrv(user)).toEqual(ring)
    expect(await score(user)).toBe(70)
  })

  // The readings come back in no fixed order, and a mean summed in another order can differ in its last digit.
  it.each([
    [[0, 1, 2, 3]], [[1, 0, 3, 2]], [[2, 3, 0, 1]], [[3, 1, 2, 0]],
  ])('keeps the next day\'s scores when an unchanged record is sent again (stored in order %j)', async order => {
    const user = await person()
    const readings = [
      reading('a', at(EVENING, '23:00'), 37.1), reading('b', at(EVENING, '23:30'), 51.7),
      reading('c', at(MORNING, '01:00'), 47.7), reading('d', at(MORNING, '02:00'), 54.8),
    ]
    await send(user, [sleep])
    for (const i of order) await send(user, [readings[i]])
    for (const again of [[readings[0]], [readings[1]], [readings[0]], [readings[1], readings[0]]]) {
      await seedScore(user)
      await send(user, again)
      expect(await score(user)).toBe(70)
    }
    expect((await hrv(user))[0].hrv_ms).toBeCloseTo(47.825, 6)
  })

  it.each([
    ['before the sleep began', reading('stray', at(EVENING, '15:00'), 50)],
    ['from an app that recorded no sleep', reading('stray', at(EVENING, '23:00'), 50, PAD)],
  ])('keeps the next day\'s scores for a reading %s', async (_n, stray) => {
    const user = await person()
    await send(user, [sleep, evening])
    await seedScore(user)
    await send(user, [stray])
    expect(await hrv(user)).toEqual(night)
    expect(await score(user)).toBe(70)
    await send(user, [], ['stray'])
    expect(await hrv(user)).toEqual(night)
    expect(await score(user)).toBe(70)
  })

  it('keeps the score when the other record in the upload is one readiness does not read', async () => {
    const user = await person()
    await send(user, [sleep])
    await seedScore(user)
    const weight: AcceptedHealthConnectRecord = { ...base('weight', PAD, at(MORNING, '07:00')), type: 'Weight', value: 70 }
    await send(user, [weight, reading('stray', at(EVENING, '15:00'), 50)])
    expect(await score(user)).toBe(70)
  })
})

// Apple's HRV is SDNN, which is never put on a night, so there is nothing to carry over midnight.
describe.skipIf(!canRun)('Apple Health HRV recorded before local midnight', () => {
  const [SLEEP, READING] = [randomUUID(), randomUUID()]
  const sample = (id: string, start: string, end: string, value: number) =>
    ({ id, start, end, value, sourceBundleId: WATCH, sourceName: 'Test Watch' })
  const sleep: AppleImportBatch =
    { type: 'HKCategoryTypeIdentifierSleepAnalysis', samples: [sample(SLEEP, at(EVENING, '22:00'), at(MORNING, '06:00'), 1)], deleted: [] }
  const evening: AppleImportBatch =
    { type: 'HKQuantityTypeIdentifierHeartRateVariabilitySDNN', samples: [sample(READING, at(EVENING, '23:00'), at(EVENING, '23:00'), 45)], deleted: [] }

  async function rebuild(user: string) {
    let result
    do result = await rebuildAppleHealth(db, user, TZ)
    while ((result as { pending?: boolean }).pending)
  }
  async function send(user: string, batch: AppleImportBatch) {
    await applyAppleHealthBatch(db, user, batch, TZ)
    await rebuild(user)
  }
  const nights = async (user: string) => (await getPool().query(
    `SELECT date::text AS date, duration_hours FROM sleep_sessions WHERE user_id=$1 AND deleted_at IS NULL`, [user])).rows

  it('arriving late or deleted, it gives the night no HRV and the next day keeps its scores', async () => {
    const user = await person()
    await send(user, sleep)
    const slept = await nights(user)
    expect(slept).toHaveLength(1)
    await seedScore(user)
    await send(user, evening)
    expect(await hrv(user)).toEqual([])
    await send(user, { ...evening, samples: [], deleted: [READING] })
    expect(await hrv(user)).toEqual([])
    expect(await score(user)).toBe(70)
    await getPool().query('UPDATE native_health_projection_days SET pending=true WHERE user_id=$1', [user])
    await rebuild(user)
    expect(await nights(user)).toEqual(slept)
    expect(await hrv(user)).toEqual([])
  })
})
