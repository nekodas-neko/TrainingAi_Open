// #4546 fix round 1, item 4 — the Oura webhook settles the walking plan with no timezone, and the service
// then reads the person's own. A lost read there used to settle them on Brisbane's day and store it.
// Real service over a real Postgres; only the user read fails. Made-up accounts. No model call.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { fromZonedTime } from 'date-fns-tz'
import { failRead, healRead } from '@/lib/__tests__/helpers/fail-once-repo'
import { parseWalkingState } from '@trainingai/shared/running/walking-plan'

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
const logWarn = vi.hoisted(() => vi.fn())
vi.mock('@/lib/observability/log-error', async importOriginal => ({ ...(await importOriginal<object>()), logWarn }))
vi.mock('@/lib/observability', async importOriginal => ({ ...(await importOriginal<object>()), reportServerError: vi.fn() }))

import { settleWalkingPlanSoon, resetWalkingSettleThrottle, whenWalkingSettleIdle, WALKING_STATE_KEY } from '../walking-plan-service'

const canRun = !!process.env.DATABASE_URL
// 02:00 on 16 Dec in Auckland is 23:00 on 15 Dec in Brisbane: the two zones disagree on today.
const NOW = fromZonedTime('2026-12-16T02:00:00', 'Pacific/Auckland')
const A = '00000000-0000-4000-8000-0000045466a1' // lives in Auckland
const B = '00000000-0000-4000-8000-0000045466a2' // lives in Brisbane (the default zone)
const PLAN_A = '00000000-0000-4000-8000-0000045466b1'
const PLAN_B = '00000000-0000-4000-8000-0000045466b2'

describe.skipIf(!canRun)('settle after ingest with no timezone given (#4546)', () => {
  let pool: import('pg').Pool
  let repo: Awaited<ReturnType<typeof import('@/lib/data')['getRepositoryAsync']>>
  const startDate = async (planId: string) => {
    const row = (await pool.query(`SELECT fitness_snapshot FROM running_plans WHERE id = $1`, [planId])).rows[0]
    return parseWalkingState(row.fitness_snapshot?.[WALKING_STATE_KEY])?.startDate ?? null
  }

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    for (const [u, p, tz] of [[A, PLAN_A, 'Pacific/Auckland'], [B, PLAN_B, 'Australia/Brisbane']] as const) {
      await pool.query(`DELETE FROM users WHERE id = $1`, [u])
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [u, `walk-tz-4546-${u}@example.com`, tz])
      await pool.query(
        `INSERT INTO running_plans (id, user_id, goal_kind, framework_key, fitness_snapshot, is_active, created_at, updated_at)
         VALUES ($1,$2,'walking','walking-heart-health','{}'::jsonb,true,$3,$3)`,
        [p, u, NOW])
    }
  })
  afterAll(async () => {
    await whenWalkingSettleIdle()
    vi.useRealTimers()
    for (const u of [A, B]) await pool?.query(`DELETE FROM users WHERE id = $1`, [u])
  })
  beforeEach(async () => {
    // #4568: the settle is fire and forget, and a test goes on once its first write shows. Wait for the
    // rest of it before the tables are cleared, or a late row from the test before lands in this one.
    await whenWalkingSettleIdle()
    healRead(plan); plan.hits = 0
    resetWalkingSettleThrottle()
    logWarn.mockClear()
    await pool.query(`UPDATE running_plans SET fitness_snapshot = '{}'::jsonb WHERE id = ANY($1)`, [[PLAN_A, PLAN_B]])
    await pool.query(`DELETE FROM prescribed_runs WHERE user_id = ANY($1)`, [[A, B]])
  })

  it('healthy: a person in another timezone is settled and stored on their own day', async () => {
    settleWalkingPlanSoon(repo, A, undefined)
    await vi.waitFor(async () => expect(await startDate(PLAN_A)).not.toBeNull(), { timeout: 5000 })
    expect(await startDate(PLAN_A)).toBe('2026-12-16')
    expect(logWarn).not.toHaveBeenCalled()
  })

  it('the user read lost: nothing is stored from the default zone, and the failure is logged', async () => {
    failRead(plan, 'getUserById')
    settleWalkingPlanSoon(repo, A, undefined)
    await vi.waitFor(() => expect(logWarn).toHaveBeenCalledTimes(1), { timeout: 5000 })
    expect(plan.hits).toBe(1)
    expect(await startDate(PLAN_A)).toBeNull()
    expect((await pool.query(`SELECT count(*)::int AS n FROM prescribed_runs WHERE user_id = $1`, [A])).rows[0].n).toBe(0)
    // The next webhook, healthy, stores it on their own day.
    resetWalkingSettleThrottle()
    settleWalkingPlanSoon(repo, A, undefined)
    await vi.waitFor(async () => expect(await startDate(PLAN_A)).toBe('2026-12-16'), { timeout: 5000 })
  })

  it('a person in the default zone is unchanged: stored on Brisbane\'s day', async () => {
    settleWalkingPlanSoon(repo, B, undefined)
    await vi.waitFor(async () => expect(await startDate(PLAN_B)).not.toBeNull(), { timeout: 5000 })
    expect(await startDate(PLAN_B)).toBe('2026-12-15')
  })

  it('whenWalkingSettleIdle waits for the whole settle, not only its first write (#4568)', async () => {
    // Every repository call takes a little longer, so the settle's later writes are well behind its first.
    const slow = new Proxy(repo, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver)
        if (typeof value !== 'function') return value
        return async (...args: unknown[]) => {
          await new Promise(r => setTimeout(r, 25))
          return (value as (...a: unknown[]) => unknown).apply(target, args)
        }
      },
    })
    const count = async () => (await pool.query(`SELECT count(*)::int AS n FROM prescribed_runs WHERE user_id = $1`, [A])).rows[0].n
    settleWalkingPlanSoon(slow, A, undefined)
    await whenWalkingSettleIdle()
    // The settle is over: its day is stored, its walk rows are written, and no row arrives afterwards.
    expect(await startDate(PLAN_A)).toBe('2026-12-16')
    const written = await count()
    expect(written).toBeGreaterThan(0)
    await new Promise(r => setTimeout(r, 300))
    expect(await count()).toBe(written)
    // With nothing running it resolves at once.
    await whenWalkingSettleIdle()
  })
})
