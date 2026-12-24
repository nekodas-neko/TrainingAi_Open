// #4548 finding 12 — the AI plan's inputs. Through the real /prescribe route over a real Postgres, with
// the model as the repo's fake Gemini (no model call is ever made; `gemini.requests` counts what reached it).
//
// The week's phase mix sets the muscle targets the model is told; a lift preference's base bar is read
// from the lift's records. Both were answered with an empty value when the read failed, and the plan
// built on them was sent to the model and stored. Now a pass that lost either stops before the model
// call (no request, nothing stored, the retryable 502 a failed generation already is). Oura's resilience
// word is context: lost, the prompt says it is unknown, never a different word.
//
// Healthy: the stored plan is byte-identical to what `main` stored (`plan-inputs-lost-read-4548.expected.json`
// was captured on `main`). Made-up names and numbers only. Clock held at local midday.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { todayInTz } from '@trainingai/shared/date-utils'
import { readFileSync, writeFileSync } from 'node:fs'
import { gemini, text, notJson } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { failRead, healRead, wrapRepo } from '@/lib/__tests__/helpers/fail-once-repo'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/lib/ai/retry', async importOriginal =>
  (await import('@/lib/ai/__tests__/helpers/instant-backoff')).withInstantBackoff(await importOriginal()))
