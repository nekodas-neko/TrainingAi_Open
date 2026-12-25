/**
 * #5172: two saves of one thing at the same moment ended one of them in a unique violation (23505).
 *
 * Each case runs the two real writers on two connections. The first is paused before its first statement,
 * then before its second, and so on; at each point the second is started and runs until it waits or
 * finishes. Real Postgres only (DATABASE_URL). Made-up names and numbers; no model is called.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { todayInTz } from '@trainingai/shared/date-utils'
import { waitUntilBlockedBy } from '@/lib/__tests__/helpers/lock-wait'

const canRun = !!process.env.DATABASE_URL
const TODAY = todayInTz('Australia/Brisbane')

/** Counts the statements the first writer sends, and holds it before the `at`th. */
type Gate = { n: number; at: number; pid: number; reached: () => void; release: Promise<void> }
const gate = new AsyncLocalStorage<Gate>()
const send = Client.prototype.query as unknown as (...args: unknown[]) => unknown
function gatedQuery(this: Client, ...args: unknown[]): unknown {
  const g = gate.getStore()
  if (!g || ++g.n !== g.at) return send.apply(this, args)
  // The connection the writer is held on: the one carrying whatever locks it has taken.
  g.pid = (this as unknown as { processID: number }).processID
  g.reached()
  if (typeof args[args.length - 1] === 'function') { void g.release.then(() => send.apply(this, args)); return }
  return g.release.then(() => send.apply(this, args))
}

/** 'ok', the Postgres code in the error's cause chain, or the error's own name. */
const outcome = (e: unknown): string => {
  for (let x = e, i = 0; x && typeof x === 'object' && i < 6; x = (x as { cause?: unknown }).cause, i++) {
    const c = (x as { code?: unknown }).code
    if (typeof c === 'string') return c
  }
  return e instanceof Error ? e.name : String(e)
}

type Writer = () => Promise<unknown>

