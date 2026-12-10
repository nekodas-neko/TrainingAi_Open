// #4480 step 2: the pool hook that tells the achievements memo "a watched table was written".
// Pure: fake clients, no database.
import { describe, it, expect, vi } from 'vitest'
import { watchClientWrites, watchedWriteMatcher } from '../write-watch'
import { ACHIEVEMENT_SOURCE_TABLES } from '../achievements-memo'

describe('watchedWriteMatcher', () => {
  const isWrite = watchedWriteMatcher(ACHIEVEMENT_SOURCE_TABLES)
  it.each([
    'insert into "food_logs" ("id") values ($1)',
    'INSERT INTO food_logs (id) VALUES (1)',
    'update "body_metrics" set "steps" = $1 where "id" = $2',
    'delete from "set_logs" where "id" = $1',
    'WITH gone AS (DELETE FROM public.workout_sessions WHERE id = $1 RETURNING id) SELECT 1',
    'update only "users" set x = 1',
    'MERGE INTO sleep_sessions s USING t ON true WHEN MATCHED THEN DELETE',
    'TRUNCATE TABLE personal_records',
    'truncate oura_heartrate, oura_workouts',
    'INSERT INTO "program_sessions" (id) VALUES (1) ON CONFLICT DO NOTHING',
  ])('sees a write: %s', text => expect(isWrite(text)).toBe(true))

  it.each([
    'select * from food_logs where user_id = $1',
    'select * from "users" for update',
    'insert into "meal_types" ("id") values ($1)',
    'update "user_stats" set total_sessions = 1',
    'update "food_logs_archive" set x = 1',
    'insert into "oura_daily" (id) values (1) on conflict do update set x = 1',
    'BEGIN', 'COMMIT',
  ])('leaves alone: %s', text => expect(isWrite(text)).toBe(false))
})

function fakeClient() {
  const calls: string[] = []
  const client = { query: vi.fn((...args: unknown[]) => { calls.push(String(typeof args[0] === 'string' ? args[0] : (args[0] as { text: string }).text)); return Promise.resolve({ rows: [] }) }) }
  return { client, calls }
}

