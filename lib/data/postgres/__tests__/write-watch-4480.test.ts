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
})