describe.skipIf(!canRun)('two saves at the same moment (#5172)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let watch: Client
  const users: string[] = []

  const one = async (text: string, values: unknown[]) => (await pool.query(text, values)).rows[0]
  const account = async () => {
    const id = randomUUID()
    users.push(id)
    await pool.query(`INSERT INTO users (id, email, password_hash) VALUES ($1,$2,'x')`, [id, `q5172-${id}@example.com`])
    return id
  }

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    repo = await (await import('@/lib/data')).getRepository()
    watch = new Client({ connectionString: process.env.DATABASE_URL })
    await watch.connect()
    Client.prototype.query = gatedQuery as never
  })
  afterAll(async () => {
    Client.prototype.query = send as never
    await watch?.end()
    await pool?.query(`DELETE FROM users WHERE id = ANY($1)`, [users])
  })

  async function meet(first: Writer, at: number, second: Writer) {
    let reached!: () => void, release!: () => void
    const atGate = new Promise<true>(r => { reached = () => r(true) })
    const g: Gate = { n: 0, at, pid: 0, reached: () => reached(), release: new Promise<void>(r => { release = r }) }
    const a = gate.run(g, first).then(() => 'ok', outcome)
    if (!await Promise.race([atGate, a.then(() => false)])) return null
    let settled = false
    const b = second().then(() => 'ok', outcome).finally(() => { settled = true })
    // Until the second has finished or is waiting on the first. Another worker's lock wait is neither.
    const deadline = Date.now() + 10_000
    while (!settled) {
      try {
        await waitUntilBlockedBy(watch, g.pid, { tries: 1, everyMs: 10 })
        break
      } catch (e) {
        if (Date.now() > deadline) throw e
      }
    }
    release()
    return Promise.all([a, b])
  }

  /** Every pause point of the first writer, on a fresh account each time. */
  async function everyMeeting(setUp: (userId: string) => Promise<[Writer, Writer]>) {
    const seen: string[] = []
    for (let at = 1; at < 60; at++) {
      const [first, second] = await setUp(await account())
      const met = await meet(first, at, second)
      if (!met) return seen
      seen.push(met.join(' + '))
    }
    throw new Error('the first writer never finished')
  }
  const distinct = (seen: string[]) => [...new Set(seen)].sort()

  const planInput = (mealTypeId: string) => ({
    name: 'Made-up plan', mealsPerDay: 1, targetCalories: 2000, targetProteinG: 150, targetCarbsG: 200, targetFatG: 60,
    activate: true,
    variants: [{ dayType: 'all', targetCalories: 2000, targetProteinG: 150, targetCarbsG: 200, targetFatG: 60,
      meals: [{ mealTypeId, position: 0, name: 'Meal', targetCalories: 2000, targetProteinG: 150, targetCarbsG: 200, targetFatG: 60 }] }],
  }) as never
  const mealType = async (userId: string) => (await one(
    `INSERT INTO meal_types (user_id, name, sort_order) VALUES ($1,'Made-up',0) RETURNING id`, [userId])).id as string
  const activePlans = async (userId: string) => (await one(
    `SELECT count(*)::int n FROM meal_plans WHERE user_id = $1 AND is_active`, [userId])).n as number

  it('two new active meal plans: both are saved and one is active', async () => {
    let last = ''
    const seen = await everyMeeting(async u => {
      if (last) expect(await activePlans(last)).toBe(1)
      last = u
      const mt = await mealType(u)
      return [() => repo.createMealPlan(u, planInput(mt)), () => repo.createMealPlan(u, planInput(mt))]
    })
    expect(distinct(seen)).toEqual(['ok + ok'])
  }, 60_000)

  it('a new active meal plan against switching the active one', async () => {
    const make = (firstIsCreate: boolean) => everyMeeting(async u => {
      const mt = await mealType(u)
      const plan = await repo.createMealPlan(u, { ...(planInput(mt) as object), activate: false } as never)
      const create = () => repo.createMealPlan(u, planInput(mt))
      const swap = () => repo.setMealPlanActive(plan.id, u, true)
      return firstIsCreate ? [create, swap] : [swap, create]
    })
    expect(distinct(await make(true))).toEqual(['ok + ok'])
    expect(distinct(await make(false))).toEqual(['ok + ok'])
  }, 60_000)

  const phases = [{ position: 0, name: 'Build', durationCycles: 1, phaseType: 'normal' as const }]

  it.each([
    ['createPhaseSet', (u: string) => repo.createPhaseSet(u, 'Made-up set', phases)],
    ['createOwnedPhaseSetClone', (u: string) => repo.createOwnedPhaseSetClone(u, 'Made-up set', 'Made-up program', phases)],
  ])('%s twice with one name: one is saved and the other is refused in words', async (_n, save) => {
    const seen = await everyMeeting(async u => [() => save(u), () => save(u)])
    for (const pair of distinct(seen)) expect(['UserFacingError + ok', 'ok + UserFacingError']).toContain(pair)
    expect(seen.length).toBeGreaterThan(0)
  }, 60_000)

  // #5191: renaming onto another set's name reached the unique index and answered 500.
  it('renaming a phase set onto a taken name is refused in words, and its own name is not', async () => {
    const u = await account()
    await repo.createPhaseSet(u, 'Made-up set', phases)
    const other = await repo.createPhaseSet(u, 'Made-up other', phases)
    await expect(repo.updatePhaseSet(other.id, u, 'Made-up set', [])).rejects.toMatchObject({ name: 'UserFacingError', status: 409 })
    // The refusal rolled the whole save back, phases included.
    expect((await one(`SELECT count(*)::int n FROM program_phases WHERE phase_set_id = $1`, [other.id])).n).toBe(1)
    await expect(repo.updatePhaseSet(other.id, u, 'Made-up other', phases)).resolves.toMatchObject({ name: 'Made-up other' })
  })

  it('a rename against a new set taking that name: the second is refused in words', async () => {
    const seen = await everyMeeting(async u => {
      const set = await repo.createPhaseSet(u, 'Made-up old', phases)
      return [() => repo.updatePhaseSet(set.id, u, 'Made-up set', phases), () => repo.createPhaseSet(u, 'Made-up set', phases)]
    })
    for (const pair of distinct(seen)) expect(['UserFacingError + ok', 'ok + UserFacingError']).toContain(pair)
    expect(seen.length).toBeGreaterThan(0)
  }, 60_000)

  it('two replacements of a program’s volume targets', async () => {
    const seen = await everyMeeting(async u => {
      const p = (await one(`INSERT INTO programs (user_id, name, phase_mode) VALUES ($1,'Made-up','manual') RETURNING id`, [u])).id as string
      const save = () => repo.replaceVolumeTargets(u, p, [{ muscleGroup: 'back', targetSetsPerWeek: 10 }])
      await save()
      return [save, save]
    })
    expect(distinct(seen)).toEqual(['ok + ok'])
  }, 60_000)

  it('two replacements of the ring daily summary', async () => {
    const seen = await everyMeeting(async u => {
      const save = () => repo.replaceOuraDailySummary(u, [{ date: TODAY }] as never)
      await save()
      return [save, save]
    })
    expect(distinct(seen)).toEqual(['ok + ok'])
  }, 60_000)
})
