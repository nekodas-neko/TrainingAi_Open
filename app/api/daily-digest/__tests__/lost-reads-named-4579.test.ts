// #4579 — the daily digest dropped its budget line on a lost read without saying so, and a lost
// plan-meal-answers read read as "nothing to report" (`digest: null`). Now each lost read is named in `degraded`,
// the digest text served is what `main` served for the same failure (`lost-reads-named-4579.expected.json`), and a
// day that is empty only because the answers could not be read is a retryable 503, never `digest: null`.
//
// Real route over a real Postgres, made-up account, clock at local midday. The phone's own `digestAfterAnswer` and
// `readDayDigest` decide what is kept: a marked answer never replaces a good copy, and a refusal changes nothing kept.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { shiftDateStr } from '@trainingai/shared/date-utils'
import { failRead, healRead } from '@/lib/__tests__/helpers/fail-once-repo'
import { phoneParse, phoneNutritionModule } from '@/lib/__tests__/helpers/phone-schemas'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
// The id carries the process id, so a second copy of this file running beside it (another run, another worker) never shares rows.
const U = `00000000-0000-4000-8${String(process.pid % 1000).padStart(3, '0')}-0000045796a1`
const TODAY = '2026-12-10'
const NOW = new Date('2026-12-10T02:00:00.000Z')
const GOLDEN = new URL('./lost-reads-named-4579.expected.json', import.meta.url).pathname
const capturing = !!process.env.CAPTURE_4579_GOLDEN

vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: U, timezone: TZ } }) }))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))
const plan = vi.hoisted(() => ({ method: null as string | null, times: 0, hits: 0, skip: 0, within: null as string | null }))
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const { wrapRepo } = await import('@/lib/__tests__/helpers/fail-once-repo')
  return { ...actual, getRepository: async () => wrapRepo(await actual.getRepository(), plan), getRepositoryAsync: async () => wrapRepo(await actual.getRepositoryAsync(), plan) }
})

type Answer = { status: number; cache: string | null; body: Record<string, unknown> }