describe('watchClientWrites', () => {
  const isWrite = watchedWriteMatcher(['food_logs'])

  it('reports an autocommit write once it has settled, and hands back the original result', async () => {
    const { client } = fakeClient(); const seen: string[] = []
    watchClientWrites(client, isWrite, () => seen.push('write'))
    const p = client.query('insert into food_logs (id) values ($1)', ['x'])
    expect(await p).toEqual({ rows: [] })
    expect(seen).toEqual(['write'])
  })

  it('reports the write in a failed statement too, and does not swallow its error', async () => {
    const seen: string[] = []
    const client = { query: vi.fn((..._args: unknown[]) => Promise.reject(new Error('boom'))) }
    watchClientWrites(client, isWrite, () => seen.push('write'))
    await expect(client.query('delete from food_logs')).rejects.toThrow('boom')
    expect(seen).toEqual(['write'])
  })

  it('takes a query config object, and a callback', async () => {
    const seen: string[] = []
    const client = { query: vi.fn((...args: unknown[]) => { const cb = args[args.length - 1]; if (typeof cb === 'function') cb(null, { rows: [] }); return Promise.resolve({ rows: [] }) }) }
    watchClientWrites(client, isWrite, () => seen.push('write'))
    await client.query({ text: 'update "food_logs" set x = 1', values: [] })
    expect(seen).toEqual(['write'])
    const cbSeen: string[] = []
    client.query('delete from food_logs', [], () => cbSeen.push(`cb after ${seen.length}`))
    expect(seen).toEqual(['write', 'write'])
    expect(cbSeen).toEqual(['cb after 2'])
  })

  it('in a transaction reports after the statement and again after COMMIT, not after a ROLLBACK', async () => {
    const { client } = fakeClient(); const seen: string[] = []
    watchClientWrites(client, isWrite, () => seen.push('write'))
    await client.query('begin'); await client.query('insert into food_logs (id) values (1)')
    expect(seen).toEqual(['write'])
    await client.query('commit')
    expect(seen).toEqual(['write', 'write'])
    await client.query('begin'); await client.query('insert into food_logs (id) values (1)'); await client.query('rollback')
    expect(seen).toEqual(['write', 'write', 'write'])
    await client.query('begin'); await client.query('select 1'); await client.query('commit')
    expect(seen).toHaveLength(3)
  })

  it('leaves a statement that is not a watched write untouched', async () => {
    const { client, calls } = fakeClient(); const seen: string[] = []
    watchClientWrites(client, isWrite, () => seen.push('write'))
    await client.query('select * from food_logs')
    expect(seen).toEqual([]); expect(calls).toEqual(['select * from food_logs'])
  })

  describe('fix round (#4488)', () => {
    const settle = async (...ps: Promise<unknown>[]) => { await Promise.allSettled(ps) }
    const seenFor = async (texts: string[]) => {
      const { client } = fakeClient(); const seen: string[] = []
      watchClientWrites(client, isWrite, () => seen.push('write'))
      for (const t of texts) await client.query(t)
      return seen
    }

    it.each([
      'BEGIN; UPDATE food_logs SET x = 1; COMMIT',
      'begin;update "food_logs" set x = 1;commit;',
      'START TRANSACTION; DELETE FROM food_logs; END',
      'COMMIT; INSERT INTO food_logs (id) VALUES (1)',
      'ROLLBACK; DELETE FROM food_logs',
      'BEGIN; UPDATE food_logs SET x = 1; ROLLBACK',
      'INSERT INTO /* c */ food_logs (id) VALUES (1)',
      'UPDATE -- a comment\n  food_logs SET x = 1',
      'DELETE FROM /* a */ /* b */ "public"."food_logs"',
    ])('sees the write in one call: %s', async text => {
      expect(await seenFor([text])).toContain('write')
    })

    // The stripper knows nothing of quotes: a comment opener inside a string or a quoted name must not
    // swallow the write that follows it. Each of these was missed when only the stripped text was checked.
    it.each([
      "SELECT '--'; UPDATE food_logs SET x = 1",
      "SELECT 'a /*', 1; UPDATE food_logs SET x = 1; SELECT '*/'",
      "DO $$ BEGIN RAISE NOTICE '--'; UPDATE food_logs SET x = 1; END $$",
      "WITH x AS (SELECT '--' AS c) UPDATE food_logs SET x = 1",
      'SELECT "col--x" FROM t; UPDATE food_logs SET x = 1',
      'SELECT $$ -- $$; UPDATE food_logs SET x = 1',
      "INSERT INTO unwatched (a) VALUES ('--'); INSERT INTO food_logs (id) VALUES (1)",
    ])('a comment opener inside a literal does not hide the write: %s', async text => {
      expect(await seenFor([text])).toContain('write')
    })

    it('a text with many comment openers and no closer is not slow', () => {
      const { client } = fakeClient()
      watchClientWrites(client, isWrite, () => {})
      const t0 = performance.now()
      client.query(`SELECT ${'/* '.repeat(60_000)} 1`)
      client.query(`SELECT ${'/* '.repeat(20_000)} 1 */`)
      expect(performance.now() - t0).toBeLessThan(500) // ms; the unbounded pattern took seconds
    })

    it('a text that opens a transaction and writes drops again at the COMMIT that follows', async () => {
      expect(await seenFor(['BEGIN; UPDATE food_logs SET x = 1'])).toEqual(['write'])
      expect(await seenFor(['BEGIN; UPDATE food_logs SET x = 1', 'COMMIT'])).toEqual(['write', 'write'])
      expect(await seenFor(['BEGIN; UPDATE food_logs SET x = 1', 'ROLLBACK'])).toEqual(['write'])
    })

    it('a text that only opens, commits or rolls back drops nothing', async () => {
      expect(await seenFor(['BEGIN; SELECT 1; COMMIT', 'ROLLBACK', 'SAVEPOINT a', 'ROLLBACK TO a'])).toEqual([])
    })

    it('BEGIN, the write and COMMIT change state when called, not when each settles', async () => {
      const { client } = fakeClient(); const seen: string[] = []
      watchClientWrites(client, isWrite, () => seen.push('write'))
      await settle(client.query('begin') as Promise<unknown>, client.query('insert into food_logs (id) values (1)') as Promise<unknown>, client.query('commit') as Promise<unknown>)
      expect(seen).toEqual(['write', 'write'])
    })

    it('a failed write is still a rejection for a caller that did not handle it', async () => {
      const unhandled: unknown[] = []
      const on = (e: unknown) => unhandled.push(e)
      process.on('unhandledRejection', on)
      try {
        const client = { query: vi.fn((..._a: unknown[]) => Promise.reject(new Error('boom'))) }
        watchClientWrites(client, isWrite, () => {})
        void client.query('delete from food_logs')
        await new Promise(r => setTimeout(r, 20))
        expect(unhandled.map(e => (e as Error).message)).toEqual(['boom']) // visible, as without the hook
      } finally { process.off('unhandledRejection', on) }
    })

    it('a caller that handles the rejection gets no second unhandled one', async () => {
      const unhandled: unknown[] = []
      const on = (e: unknown) => unhandled.push(e)
      process.on('unhandledRejection', on)
      try {
        const client = { query: vi.fn((..._a: unknown[]) => Promise.reject(new Error('boom'))) }
        watchClientWrites(client, isWrite, () => {})
        await expect(client.query('delete from food_logs')).rejects.toThrow('boom')
        await new Promise(r => setTimeout(r, 20))
        expect(unhandled).toEqual([])
      } finally { process.off('unhandledRejection', on) }
    })

    it('a drop that throws never stops the query or its callback', async () => {
      const client = { query: vi.fn((...a: unknown[]) => { const cb = a[a.length - 1]; if (typeof cb === 'function') cb(null, 'ok'); return Promise.resolve({ rows: [1] }) }) }
      watchClientWrites(client, isWrite, () => { throw new Error('drop failed') })
      expect(await client.query('update food_logs set x = 1')).toEqual({ rows: [1] })
      const got: unknown[] = []
      client.query('update food_logs set x = 1', [], (_e: unknown, r: unknown) => got.push(r))
      expect(got).toEqual(['ok'])
    })

    it('strips comments without slowing a 56,000-character statement', () => {
      const big = `-- ${'x'.repeat(100)}\nSELECT ${'/* c */ a, '.repeat(6000)} 1 FROM food_logs`
      expect(big.length).toBeGreaterThan(56_000)
      const { client } = fakeClient()
      watchClientWrites(client, isWrite, () => {})
      const t0 = performance.now()
      for (let i = 0; i < 50; i++) client.query(big)
      expect((performance.now() - t0) / 50).toBeLessThan(5) // ms per statement; measured well under 1
    })
  })
})
