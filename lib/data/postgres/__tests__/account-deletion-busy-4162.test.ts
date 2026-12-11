/**
 * #4162: an account deletion waits for a lock at most as long as the other writers, then answers "busy"
 * (a BusyError, 409 at the route) with NOTHING deleted. It changes how long the deletion waits and what it
 * answers when it gives up, never what it deletes.
 *
 * Two connections, a real Postgres. One holds a program of the person (FOR NO KEY UPDATE, as a program save
 * does), the deletion is started with `lockWait` shortened, and after the refusal EVERY row the fixture seeded
 * in EVERY table a user's data can live in is read back. Once the holder lets go, the same deletion succeeds.
 * Fresh ids per run; nothing is shared with another file.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { randomUUID, randomBytes } from 'node:crypto'
import { isBusyError } from '@trainingai/shared/errors'
import { ddlLockForTimedSteps } from './test-ddl-lock'
import { readSchemaGraph, seedEveryUserTable, rowExists, type SchemaGraph, type SeededUser } from './every-user-table-fixture'

vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const canRun = !!process.env.DATABASE_URL
const U = randomUUID()

// The same multi-column CHECK fixes `account-deletion.test.ts` uses for a live (not soft-deleted) row.
const OVERRIDES = {
  weekly_checkin_exercises: { effect: 'lowered_one_step' },
  weekly_checkins: { week_start: '2026-09-14', applies_week_start: '2026-09-21', pain_raised: true, pain_exercise_name: 'Squat', pain_offer_status: 'accepted', swap_exercise_name: 'Squat', swap_offer_status: 'accepted' },
  apple_health_samples: {
    start_at: new Date('2026-09-15T00:00:00Z'), end_at: new Date('2026-09-15T00:01:00Z'),
    source_bundle_id: 'com.example', quantity_value: 1, quantity_unit: 'count',
  },
  native_refresh_tokens: { token_hash: randomBytes(32).toString('hex'), expires_at: new Date(Date.now() + 30 * 86_400_000) },
}

describe.skipIf(!canRun)('account deletion behind a held program (#4162)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let g: SchemaGraph
  let seeded: SeededUser
  let lockWait: { ms: number }
  let holder: import('pg').PoolClient | null = null
  let savedMs = 0
  const enterTimedStep = ddlLockForTimedSteps(() => pool)

  const release = async () => {
    if (!holder) return
    const h = holder
    holder = null
    await h.query('ROLLBACK').catch(() => undefined)
    h.release()
  }

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    ;({ lockWait } = await import('@/lib/coach/lock-wait'))
    g = await readSchemaGraph(pool)
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane')`, [U, `q4162-${U}@example.com`])
    seeded = await seedEveryUserTable(pool, g, U, { overrides: OVERRIDES })
    savedMs = lockWait.ms
  }, 60_000)

  afterAll(async () => {
    lockWait.ms = savedMs
    await release()
    if (!pool) return
    const c = await pool.connect()
    try {
      await c.query('BEGIN')
      await c.query('SET CONSTRAINTS ALL DEFERRED')
      await c.query(`DELETE FROM food_logs WHERE user_id = $1`, [U])
      await c.query(`DELETE FROM users WHERE id = $1`, [U])
      await c.query('COMMIT')
    } catch { await c.query('ROLLBACK').catch(() => undefined) } finally { c.release() }
    // A deletion keeps the exercises the person authored (created_by set null): remove the one the fixture seeded.
    const lib = seeded?.rows.get('exercise_library')?.id
    if (lib) await pool.query('DELETE FROM exercise_library WHERE id = $1', [lib]).catch(() => undefined)
    for (const row of [...(seeded?.createdCatalogue ?? [])].reverse()) {
      const { __table, ...key } = row as { __table: string } & Record<string, unknown>
      const cols = Object.keys(key)
      await pool.query(`DELETE FROM public."${__table}" WHERE ${cols.map((c, i) => `"${c}" = $${i + 1}`).join(' AND ')}`,
        cols.map(c => key[c])).catch(() => undefined)
    }
  })

  it('answers busy after lockWait, and every seeded row is still there', async () => {
    const programId = seeded.rows.get('programs')?.id as string
    expect(programId, 'the fixture seeds a program').toBeTruthy()
    holder = await pool.connect()
    await holder.query('BEGIN')
    await holder.query(`SELECT id FROM programs WHERE id = $1 FOR NO KEY UPDATE`, [programId])

    await enterTimedStep() // #4193: hold the test-DDL lock shared, so another file's trigger DDL is not queued ahead of this writer
    lockWait.ms = 300
    const t0 = Date.now()
    const err = await repo.deleteAccount(U).then(() => null, e => e as Error)
    const waited = Date.now() - t0

    expect(isBusyError(err), `expected a BusyError, got ${String(err)}`).toBe(true)
    expect((err as { status?: number }).status).toBe(409)
    expect((err as Error).message).toMatch(/Nothing was deleted/)
    expect(waited).toBeGreaterThanOrEqual(250)
    expect(waited).toBeLessThan(5_000)

    expect((await pool.query(`SELECT 1 FROM users WHERE id = $1`, [U])).rowCount).toBe(1)
    const missing: string[] = []
    for (const [table, row] of seeded.rows) {
      if (!(await rowExists(pool, g, table, row))) missing.push(table)
    }
    expect(missing, `rows gone after the refusal: ${missing.join(', ')}`).toEqual([])
    expect(seeded.rows.size).toBeGreaterThan(20)
  }, 30_000)

  it('deletes the account once the holder lets go: what is deleted is unchanged', async () => {
    await release()
    lockWait.ms = savedMs
    const res = await repo.deleteAccount(U)
    expect(res.deleted).toBe(true)
    expect((await pool.query(`SELECT 1 FROM users WHERE id = $1`, [U])).rowCount).toBe(0)
    expect((await pool.query(`SELECT 1 FROM programs WHERE user_id = $1`, [U])).rowCount).toBe(0)
  }, 30_000)
})