describe.skipIf(!canRun)('the daily digest names what it lost (#4579)', () => {
  let pool: import('pg').Pool
  const captured: Record<string, unknown> = {}
  const golden = () => {
    const g = JSON.parse(readFileSync(GOLDEN, 'utf8')) as Record<string, Record<string, unknown>>
    expect(Object.keys(g).length, 'the golden is empty: re-capture it on main').toBeGreaterThanOrEqual(3)
    return g
  }
  const digest = async (): Promise<Answer> => {
    const { POST } = await import('../route')
    const res = await POST(new Request('http://localhost/api/daily-digest', { method: 'POST' }))
    return { status: res.status, cache: res.headers.get('Cache-Control'), body: await res.json() as Record<string, unknown> }
  }
  const withSession = async () => {
    const id = (await pool.query(
      `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at) VALUES ($1,'Made up session',$2,$3) RETURNING id`,
      [U, new Date('2026-12-10T00:30:00Z'), new Date('2026-12-10T01:30:00Z')])).rows[0].id as string
    await pool.query(`INSERT INTO exercise_logs (workout_session_id, exercise_name, logged_at) VALUES ($1,'Made up press',$2)`, [id, new Date('2026-12-10T00:40:00Z')])
  }
  const noSession = () => pool.query(`DELETE FROM workout_sessions WHERE user_id = $1`, [U])

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone, height_cm, date_of_birth, sex, fitness_goal) VALUES ($1,$2,'x',$3,180,'1990-01-01','male','maintain')`, [U, `digest-4579-${U}@example.com`, TZ])
    const lunch = (await pool.query(`INSERT INTO meal_types (user_id, name, sort_order, time_start_hour, time_end_hour) VALUES ($1,'Lunch',1,11,15) RETURNING id`, [U])).rows[0].id as string
    const mp = (await pool.query(`INSERT INTO meal_plans (user_id, name, is_active, meals_per_day, target_calories, target_protein_g, target_carbs_g, target_fat_g) VALUES ($1,'Digest plan',true,1,1800,150,180,60) RETURNING id`, [U])).rows[0].id as string
    const variant = (await pool.query(`INSERT INTO meal_plan_variants (meal_plan_id, day_type, target_calories, target_protein_g, target_carbs_g, target_fat_g) VALUES ($1,'all',1800,150,180,60) RETURNING id`, [mp])).rows[0].id as string
    const meal = (await pool.query(`INSERT INTO meal_plan_meals (variant_id, meal_type_id, position, name, target_calories, target_protein_g, target_carbs_g, target_fat_g) VALUES ($1,$2,0,'Lunch',600,45,60,20) RETURNING id`, [variant, lunch])).rows[0].id as string
    await pool.query(`INSERT INTO plan_meal_answers (user_id, plan_meal_id, log_date, answer, est_calories) VALUES ($1,$2,$3,'estimated',600)`, [U, meal, TODAY])
    for (const i of [1, 2, 3]) await pool.query(`INSERT INTO body_metrics (user_id, date, weight_kg, steps) VALUES ($1,$2,80,5000)`, [U, shiftDateStr(TODAY, -i)])
  })
  afterAll(async () => {
    vi.useRealTimers()
    if (process.env.CAPTURE_4579_GOLDEN) writeFileSync(process.env.CAPTURE_4579_GOLDEN, JSON.stringify(captured, null, 2) + '\n')
    await pool?.query(`DELETE FROM plan_meal_answers WHERE user_id = $1`, [U])
    await pool?.query(`DELETE FROM meal_plans WHERE user_id = $1`, [U])
    await pool?.query(`DELETE FROM users WHERE id = $1`, [U])
  })
  beforeEach(async () => { healRead(plan as never); plan.hits = 0; await noSession() })

  it('healthy: the digest main served (an estimated meal against the budget), no degraded key', async () => {
    const a = await digest()
    expect(a.status).toBe(200)
    expect('degraded' in a.body).toBe(false)
    expect(String(a.body.digest)).toMatch(/600/)
    captured.healthy = a.body
    if (!capturing) expect(a.body).toEqual(golden().healthy)
  })

  it('a lost read inside the budget: the same digest text as main, and the answer names the read', async () => {
    failRead(plan, 'getBodyFatCalibration', 1, 0)
    const a = await digest()
    expect(plan.hits).toBe(1)
    expect(a.status).toBe(200)
    const { degraded, ...served } = a.body
    captured.lostBudget = served
    if (!capturing) {
      expect(served).toEqual(golden().lostBudget)
      expect(degraded).toEqual(['body fat'])
    }
  })

  it('plan-meal answers lost on a day with no food and no session: main said digest null; now a retryable 503, not an empty day', async () => {
    failRead(plan, 'listPlanMealAnswers', 1, 0)
    const a = await digest()
    expect(plan.hits).toBe(1)
    captured.lostAnswersEmpty = { status: a.status === 503 ? 'refused' : a.status, digest: a.body.digest ?? 'absent' }
    if (!capturing) {
      expect(a.status).toBe(503)
      expect(a.cache).toBe('private, no-store') // a refusal must never be cached
      expect(a.body).toMatchObject({ busy: true, degraded: ['plan meal answers'] })
      expect('digest' in a.body).toBe(false)
    }
  })

  it('plan-meal answers lost on a day with a session: the same digest as main, marked', async () => {
    await withSession()
    failRead(plan, 'listPlanMealAnswers', 1, 0)
    const a = await digest()
    expect(a.status).toBe(200)
    const { degraded, ...served } = a.body
    captured.lostAnswersSession = served
    if (!capturing) {
      expect(served).toEqual(golden().lostAnswersSession)
      expect(degraded).toEqual(['plan meal answers'])
    }
  })

  it("the phone: a marked answer never replaces a good kept copy, and a refusal changes nothing it kept", async () => {
    if (capturing) return
    await withSession()
    failRead(plan, 'listPlanMealAnswers', 1, 0)
    const marked = (await digest()).body
    await phoneParse('daily-digest', marked)
    const { digestAfterAnswer, readDayDigest } = await phoneNutritionModule()
    const kept = { digest: 'Kept good copy', date: TODAY, savedAt: 1_000_000 }
    const out = digestAfterAnswer(kept, marked, 1_000_000 + 60_000, 0)
    expect(out.shown).toEqual(kept)
    expect(out.keep).toBeNull()
    // A 503 reaches the phone as a thrown post: the kept draft is shown first and nothing is saved over it.
    const saved: unknown[] = []
    const shown: unknown[] = []
    await expect(readDayDigest({
      draft: async () => kept, saveDraft: (_k: string, v: unknown) => { saved.push(v) }, writeCount: async () => 0,
      connection: { post: async () => { throw new Error('503') } },
    }, TODAY, () => 1_000_000 + 60_000, k => { shown.push(k) })).rejects.toThrow('503')
    expect(shown).toEqual([kept])
    expect(saved).toEqual([])
  })
})
