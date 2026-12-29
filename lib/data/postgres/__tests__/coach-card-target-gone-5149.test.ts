/**
 * #5149: a Coach card whose target was deleted offers no Apply, and a phase or early-deload card applies only
 * to the program it was drawn for.
 *
 * Runs only against a real Postgres (DATABASE_URL). Made-up names only; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const TODAY = '2026-11-22'
const U = randomUUID()
const OTHER = randomUUID()
const session = vi.hoisted(() => ({ userId: '' }))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: session.userId, timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

describe.skipIf(!canRun)('Coach cards and a target deleted since (#5149)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let apply: typeof import('@/lib/coach/apply')
  let preview: typeof import('@/lib/coach/consequences').previewPatch

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    apply = await import('@/lib/coach/apply')
    preview = (await import('@/lib/coach/consequences')).previewPatch
  })
  afterAll(async () => { if (pool) await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[U, OTHER]]) })
  beforeEach(async () => {
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[U, OTHER]])
    for (const id of [U, OTHER]) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [id, `q5149-${id}@example.com`, TZ])
    }
  })

  const program = async (name: string, { active = true, mode = 'automatic', created = '2026-01-01T00:00:00Z', user = U } = {}) => {
    const id = (await pool.query(`INSERT INTO programs (user_id, name, phase_mode, is_active, created_at) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [user, name, mode, active, created])).rows[0].id as string
    const session = (await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1,'Day',0) RETURNING id`, [id])).rows[0].id as string
    const slot = (await pool.query(`INSERT INTO session_exercises (session_id, exercise_name, position) VALUES ($1,'Q5149 Fly',0) RETURNING id`, [session])).rows[0].id as string
    return { id, slot }
  }
  const injury = async (deleted: boolean) => (await pool.query(
    `INSERT INTO injuries (user_id, muscle_name, severity, started_date, deleted_at) VALUES ($1,'left shoulder','mild','2026-11-01',$2) RETURNING id`,
    [U, deleted ? new Date() : null])).rows[0].id as string
  const patchOf = (domain: string, targetId: string | null, changes: Record<string, unknown>[]) => ({ domain, targetId, changes }) as never
  const recover = (id: string) => patchOf('injury', id, [
    { id: 'm', field: 'muscleName', from: null, to: 'left shoulder' }, { id: 'r', field: 'resolved', from: false, to: true },
  ])
  const PHASE = [{ id: 'c', field: 'sessionsPerCycle', from: null, to: 4 }]
  const DELOAD = [{ id: 'd', field: 'deloadNow', from: false, to: true }]
  const look = (patch: never) => preview(db, U, patch, TODAY, TZ)
  const run = (patch: { changes: { id: string }[] }) => apply.applyCoachPatch(db, U, patch as never, patch.changes.map(c => c.id), TODAY, TZ)
  // The route answers 404 for this, as it did before: an older phone build checking a lost Apply reads any 200
  // without drift as "not applied". The cards put their own words on the 404.
  const GONE = { consequences: [], drift: [], target: null }
  const routeStatus = async (patch: unknown) => {
    session.userId = U
    const { POST } = await import('@/app/api/coach/preview/route')
    return (await POST(new Request('http://localhost/api/coach/preview', { method: 'POST', body: JSON.stringify(patch) }))).status
  }
  const rows = async () => (await pool.query(`SELECT * FROM programs WHERE user_id = ANY($1) ORDER BY id`, [[U, OTHER]])).rows
  const changeCount = async () => Number((await pool.query(`SELECT count(*) n FROM coach_changes WHERE user_id = $1`, [U])).rows[0].n)

  it('Mark recovered on a deleted injury is not found in preview; on a live one it does not', async () => {
    expect(await look(recover(await injury(true)) )).toMatchObject(GONE)
    expect(await routeStatus(recover(await injury(true)) )).toBe(404)
    const live = await look(recover(await injury(false)))
    expect(live.refusal).toBeUndefined()
    expect(live.target).not.toBeNull()
  })

  it.each([
    ['session_exercise', [{ id: 'x', field: 'exerciseName', from: 'Q5149 Fly', to: 'Q5149 Press' }]],
    ['session_exercise', [{ id: 'x', field: 'removed', from: false, to: true }]],
    ['lift_preference', [{ id: 'x', field: 'restSec', from: null, to: 90 }]],
  ])('a %s card for a deleted program is not found in preview', async (domain, changes) => {
    const { id, slot } = await program('Q5149')
    await pool.query(`UPDATE programs SET deleted_at = now() WHERE id = $1`, [id])
    expect(await look(patchOf(domain, slot, changes))).toMatchObject(GONE)
    expect(await routeStatus(patchOf(domain, slot, changes))).toBe(404)
  })

  it('a removal whose slot is already removed still reads as holding', async () => {
    const { slot } = await program('Q5149')
    await pool.query(`UPDATE session_exercises SET deleted_at = now() WHERE id = $1`, [slot])
    const res = await look(patchOf('session_exercise', slot, [{ id: 'x', field: 'removed', from: false, to: true }]))
    expect(res.refusal).toBeUndefined()
    expect(res.drift).toHaveLength(1)
  })

  it("another account's slot is still not found", async () => {
    const theirs = await program('Q5149 theirs', { user: OTHER })
    for (const domain of ['session_exercise', 'lift_preference']) {
      expect((await look(patchOf(domain, theirs.slot, [{ id: 'x', field: domain === 'session_exercise' ? 'position' : 'restSec', from: null, to: 90 }]))).target).toBeNull()
    }
  })

  it('a slot removed outright answers as one that never existed: not found', async () => {
    const { slot } = await program('Q5149')
    await pool.query(`DELETE FROM session_exercises WHERE id = $1`, [slot])
    expect((await look(patchOf('session_exercise', slot, [{ id: 'x', field: 'position', from: 0, to: 1 }]))).target).toBeNull()
  })

  it.each([['program_phase', PHASE], ['early_deload', DELOAD]] as const)(
    'a %s proposal is saved with the program the person is on, whatever the model named', async (domain, changes) => {
      const { buildWidgetTools } = await import('@/lib/coach/tools')
      const { COACH_SCOPES } = await import('@/lib/coach/scopes')
      const active = randomUUID()
      const tools = buildWidgetTools({ getActiveProgram: async () => ({ id: active }) } as never, U, COACH_SCOPES.general, TZ)
      const schema = tools.proposeChange!.inputSchema as import('zod').ZodType<{ patch: { targetId: string | null } }>
      for (const targetId of [null, randomUUID()]) {
        const out = await schema.safeParseAsync({ kind: 'change_preview', title: 'x', patch: { domain, targetId, changes } })
        expect(out.data?.patch.targetId).toBe(active)
      }
    })

  it.each([
    ['there is no active program', async () => null],
    ['the program cannot be read', async () => { throw new Error('made-up read failure') }],
  ])('a proposal is saved with no program id when %s, whatever the model named', async (_n, getActiveProgram) => {
    const { buildWidgetTools } = await import('@/lib/coach/tools')
    const { COACH_SCOPES } = await import('@/lib/coach/scopes')
    const tools = buildWidgetTools({ getActiveProgram } as never, U, COACH_SCOPES.general, TZ)
    const schema = tools.proposeChange!.inputSchema as import('zod').ZodType<{ patch: { targetId: string | null } }>
    const out = await schema.safeParseAsync({ kind: 'change_preview', title: 'x', patch: { domain: 'early_deload', targetId: randomUUID(), changes: DELOAD } })
    expect(out.data?.patch.targetId).toBeNull()
  })

  // A phone build from before this settles a lost Apply with a preview it takes as it comes. This drives its
  // `check` against the real route: a 200 with no drift would read as "not applied, tap Apply to try again".
  it('an older phone build checking a lost Apply on a gone target says it could not tell', async () => {
    // Loaded by a path built at run time, so this suite's type check does not take in the phone app's sources.
    const phone = (file: string) => import(/* @vite-ignore */ `../../../../mobile/src/features/${file}.ts`)
    const { CoachActions } = await phone('coach/data/CoachActions')
    const { previewSchema } = await phone('coach/data/models')
    const { ApiError } = await phone('account/api/client')
    const { POST } = await import('@/app/api/coach/preview/route')
    const post = async (path: string, body: unknown) => {
      const res = await POST(new Request(`http://localhost${path}`, { method: 'POST', body: JSON.stringify(body) }))
      if (!res.ok) throw new ApiError(res.status)
      return res.json()
    }
    class OlderBuild extends CoachActions {
      // `preview` as it is on `main`, whose schema has no `gone` and so drops it; `check` is otherwise unchanged.
      async preview(patch: unknown) {
        const read = previewSchema.parse(await post('/api/coach/preview', patch))
        delete read.gone
        return read
      }
    }
    const Build = OlderBuild as unknown as new (resources: unknown, onChanged: () => void) => { check: (p: unknown, ids: string[]) => Promise<unknown> }
    const build = new Build({ connection: { post }, invalidate: () => {}, refreshVisible: async () => {} }, () => {})
    const { id } = await program('Q5149')
    await pool.query(`UPDATE programs SET deleted_at = now() WHERE id = $1`, [id])
    session.userId = U
    await expect(build.check({ domain: 'early_deload', targetId: id, changes: DELOAD }, ['d']))
      .rejects.toMatchObject({ outcome: 'unknown' })
  })

  describe.each([['program_phase', PHASE], ['early_deload', DELOAD]] as const)('a %s card', (domain, changes) => {
    // #5301: an automatic program refuses the phase card's sessions per cycle; the early deload needs one.
    const mode = domain === 'program_phase' ? 'manual' : 'automatic'
    const swapPrograms = async () => {
      const drawn = await program('Q5149 drawn')
      await pool.query(`UPDATE programs SET is_active = false, deleted_at = now() WHERE id = $1`, [drawn.id])
      const next = await program('Q5149 next')
      return { drawn: drawn.id, next: next.id }
    }

    it('drawn for another program is not found in preview and is refused, writing nothing', async () => {
      const { drawn } = await swapPrograms()
      const before = await rows()
      expect(await look(patchOf(domain, drawn, [...changes]))).toMatchObject(GONE)
      expect(await routeStatus(patchOf(domain, drawn, [...changes]))).toBe(404)
      expect(await run({ domain, targetId: drawn, changes: [...changes] } as never)).toStrictEqual({ ok: false, reason: 'not_found' })
      expect(await rows()).toEqual(before)
      expect(await changeCount()).toBe(0)
    })

    it('drawn for the active program applies to it', async () => {
      const { id } = await program('Q5149', { mode })
      expect((await look(patchOf(domain, id, [...changes]))).refusal).toBeUndefined()
      expect(await run({ domain, targetId: id, changes: [...changes] } as never)).toMatchObject({ ok: true })
    })

    it('for a program deleted with none active is not found in preview', async () => {
      const { id } = await program('Q5149', { mode })
      await pool.query(`UPDATE programs SET deleted_at = now() WHERE id = $1`, [id])
      expect(await look(patchOf(domain, id, [...changes]))).toMatchObject(GONE)
      expect(await routeStatus(patchOf(domain, id, [...changes]))).toBe(404)
    })

    // A card saved without the id, by an older version: its age is read from the stored conversation.
    const storeCard = async (at: string, user = U) => {
      const thread = (await pool.query(`INSERT INTO coach_threads (user_id, title) VALUES ($1,'Q5149') RETURNING id`, [user])).rows[0].id
      await pool.query(`INSERT INTO coach_messages (thread_id, user_id, role, parts, position, created_at) VALUES ($1,$2,'assistant',$3,0,$4)`,
        [thread, user, JSON.stringify([{ type: 'text', text: 'x' }, { type: 'tool-proposeChange', toolCallId: 't', input: { kind: 'change_preview', title: 'x', patch: { domain, targetId: null, changes } } }]), at])
    }

    it.each([
      ['a program older than the card', '2026-03-01T00:00:00Z', true],
      ['a program newer than the card', '2025-12-01T00:00:00Z', false],
      ['no stored card', null, false],
      ["only another account's card", 'theirs', false],
    ])('without the id, with %s', async (_n, at, applies) => {
      await program('Q5149', { mode })
      if (at === 'theirs') await storeCard('2026-03-01T00:00:00Z', OTHER)
      else if (at) await storeCard(at)
      const patch = { domain, targetId: null, changes: [...changes] }
      const seen = await look(patch as never)
      if (applies) {
        expect(seen.refusal).toBeUndefined()
        expect(await run(patch as never)).toMatchObject({ ok: true })
      } else {
        expect(seen).toMatchObject(GONE)
        expect(await routeStatus(patch)).toBe(404)
        expect(await run(patch as never)).toStrictEqual({ ok: false, reason: 'not_found' })
        expect(await changeCount()).toBe(0)
      }
    })
  })
})
