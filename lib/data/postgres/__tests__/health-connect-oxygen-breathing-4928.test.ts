// #4928: the server takes blood oxygen and breathing rate from Health Connect, stores them in the
// generic columns under the source ranking, and takes them away again with their records. All numbers
// are made up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { getDb, getPool, ensureSchema } from '../client'
import { applyHealthConnectBatch } from '../slices/health-connect'
import type { WorkoutRepository } from '@/lib/data/repository'
import {
  acceptedHealthConnectRecord,
  askFirstHealthConnectTypes,
  healthConnectTypes,
  splitHealthConnectBatch,
  type AcceptedHealthConnectRecord,
} from '@trainingai/shared/validation/health-connect-import'
import { todayInTz } from '@trainingai/shared/date-utils'

const url = process.env.DATABASE_URL
const canRun = !!url && ['localhost', '127.0.0.1', '::1'].includes(new URL(url).hostname)
const TZ = 'Australia/Brisbane'
const WATCH = 'com.test.watch'
const PAD = 'com.test.pad'
const users: string[] = []

const at = (day: string, time: string) => `${day}T${time}:00+10:00`
const base = (id: string, sourcePackage: string, start: string, end = start) =>
  ({ id, sourcePackage, start, end, recordingMethod: 2, modifiedAt: end })
const oxygen = (id: string, when: string, value: number, app = WATCH): AcceptedHealthConnectRecord =>
  ({ ...base(id, app, when), type: 'OxygenSaturation', value })
const breaths = (id: string, when: string, value: number, app = WATCH): AcceptedHealthConnectRecord =>
  ({ ...base(id, app, when), type: 'RespiratoryRate', value })
const sleep = (id: string, start: string, end: string): AcceptedHealthConnectRecord =>
  ({ ...base(id, WATCH, start, end), type: 'SleepSession', stages: [] })

/** One night into the 12th, with readings from two apps inside and outside it. */
const night = [
  sleep('night', at('2026-10-11', '22:00'), at('2026-10-12', '06:00')),
  oxygen('o1', at('2026-10-12', '01:00'), 95),
  oxygen('o2', at('2026-10-12', '03:00'), 96),
  oxygen('other-app', at('2026-10-12', '02:00'), 80, PAD),
  oxygen('afternoon', at('2026-10-12', '14:00'), 90),
  breaths('b1', at('2026-10-12', '00:00'), 14),
  breaths('b2', at('2026-10-12', '04:00'), 15),
  breaths('awake', at('2026-10-12', '12:00'), 25),
  breaths('no-sleep-there', at('2026-10-12', '02:00'), 30, PAD),
]

let db: ReturnType<typeof getDb>
let repo: WorkoutRepository
async function person() {
  const user = randomUUID()
  users.push(user)
  await getPool().query('INSERT INTO users(id,email) VALUES($1,$2)', [user, `${user}@example.invalid`])
  return user
}
// Through the repository: what an import clears from a day's scores is its half (#5247).
async function rebuild(user: string) {
  while (((await repo.rebuildHealthConnect(user, TZ)) as { pending?: boolean }).pending);
}
async function send(user: string, records: AcceptedHealthConnectRecord[], deleted: string[] = []) {
  await applyHealthConnectBatch(db, user, { records, deleted }, TZ)
  await rebuild(user)
}
const oxygenDays = async (user: string) => (await getPool().query(
  `SELECT date::text AS date, spo2_pct, source_map->>'spo2_pct' AS source FROM body_metrics
    WHERE user_id=$1 AND spo2_pct IS NOT NULL ORDER BY date`, [user])).rows
const nights = async (user: string) => (await getPool().query(
  `SELECT date::text AS date, respiratory_rate, source_map->>'respiratory_rate' AS source FROM sleep_sessions
    WHERE user_id=$1 AND deleted_at IS NULL ORDER BY sleep_start`, [user])).rows

/** A higher-ranked night that carries no breathing rate. */
const ouraNight = (user: string, start: string) => getPool().query(
  `INSERT INTO sleep_sessions(user_id,date,sleep_start,sleep_end,duration_hours,source_map)
    VALUES($1,'2026-10-12',$2,$3,8,'{"duration_hours":"oura_cloud"}')`,
  [user, start, at('2026-10-12', '06:00')])

beforeAll(async () => {
  if (!canRun) return
  await ensureSchema()
  db = getDb()
  repo = await (await import('@/lib/data')).getRepositoryAsync()
})
afterAll(async () => {
  if (canRun) await getPool().query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users])
})

describe('the two record types', () => {
  it('are refused one record at a time when the value is impossible', () => {
    const records = [
      oxygen('ok', at('2026-10-12', '01:00'), 100),
      oxygen('over', at('2026-10-12', '01:00'), 101),
      oxygen('zero', at('2026-10-12', '01:00'), 0),
      breaths('fine', at('2026-10-12', '01:00'), 60),
      breaths('fast', at('2026-10-12', '01:00'), 61),
      breaths('none', at('2026-10-12', '01:00'), 0),
    ]
    const split = splitHealthConnectBatch({ records, deleted: [] }, acceptedHealthConnectRecord)!
    expect(split.batch.records.map(r => r.id)).toEqual(['ok', 'fine'])
    expect(split.rejected.map(r => r.id)).toEqual(['over', 'zero', 'fast', 'none'])
  })

  it('are in the phone’s list, marked as ones the server has to name first', () => {
    expect(healthConnectTypes).toEqual(expect.arrayContaining([...askFirstHealthConnectTypes]))
    expect(askFirstHealthConnectTypes).toEqual(['OxygenSaturation', 'RespiratoryRate'])
  })
})

