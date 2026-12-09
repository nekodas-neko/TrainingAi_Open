// #4448 — a lift button's Coach turn reads the lift's stored preference from the prompt block, so the
// model does not spend a call on getExerciseContext to learn the `from` of its proposal.
// Real local Postgres (skips without DATABASE_URL). Made-up names and numbers only; no model call.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { CoachContextSchema } from '@trainingai/shared/coach/context'
import { intentBlock } from '../intents'
import { renderExerciseLines, type ExerciseContext } from '../context'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const U = '00000000-0000-4000-8000-000000444801'
const LIFT = 'Prompt Block Row 4448'
const BARE = 'Prompt Block Curl 4448'

const base: ExerciseContext = {
  sessionExerciseId: 'ex1', exerciseName: 'Row', sessionId: 's1', sessionName: 'Upper', role: 'secondary',
  phaseMode: 'manual', storedPlan: null, recentLogs: [], notes: [],
}

describe('the lift intents (#4448)', () => {
  it.each(['lift_too_heavy', 'lift_too_light', 'lift_more_reps'] as const)('%s no longer sends the model to getExerciseContext', intent => {
    expect(intentBlock(intent)).not.toContain('getExerciseContext')
    expect(intentBlock(intent)).toMatch(/proposeChange/)
  })
})

describe('renderExerciseLines and the stored preference (#4448)', () => {
  it('prints nothing about preference when the caller did not ask for it (every other prompt)', () => {
    expect(renderExerciseLines(base).join('\n')).not.toMatch(/preference/i)
  })
  it('prints the stored fields in the tool\'s own words and units', () => {
    const text = renderExerciseLines({ ...base, preference: { repRange: '8-12', restSec: 90, nextLoadStep: 'heavier', setsDelta: null } }).join('\n')
    expect(text).toContain('repRange "8-12", restSec 90, nextLoadStep "heavier", setsDelta null')
  })
  it('says there is none, so the model does not go looking', () => {
    const text = renderExerciseLines({ ...base, preference: null }).join('\n')
    expect(text).toContain('Stored preference: none')
    // The four fields are still named, each null, so `from` is read off the same words in every case.
    expect(text).toContain('repRange null, restSec null, nextLoadStep null, setsDelta null')
  })
})

describe.skipIf(!canRun)('the context block for a lift (#4448)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let repo: Awaited<ReturnType<typeof import('@/lib/data').getRepositoryAsync>>
  let ctxMod: typeof import('../context')
  let apply: typeof import('../apply')
  const ids = {} as { session: string; lift: string; bare: string }

  const resolve = (ctx: unknown, opts: { training: boolean; preference?: boolean }) =>
    ctxMod.resolveCoachContext(db, repo, U, CoachContextSchema.parse(ctx), TZ, opts)
  const blockOf = async (exercise: string, preference = true) => {
    const r = await resolve({ origin: 'exercise', sessionExerciseId: exercise }, { training: true, preference })
    expect(r.ok).toBe(true)
    return (r as { block: string }).block
  }

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    ctxMod = await import('../context')
    apply = await import('../apply')
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,'coach-block-4448@example.com','x',$2)`, [U, TZ])
    const program = (await pool.query(`INSERT INTO programs (user_id, name, phase_mode, is_active) VALUES ($1,'Block test','manual',true) RETURNING id`, [U])).rows[0].id
    ids.session = (await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1,'Upper',0) RETURNING id`, [program])).rows[0].id
    const ex = async (name: string, pos: number) =>
      (await pool.query(`INSERT INTO session_exercises (session_id, exercise_name, position, exercise_role) VALUES ($1,$2,$3,'secondary') RETURNING id`, [ids.session, name, pos])).rows[0].id
    ids.lift = await ex(LIFT, 0)
    ids.bare = await ex(BARE, 1)
    await pool.query(
      `INSERT INTO exercise_preferences (user_id, exercise_name, rep_min, rep_max, rest_sec, next_load_step, one_shot_set_at, source)
       VALUES ($1,$2,8,12,90,'heavier', now(), 'coach')`, [U, LIFT])
  })
  afterAll(async () => { if (canRun) await pool?.query(`DELETE FROM users WHERE id = $1`, [U]) })

  it('shows the stored load step and rep range, as getExerciseContext returns them', async () => {
    const block = await blockOf(ids.lift)
    expect(block).toContain('repRange "8-12", restSec 90, nextLoadStep "heavier"')
    const tool = await ctxMod.readExerciseContext(db, repo, U, ids.lift, TZ, undefined, { preference: true })
    expect(tool?.preference).toMatchObject({ repRange: '8-12', restSec: 90, nextLoadStep: 'heavier' })
  })

  it('says so when the lift has none', async () => {
    expect(await blockOf(ids.bare)).toContain('Stored preference: none')
  })

  it('prints no preference when the client does not render lift cards', async () => {
    expect(await blockOf(ids.lift, false)).not.toMatch(/preference/i)
  })

  it('leaves the plain chat, a session origin and a nutrition chat byte-identical, with or without the option', async () => {
    const cases: [unknown, boolean][] = [
      [undefined, true],
      [{ origin: 'home' }, true],
      [{ origin: 'session', programSessionId: ids.session }, true],
      [{ origin: 'nutrition' }, false],
    ]
    for (const [ctx, training] of cases) {
      const a = await ctxMod.resolveCoachContext(db, repo, U, ctx ? CoachContextSchema.parse(ctx) : undefined, TZ, { training })
      const b = await ctxMod.resolveCoachContext(db, repo, U, ctx ? CoachContextSchema.parse(ctx) : undefined, TZ, { training, preference: true })
      expect(b).toEqual(a)
    }
  })

  it('a proposal whose `from` comes from the block applies cleanly', async () => {
    const block = await blockOf(ids.lift)
    const from = /nextLoadStep ("[a-z]+"|null)/.exec(block)![1]
    const change = { id: 'c1', field: 'nextLoadStep', from: JSON.parse(from), to: 'lighter' }
    const patch = { domain: 'lift_preference', targetId: ids.lift, changes: [change] } as never
    const done = await apply.applyCoachPatch(db, U, patch, ['c1'], '2026-11-22', TZ)
    expect(done).toMatchObject({ ok: true })
    const row = (await pool.query(`SELECT next_load_step FROM exercise_preferences WHERE user_id = $1 AND exercise_name = $2`, [U, LIFT])).rows[0]
    expect(row.next_load_step).toBe('lighter')
  })
})
