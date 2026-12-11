/**
 * #4453, against a real Postgres: no write leaves two active injuries for one body area. A PATCH that renames
 * an active injury into an area another active injury holds, a PATCH that reopens a recovered injury into one,
 * and the Undo of a Coach "recovered" while a newer injury of that area is active are each refused with the
 * same sentence and write nothing. The sync push is not refused (the phone's row stays, #4426). The 50-round
 * races end with one active row every round. Runs only with DATABASE_URL. Made-up names; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const U = randomUUID()
const TZ = 'Australia/Brisbane'
const TODAY = '2026-11-20'
// The 50-round races post more than the per-minute limit allows; the limit has its own test (injury-post-rate-limit-4453).
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: U, timezone: 'Australia/Brisbane' } }) }))

describe.skipIf(!canRun)('one active injury per area (#4453)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let POST: typeof import('@/app/api/injuries/route').POST
  let PATCH: typeof import('@/app/api/injuries/[id]/route').PATCH
  let apply: typeof import('@/lib/coach/apply')
  let repo: import('@/lib/data/repository').WorkoutRepository
  let key: (a: string) => string

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    ;({ POST } = await import('@/app/api/injuries/route'))
    ;({ PATCH } = await import('@/app/api/injuries/[id]/route'))
    apply = await import('@/lib/coach/apply')
    repo = await (await import('@/lib/data')).getRepository()
    const { injuryAreaKey } = await import('@trainingai/shared/injury-area')
    key = injuryAreaKey
  })
  afterAll(async () => { if (pool) await pool.query(`DELETE FROM users WHERE id = $1`, [U]) })
  beforeEach(async () => {
    await pool.query(`DELETE FROM coach_changes WHERE user_id = $1`, [U])
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [U, `q4453-${U}@example.com`, TZ])
  })

  const add = async (area: string, resolved: string | null = null) =>
    (await pool.query(
      `INSERT INTO injuries (user_id, muscle_name, severity, started_date, resolved_date) VALUES ($1,$2,'mild','2026-11-01',$3) RETURNING id`,
      [U, area, resolved])).rows[0].id as string
  const rows = async () => (await pool.query(`SELECT id, muscle_name, resolved_date, deleted_at FROM injuries WHERE user_id = $1`, [U])).rows
  const activeOf = async (area: string) =>
    (await rows()).filter(r => !r.resolved_date && !r.deleted_at && key(r.muscle_name) === key(area))
  const patch = (id: string, body: unknown) => PATCH(
    new Request('http://localhost/api/injuries/x', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) as never,
    { params: Promise.resolve({ id }) },
  )
  const post = (body: unknown) => POST(
    new Request('http://localhost/api/injuries', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) as never)
  const resolveByCoach = async (id: string, area: string) => {
    const p = { domain: 'injury' as const, targetId: id, changes: [
      { id: 'm', field: 'muscleName', from: null, to: area }, { id: 'r', field: 'resolved', from: false, to: true },
    ] }
    const res = await apply.applyCoachPatch(db, U, p as never, ['m', 'r'], TODAY, TZ)
    if (!res.ok) throw new Error(`resolve failed: ${JSON.stringify(res)}`)
    return res.changeId
  }

  describe('PATCH rename', () => {
    it('into an area another active injury holds: 409 naming it, nothing written', async () => {
      const knee = await add('Knee')
      const hip = await add('Hip flexors')
      const res = await patch(knee, { muscleName: 'HIP  flexors' })
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({
        error: 'You already have an active injury for Hip flexors. Edit that one, or mark it recovered first.',
        code: 'injury_area_taken',
        conflictingId: hip,
      })
      expect((await rows()).find(r => r.id === knee)!.muscle_name).toBe('Knee')
    })

    it('into a free area, or to the same area in other case or spacing, still saves', async () => {
      const knee = await add('Knee')
      await add('Hip flexors')
      expect((await patch(knee, { muscleName: 'KNEE ' })).status).toBe(200)
      expect((await patch(knee, { muscleName: 'Ankle', severity: 'severe' })).status).toBe(200)
      expect((await rows()).find(r => r.id === knee)!.muscle_name).toBe('Ankle')
    })

    it('a rename of a recovered injury into an active area is not a second active row, so it saves', async () => {
      const old = await add('Knee', '2026-11-05')
      await add('Hip flexors')
      expect((await patch(old, { muscleName: 'Hip flexors' })).status).toBe(200)
    })

    it('a deleted injury of the area is not in the way', async () => {
      const knee = await add('Knee')
      const gone = await add('Hip flexors')
      await pool.query(`UPDATE injuries SET deleted_at = now() WHERE id = $1`, [gone])
      expect((await patch(knee, { muscleName: 'Hip flexors' })).status).toBe(200)
    })

    it('a rename of an injury that is not yours is a 404', async () => {
      expect((await patch(randomUUID(), { muscleName: 'Hip' })).status).toBe(404)
    })
  })

  describe('PATCH reopen', () => {
    it('while another active injury of the area exists: 409 naming it, nothing written', async () => {
      const old = await add('Knee', '2026-11-05')
      const fresh = await add('knee')
      const res = await patch(old, { resolvedDate: null })
      expect(res.status).toBe(409)
      expect(await res.json()).toMatchObject({ code: 'injury_area_taken', conflictingId: fresh })
      expect((await rows()).find(r => r.id === old)!.resolved_date).not.toBeNull()
    })

    it('with no other active injury of the area, reopens', async () => {
      const old = await add('Knee', '2026-11-05')
      expect((await patch(old, { resolvedDate: null })).status).toBe(200)
      expect(await activeOf('knee')).toHaveLength(1)
    })

    it('a resolve is never refused', async () => {
      const a = await add('Knee')
      await add('Knee') // two live rows from before this rule
      expect((await patch(a, { resolvedDate: '2026-11-20' })).status).toBe(200)
    })
  })

  describe('Undo of a Coach "recovered"', () => {
    it('while a newer injury of the area is active: refused cleanly, nothing changes; works once that one is recovered', async () => {
      const old = await add('Calf')
      const change = await resolveByCoach(old, 'Calf')
      const fresh = (await post({ muscleName: 'calf', severity: 'mild' }).then(r => r.json())).id as string
      const refused = await apply.undoCoachChange(db, U, change)
      expect(refused).toMatchObject({ ok: false, reason: 'invalid' })
      expect((refused as { detail: string }).detail).toBe('You already have an active injury for calf. Edit that one, or mark it recovered first.')
      expect(await activeOf('calf')).toHaveLength(1)
      expect((await rows()).find(r => r.id === old)!.resolved_date).not.toBeNull()
      expect((await pool.query(`SELECT undone_at FROM coach_changes WHERE id = $1`, [change])).rows[0].undone_at).toBeNull()
      await patch(fresh, { resolvedDate: '2026-11-21' })
      expect(await apply.undoCoachChange(db, U, change)).toMatchObject({ ok: true })
      expect(await activeOf('calf')).toHaveLength(1)
    })

    it('with nothing else active, still puts the injury back', async () => {
      const old = await add('Calf')
      const change = await resolveByCoach(old, 'Calf')
      expect(await apply.undoCoachChange(db, U, change)).toMatchObject({ ok: true })
      expect((await rows()).find(r => r.id === old)!.resolved_date).toBeNull()
    })
  })

  describe('the sync push keeps the phone\'s row (#4426)', () => {
    it('a push of a second same-area injury, and a push that reopens one into an active area, are not refused', async () => {
      await add('Knee')
      const old = await add('Knee', '2026-11-05')
      const mk = (payload: Record<string, unknown>) => ({ id: randomUUID(), domain: 'injuries', date: '2026-11-20', payload } as never)
      const res = await repo.pushMutations(U, [
        mk({ id: randomUUID(), muscleName: 'knee', severity: 'mild', startedDate: '2026-11-20' }),
        mk({ id: old, resolvedDate: null }),
      ])
      expect(res).toMatchObject({ processed: 2, errors: [] })
      expect(await activeOf('knee')).toHaveLength(3)
    })
  })

  describe('an area with nothing to see', () => {
    it.each(['​', ' ​‍ ', '⁠', '­', '​﻿'])('POST and PATCH refuse %j', async (area) => {
      const id = await add('Knee')
      expect((await post({ muscleName: area, severity: 'mild' })).status).toBe(400)
      expect((await patch(id, { muscleName: area })).status).toBe(400)
      expect(await rows()).toHaveLength(1)
    })

    it('a sync push of such an area is refused as an invalid payload', async () => {
      const res = await repo.pushMutations(U, [{ id: 'm', domain: 'injuries', date: '2026-11-20', payload: { id: randomUUID(), muscleName: '​', severity: 'mild', startedDate: '2026-11-20' } } as never])
      expect(res.processed).toBe(0)
      expect(res.errors).toHaveLength(1)
      expect(await rows()).toHaveLength(0)
    })
  })

  describe('races, 50 rounds each', () => {
    const ROUNDS = 50

    it('a rename against a POST of that area ends with one active row every round', async () => {
      for (let i = 0; i < ROUNDS; i++) {
        await pool.query(`DELETE FROM injuries WHERE user_id = $1`, [U])
        const knee = await add('Knee')
        const [a, b] = await Promise.all([patch(knee, { muscleName: 'HIP  flexors' }), post({ muscleName: 'Hip flexors', severity: 'moderate' })])
        expect([200, 409]).toContain(a.status)
        expect([200, 201]).toContain(b.status)
        expect(await activeOf('hip flexors'), `round ${i}`).toHaveLength(1)
      }
    }, 120_000)

    it('a POST against the Undo of a resolve ends with one active row every round', async () => {
      for (let i = 0; i < ROUNDS; i++) {
        await pool.query(`DELETE FROM coach_changes WHERE user_id = $1`, [U])
        await pool.query(`DELETE FROM injuries WHERE user_id = $1`, [U])
        const old = await add('Calf')
        const change = await resolveByCoach(old, 'Calf')
        const [undo, made] = await Promise.all([apply.undoCoachChange(db, U, change), post({ muscleName: 'CALF', severity: 'mild' })])
        expect([200, 201]).toContain(made.status)
        expect(undo.ok || (undo as { reason: string }).reason === 'invalid', `round ${i}: ${JSON.stringify(undo)}`).toBe(true)
        expect(await activeOf('calf'), `round ${i}`).toHaveLength(1)
      }
    }, 120_000)

    it('two renames crossing each other do not deadlock: both refused, nothing moves', async () => {
      for (let i = 0; i < ROUNDS; i++) {
        await pool.query(`DELETE FROM injuries WHERE user_id = $1`, [U])
        const knee = await add('Knee')
        const hip = await add('Hip')
        const [a, b] = await Promise.all([patch(knee, { muscleName: 'hip' }), patch(hip, { muscleName: 'KNEE' })])
        expect([a.status, b.status], `round ${i}`).toEqual([409, 409])
        expect((await rows()).map(r => r.muscle_name).sort()).toEqual(['Hip', 'Knee'])
      }
    }, 120_000)

    it('two renames into one free area: one winner, one refusal', async () => {
      for (let i = 0; i < ROUNDS; i++) {
        await pool.query(`DELETE FROM injuries WHERE user_id = $1`, [U])
        const knee = await add('Knee')
        const ankle = await add('Ankle')
        const [a, b] = await Promise.all([patch(knee, { muscleName: 'Shin' }), patch(ankle, { muscleName: 'shin' })])
        expect([a.status, b.status].sort(), `round ${i}`).toEqual([200, 409])
        expect(await activeOf('shin')).toHaveLength(1)
      }
    }, 120_000)
  })
})
