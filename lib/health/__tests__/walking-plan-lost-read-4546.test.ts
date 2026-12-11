// #4546 item 4 — the walking plan judges a finished week once and stores the verdict. A read that failed in
// that pass must not be the one that judges it. Through the real service over a real Postgres; only the named
// read is made to fail. Made-up account and numbers only. No model call is involved.
//
// The clock is held at local midday of a fixed Monday, so the week of Monday 30 Nov is past its two grace
// days and the week of 7 Dec (ended yesterday) is still inside them.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { fromZonedTime } from 'date-fns-tz'
import { failRead, healRead } from '@/lib/__tests__/helpers/fail-once-repo'
import { shiftDateStr } from '@trainingai/shared/date-utils'
import { initialWalkingState, parseWalkingState } from '@trainingai/shared/running/walking-plan'

const plan = vi.hoisted(() => ({ method: null as string | null, times: 0, hits: 0, skip: 0 }))
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const { wrapRepo } = await import('@/lib/__tests__/helpers/fail-once-repo')
  return {
    ...actual,
    getRepositoryAsync: async () => wrapRepo(await actual.getRepositoryAsync(), plan),
    getRepository: async () => wrapRepo(await actual.getRepository(), plan),
  }
})
const reportServerError = vi.hoisted(() => vi.fn())
vi.mock('@/lib/observability', async importOriginal => ({ ...(await importOriginal<object>()), reportServerError }))
const errorLog = vi.hoisted(() => vi.fn())
vi.mock('@trainingai/shared/logger', async importOriginal => ({ ...(await importOriginal<object>()), errorLog }))

import * as service from '../walking-plan-service'
const { settleWalkingPlan, WALKING_STATE_KEY } = service

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const TODAY = '2026-12-14' // a Monday
const WEEK = '2026-11-30' // the Monday of the week under judgement
const REST_DAY = '2026-12-02'
const U = '00000000-0000-4000-8000-0000045464a1' // a rest day in the week, steps logged on every day
const E = '00000000-0000-4000-8000-0000045464a2' // a new account: nothing logged, nothing marked
const PLAN_U = '00000000-0000-4000-8000-0000045464b1'
const PLAN_E = '00000000-0000-4000-8000-0000045464b2'

