// #4313: the reconcile's "absent from Oura's list" sweep leaves a row written after the list was read.
// Each case runs in one transaction that is rolled back (the #4295 pattern), so nothing is committed.
// Real local Postgres; skips without DATABASE_URL. Made-up ids only.
import { describe, it, expect } from 'vitest'
import { randomUUID } from 'node:crypto'

const canRun = !!process.env.DATABASE_URL
const ROLLBACK = new Error('rollback')

describe.skipIf(!canRun)('Oura absent sweeps skip rows written after the read (#4313)', () => {
  async function inRolledBackTx(fn: (tx: Parameters<Parameters<ReturnType<typeof import('@/lib/data/postgres/client').getDb>['transaction']>[0]>[0], userId: string) => Promise<void>) {
    const { getDb } = await import('@/lib/data/postgres/client')
    const { sql } = await import('drizzle-orm')
    const userId = randomUUID()
    await getDb().transaction(async tx => {
      await tx.execute(sql`INSERT INTO users (id, email, password_hash, timezone) VALUES (${userId}, ${`sweep-${userId}@example.com`}, 'x', 'Australia/Brisbane')`)
      await fn(tx as never, userId)
      throw ROLLBACK
    }).catch(e => { if (e !== ROLLBACK) throw e })
  }

  it('workouts: a row created after readStartedAt survives; an older absent row is tombstoned', async () => {
    const oura = await import('@/lib/data/postgres/slices/oura')
    const { sql } = await import('drizzle-orm')
    await inRolledBackTx(async (tx, userId) => {
      const readStartedAt = new Date('2026-11-10T02:00:00Z') // local midday
      const ins = (id: string, createdAt: string) => tx.execute(sql`
        INSERT INTO oura_workouts (id, user_id, day, activity, start_datetime, end_datetime, created_at)
        VALUES (${id}, ${userId}, '2026-11-09', 'walking', '2026-11-09T01:00:00Z', '2026-11-09T02:00:00Z', ${createdAt}::timestamptz)`)
      await ins(`old-${userId}`, '2026-11-10T01:00:00Z')
      await ins(`late-${userId}`, '2026-11-10T02:00:01Z')
      const n = await oura.tombstoneOuraWorkoutsAbsent(tx as never, userId, { from: '2026-11-09', to: '2026-11-09', keepIds: [], readStartedAt })
      expect(n).toBe(1)
      const { rows } = await tx.execute<{ id: string; gone: boolean }>(sql`SELECT id, deleted_at IS NOT NULL AS gone FROM oura_workouts WHERE user_id = ${userId}`)
      expect(Object.fromEntries(rows.map(r => [r.id.split('-')[0], r.gone]))).toEqual({ old: true, late: false })
    })
  })

  it('sessions: a row updated after readStartedAt survives; an older absent row is tombstoned', async () => {
    const oura = await import('@/lib/data/postgres/slices/oura')
    const { sql } = await import('drizzle-orm')
    await inRolledBackTx(async (tx, userId) => {
      const readStartedAt = new Date('2026-11-10T02:00:00Z')
      const ins = (id: string, at: string) => tx.execute(sql`
        INSERT INTO oura_sessions (user_id, oura_id, day, updated_at) VALUES (${userId}, ${id}, '2026-11-09', ${at}::timestamptz)`)
      await ins('old', '2026-11-10T01:00:00Z')
      await ins('late', '2026-11-10T02:00:01Z')
      const n = await oura.tombstoneOuraSessionsAbsent(tx as never, userId, { from: '2026-11-09', to: '2026-11-09', keepIds: [], readStartedAt })
      expect(n).toBe(1)
      const { rows } = await tx.execute<{ oura_id: string; gone: boolean }>(sql`SELECT oura_id, deleted_at IS NOT NULL AS gone FROM oura_sessions WHERE user_id = ${userId}`)
      expect(Object.fromEntries(rows.map(r => [r.oura_id, r.gone]))).toEqual({ old: true, late: false })
    })
  })
})