const who = vi.hoisted(() => ({ id: '' }))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: who.id, timezone: 'Australia/Brisbane' } }) }))
// Counts what each bucket was charged, so a call that never reached the model can be shown to cost it nothing.
const spent = vi.hoisted(() => ({ n: {} as Record<string, number> }))
vi.mock('@/lib/rate-limit', () => ({
  rateLimit: (k: string) => { spent.n[k] = (spent.n[k] ?? 0) + 1; return true },
  refundRateLimit: (k: string) => { if ((spent.n[k] ?? 0) > 0) spent.n[k]-- },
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
void wrapRepo

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const GOLDEN = new URL('./plan-inputs-lost-read-4548.expected.json', import.meta.url).pathname
const U = '00000000-0000-4000-8000-0000045481a1'
const U_NEW = '00000000-0000-4000-8000-0000045481a2'
// Same as U, but its lifts carry a progression style: the only kind of session a rules fallback can be built for.
const U_STYLED = '00000000-0000-4000-8000-0000045481a3'
const idsFor = (n: number) => ({
  program: `00000000-0000-4000-8000-00000454820${n}`,
  sessA: `00000000-0000-4000-8000-00000454821${n}`,
  sessB: `00000000-0000-4000-8000-00000454822${n}`,
  p: `00000000-0000-4000-8000-00000454823${n}`,
  a: `00000000-0000-4000-8000-00000454824${n}`,
})
const IDS: Record<string, ReturnType<typeof idsFor>> = { [U]: idsFor(1), [U_NEW]: idsFor(2), [U_STYLED]: idsFor(3) }
const PRESS = 'Plan Inputs Press 4548'
const CURL = 'Plan Inputs Curl 4548'

describe.skipIf(!canRun)('the AI plan is not made from a lost read (#4548)', () => {
  let pool: import('pg').Pool
  let today: string
  let midday: Date

  const seed = async (u: string, full: boolean, styled = false) => {
    const x = IDS[u]
    await pool.query(`DELETE FROM users WHERE id = $1`, [u])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [u, `plan-inputs-4548-${u}@example.com`, TZ])
    await pool.query(`INSERT INTO programs (id, user_id, name, phase_mode, is_active, training_goal) VALUES ($1,$2,'Plan Inputs 4548','ai_dynamic',true,'strength')`, [x.program, u])
    await pool.query(`INSERT INTO program_sessions (id, program_id, name, position, time_budget_minutes) VALUES ($1,$2,'Made Up Upper',0,90), ($3,$2,'Made Up Lower',1,90)`, [x.sessA, x.program, x.sessB])
    await pool.query(
      `INSERT INTO session_exercises (id, session_id, exercise_name, position, exercise_role, muscle_groups) VALUES ($1,$2,$3,0,'primary',ARRAY['chest']), ($4,$2,$5,1,'accessory',ARRAY['biceps'])`,
      [x.p, x.sessA, PRESS, x.a, CURL])
    await pool.query(
      `INSERT INTO session_periodization (user_id, program_session_id, phase, baseline_complete, baseline_1rm, sessions_in_phase, phase_started_at)
       VALUES ($1,$2,'accumulation',true,$3,2,$4), ($1,$5,'accumulation',true,'{}',1,$4)`,
      [u, x.sessA, JSON.stringify({ [x.p]: { kg: 100, source: 'existing' } }), new Date(midday.getTime() - 14 * 86_400_000), x.sessB])
    if (styled) {
      const style = (await pool.query(`INSERT INTO progression_styles (user_id, name) VALUES ($1,'Plan Inputs Style 4548') RETURNING id`, [u])).rows[0].id as string
      for (const [n, pct, reps] of [[1, 70, 8], [2, 75, 6], [3, 80, 5]]) {
        await pool.query(`INSERT INTO style_sets (style_id, set_number, pct, reps, rest_sec) VALUES ($1,$2,$3,$4,120)`, [style, n, pct, reps])
      }
      await pool.query(`UPDATE session_exercises SET style_id = $1 WHERE session_id = $2`, [style, x.sessA])
    }
    if (!full) return
    // One session of the other type finished earlier today, so the week's phase mix has an entry besides this one's.
    // (Both sessions share a phase: with two phases the program's own phase is a tie and follows row order.)
    await pool.query(`INSERT INTO workout_sessions (user_id, session_id, session_name, started_at, completed_at) VALUES ($1,$2,'Made Up Lower',$3,$3)`,
      [u, x.sessB, new Date(midday.getTime() - 3 * 3_600_000)])
    // A one-off "heavier" step on the press: its base bar is read from the lift's records.
    await pool.query(`INSERT INTO personal_records (user_id, exercise_name, estimated_1rm) VALUES ($1,$2,100)`, [u, PRESS])
    await pool.query(`INSERT INTO exercise_preferences (user_id, exercise_name, next_load_step, one_shot_set_at, source) VALUES ($1,$2,'heavier',$3,'coach')`, [u, PRESS, new Date(midday.getTime() - 3_600_000)])
  }

  holdClockAtMiddayOf(todayInTz(TZ), TZ)
  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    today = todayInTz(TZ); midday = new Date()
    await seed(U, true)
    await seed(U_NEW, false)
    await seed(U_STYLED, true, true)
  })

  afterAll(async () => {
    await pool?.query(`DELETE FROM users WHERE id = ANY($1)`, [[U, U_NEW, U_STYLED]])
  })

  beforeEach(async () => {
    who.id = U
    gemini.reset(); healRead(plan as never); plan.hits = 0; spent.n = {}
    for (const u of [U, U_NEW, U_STYLED]) {
      await pool.query(`UPDATE session_periodization SET prescription = NULL, prescription_status = 'consumed', prescription_generated_at = NULL, prescription_expires_at = NULL
                         WHERE user_id = $1 AND program_session_id = $2`, [u, IDS[u].sessA])
    }
  })

  const reply = (u: string) => text({
    phase: 'accumulation', phase_action: 'stay', deload: false, reasoning: 'made-up test plan',
    exercises: [
      { session_exercise_id: IDS[u].p, name: PRESS, sets: 4, reps: 6, pct: 75, rest_sec: 180 },
      { session_exercise_id: IDS[u].a, name: CURL, sets: 3, reps: 10, pct: 65, rest_sec: 90 },
    ],
  })
  let calls = 0
  const call = async (u: string, body: object = {}) => {
    const { POST } = await import('../session/[sessionId]/prescribe/route')
    who.id = u
    // A generation is shared per (user, session, day) for a short while. An `excludeSessionId` that names no
    // session changes nothing in the plan and makes each call here its own generation.
    const excludeSessionId = `00000000-0000-4000-8000-${String(++calls).padStart(12, '9')}`
    const res = await POST(
      new Request(`http://localhost/api/ai-periodization/session/${IDS[u].sessA}/prescribe`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ excludeSessionId, ...body }) }) as never,
      { params: Promise.resolve({ sessionId: IDS[u].sessA }) })
    return { res, json: await res.json().catch(() => null) as Record<string, unknown> | null }
  }
  const storedPlan = async (u: string) => (await pool.query(
    `SELECT phase, prescription_status, prescription FROM session_periodization WHERE user_id = $1 AND program_session_id = $2`, [u, IDS[u].sessA])).rows[0]
  // Timestamps and ids drop out, so the comparison does not depend on which day or run it is.
  const mask = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(mask)
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>)
        // #5120's `loadStepMark` is a record the note reads, added since the plan was captured; no load moves with it.
        .filter(([k]) => k !== 'loadStepMark' && !/(At|expires|Expires|generated|Generated)/.test(k))
        .map(([k, x]) => [k, mask(x)]))
    }
    return v
  }
  const swap = (u: string, o: unknown) => JSON.parse(JSON.stringify(o).replaceAll(IDS[u].p, 'P').replaceAll(IDS[u].a, 'A').replaceAll(IDS[u].sessA, 'SESSION'))

  it('a healthy pass stores exactly the plan main stored, with one model request', async () => {
    gemini.script(reply(U))
    const { res } = await call(U)
    expect(res.status).toBe(200)
    expect(gemini.requests.length).toBe(1)
    const row = await storedPlan(U)
    const actual = JSON.stringify(swap(U, mask(row)), null, 2)
    // To re-capture on `main`: set CAPTURE_4548_GOLDEN to a temp path and copy the file over the .expected.json.
    if (process.env.CAPTURE_4548_GOLDEN) writeFileSync(process.env.CAPTURE_4548_GOLDEN, actual + '\n')
    else expect(actual).toBe(readFileSync(GOLDEN, 'utf8').trimEnd())
  })

  const S = U_STYLED
  it("the week's phase mix lost: no model request, the slot settles as a failed model call settles it, and the next clean pass stores what a never-failed pass stores", async () => {
    gemini.script(reply(S))
    await call(S)
    const clean = swap(S, mask(await storedPlan(S)))
    const cleanPrompt = JSON.stringify(gemini.requests[0].body)
    // What a failed model call stores for this session (the program's own numbers).
    await resetSlot(S)
    gemini.reset(); gemini.script(notJson())
    expect((await call(S)).res.status).toBe(200)
    expect(gemini.requests.length).toBeGreaterThan(0)
    const failedCall = await storedPlan(S)
    expect(failedCall.prescription.source).toBe('rules')
    await resetSlot(S)
    gemini.reset(); gemini.script(reply(S))

    failRead(plan, 'listSessionPeriodizationForProgram', Infinity, 0, 'aggregateSignals')
    const lost = await call(S)
    expect(plan.hits).toBeGreaterThan(0)
    expect(lost.res.status).toBe(200)
    expect(gemini.requests.length).toBe(0)
    const row = await storedPlan(S)
    // The same slot a failed model call leaves: the program's own numbers, applied, not pending ...
    expect(row.prescription_status).toBe(failedCall.prescription_status)
    expect(row.prescription_status).toBe('auto_applied')
    expect(row.prescription.source).toBe('rules')
    const sameExceptWords = (o: unknown) => JSON.stringify(swap(S, mask({ ...(o as object), reasoning: '' })))
    expect(sameExceptWords(row.prescription)).toBe(sameExceptWords(failedCall.prescription))
    expect(row.prescription.reasoning).toContain('could not be read')
    // ... for both clients' read of the session state (the web holds Start while this is true).
    const { isAiPrescriptionPending } = await import('@trainingai/shared/ai-periodization/prescription-pending')
    const stored = await (await (await import('@/lib/data')).getRepository()).getSessionPeriodization(S, IDS[S].sessA)
    expect(isAiPrescriptionPending(stored, { isAiDynamic: true, isBaselinePhase: false })).toBe(false)
    // ... and it expires, so the model is tried again the same day.
    expect(new Date(stored!.prescriptionExpiresAt!).getTime()).toBeLessThan(Date.now() + 7 * 3_600_000)

    healRead(plan as never)
    await resetSlot(S)
    const next = await call(S)
    expect(next.res.status).toBe(200)
    expect(gemini.requests.length).toBe(1)
    expect(JSON.stringify(gemini.requests[0].body)).toBe(cleanPrompt)
    expect(swap(S, mask(await storedPlan(S)))).toEqual(clean)
  })

  it('the lift-preference bases lost: no model request, nothing stored, the retryable 502; the next pass stores what a clean pass stores', async () => {
    gemini.script(reply(U))
    await call(U)
    const clean = swap(U, mask(await storedPlan(U)))
    await beforeEachReset()
    gemini.reset(); gemini.script(reply(U))

    failRead(plan, 'getLastRealOneRmBatch', Infinity, 0)
    const lost = await call(U)
    expect(plan.hits).toBeGreaterThan(0)
    expect(lost.res.status).toBe(502)
    expect(gemini.requests.length).toBe(0)
    expect((await storedPlan(U)).prescription).toBeNull()

    healRead(plan as never)
    const next = await call(U)
    expect(next.res.status).toBe(200)
    expect(gemini.requests.length).toBe(1)
    expect(swap(U, mask(await storedPlan(U)))).toEqual(clean)
  })

  it('a duration re-fit of a stored plan whose inputs are lost is not stored: it falls through to the same stop, before any model call', async () => {
    gemini.script(reply(U))
    expect((await call(U)).res.status).toBe(200)
    const before = JSON.stringify((await storedPlan(U)).prescription)
    gemini.reset()
    failRead(plan, 'getLastRealOneRmBatch', Infinity, 0)
    const lost = await call(U, { durationPreset: 60 })
    expect(lost.res.status).toBe(502)
    expect(gemini.requests.length).toBe(0)
    expect(JSON.stringify((await storedPlan(U)).prescription)).toBe(before)
  })

  it("the week's phase mix lost with a live plan stored: the plan stays byte for byte, on a duration change and on a refresh", async () => {
    gemini.script(reply(S))
    expect((await call(S)).res.status).toBe(200)
    const before = JSON.stringify(await storedPlan(S))
    expect(JSON.parse(before).prescription.source).not.toBe('rules')
    gemini.reset()
    failRead(plan, 'listSessionPeriodizationForProgram', Infinity, 0, 'aggregateSignals')
    const refit = await call(S, { durationPreset: 45 })
    expect(plan.hits).toBeGreaterThan(0)
    expect(refit.res.status).toBe(502)
    expect(JSON.stringify(await storedPlan(S))).toBe(before)
    const refresh = await call(S)
    expect(refresh.res.status).toBe(502)
    expect(JSON.stringify(await storedPlan(S))).toBe(before)
    expect(gemini.requests.length).toBe(0)
    // Neither answer was made by the model, so neither spends its rate limit.
    expect(spent.n[`prescribe:${S}`] ?? 0).toBeLessThanOrEqual(1)
    healRead(plan as never)
  })

  it("a call that stops or settles without asking the model does not spend the model's rate limit; one that asks it does", async () => {
    gemini.script(reply(U))
    expect((await call(U)).res.status).toBe(200)
    expect(spent.n[`prescribe:${U}`]).toBe(1)           // the control: a real generation is charged once
    spent.n = {}; gemini.reset()
    failRead(plan, 'getLastRealOneRmBatch', Infinity, 0)
    expect((await call(U, { durationPreset: 60 })).res.status).toBe(502)   // a re-fit that stops for unread inputs
    expect(gemini.requests.length).toBe(0)
    expect(spent.n[`prescribe:${U}`] ?? 0).toBe(0)
    expect(spent.n[`prescribe-any:${U}`]).toBe(1)       // the outer ceiling still counts the request
    spent.n = {}
    expect((await call(U)).res.status).toBe(502)        // a plain stop, the same
    expect(spent.n[`prescribe:${U}`] ?? 0).toBe(0)
    healRead(plan as never)
    // The week's phase mix lost, settled on the program's own numbers: no model request, no charge.
    failRead(plan, 'listSessionPeriodizationForProgram', Infinity, 0, 'aggregateSignals')
    spent.n = {}
    expect((await call(S)).res.status).toBe(200)
    expect(gemini.requests.length).toBe(0)
    expect(spent.n[`prescribe:${S}`] ?? 0).toBe(0)
  })

  it("Oura's resilience word lost: the plan is still made, and the prompt says it is unknown, never a word", async () => {
    await pool.query(`INSERT INTO oura_daily (user_id, date, resilience_level) VALUES ($1,$2,'solid') ON CONFLICT (user_id, date) DO UPDATE SET resilience_level = 'solid'`, [U, today])
    const promptOf = () => JSON.stringify(gemini.requests[0].body)
    gemini.script(reply(U))
    expect((await call(U)).res.status).toBe(200)
    expect(promptOf()).toContain("Stress resilience (Oura's own level, not a 1-5 score): solid")
    await beforeEachReset()
    gemini.reset(); gemini.script(reply(U))

    failRead(plan, 'getOuraDaily', 1, 1, 'aggregateSignals')
    const lost = await call(U)
    expect(plan.hits).toBe(1)
    expect(lost.res.status).toBe(200)
    expect(gemini.requests.length).toBe(1)
    expect(promptOf()).toMatch(/Stress resilience: unknown\\n/)
    expect(promptOf()).not.toContain('solid')
    expect(promptOf()).not.toContain('Stress resilience: no data')
    await pool.query(`DELETE FROM oura_daily WHERE user_id = $1`, [U])
  })

  it('a person with no other sessions this week and no lift preferences is never stopped and always gets a plan', async () => {
    gemini.script(reply(U_NEW))
    const { res } = await call(U_NEW)
    expect(res.status).toBe(200)
    expect(gemini.requests.length).toBe(1)
    expect((await storedPlan(U_NEW)).prescription).not.toBeNull()
  })

  const resetSlot = async (u: string) => {
    healRead(plan as never)
    await pool.query(`UPDATE session_periodization SET prescription = NULL, prescription_status = 'consumed', prescription_generated_at = NULL, prescription_expires_at = NULL
                       WHERE user_id = $1 AND program_session_id = $2`, [u, IDS[u].sessA])
  }
  const beforeEachReset = () => resetSlot(U)
})
