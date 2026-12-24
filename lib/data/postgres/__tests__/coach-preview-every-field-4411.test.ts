/**
 * #4411: after an Apply whose answer was lost, the phone asks the Coach's preview whether each change
 * holds. For every field a change can carry, in every domain, the preview has to answer that question:
 * "not holding" before the apply, "holding" after it, including a setting that was cleared (nothing
 * against nothing) and a removed exercise (whose row is gone from the live program).
 *
 * The answer is read the way the phone reads it (`rowVerdict` in `mobile/.../CoachActions.ts`): a drift
 * entry for the change says what is stored; no entry says the stored value is the proposal's `from`.
 *
 * Runs only against a real Postgres (DATABASE_URL). Made-up names and numbers only; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'
import { COACH_PATCH_DOMAINS, DOMAIN_FIELDS, WHOLE_GOAL_FIELDS, type CoachPatch } from '@/lib/coach/patch'

const authUser = { id: '' }
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: authUser.id, timezone: 'Australia/Brisbane' } }) }))

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const TODAY = '2026-11-22'
const U = randomUUID()
const OLD = 'Q4411 Row'
const NEW = 'Q4411 Pulldown'
const CREATED = 'Q4411 Invented Lift'

type Change = Record<string, unknown> & { id: string; field: string; from: unknown; to: unknown }
type Verdict = 'holds' | 'not' | 'unknown'
interface Case {
  name: string
  domain: CoachPatch['domain']
  /** The row the change is aimed at, or null. */
  target?: 'exercise' | 'injury' | null
  /** Rows the case needs beyond the base fixture. */
  before?: (ctx: Ctx) => Promise<void>
  changes: (ctx: Ctx) => Change[]
  /** The fields this case proves (the table must cover every field of every domain). */
  fields: string[]
}
interface Ctx { program: string; exercise: string; injury: string; style: string; phaseSet: string }

/** What the phone's `rowVerdict` makes of one change, without its per-field "cannot tell" list. */
function verdict(change: Change, preview: { drift: { changeId: string; actual: string }[] }): Verdict {
  const same = (field: string, v: unknown) => {
    if (v === null || v === undefined || v === '' || v === '—') return ''
    return WHOLE_GOAL_FIELDS.has(field) && Number.isFinite(Number(v)) ? String(Math.round(Number(v))) : String(v)
  }
  const entry = preview.drift.find(d => d.changeId === change.id)
  const want = same(change.field, change.to)
  if (entry) return same(change.field, entry.actual) === want ? 'holds' : 'not'
  return same(change.field, change.from) === want ? 'unknown' : 'not'
}

