// #5256: an edit for an activity deleted elsewhere writes nothing and says it was skipped, so the
// phone drops its change instead of waiting for a read-back that can never show the activity.
//
// Runs only against a real local dev Postgres, skips cleanly in CI without DATABASE_URL.
import { NextRequest } from 'next/server'
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'

const ids = vi.hoisted(() => ({
  a: '00000000-0000-4000-8000-00000005256a',
  b: '00000000-0000-4000-8000-00000005256b',
}))
vi.mock('@/auth', () => ({
  auth: vi.fn(async () => ({ user: { id: ids.a, timezone: 'Australia/Brisbane' } })),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true, rateLimitRetryAfterSeconds: () => 1 }))

const canRun = !!process.env.DATABASE_URL
const WARNING = 'skipped: the activity was deleted'
const DAY = '2026-12-01'

describe.skipIf(!canRun)('activity edit after delete (#5256)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    for (const [id, email] of [[ids.a, 'act-del-a'], [ids.b, 'act-del-b']]) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane')
         ON CONFLICT (id) DO NOTHING`,
        [id, `${email}@example.com`],
      )
    }
  })

  beforeEach(async () => {
    await pool.query(`DELETE FROM activity_logs WHERE user_id = ANY($1::uuid[])`, [[ids.a, ids.b]])
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM activity_logs WHERE user_id = ANY($1::uuid[])`, [[ids.a, ids.b]])
    await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[ids.a, ids.b]])
  })

  const edit = (mut: string, id: string, title: string, over: Record<string, unknown> = {}) => ({
    id: mut, domain: 'activity_logs' as const, date: DAY,
    payload: { id, activityType: 'walk', title, startTime: '09:00', durationMin: 30, ...over },
  })
  const remove = (mut: string, id: string) => ({
    id: mut, domain: 'activity_logs' as const, date: DAY, payload: { id, deleted: true },
  })
  const push = (...mutations: unknown[]) => repo.pushMutations(ids.a, mutations as never)
  const row = async (id: string) =>
    (await pool.query(`SELECT title, start_time, updated_at, deleted_at FROM activity_logs WHERE id = $1`, [id])).rows[0]
  const skipped = (mut: string) => ({ id: mut, domain: 'activity_logs', date: DAY, warning: WARNING })
  const made = async (title = 'Test walk') => {
    const id = crypto.randomUUID()
    await push(edit('make', id, title))
    return id
  }

  it('writes nothing to a deleted activity and says the edit was skipped', async () => {
    const id = await made()
    await repo.deleteActivityLog(ids.a, id)
    const before = await row(id)

    const res = await push(edit('m1', id, 'Renamed', { notes: 'later' }))

    expect(res.errors).toEqual([])
    expect(res.processed).toBe(1)
    expect(res.warnings).toEqual([skipped('m1')])
    expect(res.filed ?? []).toEqual([])
    expect(await row(id)).toEqual(before)
  })

  it('two queued edits are each skipped, and so is one that moved the start time', async () => {
    const id = await made()
    await repo.deleteActivityLog(ids.a, id)
    const before = await row(id)

    const res = await push(edit('m1', id, 'One'), edit('m2', id, 'Two', { startTime: '10:00' }))

    expect(res.processed).toBe(2)
    expect(res.warnings).toEqual([skipped('m1'), skipped('m2')])
    expect(await row(id)).toEqual(before)
  })

  it('an edit moved onto another deleted activity’s minute clears nothing there', async () => {
    const id = await made()
    const other = await made('Other')
    await push(edit('move', other, 'Other', { startTime: '11:00' }))
    await repo.deleteActivityLog(ids.a, id)
    await repo.deleteActivityLog(ids.a, other)
    const before = await row(other)

    await push(edit('m1', id, 'Moved', { startTime: '11:00' }))

    expect(await row(other)).toEqual(before)
  })

  it('a create sent again after its answer was lost is skipped once the activity is deleted', async () => {
    const id = crypto.randomUUID()
    await push(edit('m1', id, 'Test walk'))
    await repo.deleteActivityLog(ids.a, id)

    const res = await push(edit('m1', id, 'Test walk'))

    expect(res.warnings).toEqual([skipped('m1')])
    expect((await row(id)).deleted_at).not.toBeNull()
  })

  it('edit, delete, edit in one push: the first applies and the last is skipped', async () => {
    const id = await made()

    const res = await push(edit('m1', id, 'First'), remove('m2', id), edit('m3', id, 'Last'))

    expect(res.processed).toBe(3)
    expect(res.warnings).toEqual([skipped('m3')])
    expect((await row(id)).title).toBe('First')
    expect((await row(id)).deleted_at).not.toBeNull()
  })

  it('a delete after an edit, and a delete sent twice, say nothing', async () => {
    const id = await made()
    const res = await push(edit('m1', id, 'Again'), remove('m2', id), remove('m2', id))
    expect(res.errors).toEqual([])
    expect(res.warnings ?? []).toEqual([])
  })

  it('a different id at a deleted activity’s minute is still a new activity', async () => {
    const id = await made()
    await repo.deleteActivityLog(ids.a, id)

    const next = crypto.randomUUID()
    const res = await push(edit('m1', next, 'New walk'))

    expect(res.warnings ?? []).toEqual([])
    // Its own row (#5264): the deleted one stays deleted.
    expect((await row(next)).deleted_at).toBeNull()
    expect((await row(id)).deleted_at).not.toBeNull()
  })

  it('the metrics backfill writes nothing to a deleted activity', async () => {
    const id = await made()
    await repo.deleteActivityLog(ids.a, id)
    const before = await row(id)

    await repo.updateActivityLogMetrics(ids.a, id, { avgHr: 100 })

    expect(await row(id)).toEqual(before)
  })

  it('the push route files no fault for the skip', async () => {
    const id = await made()
    await repo.deleteActivityLog(ids.a, id)
    const count = async () => (await pool.query(`SELECT count(*)::int AS n FROM error_events WHERE user_id = $1`, [ids.a])).rows[0].n
    const before = await count()
    const { POST } = await import('@/app/api/sync/push/route')

    const res = await POST(new NextRequest('http://localhost/api/sync/push', {
      method: 'POST', body: JSON.stringify({ mutations: [edit('m1', id, 'Renamed')] }),
    }))

    expect((await res.json()).warnings).toEqual([skipped('m1')])
    await new Promise(resolve => setTimeout(resolve, 200))
    expect(await count()).toBe(before)
  })
})
