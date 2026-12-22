// #4592: the Running screen's swipe cards and its detail card must show one heart-rate range for one run.
// The swipe cards were computed from the snapshot stored on the plan the day it was created; the detail
// card from the snapshot worked out when the screen opened. A later fitness test or a moved resting heart
// rate made the two disagree. The route now sends the snapshot it prescribed from, so the cards share it.
// Real route, real Postgres. Made-up account and numbers only. No model call is involved.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { todayInTz, ageFromDob } from '@trainingai/shared/date-utils'
import { targetsForRunType } from '@trainingai/shared/running/hr-targets'
import { hrMaxFromAge, zoneMaxFromTests } from '@trainingai/shared/health/hr-zones'
import type { RunType } from '@trainingai/shared/running/types'

const authUser = { id: '' }
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: authUser.id, timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

import { GET, POST } from '@/app/api/running-plan/route'
import { POST as OVERRIDE } from '@/app/api/running-plan/override/route'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const U = '00000000-0000-4000-8000-0000045923a1'
const TYPES: RunType[] = ['recovery', 'easy', 'long', 'tempo', 'interval']

describe.skipIf(!canRun)('one heart-rate range per run (#4592)', () => {
  let pool: import('pg').Pool
  const today = todayInTz(TZ)
  // #4307: the Cooper peak below, blended with the age estimate as the zones blend it.
  const TESTED_MAX = zoneMaxFromTests(hrMaxFromAge(ageFromDob('1990-03-15', new Date())),
    [{ testType: 'cooper12', date: today, durationSec: 720, maxHr: 203 }]).maxHr
  // The numbers the plan was created with: lower than what the person's tests say now.
  const STORED = { maxHr: 172, restingHr: 62, vo2max: null, thresholdHr: null, weeklyBaseMinutes: 60, source: 'age-estimate' }

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone, date_of_birth, sex) VALUES ($1,$2,'x',$3,'1990-03-15','male')`, [U, `run-range-${U}@example.com`, TZ])
    await pool.query(`INSERT INTO running_plans (user_id, goal_kind, framework_key, fitness_snapshot, is_active) VALUES ($1,'heart_health','polarized-80-20',$2::jsonb,true)`, [U, JSON.stringify(STORED)])
    await pool.query(`INSERT INTO fitness_tests (user_id, date, test_type, duration_sec, distance_m, max_hr) VALUES ($1,$2,'cooper12',720,2400,203)`, [U, today])
    authUser.id = U
  })
  afterAll(async () => { await pool?.query(`DELETE FROM users WHERE id = $1`, [U]) })

  it('the payload carries the snapshot the prescription was made from, and every swipe card computed from it agrees with the detail card', async () => {
    const res = await GET()
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.fitness).toMatchObject({ maxHr: TESTED_MAX, source: 'baseline' })
    // What the detail card shows is the prescription's own band; the swipe card for the same type, run
    // through the same function on the payload's snapshot, is the same band.
    const card = targetsForRunType(body.prescription.type as RunType, body.fitness)
    expect(card).toEqual(body.prescription.targets)
    // And it is not the band the plan's stored snapshot would have given: that was the bug.
    expect(targetsForRunType(body.prescription.type as RunType, body.plan.fitnessSnapshot)).not.toEqual(body.prescription.targets)
    for (const type of TYPES) {
      const swipe = targetsForRunType(type, body.fitness)
      expect(swipe.hrLowBpm).toBeLessThan(swipe.hrHighBpm)
    }
  })

  it('the override answer carries the same snapshot, and its targets come from it', async () => {
    const res = await OVERRIDE(new Request('http://localhost/api/running-plan/override', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ runType: 'easy', durationMin: 30 }),
    }))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.fitness).toMatchObject({ maxHr: TESTED_MAX, source: 'baseline' })
    expect(targetsForRunType('easy', body.fitness)).toEqual(body.prescription.targets)
  })

  it('the create answer carries the snapshot it stored on the new plan', async () => {
    const res = await POST(new Request('http://localhost/api/running-plan', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ goalKind: 'heart_health' }),
    }))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.fitness).toMatchObject({ maxHr: TESTED_MAX })
    expect(body.plan.fitnessSnapshot).toMatchObject({ maxHr: TESTED_MAX })
    expect(targetsForRunType(body.prescription.type as RunType, body.fitness)).toEqual(body.prescription.targets)
  })
})