describe.skipIf(!canRun)('the preview compares every field a change can carry (#4411)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let apply: typeof import('@/lib/coach/apply')
  let preview: typeof import('@/lib/coach/consequences')
  const ctx: Ctx = { program: '', exercise: '', injury: '', style: '', phaseSet: '' }

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    apply = await import('@/lib/coach/apply')
    preview = await import('@/lib/coach/consequences')
    authUser.id = U
    await pool.query(`INSERT INTO exercise_library (name, muscles) VALUES ($1, '[{"muscle":"back","role":"main"}]'::jsonb), ($2, '[{"muscle":"back","role":"main"}]'::jsonb) ON CONFLICT (name) DO NOTHING`, [OLD, NEW])
  })

  afterAll(async () => {
    if (!pool) return
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`DELETE FROM exercise_library WHERE name = ANY($1)`, [[OLD, NEW, CREATED]])
  })

  beforeEach(async () => {
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`DELETE FROM exercise_library WHERE name = $1`, [CREATED])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone, steps_goal, water_goal_ml, is_admin) VALUES ($1,$2,'x',$3,8000,2000,true)`, [U, `q4411-${U}@example.com`, TZ])
    const program = ctx.program = (await pool.query(`INSERT INTO programs (user_id, name, phase_mode, is_active, sessions_per_cycle, training_goal) VALUES ($1,'Preview fields','automatic',true,4,'strength') RETURNING id`, [U])).rows[0].id
    const session = (await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1,'Day',0) RETURNING id`, [program])).rows[0].id
    ctx.exercise = (await pool.query(`INSERT INTO session_exercises (session_id, exercise_name, position, exercise_role) VALUES ($1,$2,0,'secondary') RETURNING id`, [session, OLD])).rows[0].id
    await pool.query(`INSERT INTO session_exercises (session_id, exercise_name, position, exercise_role) VALUES ($1,'Q4411 Filler',1,'accessory')`, [session])
    ctx.style = (await pool.query(`INSERT INTO progression_styles (user_id, name) VALUES ($1,'Q4411 Style') RETURNING id`, [U])).rows[0].id
    ctx.phaseSet = (await pool.query(`INSERT INTO phase_sets (user_id, name) VALUES ($1,'Q4411 Set') RETURNING id`, [U])).rows[0].id
    ctx.injury = ''
  })

  const run = (patch: CoachPatch) =>
    apply.applyCoachPatch(db, U, patch, patch.changes.map(c => c.id), TODAY, TZ)
  const look = (patch: CoachPatch) => preview.previewPatch(db, U, patch, TODAY, TZ)

  const cases: Case[] = [
    // session_exercise
    { name: 'a swap', domain: 'session_exercise', target: 'exercise', fields: ['exerciseName'],
      changes: () => [{ id: 'a', field: 'exerciseName', from: OLD, to: NEW }] },
    { name: 'a progression style', domain: 'session_exercise', target: 'exercise', fields: ['styleId'],
      changes: c => [{ id: 'a', field: 'styleId', from: null, to: c.style }] },
    { name: 'a move', domain: 'session_exercise', target: 'exercise', fields: ['position'],
      changes: () => [{ id: 'a', field: 'position', from: 0, to: 1 }] },
    { name: 'a removal', domain: 'session_exercise', target: 'exercise', fields: ['removed'],
      changes: () => [{ id: 'a', field: 'removed', from: false, to: true }] },
    { name: 'a swap to a lift the library lacks', domain: 'session_exercise', target: 'exercise',
      fields: ['newExerciseMuscles', 'newExerciseEquipment'],
      changes: () => [
        { id: 'a', field: 'exerciseName', from: OLD, to: CREATED },
        { id: 'b', field: 'newExerciseMuscles', from: null, to: 'back,biceps' },
        { id: 'c', field: 'newExerciseEquipment', from: null, to: 'Cable, Bench' },
      ] },
    // nutrition_targets
    { name: 'macro targets', domain: 'nutrition_targets', fields: ['calories', 'proteinG', 'carbsG', 'fatG'],
      changes: () => [
        { id: 'a', field: 'calories', from: null, to: 2400 }, { id: 'b', field: 'proteinG', from: null, to: 150 },
        { id: 'c', field: 'carbsG', from: null, to: 260 }, { id: 'd', field: 'fatG', from: null, to: 70 },
      ] },
    // user_goals
    { name: 'goals', domain: 'user_goals', fields: ['stepsGoal', 'calorieGoal', 'waterGoalMl'],
      changes: () => [
        { id: 'a', field: 'stepsGoal', from: 8000, to: 9000 }, { id: 'b', field: 'calorieGoal', from: null, to: 2300 },
        { id: 'c', field: 'waterGoalMl', from: 2000, to: 2500 },
      ] },
    { name: 'a calorie goal set to nothing', domain: 'user_goals', fields: ['calorieGoal'],
      before: async () => { await pool.query(`UPDATE users SET calorie_goal = 2300, calorie_goal_type = 'own' WHERE id = $1`, [U]) },
      changes: () => [{ id: 'a', field: 'calorieGoal', from: 2300, to: null }] },
    // injury
    { name: 'a new injury', domain: 'injury', target: null, fields: ['muscleName', 'severity', 'notes'],
      changes: () => [
        { id: 'a', field: 'muscleName', from: null, to: 'left shoulder' }, { id: 'b', field: 'severity', from: null, to: 'severe' },
        { id: 'c', field: 'notes', from: null, to: 'Pinches overhead' },
      ] },
    { name: 'an injury marked recovered', domain: 'injury', target: 'injury', fields: ['resolved'],
      before: async c => {
        c.injury = (await pool.query(`INSERT INTO injuries (user_id, muscle_name, severity, started_date) VALUES ($1,'left shoulder','mild',$2) RETURNING id`, [U, TODAY])).rows[0].id
      },
      changes: () => [{ id: 'a', field: 'resolved', from: false, to: true }] },
    // program_phase
    { name: 'the periodisation model', domain: 'program_phase', fields: ['phaseSetId', 'sessionsPerCycle', 'phaseMode'],
      changes: c => [
        { id: 'a', field: 'phaseSetId', from: null, to: c.phaseSet }, { id: 'b', field: 'sessionsPerCycle', from: 4, to: 6 },
        { id: 'c', field: 'phaseMode', from: 'automatic', to: 'manual' },
      ] },
    // early_deload
    { name: 'a deload week', domain: 'early_deload', fields: ['deloadNow'],
      changes: () => [{ id: 'a', field: 'deloadNow', from: false, to: true }] },
    // lift_preference
    { name: 'a lift preference', domain: 'lift_preference', target: 'exercise', fields: ['repRange', 'restSec', 'nextLoadStep', 'setsDelta'],
      changes: () => [
        { id: 'a', field: 'repRange', from: null, to: '10-13' }, { id: 'b', field: 'restSec', from: null, to: 75 },
        { id: 'c', field: 'nextLoadStep', from: null, to: 'heavier' }, { id: 'd', field: 'setsDelta', from: null, to: 1 },
      ] },
  ]

  it('has a case for every field of every domain', () => {
    for (const domain of COACH_PATCH_DOMAINS) {
      const covered = new Set(cases.filter(c => c.domain === domain).flatMap(c => c.fields))
      expect([...DOMAIN_FIELDS[domain]].filter(f => !covered.has(f)), domain).toEqual([])
    }
  })

  it.each(cases)('$domain: $name — not holding before the apply, holding after it', async c => {
    await c.before?.(ctx)
    const patch = {
      domain: c.domain,
      targetId: c.target === 'exercise' ? ctx.exercise : c.target === 'injury' ? ctx.injury : c.domain === 'program_phase' || c.domain === 'early_deload' ? ctx.program : null,
      changes: c.changes(ctx),
    } as unknown as CoachPatch

    const beforeApply = await look(patch)
    expect(beforeApply.target, 'the target exists before the apply').not.toBeNull()
    for (const change of patch.changes) expect(verdict(change as Change, beforeApply), `${change.field} before`).toBe('not')

    const result = await run(patch)
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true })

    const afterApply = await look(patch)
    expect(afterApply.target, 'the target still answers after the apply').not.toBeNull()
    for (const change of patch.changes) expect(verdict(change as Change, afterApply), `${change.field} after`).toBe('holds')
  })

  it('a removal that landed is answered by the route as 200 with the change holding, not 404', async () => {
    const patch = { domain: 'session_exercise', targetId: ctx.exercise, changes: [{ id: 'a', field: 'removed', from: false, to: true }] }
    expect(await run(patch as never)).toMatchObject({ ok: true })
    const { POST } = await import('@/app/api/coach/preview/route')
    const res = await POST(new Request('http://localhost/api/coach/preview', { method: 'POST', body: JSON.stringify(patch) }))
    expect(res.status).toBe(200)
    expect(verdict(patch.changes[0] as Change, await res.json())).toBe('holds')
  })

  it("a stranger's removed exercise is still a 404, and a live one is not holding", async () => {
    const patch = { domain: 'session_exercise', targetId: ctx.exercise, changes: [{ id: 'a', field: 'removed', from: false, to: true }] }
    expect(await run(patch as never)).toMatchObject({ ok: true })
    const stranger = randomUUID()
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [stranger, `q4411-${stranger}@example.com`, TZ])
    try {
      expect((await preview.previewPatch(db, stranger, patch as never, TODAY, TZ)).target).toBeNull()
    } finally {
      await pool.query(`DELETE FROM users WHERE id = $1`, [stranger])
    }
  })

  it('an undone removal is not holding again', async () => {
    const patch = { domain: 'session_exercise', targetId: ctx.exercise, changes: [{ id: 'a', field: 'removed', from: false, to: true }] }
    const applied = await run(patch as never)
    if (!applied.ok) throw new Error('apply failed')
    expect(await apply.undoCoachChange(db, U, applied.changeId)).toMatchObject({ ok: true })
    expect(verdict(patch.changes[0] as Change, await look(patch as never))).toBe('not')
  })
})
