// #4534 — the Coach refuses another person's proposal, and a field outside its domain, through the real routes.
//
// Three mutations in real code left every whole-turn Coach test passing, because #4501's suite has one
// user and every proposal in it is valid:
//   1. the ownership filter removed from `findRow` (lift preference, lib/coach/domains/lift-preference.ts)
//   2. the ownership filter removed from `loadTarget` (lib/coach/domains/session-exercise.ts)
//   3. the model-facing patch schema (`patchChangeSchemaForDomains`) accepting a field outside its domain
//
// Everything below the routes is real: `/api/coach`, `/api/coach/preview`, `/api/coach/apply`, the
// repository, Postgres and the patch checks. Only `auth`, the rate limit and the model's `fetch` (a scripted
// fake, lib/ai/__tests__/helpers/fake-gemini.ts) are replaced. No model call is made.
//
// Runs only against a real Postgres (DATABASE_URL), like #4501's file. Made-up users, names and numbers.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import { gemini, functionCall } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { todayInTz } from '@trainingai/shared/date-utils'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/lib/ai/retry', async importOriginal =>
  (await import('@/lib/ai/__tests__/helpers/instant-backoff')).withInstantBackoff(await importOriginal()))

const authUser = { id: '' }
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: authUser.id, timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const OWNER = '00000000-0000-4000-8000-0000045340a1'
const OTHER = '00000000-0000-4000-8000-0000045340a2'
const LIFT = 'Other Person Curl 4534'
const NO_SUCH = '00000000-0000-4000-8000-0000045340ff'

type Chunk = { type: string; [k: string]: unknown }