describe.skipIf(!canRun)('walking plan with a lost read (#4546)', () => {
  let pool: import('pg').Pool
  let repo: Awaited<ReturnType<typeof import('@/lib/data')['getRepositoryAsync']>>
  const settle = (u: string) => settleWalkingPlan(repo, u, TZ)
  const stored = async (u: string) => {
    const row = (await pool.query(`SELECT fitness_snapshot FROM running_plans WHERE user_id = $1`, [u])).rows[0]
    return parseWalkingState(row.fitness_snapshot?.[WALKING_STATE_KEY])
  }
  const dayRows = async (u: string) => (await pool.query(`SELECT date::text AS date, status FROM prescribed_runs WHERE user_id = $1 ORDER BY date`, [u])).rows
  const seedState = async (u: string, planId: string) => {
    const state = initialWalkingState({ startDate: WEEK, ownStepsGoal: 8000, recentDailySteps: [], recentWeeklyMinutes: [], fallbackStepGoal: 8000 })
    await pool.query(`UPDATE running_plans SET fitness_snapshot = $2::jsonb WHERE id = $1`, [planId, JSON.stringify({ [WALKING_STATE_KEY]: state })])
    return state
  }

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: fromZonedTime(`${TODAY}T12:00:00`, TZ) })
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    for (const [u, p] of [[U, PLAN_U], [E, PLAN_E]] as const) {
      await pool.query(`DELETE FROM users WHERE id = $1`, [u])
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone, steps_goal) VALUES ($1,$2,'x',$3,8000)`, [u, `walk-lost-read-${u}@example.com`, TZ])
      await pool.query(
        `INSERT INTO running_plans (id, user_id, goal_kind, framework_key, fitness_snapshot, is_active, created_at, updated_at)
         VALUES ($1,$2,'walking','walking-heart-health','{}'::jsonb,true,$3,$3)`,
        [p, u, fromZonedTime(`${WEEK}T12:00:00`, TZ)])
    }
    // U: 6 days at 9,000 steps and the rest day at 1,000, in the week under judgement.
    for (let i = 0; i < 7; i++) {
      const date = shiftDateStr(WEEK, i)
      await pool.query(`INSERT INTO body_metrics (user_id, date, steps) VALUES ($1,$2,$3)`, [U, date, date === REST_DAY ? 1000 : 9000])
    }
    await pool.query(`INSERT INTO rest_days (user_id, date) VALUES ($1,$2)`, [U, REST_DAY])
  })

  afterAll(async () => {
    vi.useRealTimers()
    for (const u of [U, E]) await pool?.query(`DELETE FROM users WHERE id = $1`, [u])
  })

  beforeEach(async () => {
    healRead(plan); plan.hits = 0
    reportServerError.mockClear(); errorLog.mockClear(); (service as { resetWalkingWithheldReports?: () => void }).resetWalkingWithheldReports?.()
    await pool.query(`DELETE FROM prescribed_runs WHERE user_id = ANY($1)`, [[U, E]])
    await seedState(U, PLAN_U)
    await pool.query(`UPDATE running_plans SET fitness_snapshot = '{}'::jsonb WHERE id = $1`, [PLAN_E])
  })

  it('healthy: the week is judged with the rest day left out, and stored', async () => {
    await settle(U)
    const state = await stored(U)
    expect(state!.weeks).toHaveLength(1)
    expect(state!.weeks[0]).toMatchObject({ weekStart: WEEK, countedDays: 6, stepDaysMet: 6, meanSteps: 9000, stepsMet: true })
    expect(state!.nextWeekToJudge).toBe('2026-12-07')
    expect(reportServerError).not.toHaveBeenCalled()
  })

  it.each([
    ['the rest-day read', 'listRestDays', 0],
    ['the morning check-in read', 'listDayCheckins', 0],
    ['the mood read', 'listMoodLogs', 0],
    ['the evening-before read', 'listActivityLogs', 1],
    ['the goals read', 'getUserGoals', 0],
    ['the user read', 'getUserById', 0],
    ['the sleep read inside the heart-rate profile', 'listSleepSessions', 0],
    // The settle reads the user itself first; the profile's own read is the second call.
    ['the user read inside the heart-rate profile', 'getUserById', 1],
    ['the observed heart-rate read inside the profile', 'getObservedHrProfile', 0],
    ['the fitness-test read inside the profile', 'listFitnessTests', 0],
    // The profile starts its body-metrics read before the week is measured: the first call is its own.
    ['the resting heart-rate read inside the profile', 'listBodyMetrics', 0],
  ] as const)('%s lost: the week is left unjudged and nothing is stored; the next healthy pass judges it as a healthy one would', async (_name, method, skip) => {
    await settle(U) // healthy once, to know the target
    const healthy = await stored(U)
    await seedState(U, PLAN_U)
    await pool.query(`DELETE FROM prescribed_runs WHERE user_id = $1`, [U])

    failRead(plan, method, 1, skip)
    const view = await settle(U)
    expect(plan.hits).toBe(1)
    expect(view).not.toBeNull()
    const after = await stored(U)
    expect(after!.weeks).toEqual([])
    expect(after!.nextWeekToJudge).toBe(WEEK)
    expect(await dayRows(U)).toEqual([]) // no day row written from the short read either
    expect(reportServerError).toHaveBeenCalledTimes(1)

    await settle(U)
    expect(await stored(U)).toEqual(healthy)
    expect((await dayRows(U)).length).toBeGreaterThan(0)
  })

  it('a heart-rate read lost for a logged walk: the week is left unjudged and nothing is stored; the next pass judges it', async () => {
    await pool.query(
      `INSERT INTO activity_logs (user_id, date, activity_type, title, start_time, end_time, duration_min) VALUES ($1,$2,'walk','Walk','07:00:00','07:40:00',40)`,
      [U, '2026-12-03'])
    try {
      await settle(U)
      const healthy = await stored(U)
      expect(healthy!.weeks).toHaveLength(1)
      await seedState(U, PLAN_U)
      await pool.query(`DELETE FROM prescribed_runs WHERE user_id = $1`, [U])
      failRead(plan, 'getHrForWindow')
      await settle(U)
      expect(plan.hits).toBe(1) // the account has a log, so the read was really made
      expect((await stored(U))!.weeks).toEqual([])
      expect(await dayRows(U)).toEqual([])
      await settle(U)
      expect(await stored(U)).toEqual(healthy)
    } finally {
      await pool.query(`DELETE FROM activity_logs WHERE user_id = $1`, [U])
    }
  })

  it('a day is not marked done on a pass that lost a read; the next healthy pass completes it', async () => {
    const DAY = '2026-12-08'
    await pool.query(`INSERT INTO body_metrics (user_id, date, steps) VALUES ($1,$2,9000)`, [U, DAY])
    try {
      const status = async () => (await pool.query(`SELECT status FROM prescribed_runs WHERE user_id = $1 AND date = $2`, [U, DAY])).rows[0]?.status
      await settle(U)
      expect(await status()).toBe('completed') // healthy: the day's steps meet its target
      await pool.query(`DELETE FROM prescribed_runs WHERE user_id = $1`, [U])
      await settle(U)
      await pool.query(`UPDATE prescribed_runs SET status = 'pending', activity_log_id = NULL WHERE user_id = $1 AND date = $2`, [U, DAY])
      await seedState(U, PLAN_U)
      failRead(plan, 'listRestDays')
      await settle(U)
      expect(plan.hits).toBe(1)
      expect(await status()).toBe('pending')
      await settle(U)
      expect(await status()).toBe('completed')
    } finally {
      await pool.query(`DELETE FROM body_metrics WHERE user_id = $1 AND date = $2`, [U, DAY])
    }
  })

  it('the rest day is not read as a missed day by a lost read, in what the screen is shown either', async () => {
    failRead(plan, 'listRestDays')
    const view = await settle(U)
    expect(view!.history.every(w => w.provisional === true || w.weekStart !== WEEK)).toBe(true)
    expect((await stored(U))!.weeks).toEqual([])
  })

  it('a read that keeps failing is reported once for the person and week, not once a pass', async () => {
    failRead(plan, 'listRestDays', Infinity)
    for (let i = 0; i < 4; i++) await settle(U)
    expect((await stored(U))!.weeks).toEqual([])
    expect(reportServerError).toHaveBeenCalledTimes(1)
    healRead(plan)
    await settle(U)
    expect((await stored(U))!.weeks).toHaveLength(1)
  })

  it('a week still inside its grace days with a lost read reports nothing: there was nothing to judge', async () => {
    await pool.query(`UPDATE running_plans SET fitness_snapshot = $2::jsonb WHERE id = $1`, [PLAN_U, JSON.stringify({
      [WALKING_STATE_KEY]: { ...initialWalkingState({ startDate: WEEK, ownStepsGoal: 8000, recentDailySteps: [], recentWeeklyMinutes: [], fallbackStepGoal: 8000 }), nextWeekToJudge: '2026-12-07' },
    })])
    failRead(plan, 'listRestDays')
    await settle(U)
    expect(reportServerError).not.toHaveBeenCalled()
  })

  it('a new account with nothing logged and nothing marked is not a failed read: the plan starts and is stored as before', async () => {
    await settle(E)
    const state = await stored(E)
    expect(state).not.toBeNull()
    expect(state!.startDate).toBe(WEEK)
    expect(reportServerError).not.toHaveBeenCalled()
    expect(errorLog).not.toHaveBeenCalled()
  })

  it('a new account with a read lost at the start stores no starting levels; the next pass stores them', async () => {
    failRead(plan, 'listRestDays')
    await settle(E)
    expect(await stored(E)).toBeNull()
    await settle(E)
    expect((await stored(E))!.startDate).toBe(WEEK)
  })
})
