// #4445. The Coach's food tools answer an error when a read behind the energy balance fails. That rule
// is only safe if no read fails for an ordinary account: a person with nothing logged, no ring and
// no profile must get an answer, not "could not read". Real repository, real service, made-up user.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000004445'
const TZ = 'Australia/Brisbane'

describe.skipIf(!canRun)('the food tools on an ordinary account (#4445)', () => {
  let pool: import('pg').Pool
  type Tool = { execute: (input: unknown, options: unknown) => Promise<Record<string, unknown>> }
  let call: (name: string) => Promise<Record<string, unknown>>
  const failures: string[] = []

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3) ON CONFLICT (id) DO NOTHING`,
      [USER, `food-tools-${USER}@example.com`, TZ])
    const { getRepository } = await import('@/lib/data')
    const { todayInTz } = await import('@trainingai/shared/date-utils')
    const { buildChatTools } = await import('../tools')
    const { computeEnergyBalance } = await import('@/lib/health/energy-balance-service')
    const repo = await getRepository()
    // Which reads, if any, the service reports as failed for this account.
    await computeEnergyBalance(repo, USER, TZ, todayInTz(TZ), read => { failures.push(read) })
    const tools = buildChatTools(repo, USER, TZ, todayInTz(TZ)) as unknown as Record<string, Tool>
    call = name => tools[name].execute({ date: null }, { toolCallId: 'x', messages: [] })
  })
  afterAll(async () => { await pool.query(`DELETE FROM users WHERE id = $1`, [USER]) })

  it('no read behind the balance fails for an account with nothing in it', () => {
    expect(failures).toEqual([])
  })

  // The two reads that used to fall back in silence. Each gave a lower budget with no warning; each
  // must now reach the collector, or the tools would show that lower budget as the real one.
  it.each([
    ['movement', 'getSourceActivitySessions'],
    ['logging completeness', 'listMealLoggingCompleteness'],
  ])('a failed %s read is reported to the collector', async (label, method) => {
    const { getRepository } = await import('@/lib/data')
    const { todayInTz } = await import('@trainingai/shared/date-utils')
    const { computeEnergyBalance } = await import('@/lib/health/energy-balance-service')
    const real = await getRepository()
    const failing = new Proxy(real, {
      get: (target, prop, receiver) => prop === method
        ? async () => { throw new Error('connection reset') }
        : Reflect.get(target, prop, receiver),
    })
    const seen: string[] = []
    await computeEnergyBalance(failing, USER, TZ, todayInTz(TZ), read => { seen.push(read) })
    expect(seen).toEqual([label])
  })

  it('both tools answer, and neither answers an error', async () => {
    const [day, energy] = await Promise.all([call('getNutritionDay'), call('getEnergyBalance')])
    expect(day).not.toHaveProperty('error')
    expect(energy).not.toHaveProperty('error')
    expect(day.loggedKcal).toBe(0)
    expect(day.items).toEqual([])
  })
})
