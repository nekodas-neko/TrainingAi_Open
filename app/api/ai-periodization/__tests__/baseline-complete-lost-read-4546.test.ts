// #4546 item 1 — skipping the baseline with a lost read, through the real route over a real Postgres.
//
// The read of typed starting estimates used to fall back to an empty list, so a baseline was stored
// without every lift whose start weight was an estimate, and the second call answered 409. Only the
// one read is made to fail; the repository, the route and the database are the real ones. No model
// call: the best-effort prescription fetch is stubbed to an error. Made-up names and numbers only.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { failRead, healRead } from '@/lib/__tests__/helpers/fail-once-repo'

const authUser = { id: '' }
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: authUser.id, timezone: 'Australia/Brisbane' } }) }))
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
// No model call: the in-process prescription (#4602) is answered by a stub.
vi.mock('@trainingai/shared/ai-periodization/generate-prescription', () => ({
  generatePrescriptionForSession: async () => ({ ok: false, error: 'stub', status: 502 }),
}))
const errorLog = vi.hoisted(() => vi.fn())
vi.mock('@trainingai/shared/logger', async importOriginal => ({ ...(await importOriginal<object>()), errorLog }))

import { POST } from '@/app/api/ai-periodization/baseline/complete/route'

const canRun = !!process.env.DATABASE_URL
const U1 = '00000000-0000-4000-8000-0000045461a1' // PR + typed estimate
const U2 = '00000000-0000-4000-8000-0000045461a2' // typed estimate only (new account)
const U3 = '00000000-0000-4000-8000-0000045461a3' // nothing at all
const BENCH = 'Lost Read Bench 4546'
const SQUAT = 'Lost Read Squat 4546'

type Seed = { program: string; session: string; bench: string; squat: string }
const ids = (n: number): Seed => ({
  program: `00000000-0000-4000-8000-00000454620${n}`,
  session: `00000000-0000-4000-8000-00000454621${n}`,
  bench: `00000000-0000-4000-8000-00000454622${n}`,
  squat: `00000000-0000-4000-8000-00000454623${n}`,
})
const S = { [U1]: ids(1), [U2]: ids(2), [U3]: ids(3) } as Record<string, Seed>

const call = (sessionId: string) => POST(Object.assign(
  new Request('http://localhost/api/ai-periodization/baseline/complete', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId }),
  }), { nextUrl: new URL('http://localhost/api/ai-periodization/baseline/complete') }) as never)

describe.skipIf(!canRun)('skip the baseline with a lost read (#4546)', () => {
  let pool: import('pg').Pool
  const stored = async (u: string) => (await pool.query(
    `SELECT phase, baseline_complete, baseline_1rm, sessions_in_phase, prescription_status
       FROM session_periodization WHERE user_id = $1`, [u])).rows

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    for (const u of [U1, U2, U3]) {
      await pool.query(`DELETE FROM users WHERE id = $1`, [u])
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x','Australia/Brisbane')`, [u, `baseline-lost-read-${u}@example.com`])
      const x = S[u]
      await pool.query(`INSERT INTO programs (id, user_id, name, phase_mode, is_active, training_goal) VALUES ($1,$2,'Lost Read 4546','manual',true,'strength')`, [x.program, u])
      await pool.query(`INSERT INTO program_sessions (id, program_id, name, position) VALUES ($1,$2,'Upper',0)`, [x.session, x.program])
      await pool.query(`INSERT INTO session_exercises (id, session_id, exercise_name, position, exercise_role, muscle_groups) VALUES ($1,$2,$3,0,'primary',ARRAY['chest']), ($4,$2,$5,1,'primary',ARRAY['quads'])`,
        [x.bench, x.session, BENCH, x.squat, SQUAT])
    }
    await pool.query(`INSERT INTO personal_records (user_id, exercise_name, estimated_1rm) VALUES ($1,$2,100)`, [U1, BENCH])
    await pool.query(`INSERT INTO exercise_estimates (user_id, exercise_name, estimated_1rm) VALUES ($1,$2,120), ($3,$2,120)`, [U1, SQUAT, U2])
  })

  afterAll(async () => {
    for (const u of [U1, U2, U3]) await pool?.query(`DELETE FROM users WHERE id = $1`, [u])
  })

  beforeEach(() => { healRead(plan); plan.hits = 0; errorLog.mockClear() })

  const reset = (u: string) => pool.query(`DELETE FROM session_periodization WHERE user_id = $1`, [u])

  it('healthy: stores the record and the typed estimate, and answers them', async () => {
    authUser.id = U1
    await reset(U1)
    const res = await call(S[U1].session)
    expect(res.status).toBe(200)
    const body = await res.json()
    const want = { [S[U1].bench]: { kg: 100, source: 'existing' }, [S[U1].squat]: { kg: 120, source: 'estimate' } }
    expect(body.baseline1rm).toEqual(want)
    const rows = await stored(U1)
    expect(rows).toHaveLength(1)
    expect(rows[0].baseline_complete).toBe(true)
    expect(rows[0].baseline_1rm).toEqual(want)
    // A second call is still the 409 it always was.
    expect((await call(S[U1].session)).status).toBe(409)
  })

  it('the estimates read lost once: a retryable 503, nothing stored, and the next call stores the full baseline', async () => {
    authUser.id = U1
    await reset(U1)
    failRead(plan, 'getExerciseEstimates')
    const res = await call(S[U1].session)
    expect(plan.hits).toBe(1)
    expect(res.status).toBe(503)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    const body = await res.json()
    expect(Object.keys(body)).toEqual(['error'])
    expect(body.error).toBe('Could not finish your baseline right now. Try again in a moment.')
    expect(body.error).not.toMatch(/estimate|\d/i)
    expect(errorLog).toHaveBeenCalledTimes(1)
    expect(await stored(U1)).toEqual([])

    const retry = await call(S[U1].session)
    expect(retry.status).toBe(200)
    const want = { [S[U1].bench]: { kg: 100, source: 'existing' }, [S[U1].squat]: { kg: 120, source: 'estimate' } }
    expect((await retry.json()).baseline1rm).toEqual(want)
    const rows = await stored(U1)
    expect(rows).toHaveLength(1)
    expect(rows[0].baseline_1rm).toEqual(want)
    expect(rows[0].baseline_complete).toBe(true)
  })

  it('a new account with only a typed estimate, read lost: 503 not "no prior data"; healthy stores the estimate', async () => {
    authUser.id = U2
    await reset(U2)
    failRead(plan, 'getExerciseEstimates')
    const lost = await call(S[U2].session)
    expect(lost.status).toBe(503)
    expect(await stored(U2)).toEqual([])
    const ok = await call(S[U2].session)
    expect(ok.status).toBe(200)
    expect((await ok.json()).baseline1rm).toEqual({ [S[U2].squat]: { kg: 120, source: 'estimate' } })
  })

  it('legitimately nothing (no records, no estimates): still the 400 it always was, nothing stored', async () => {
    authUser.id = U3
    await reset(U3)
    const res = await call(S[U3].session)
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe('no_prior_data')
    expect(errorLog).not.toHaveBeenCalled()
  })
})
