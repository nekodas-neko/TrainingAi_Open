// #4796. The trainee-side read of finished sessions by program. Real database; two made-up accounts.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'

const canRun = !!process.env.DATABASE_URL
const A = randomUUID()
const B = randomUUID()
const FROM = new Date('2026-11-01T00:00:00Z')

describe.skipIf(!canRun)('listFinishedSessionsByProgram (#4796)', () => {
  let pool: import('pg').Pool
  let repo: Awaited<ReturnType<typeof import('@/lib/data').getRepository>>
  const ids = { progA: '', sessA: '', progA2: '', sessA2: '', progB: '', sessB: '', progDel: '', sessDel: '' }

  async function program(user: string, name: string, deleted = false) {
    return (await pool.query(`INSERT INTO programs (user_id, name, deleted_at) VALUES ($1, $2, $3) RETURNING id`, [user, name, deleted ? new Date() : null])).rows[0].id as string
  }
  async function progSession(programId: string, name: string, deleted = false) {
    return (await pool.query(`INSERT INTO program_sessions (program_id, name, position, deleted_at) VALUES ($1, $2, 0, $3) RETURNING id`, [programId, name, deleted ? new Date() : null])).rows[0].id as string
  }
  async function workout(user: string, sessionId: string | null, startedAt: string, completedAt: string | null, deleted = false) {
    await pool.query(
      `INSERT INTO workout_sessions (user_id, session_id, session_name, started_at, completed_at, deleted_at) VALUES ($1, $2, 'Test', $3, $4, $5)`,
      [user, sessionId, startedAt, completedAt, deleted ? new Date() : null])
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    for (const u of [A, B]) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane') ON CONFLICT (id) DO NOTHING`, [u, `t4796-${u}@example.com`])
    }
    ids.progA = await program(A, 'Test block A')
    ids.sessA = await progSession(ids.progA, 'Day one')
    ids.progA2 = await program(A, 'Test block A2')
    ids.sessA2 = await progSession(ids.progA2, 'Day two')
    ids.progB = await program(B, 'Test block B')
    ids.sessB = await progSession(ids.progB, 'Other day')
    ids.progDel = await program(A, 'Test removed', true)
    ids.sessDel = await progSession(ids.progDel, 'Removed day')
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query('DELETE FROM workout_sessions WHERE user_id = ANY($1)', [[A, B]])
    await pool.query('DELETE FROM program_sessions WHERE program_id IN (SELECT id FROM programs WHERE user_id = ANY($1))', [[A, B]])
    await pool.query('DELETE FROM programs WHERE user_id = ANY($1)', [[A, B]])
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [[A, B]])
  })

  it('returns the account’s own finished sessions with their program, newest first, and nothing of the other account', async () => {
    await workout(A, ids.sessA, '2026-11-10T01:00:00Z', '2026-11-10T02:00:00Z')
    await workout(A, ids.sessA2, '2026-11-12T01:00:00Z', '2026-11-12T02:00:00Z')
    await workout(B, ids.sessB, '2026-11-11T01:00:00Z', '2026-11-11T02:00:00Z')
    const a = await repo.listFinishedSessionsByProgram(A, FROM)
    expect(a.map((r) => [r.programId, r.programSessionId])).toEqual([[ids.progA2, ids.sessA2], [ids.progA, ids.sessA]])
    const b = await repo.listFinishedSessionsByProgram(B, FROM)
    expect(b.map((r) => r.programId)).toEqual([ids.progB])
  })

  it('never shows a foreign program: A’s workout pointing at B’s program session, and B’s workout pointing at A’s, are both left out', async () => {
    await workout(A, ids.sessB, '2026-11-13T01:00:00Z', '2026-11-13T02:00:00Z')
    await workout(B, ids.sessA, '2026-11-14T01:00:00Z', '2026-11-14T02:00:00Z')
    const a = await repo.listFinishedSessionsByProgram(A, FROM)
    expect(a.some((r) => r.programId === ids.progB)).toBe(false)
    const b = await repo.listFinishedSessionsByProgram(B, FROM)
    expect(b.some((r) => r.programId === ids.progA)).toBe(false)
    expect(b).toHaveLength(1)
  })

  it('leaves out deleted workouts, unfinished ones, ones with no program, removed programs and removed program sessions, and ones before the window', async () => {
    await workout(A, ids.sessA, '2026-11-15T01:00:00Z', '2026-11-15T02:00:00Z', true)
    await workout(A, ids.sessA, '2026-11-16T01:00:00Z', null)
    await workout(A, null, '2026-11-17T01:00:00Z', '2026-11-17T02:00:00Z')
    await workout(A, ids.sessDel, '2026-11-18T01:00:00Z', '2026-11-18T02:00:00Z')
    const removedSession = await progSession(ids.progA, 'Gone', true)
    await workout(A, removedSession, '2026-11-19T01:00:00Z', '2026-11-19T02:00:00Z')
    await workout(A, ids.sessA, '2026-10-01T01:00:00Z', '2026-10-01T02:00:00Z')
    const a = await repo.listFinishedSessionsByProgram(A, FROM)
    expect(a.map((r) => r.completedAt.toISOString())).toEqual(['2026-11-12T02:00:00.000Z', '2026-11-10T02:00:00.000Z'])
  })
})
