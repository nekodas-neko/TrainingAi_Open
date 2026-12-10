// #4546 item 2 — the goal recommendation with a lost read, through the real route over a real Postgres.
//
// The body-fat calibration read and the treadmill-steps read used to fall back to nothing, and the
// recommendation built on that was stored in `goal_recommendations` with no sign. Only the named
// read is made to fail; the route, the repository and the database are the real ones. The route
// makes no model call. Made-up account and numbers only.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { newFailPlan, healRead, failRead } from '@/lib/__tests__/helpers/fail-once-repo'
import { todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'

const authUser = { id: '', timezone: 'Australia/Brisbane' }
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: authUser.id, timezone: authUser.timezone } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
const plan = vi.hoisted(() => ({ method: null as string | null, times: 0, hits: 0 }))
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const { wrapRepo } = await import('@/lib/__tests__/helpers/fail-once-repo')
  return {
    ...actual,
    getRepositoryAsync: async () => wrapRepo(await actual.getRepositoryAsync(), plan),
    getRepository: async () => wrapRepo(await actual.getRepository(), plan),
  }
})
const errorLog = vi.hoisted(() => vi.fn())
vi.mock('@trainingai/shared/logger', async importOriginal => ({ ...(await importOriginal<object>()), errorLog }))

import { POST } from '@/app/api/nutrition-goals/recommend/route'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const CAL = '00000000-0000-4000-8000-0000045462a1' // scale reads 20, DEXA says 26
const RAW = '00000000-0000-4000-8000-0000045462a2' // scale reads 20, no DEXA scan: nothing to calibrate against
const NEW = '00000000-0000-4000-8000-0000045462a3' // a new account: weight only, no body fat, no steps
const FIELDS = `recommended_steps_goal, recommended_calories, recommended_protein_g, recommended_carbs_g,
  recommended_fat_g, recommended_water_ml, recommended_activity_level, reasoning, insights, data_quality_note, status`

describe.skipIf(!canRun)('goal recommendation with a lost read (#4546)', () => {
  let pool: import('pg').Pool
  const today = todayInTz(TZ)
  const MIDDAY = new Date(`${today}T12:00:00+10:00`)
  const call = () => POST(new Request('http://localhost/api/nutrition-goals/recommend', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source: 'on_demand' }),
  }))
  const rows = async (u: string) => (await pool.query(`SELECT ${FIELDS} FROM goal_recommendations WHERE user_id = $1 ORDER BY created_at`, [u])).rows
  const clear = (u: string) => pool.query(`DELETE FROM goal_recommendations WHERE user_id = $1`, [u])

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: MIDDAY })
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    // 35 years and about half a year old, so the age does not tick over during a run.
    const dob = `${Number(today.slice(0, 4)) - 36}-${today.slice(5, 7) === '12' ? '06' : '12'}-15`
    for (const u of [CAL, RAW, NEW]) {
      await pool.query(`DELETE FROM users WHERE id = $1`, [u])
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone, height_cm, date_of_birth, sex, activity_level, fitness_goal)
         VALUES ($1,$2,'x',$3,178,$4,'male','moderate','lose_weight')`,
        [u, `goal-lost-read-${u}@example.com`, TZ, dob])
    }
    const yesterday = shiftDateStr(today, -1)
    for (const u of [CAL, RAW]) {
      await pool.query(`INSERT INTO body_metrics (user_id, date, weight_kg, body_fat_pct, source_map) VALUES ($1,$2,82,20,'{"body_fat_pct":"scale_ble"}'::jsonb)`, [u, yesterday])
    }
    await pool.query(`INSERT INTO body_metrics (user_id, date, weight_kg) VALUES ($1,$2,82)`, [NEW, yesterday])
    await pool.query(`INSERT INTO dexa_scans (user_id, scanned_on, pct_fat, source) VALUES ($1,$2,26,'manual')`, [CAL, yesterday])
  })

  afterAll(async () => {
    vi.useRealTimers()
    for (const u of [CAL, RAW, NEW]) await pool?.query(`DELETE FROM users WHERE id = $1`, [u])
  })

  beforeEach(async () => { healRead(plan); plan.hits = 0; errorLog.mockClear() })

  it('healthy: the calibrated recommendation is stored and answered, and a retry after a lost read stores the same one', async () => {
    authUser.id = CAL
    await clear(CAL)
    const healthy = await call()
    expect(healthy.status).toBe(200)
    const body = await healthy.json()
    const first = await rows(CAL)
    expect(first).toHaveLength(1)
    expect(first[0].recommended_calories).toBe(body.recommended.calories)

    await clear(CAL)
    failRead(plan, 'getBodyFatCalibration')
    const lost = await call()
    expect(plan.hits).toBe(1)
    expect(lost.status).toBe(503)
    expect(lost.headers.get('Cache-Control')).toBe('private, no-store')
    const lostBody = await lost.json()
    expect(Object.keys(lostBody)).toEqual(['error'])
    expect(lostBody.error).toBe('Could not work out your targets right now. Try again in a moment.')
    expect(lostBody.error).not.toMatch(/calibration|body fat|\d/i)
    expect(errorLog).toHaveBeenCalledTimes(1)
    expect(await rows(CAL)).toEqual([])

    const retry = await call()
    expect(retry.status).toBe(200)
    expect((await retry.json()).recommended).toEqual(body.recommended)
    expect(await rows(CAL)).toEqual(first)
  })

  it('the treadmill-steps read lost: refused, nothing stored; healthy stores the same as before', async () => {
    authUser.id = CAL
    await clear(CAL)
    failRead(plan, 'listActivityLogs')
    const lost = await call()
    expect(lost.status).toBe(503)
    expect(await rows(CAL)).toEqual([])
    const ok = await call()
    expect(ok.status).toBe(200)
    expect(await rows(CAL)).toHaveLength(1)
  })

  it('an account with no DEXA scan has no calibration, which is not a failed read: it answers as it always did', async () => {
    authUser.id = RAW
    await clear(RAW)
    const res = await call()
    expect(res.status).toBe(200)
    expect(errorLog).not.toHaveBeenCalled()
    const stored = await rows(RAW)
    expect(stored).toHaveLength(1)
    // The raw scale figure feeds the recommendation here, so it is not the calibrated one above.
    await clear(CAL)
    authUser.id = CAL
    await call()
    expect(stored[0].recommended_calories).not.toBe((await rows(CAL))[0].recommended_calories)
  })

  it('a new account with no body fat and no activity: 200, stored, no log', async () => {
    authUser.id = NEW
    await clear(NEW)
    const res = await call()
    expect(res.status).toBe(200)
    expect(await rows(NEW)).toHaveLength(1)
    expect(errorLog).not.toHaveBeenCalled()
  })
})
