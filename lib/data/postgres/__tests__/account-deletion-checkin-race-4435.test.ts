// #4435, against a real Postgres: deleting an account while a weekly check-in is writing never
// deadlocks, and the deletion is never the side that is stopped.
//
// Runs only against a real local dev Postgres — skips cleanly in CI without DATABASE_URL.
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { shiftDateStr, todayInTz, weekStartForDay } from '@trainingai/shared/date-utils'

vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const W0 = shiftDateStr(weekStartForDay(todayInTz(TZ)), -7)
const ROUNDS = 40

describe.skipIf(!canRun)('#4435 — account deletion against a weekly check-in write', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let engine: typeof import('@/lib/weekly-checkin/engine')
  let db: import('@/lib/weekly-checkin/engine').EngineCtx['db']
  const users: string[] = []

  const ctx = (userId: string) => ({ db, repo, userId, tz: TZ })

  /** A fresh account with a saved check-in whose pain offer is open. */
  async function account() {
    const userId = randomUUID()
    users.push(userId)
    await pool.query(`INSERT INTO users (id, email, timezone) VALUES ($1, $2, $3)`, [userId, `q4435-${userId}@example.com`, TZ])
    const { rows: [row] } = await pool.query(
      `INSERT INTO weekly_checkins (user_id, week_start, applies_week_start, status, saved_at, pain_raised, pain_exercise_name, pain_offer_status)
       VALUES ($1, $2, $3, 'saved', now(), true, 'Hack Squat', 'open') RETURNING id`, [userId, W0, shiftDateStr(W0, 7)])
    return { userId, checkinId: row.id as string }
  }

  /** The code of the first Postgres error in an error's cause chain. */
  const pgCode = (err: unknown): string | undefined => {
    for (let e = err as { code?: unknown; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
      if (typeof e.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code)) return e.code
    }
    return undefined
  }

  async function race(kind: 'accept' | 'undo') {
    const { reportServerError } = await import('@/lib/observability')
    const outcomes: string[] = []
    for (let i = 0; i < ROUNDS; i++) {
      const { userId, checkinId } = await account()
      if (kind === 'undo') await engine.resolveOffer(ctx(userId), checkinId, { kind: 'pain' }, 'accept')
      const write = () => kind === 'accept'
        ? engine.resolveOffer(ctx(userId), checkinId, { kind: 'pain' }, 'accept')
        : engine.undoCheckinEffect(ctx(userId), checkinId, { kind: 'pain' })
      const remove = () => repo.deleteAccount(userId)
      // Who starts first alternates, and the head start grows, so the two meet at every point.
      const late = (run: () => Promise<unknown>) => new Promise(r => setTimeout(r, (i >> 1) % 8)).then(run)
      const [first, second] = i % 2 ? [write, remove] : [remove, write]
      const settled = await Promise.allSettled(i % 2 ? [first(), late(second)] : [late(second), first()])
      const [w, d] = i % 2 ? settled : [settled[0], settled[1]]
      expect(d.status, `round ${i}: deletion ${d.status === 'rejected' ? pgCode(d.reason) ?? d.reason : ''}`).toBe('fulfilled')
      if (w.status === 'rejected') outcomes.push((w.reason as { code?: string }).code ?? pgCode(w.reason) ?? String(w.reason))
      expect((await pool.query('SELECT 1 FROM users WHERE id = $1', [userId])).rowCount).toBe(0)
    }
    const reported = vi.mocked(reportServerError).mock.calls.map(c => pgCode(c[0])).filter(c => c === '40P01')
    return { outcomes, reported }
  }

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    engine = await import('@/lib/weekly-checkin/engine')
  }, 60_000)
  afterAll(async () => {
    if (canRun) await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [users])
  })

  for (const kind of ['accept', 'undo'] as const) {
    it(`against the check-in's ${kind}: every round deletes the account, with no deadlock`, async () => {
      const { outcomes, reported } = await race(kind)
      expect(reported).toEqual([])
      // A write that lost the race answers as for an account that is gone.
      expect(outcomes.filter(code => code !== 'not_found')).toEqual([])
    }, 120_000)
  }

  it('a check-in that starts during a deletion answers as for an account that is gone', async () => {
    const { userId, checkinId } = await account()
    const holder = await pool.connect()
    try {
      await holder.query('BEGIN')
      await holder.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId])
      const write = engine.resolveOffer(ctx(userId), checkinId, { kind: 'pain' }, 'decline')
        .then(() => 'ok', (e: { code?: string; status?: number }) => `${e.status} ${e.code}`)
      await new Promise(r => setTimeout(r, 200))
      await holder.query('DELETE FROM users WHERE id = $1', [userId])
      await holder.query('COMMIT')
      expect(await write).toBe('404 not_found')
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined)
      holder.release()
    }
  })

  it('"Later" waiting too long on the account row answers busy, not an error', async () => {
    const { lockWait } = await import('@/lib/coach/lock-wait')
    const userId = randomUUID()
    users.push(userId)
    await pool.query(`INSERT INTO users (id, email, timezone) VALUES ($1, $2, $3)`, [userId, `q4435-${userId}@example.com`, TZ])
    const { rows: [program] } = await pool.query(
      `INSERT INTO programs (user_id, name, phase_mode, is_active) VALUES ($1, 'Q4435', 'automatic', true) RETURNING id`, [userId])
    await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1, 'Day', 0)`, [program.id])
    // Monday midday after `W0`, with nothing saved for it: that week is the one "Later" applies to.
    const monday = new Date(`${shiftDateStr(W0, 7)}T12:00:00+10:00`)
    const usual = lockWait.ms
    lockWait.ms = 200
    const holder = await pool.connect()
    try {
      await holder.query('BEGIN')
      await holder.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId])
      await expect(engine.dismissCheckin({ ...ctx(userId), now: monday }, W0)).rejects.toMatchObject({ status: 409, code: 'stale' })
    } finally {
      lockWait.ms = usual
      await holder.query('ROLLBACK').catch(() => undefined)
      holder.release()
    }
  })
})
