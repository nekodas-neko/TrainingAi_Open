/**
 * #4549 — a lock-order test that is killed before its `afterAll` leaves its gate function and trigger behind
 * (`test_4082_gate_<tag>`). The next run clears the ones older than an hour, and only those: a gate a run beside
 * it is using is newer, and one with no stamp is not ours to judge.
 *
 * Own prefix and own table per run, so this shares nothing with the real gates.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { Pool } from 'pg'
import { dropStaleGates, stampGate, STALE_GATE_MS } from './test-ddl-lock'

const canRun = !!process.env.DATABASE_URL
const TAG = randomUUID().slice(0, 8)
const PREFIX = `test_4549_${TAG}_gate_`
const TABLE = `t_4549_${TAG}`
const fn = (k: string) => `${PREFIX}${k}`
const HOUR = STALE_GATE_MS

describe.skipIf(!canRun)('dropStaleGates', () => {
  let pool: Pool

  const makeGate = async (k: string, stampedAt: number | null) => {
    await pool.query(`CREATE OR REPLACE FUNCTION ${fn(k)}() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RETURN NEW; END $f$`)
    await pool.query(`CREATE TRIGGER ${fn(k)} BEFORE INSERT ON ${TABLE} FOR EACH ROW EXECUTE FUNCTION ${fn(k)}()`)
    if (stampedAt !== null) await stampGate(pool, fn(k), stampedAt)
  }
  const functions = async () => (await pool.query(`SELECT proname FROM pg_proc WHERE proname LIKE $1`, [`${PREFIX.replace(/_/g, '\\_')}%`])).rows.map(r => r.proname as string).sort()
  const triggers = async () => (await pool.query(`SELECT tgname FROM pg_trigger WHERE tgname LIKE $1`, [`${PREFIX.replace(/_/g, '\\_')}%`])).rows.map(r => r.tgname as string).sort()

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    await pool.query(`CREATE TABLE ${TABLE} (id int)`)
  })

  afterAll(async () => {
    if (!pool) return
    await pool.query(`DROP TABLE IF EXISTS ${TABLE}`)
    for (const f of await functions()) await pool.query(`DROP FUNCTION IF EXISTS ${f}() CASCADE`)
  })

  it('drops a stamped gate older than an hour, with its trigger, and leaves a fresh one, an unstamped one and a different prefix', async () => {
    const now = Date.now()
    await makeGate('stale', now - HOUR - 60_000)
    await makeGate('fresh', now - 5 * 60_000)
    await makeGate('unstamped', null)
    await makeGate('justunder', now - HOUR + 60_000)

    const dropped = await dropStaleGates(pool, PREFIX, now)

    expect(dropped).toEqual([fn('stale')])
    expect(await functions()).toEqual([fn('fresh'), fn('justunder'), fn('unstamped')])
    expect(await triggers()).toEqual([fn('fresh'), fn('justunder'), fn('unstamped')])
    // The table still takes inserts: the fresh gates are untouched and the stale one is gone.
    await pool.query(`INSERT INTO ${TABLE} VALUES (1)`)
  })

  it('does not touch a gate whose name merely starts like the prefix with another letter', async () => {
    const now = Date.now()
    const other = `${PREFIX.replace(/gate_$/, 'gatex_')}old`
    await pool.query(`CREATE OR REPLACE FUNCTION ${other}() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RETURN NEW; END $f$`)
    await stampGate(pool, other, now - 3 * HOUR)
    expect(await dropStaleGates(pool, PREFIX, now)).toEqual([])
    await pool.query(`DROP FUNCTION ${other}()`)
  })
})