describe.skipIf(!canRun)('the Coach refuses another person\'s proposal and a field outside its domain (#4534)', () => {
  let pool: import('pg').Pool
  // Each person's one session exercise (the same lift name on purpose: the lift preference is found by name).
  const slot = { [OWNER]: '', [OTHER]: '' } as Record<string, string>
  const today = todayInTz(TZ)
  // The route works out "today" again on every call; the clock is held at local midday of the day the
  // file started on, so a run that crosses Brisbane's midnight cannot read a different day (#4526).
  const MIDDAY = new Date(`${today}T12:00:00+10:00`)

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: MIDDAY })
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    await cleanUp()
    for (const id of [OWNER, OTHER]) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [id, `coach-other-person-${id}@example.com`, TZ])
    }
    await pool.query(
      `INSERT INTO exercise_library (name, muscles, equipment) VALUES ($1, '[{"muscle":"biceps","role":"main"}]'::jsonb, ARRAY['Dumbbell'])`, [LIFT])
    for (const [n, id] of [[1, OWNER], [2, OTHER]] as const) {
      const program = `00000000-0000-4000-8000-00000453400${n}`
      const session = `00000000-0000-4000-8000-00000453401${n}`
      slot[id] = `00000000-0000-4000-8000-00000453402${n}`
      await pool.query(`INSERT INTO programs (id, user_id, name, phase_mode, is_active, training_goal) VALUES ($1,$2,'Other Person','manual',true,'strength')`, [program, id])
      await pool.query(`INSERT INTO program_sessions (id, program_id, name, position) VALUES ($1,$2,'Upper',0)`, [session, program])
      await pool.query(
        `INSERT INTO session_exercises (id, session_id, exercise_name, exercise_id, position, exercise_role, muscle_groups)
         VALUES ($1,$2,$3,(SELECT id FROM exercise_library WHERE name = $3),0,'secondary',ARRAY['biceps'])`, [slot[id], session, LIFT])
    }
  })

  async function cleanUp() {
    await pool?.query(`DELETE FROM users WHERE id = ANY($1)`, [[OWNER, OTHER]])
    await pool?.query(`DELETE FROM exercise_library WHERE name = $1`, [LIFT])
  }

  afterAll(async () => {
    vi.useRealTimers()
    await cleanUp()
  })

  beforeEach(async () => {
    gemini.reset()
    turnsPlayed = 0
    await pool.query(`DELETE FROM ai_call_log WHERE user_id = ANY($1)`, [[OWNER, OTHER]])
    await pool.query(`DELETE FROM coach_changes WHERE user_id = ANY($1)`, [[OWNER, OTHER]])
    await pool.query(`DELETE FROM exercise_preferences WHERE user_id = ANY($1)`, [[OWNER, OTHER]])
    // The owner's lift preference: 6-8 reps. Fixed ids and timestamps so any rewrite shows in the snapshot.
    await pool.query(
      `INSERT INTO exercise_preferences (user_id, exercise_id, exercise_name, rep_min, rep_max, source, created_at, updated_at)
       VALUES ($1,(SELECT id FROM exercise_library WHERE name = $2),$2,6,8,'coach','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')`, [OWNER, LIFT])
    await pool.query(`UPDATE session_exercises SET deleted_at = NULL, position = 0 WHERE id = ANY($1)`, [[slot[OWNER], slot[OTHER]]])
  })

  // The route writes its `ai_call_log` row fire-and-forget after the stream ends; each turn waits for its own
  // row so none lands after `beforeEach` has cleared the table (the same wait as #4501's file).
  let turnsPlayed = 0
  const logCount = async () => Number((await pool.query(`SELECT count(*)::int n FROM ai_call_log WHERE user_id = ANY($1)`, [[OWNER, OTHER]])).rows[0].n)
  const settleLog = () => vi.waitFor(async () => { expect(await logCount()).toBe(turnsPlayed) }, { timeout: 5000, interval: 10 })
  afterEach(async () => { await settleLog() })

  /** Every row either person owns that a proposal could touch, whole, for a before/after comparison. */
  async function snapshot() {
    const q = async (sql: string) => (await pool.query(sql, [[OWNER, OTHER]])).rows
    return {
      prefs: await q(`SELECT * FROM exercise_preferences WHERE user_id = ANY($1) ORDER BY user_id`),
      slots: await q(`SELECT se.* FROM session_exercises se JOIN program_sessions ps ON ps.id = se.session_id JOIN programs p ON p.id = ps.program_id WHERE p.user_id = ANY($1) ORDER BY se.id`),
      changes: await q(`SELECT id FROM coach_changes WHERE user_id = ANY($1)`),
      users: await q(`SELECT calorie_goal, steps_goal, timezone, id FROM users WHERE id = ANY($1) ORDER BY id`),
    }
  }

  async function preview(patch: unknown) {
    const { POST } = await import('@/app/api/coach/preview/route')
    return POST(new Request('http://localhost/api/coach/preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) }))
  }
  async function apply(patch: unknown, accepted: string[]) {
    const { POST } = await import('@/app/api/coach/apply/route')
    return POST(new Request('http://localhost/api/coach/apply', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ patch, acceptedChangeIds: accepted }) }))
  }
  const answer = async (res: Response) => ({ status: res.status, body: await res.json() as Record<string, unknown> })

  const liftPatch = (targetId: string, from: string | null = '6-8') => ({ domain: 'lift_preference', targetId, changes: [{ id: 'c1', field: 'repRange', from, to: '8-10' }] })
  const removePatch = (targetId: string) => ({ domain: 'session_exercise', targetId, changes: [{ id: 'c1', field: 'removed', from: false, to: true }] })

  // ── 1 and 2. another person's proposal and another person's ids ───────────────

  it.each([
    ['a lift preference', liftPatch],
    ['a removal from a session', removePatch],
  ] as const)('1. %s proposed for the owner\'s row by someone else: refused as not found, like an id that does not exist, nothing written', async (_name, make) => {
    const before = await snapshot()
    authUser.id = OTHER
    // The owner's proposal, sent by the other person (the owner's session-exercise id is the target)…
    const previewed = await answer(await preview(make(slot[OWNER])))
    const applied = await answer(await apply(make(slot[OWNER]), ['c1']))
    // …is answered exactly as an id that exists for nobody: the answer does not say whether the id exists.
    const previewedNone = await answer(await preview(make(NO_SUCH)))
    const appliedNone = await answer(await apply(make(NO_SUCH), ['c1']))
    expect(previewed).toEqual({ status: 404, body: { error: 'Not found' } })
    expect(applied).toEqual({ status: 404, body: { error: 'Not found' } })
    expect(previewed).toEqual(previewedNone)
    expect(applied).toEqual(appliedNone)
    expect(await snapshot()).toEqual(before)
  })

  // ── 2b. the same lift name, two people ───────────────────────────────────────

  it('2. the same lift in two people\'s programs: the other person\'s preview and apply never read or write the owner\'s preference', async () => {
    authUser.id = OTHER
    const before = await snapshot()
    // The other person has no preference for the lift. A proposal that says "from 6-8" (the owner's range) is stale for them.
    const stale = await answer(await preview(liftPatch(slot[OTHER], '6-8')))
    expect(stale.status).toBe(200)
    // Compared on the raw values, not on the display dash for "no value": the proposal's expectation is the
    // owner's range, the other person's stored columns are empty, and what the preview reports as the
    // current value is not the owner's.
    const drift = stale.body.drift as { changeId: string; field: string; expected: string; actual: string }[]
    expect(drift).toHaveLength(1)
    expect(drift[0]).toMatchObject({ changeId: 'c1', field: 'repRange', expected: '6-8' })
    expect(drift[0].actual).not.toContain('6')
    expect(drift[0].actual).not.toContain('8')
    const { rows: theirs } = await pool.query(`SELECT rep_min, rep_max FROM exercise_preferences WHERE user_id = $1`, [OTHER])
    expect(theirs).toEqual([])
    const refused = await answer(await apply(liftPatch(slot[OTHER], '6-8'), ['c1']))
    expect(refused.status).toBe(409)
    expect(await snapshot()).toEqual(before)

    // A proposal that says "from nothing" is current for them and lands on their own row only.
    const fresh = await answer(await preview(liftPatch(slot[OTHER], null)))
    expect(fresh.status).toBe(200)
    expect(fresh.body.drift).toEqual([])
    expect((await answer(await apply(liftPatch(slot[OTHER], null), ['c1']))).status).toBe(200)
    const { rows } = await pool.query(`SELECT user_id, rep_min, rep_max FROM exercise_preferences WHERE user_id = ANY($1) ORDER BY rep_min`, [[OWNER, OTHER]])
    expect(rows).toEqual([{ user_id: OWNER, rep_min: 6, rep_max: 8 }, { user_id: OTHER, rep_min: 8, rep_max: 10 }])
    const after = await snapshot()
    expect(after.prefs.find(r => r.user_id === OWNER)).toEqual(before.prefs.find(r => r.user_id === OWNER))
  })

  // ── 3. a field outside its domain ────────────────────────────────────────────

  it('3a. a proposal whose field belongs to another domain: refused by preview and apply, nothing written', async () => {
    authUser.id = OWNER
    const before = await snapshot()
    // A calorie field aimed at a lift row (and an exercise swap aimed at a nutrition target).
    const strayCalories = { domain: 'lift_preference', targetId: slot[OWNER], changes: [{ id: 'c1', field: 'calories', from: null, to: 2200 }] }
    const strayExercise = { domain: 'nutrition_targets', targetId: null, changes: [{ id: 'c1', field: 'exerciseName', from: LIFT, to: 'Other Press 4534' }] }
    for (const patch of [strayCalories, strayExercise]) {
      expect(await answer(await preview(patch))).toEqual({ status: 404, body: { error: 'Not found' } })
      expect(await answer(await apply(patch, ['c1']))).toEqual({ status: 400, body: { error: 'Those fields do not belong to that domain' } })
    }
    expect(await snapshot()).toEqual(before)
  })

  it('3b. a model that proposes a field its scope does not offer: refused at parse, no card reaches the phone, nothing written', async () => {
    authUser.id = OWNER
    const before = await snapshot()
    // The nutrition chat offers `nutrition_targets` and `user_goals`; an exercise swap is outside both.
    const patch = { domain: 'nutrition_targets', targetId: null, changes: [{ id: 'c1', field: 'exerciseName', from: LIFT, to: 'Other Press 4534' }] }
    gemini.reset()
    gemini.script(functionCall('proposeChange', { kind: 'change_preview', title: 'Swap the curl', patch }))
    const { POST } = await import('@/app/api/coach/route')
    const res = await POST(new Request('http://localhost/api/coach', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'Swap my curl' }] }], scope: 'nutrition' }),
    }))
    expect(res.status).toBe(200)
    const chunks = (await res.text()).split('\n\n').map(b => b.replace(/^data: /, '').trim()).filter(b => b && b !== '[DONE]').map(b => JSON.parse(b) as Chunk)
    turnsPlayed++
    await settleLog()
    // The SDK refused the tool call's input against the scope's schema: it is an input error, never an available card.
    expect(chunks.filter(c => c.type === 'tool-input-available' && c.toolName === 'proposeChange')).toHaveLength(0)
    expect(chunks.some(c => c.type === 'tool-input-error' && c.toolName === 'proposeChange')).toBe(true)
    expect(await snapshot()).toEqual(before)
  })

  // ── 4. undoing someone else's applied change ─────────────────────────────────

  it('4. another person cannot undo the owner\'s applied change: refused as not found, like an id that does not exist, and the change stands', async () => {
    const undo = async (id: string) => {
      const { POST } = await import('@/app/api/coach/apply/[id]/undo/route')
      return POST(new Request(`http://localhost/api/coach/apply/${id}/undo`, { method: 'POST' }), { params: Promise.resolve({ id }) })
    }
    authUser.id = OWNER
    expect((await answer(await apply(liftPatch(slot[OWNER]), ['c1']))).status).toBe(200)
    const { rows } = await pool.query(`SELECT id FROM coach_changes WHERE user_id = $1 AND undone_at IS NULL ORDER BY applied_at DESC LIMIT 1`, [OWNER])
    const changeId = rows[0].id as string
    const applied = await snapshot()
    expect(applied.prefs.find(r => r.user_id === OWNER)).toMatchObject({ rep_min: 8, rep_max: 10 })

    authUser.id = OTHER
    const theirs = await answer(await undo(changeId))
    const none = await answer(await undo(NO_SUCH))
    expect(theirs).toEqual({ status: 404, body: { error: 'Not found' } })
    expect(theirs).toEqual(none)
    expect(await snapshot()).toEqual(applied)
    const stillApplied = await pool.query(`SELECT undone_at FROM coach_changes WHERE id = $1`, [changeId])
    expect(stillApplied.rows[0].undone_at).toBeNull()

    // The owner still can, and it puts their own row back.
    authUser.id = OWNER
    expect((await answer(await undo(changeId))).status).toBe(200)
    expect((await snapshot()).prefs.find(r => r.user_id === OWNER)).toMatchObject({ rep_min: 6, rep_max: 8 })
  })
})
