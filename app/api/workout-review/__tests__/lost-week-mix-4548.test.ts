// #4548 — the workout review route with the week's phase mix unreadable. Through the real handler over
// a real Postgres, made-up account, the model as the repo's fake Gemini (this route makes no model call,
// and `gemini.requests` proves it made none). A week's phase mix that could not be read would size the
// review against targets that are not the person's, so the route answers the retryable 503 and says what
// failed once, and a clean read answers as it always did.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { gemini } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { failRead, healRead } from '@/lib/__tests__/helpers/fail-once-repo'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
const who = vi.hoisted(() => ({ id: '00000000-0000-4000-8000-0000045483a1' }))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: who.id, timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
const reported = vi.hoisted(() => ({ calls: [] as { err: unknown; ctx: { url?: string } }[] }))
vi.mock('@/lib/observability', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/observability')>()),
  reportServerError: (err: unknown, ctx: { url?: string }) => { reported.calls.push({ err, ctx }) },
}))
const plan = vi.hoisted(() => ({ method: null as string | null, times: 0, hits: 0, skip: 0, within: null as string | null }))
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const { wrapRepo: wrap } = await import('@/lib/__tests__/helpers/fail-once-repo')
  return {
    ...actual,
    getRepositoryAsync: async () => wrap(await actual.getRepositoryAsync(), plan),
    getRepository: async () => wrap(await actual.getRepository(), plan),
  }
})

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const U = '00000000-0000-4000-8000-0000045483a1'
const X = {
  program: '00000000-0000-4000-8000-000004548300',
  sess: '00000000-0000-4000-8000-000004548310',
  press: '00000000-0000-4000-8000-000004548320',
  curl: '00000000-0000-4000-8000-000004548330',
}

describe.skipIf(!canRun)('the workout review is not built on a week that could not be read (#4548)', () => {
  let pool: import('pg').Pool

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [U, `review-4548-${U}@example.com`, TZ])
    await pool.query(`INSERT INTO programs (id, user_id, name, phase_mode, is_active, training_goal) VALUES ($1,$2,'Review 4548','ai_dynamic',true,'strength')`, [X.program, U])
    await pool.query(`INSERT INTO program_sessions (id, program_id, name, position, time_budget_minutes) VALUES ($1,$2,'Made Up Upper',0,90)`, [X.sess, X.program])
    await pool.query(
      `INSERT INTO session_exercises (id, session_id, exercise_name, position, exercise_role, muscle_groups) VALUES ($1,$2,'Review Press 4548',0,'primary',ARRAY['chest']), ($3,$2,'Review Curl 4548',1,'accessory',ARRAY['biceps'])`,
      [X.press, X.sess, X.curl])
    await pool.query(
      `INSERT INTO session_periodization (user_id, program_session_id, phase, baseline_complete, baseline_1rm, sessions_in_phase, phase_started_at)
       VALUES ($1,$2,'accumulation',true,$3,2,now() - interval '14 days')`,
      [U, X.sess, JSON.stringify({ [X.press]: { kg: 100, source: 'existing' } })])
  })
  afterAll(async () => { await pool?.query(`DELETE FROM users WHERE id = $1`, [U]) })
  beforeEach(() => { gemini.reset(); healRead(plan as never); plan.hits = 0; reported.calls.length = 0 })

  const review = async () => {
    const { POST } = await import('../session/[sessionId]/route')
    const res = await POST(
      new Request(`http://localhost/api/workout-review/session/${X.sess}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }) as never,
      { params: Promise.resolve({ sessionId: X.sess }) })
    return { res, json: await res.json().catch(() => null) as Record<string, unknown> | null }
  }

  it("the week's phase mix lost: a retryable 503, no degraded key, no cache, the cause reported once, no model request", async () => {
    failRead(plan, 'listSessionPeriodizationForProgram', Infinity, 0, 'aggregateSignals')
    const { res, json } = await review()
    expect(plan.hits).toBeGreaterThan(0)
    expect(res.status).toBe(503)
    expect(json?.busy).toBe(true)
    expect('degraded' in (json ?? {})).toBe(false)
    expect(res.headers.get('Retry-After')).toBeTruthy()
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(reported.calls).toHaveLength(1)
    expect(reported.calls[0].ctx.url).toBe('/api/workout-review/session')
    expect(String((reported.calls[0].err as Error).message)).toContain("the week's phase mix")
    expect(gemini.requests.length).toBe(0)
  })

  it('the next clean read answers the review as before', async () => {
    failRead(plan, 'listSessionPeriodizationForProgram', Infinity, 0, 'aggregateSignals')
    expect((await review()).res.status).toBe(503)
    healRead(plan as never)
    reported.calls.length = 0
    const { res, json } = await review()
    expect(res.status).toBe(200)
    expect(json?.busy).toBeUndefined()
    expect(reported.calls).toHaveLength(0)
    expect(gemini.requests.length).toBe(0)
  })
})