describe.skipIf(!canRun)('storing them', () => {
  it('writes the overnight mean of one app, and breathing from inside the sleep', async () => {
    const user = await person()
    await send(user, night)
    expect(await oxygenDays(user)).toEqual([{ date: '2026-10-12', spo2_pct: 95.5, source: 'health_connect_native' }])
    expect(await nights(user)).toEqual([{ date: '2026-10-12', respiratory_rate: 14.5, source: 'health_connect_native' }])
  })

  it('leaves a day and a night a higher-ranked source filled as they were', async () => {
    const user = await person()
    await getPool().query(`INSERT INTO body_metrics(user_id,date,spo2_pct,source_map)
      VALUES($1,'2026-10-12',98,'{"spo2_pct":"oura_cloud"}')`, [user])
    await ouraNight(user, at('2026-10-11', '21:45'))
    await send(user, night)
    expect(await oxygenDays(user)).toEqual([{ date: '2026-10-12', spo2_pct: 98, source: 'oura_cloud' }])
    expect(await nights(user)).toEqual([{ date: '2026-10-12', respiratory_rate: null, source: null }])
  })

  it('adds no breathing to another source\'s night that starts at the same instant', async () => {
    const user = await person()
    await ouraNight(user, at('2026-10-11', '22:00'))
    await send(user, night)
    expect(await nights(user)).toEqual([{ date: '2026-10-12', respiratory_rate: null, source: null }])
  })

  it('takes a value away with its records, and only the Health Connect value', async () => {
    const user = await person()
    await getPool().query(`INSERT INTO body_metrics(user_id,date,spo2_pct,source_map)
      VALUES($1,'2026-10-10',97,'{"spo2_pct":"health_connect"}')`, [user])
    await send(user, night)
    // One of two readings goes: the mean follows. Then the rest go.
    await send(user, [], ['o2', 'b2', 'other-app'])
    expect(await oxygenDays(user)).toMatchObject([{ spo2_pct: 97 }, { spo2_pct: 95 }])
    expect((await nights(user))[0].respiratory_rate).toBe(14)
    await send(user, [], ['o1', 'b1'])
    expect(await oxygenDays(user)).toEqual([{ date: '2026-10-10', spo2_pct: 97, source: 'health_connect' }])
    expect((await nights(user))[0]).toMatchObject({ respiratory_rate: null })
  })

  it('keeps the day\'s stored scores when only these readings arrive for it', async () => {
    const user = await person()
    // Today: the one day a rebuild still clears (#5235). A finished day is scored again instead.
    const day = todayInTz(TZ)
    // Just after local midnight these clock times are still ahead, so none is later than now.
    const today = (time: string) => new Date(Math.min(Date.now(), Date.parse(at(day, time)))).toISOString()
    const stored = async () => (await getPool().query(
      'SELECT readiness_score FROM oura_daily_derived WHERE user_id=$1', [user])).rows[0].readiness_score
    const reset = () => getPool().query(
      `INSERT INTO oura_daily_derived(user_id,day,readiness_score,readiness_source) VALUES($1,$2,70,'generic-derived')
        ON CONFLICT (user_id,day) DO UPDATE SET readiness_score=70, readiness_source='generic-derived'`, [user, day])
    const resting: AcceptedHealthConnectRecord =
      { ...base('resting', PAD, today('07:00')), type: 'RestingHeartRate', value: 55 }

    await reset()
    await send(user, [oxygen('o', today('01:00'), 96), breaths('b', today('02:00'), 14)])
    expect(await stored()).toBe(70)
    await send(user, [], ['o', 'b'])
    expect(await stored()).toBe(70)
    // A reading readiness is scored from still clears it, alone or in the same upload.
    await send(user, [resting, oxygen('o2', today('01:00'), 96)])
    expect(await stored()).toBeNull()
    // And it does when it was still waiting to be rebuilt as the readings arrived.
    await reset()
    await applyHealthConnectBatch(db, user, {
      records: [{ ...resting, id: 'resting-2', value: 61, start: today('07:05'), end: today('07:05') }], deleted: [],
    }, TZ)
    await send(user, [oxygen('o3', today('03:00'), 96)])
    expect(await stored()).toBeNull()
  })

  it('gives the same result rebuilt as on the first import', async () => {
    const user = await person()
    await send(user, night)
    const first = { oxygen: await oxygenDays(user), nights: await nights(user) }
    await getPool().query('UPDATE native_health_projection_days SET pending=true WHERE user_id=$1', [user])
    await rebuild(user)
    expect({ oxygen: await oxygenDays(user), nights: await nights(user) }).toEqual(first)
  })
})

describe.skipIf(!canRun)('breathing recorded before local midnight', () => {
  const sleptOnly = sleep('night', at('2026-10-11', '22:00'), at('2026-10-12', '06:00'))
  const evening = breaths('evening', at('2026-10-11', '23:00'), 13)
  const rate = async (user: string) => (await nights(user))[0].respiratory_rate

  it('reaches its night when it arrives after the sleep, and leaves with its record', async () => {
    const user = await person()
    await send(user, [sleptOnly])
    await send(user, [evening])
    expect(await rate(user)).toBe(13)
    await send(user, [], ['evening'])
    expect(await rate(user)).toBeNull()
  })

  it('rebuilds to what a first import gives', async () => {
    const late = await person()
    await send(late, [sleptOnly])
    await send(late, [evening])
    const atOnce = await person()
    await send(atOnce, [sleptOnly, evening])
    expect(await nights(late)).toEqual(await nights(atOnce))
    await getPool().query('UPDATE native_health_projection_days SET pending=true WHERE user_id=$1', [late])
    await rebuild(late)
    expect(await nights(late)).toEqual(await nights(atOnce))
  })
})
