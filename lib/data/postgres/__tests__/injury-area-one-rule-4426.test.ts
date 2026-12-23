/**
 * #4426: against a real Postgres. (1) A hand-logged injury for an area that already has an active injury
 * updates that row, as the Coach's create does, instead of stacking a second live row. (2) A sync push naming
 * an injury id the account does not own writes nothing, is refused for that mutation, and is not counted
 * as processed, for a create, an update and a delete alike. (3) A push of a second injury of one area still
 * creates it: the phone's row must not vanish under it (pinned, not changed).
 *
 * Runs only against DATABASE_URL. Made-up names only; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const A = randomUUID()
const B = randomUUID()

describe.skipIf(!canRun)('one rule for an injury area, against Postgres (#4426)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    repo = await (await import('@/lib/data')).getRepository()
  })
  afterAll(async () => { if (pool) await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[A, B]]) })
  beforeEach(async () => {
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[A, B]])
    for (const [id, tag] of [[A, 'a'], [B, 'b']]) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x','Australia/Brisbane')`, [id, `q4426-${tag}-${id}@example.com`])
    }
  })

  const rows = async (user: string) =>
    (await pool.query(`SELECT id, muscle_name, severity, notes, resolved_date, deleted_at FROM injuries WHERE user_id = $1 ORDER BY created_at`, [user])).rows
  const push = (user: string, payload: Record<string, unknown>, date = '2026-11-01') =>
    repo.pushMutations(user, [{ id: 'm1', domain: 'injuries', date, payload } as never])

  describe('POST for an area that already has an active injury', () => {
    it.each([
      ['a trailing space', 'Upper back '],
      ['a doubled inner space', 'upper  back'],
      ['mixed case', 'UPPER BACK'],
      ['a no-break space', 'upper back'],
    ])('%s: updates the one row and stacks no second', async (_n, again) => {
      const first = await repo.logActiveInjury(A, { muscleName: 'Upper back', severity: 'mild', notes: 'first note', startedDate: '2026-11-01' })
      expect(first.created).toBe(true)
      const second = await repo.logActiveInjury(A, { muscleName: again, severity: 'severe', startedDate: '2026-11-05' })
      expect(second.created).toBe(false)
      expect(second.injury.id).toBe(first.injury.id)
      const stored = await rows(A)
      expect(stored).toHaveLength(1)
      // The severity is written, an absent note is kept, and the area and start date are the first row's.
      expect(stored[0]).toMatchObject({ muscle_name: 'Upper back', severity: 'severe', notes: 'first note' })
      expect(second.injury.startedDate).toBe('2026-11-01')
    })

    it.each([[null], [''], ['   ']])('a note of %j leaves the stored note alone, and the severity sent is written', async (blank) => {
      const first = await repo.logActiveInjury(A, { muscleName: 'Neck', severity: 'mild', notes: 'kept', startedDate: '2026-11-01' })
      const again = await repo.logActiveInjury(A, { muscleName: 'neck', severity: 'severe', notes: blank, startedDate: '2026-11-02' })
      expect(again.injury.id).toBe(first.injury.id)
      expect((await rows(A))[0]).toMatchObject({ severity: 'severe', notes: 'kept' })
    })

    it('writes a note the request carries, and nothing for an identical repeat', async () => {
      const first = await repo.logActiveInjury(A, { muscleName: 'Calf', severity: 'mild', startedDate: '2026-11-01' })
      const noted = await repo.logActiveInjury(A, { muscleName: 'calf', severity: 'mild', notes: 'tight', startedDate: '2026-11-01' })
      expect(noted.injury.notes).toBe('tight')
      const before = (await rows(A))[0]
      const repeat = await repo.logActiveInjury(A, { muscleName: 'calf', severity: 'mild', notes: 'tight', startedDate: '2026-11-01' })
      expect(repeat.created).toBe(false)
      expect(repeat.injury.updatedAt).toBe(noted.injury.updatedAt)
      expect(await rows(A)).toHaveLength(1)
      expect((await rows(A))[0]).toEqual(before)
      expect(first.injury.id).toBe(noted.injury.id)
    })

    it('opens a new injury once the earlier one is recovered, and never reads another account\'s', async () => {
      const first = await repo.logActiveInjury(A, { muscleName: 'Hamstring', severity: 'mild', startedDate: '2026-11-01' })
      await repo.updateInjury(first.injury.id, A, { resolvedDate: '2026-11-03' })
      const again = await repo.logActiveInjury(A, { muscleName: 'hamstring', severity: 'mild', startedDate: '2026-11-10' })
      expect(again.created).toBe(true)
      const other = await repo.logActiveInjury(B, { muscleName: 'hamstring', severity: 'mild', startedDate: '2026-11-10' })
      expect(other.created).toBe(true)
      expect(await rows(A)).toHaveLength(2)
    })

    it.each([['core', 'abs'], ['abs', 'Core']])('#5013: %s then %s is one area, and adds to the one injury', async (first, again) => {
      const logged = await repo.logActiveInjury(A, { muscleName: first, severity: 'mild', startedDate: '2026-11-01' })
      const second = await repo.logActiveInjury(A, { muscleName: again, severity: 'severe', startedDate: '2026-11-05' })
      expect(second.created).toBe(false)
      expect(second.injury.id).toBe(logged.injury.id)
      expect(await rows(A)).toHaveLength(1)
      expect((await rows(A))[0]).toMatchObject({ muscle_name: first, severity: 'severe' })
    })

    it('two posts at once leave one live row', async () => {
      const both = await Promise.all([
        repo.logActiveInjury(A, { muscleName: 'Glute', severity: 'mild', startedDate: '2026-11-01' }),
        repo.logActiveInjury(A, { muscleName: 'glute ', severity: 'mild', startedDate: '2026-11-01' }),
      ])
      expect(both.filter(r => r.created)).toHaveLength(1)
      expect(await rows(A)).toHaveLength(1)
    })
  })

  describe('sync push of an injury id the account does not own', () => {
    const theirs = randomUUID()
    beforeEach(async () => {
      await pool.query(
        `INSERT INTO injuries (id, user_id, muscle_name, severity, started_date, notes) VALUES ($1,$2,'Rib','mild','2026-10-01','keep me')`,
        [theirs, B],
      )
    })
    const untouched = async () => {
      const [r] = (await rows(B))
      expect(r).toMatchObject({ muscle_name: 'Rib', severity: 'mild', notes: 'keep me', resolved_date: null, deleted_at: null })
    }
    const refused = (res: Awaited<ReturnType<typeof push>>) => {
      expect(res.processed).toBe(0)
      expect(res.errors).toHaveLength(1)
      expect(res.errors[0]).toMatchObject({ id: 'm1', domain: 'injuries', error: 'injuries: unknown or non-owned injury' })
      expect(res.errors[0].error).not.toMatch(/TypeError|undefined/)
    }

    it('a create is refused, not a TypeError, and not counted', async () => {
      refused(await push(A, { id: theirs, muscleName: 'Rib', severity: 'severe', startedDate: '2026-11-01' }))
      await untouched()
      expect(await rows(A)).toHaveLength(0)
    })

    it('an update is refused and not counted', async () => {
      refused(await push(A, { id: theirs, resolvedDate: '2026-11-02' }))
      await untouched()
    })

    it('a delete is refused and not counted', async () => {
      refused(await push(A, { id: theirs, deleted: true }))
      await untouched()
    })

    it('a delete of an id that exists under no account is done: counted, nothing written', async () => {
      const res = await push(A, { id: randomUUID(), deleted: true })
      expect(res).toMatchObject({ processed: 1, errors: [] })
      await untouched()
      expect(await rows(A)).toHaveLength(0)
    })

    it('a resolve of an id that exists nowhere stays refused', async () => {
      refused(await push(A, { id: randomUUID(), resolvedDate: '2026-11-02' }))
    })

    it('a batch mixing them: the other account\'s id is refused, the missing id\'s delete and an own create count', async () => {
      const mine = randomUUID()
      const res = await repo.pushMutations(A, [
        { id: 'm1', domain: 'injuries', date: '2026-11-01', payload: { id: theirs, deleted: true } },
        { id: 'm2', domain: 'injuries', date: '2026-11-01', payload: { id: randomUUID(), deleted: true } },
        { id: 'm3', domain: 'injuries', date: '2026-11-01', payload: { id: mine, muscleName: 'Rib', severity: 'mild', startedDate: '2026-11-01' } },
        { id: 'm4', domain: 'injuries', date: '2026-11-01', payload: { id: randomUUID(), resolvedDate: '2026-11-02' } },
      ] as never)
      expect(res.processed).toBe(2)
      expect(res.errors.map(e => e.id).sort()).toEqual(['m1', 'm4'])
      await untouched()
      expect(await rows(A)).toHaveLength(1)
    })

    it('an own id still creates, updates and deletes, each counted once', async () => {
      const mine = randomUUID()
      expect((await push(A, { id: mine, muscleName: ' Rib  cage ', severity: 'mild', startedDate: '2026-11-01' })).processed).toBe(1)
      expect((await rows(A))[0].muscle_name).toBe('Rib cage')
      expect((await push(A, { id: mine, resolvedDate: '2026-11-02' })).processed).toBe(1)
      const del = await push(A, { id: mine, deleted: true })
      expect(del).toMatchObject({ processed: 1, errors: [] })
      // A delete sent again after a lost confirmation still matches the tombstoned row.
      expect((await push(A, { id: mine, deleted: true })).processed).toBe(1)
    })
  })

  it('a pushed second injury of one area still creates its own row (the phone\'s row must not vanish)', async () => {
    const [one, two] = [randomUUID(), randomUUID()]
    await push(A, { id: one, muscleName: 'Wrist', severity: 'mild', startedDate: '2026-11-01' })
    const res = await push(A, { id: two, muscleName: 'wrist ', severity: 'mild', startedDate: '2026-11-02' })
    expect(res.processed).toBe(1)
    expect((await rows(A)).map(r => r.id).sort()).toEqual([one, two].sort())
  })
})
