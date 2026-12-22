// #4835. The exercise ids of one of the caller's own programs, for the Trials that match exercises by id. Real database; made-up accounts and exercises.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'

const canRun = !!process.env.DATABASE_URL
const USER = randomUUID()
const OTHER = randomUUID()

describe.skipIf(!canRun)('programExerciseIds (#4835)', () => {
  let pool: import('pg').Pool
  let repo: Awaited<ReturnType<typeof import('@/lib/data').getRepository>>
  let program: string
  let otherProgram: string
  let deletedProgram: string
  let shared: string
  let sharedTwin: string
  let custom: string
  let otherCustom: string
  const sessions: string[] = []
  const libraryIds: string[] = []

  async function library(name: string, createdBy: string | null) {
    const id = (await pool.query(`INSERT INTO exercise_library (name, created_by) VALUES ($1, $2) RETURNING id`, [`${name} ${randomUUID()}`, createdBy])).rows[0].id as string
    libraryIds.push(id)
    return id
  }
  async function session(programId: string, position: number, deleted = false) {
    const id = (await pool.query(`INSERT INTO program_sessions (program_id, name, position, deleted_at) VALUES ($1, $2, $3, $4) RETURNING id`, [programId, `Day ${position}`, position, deleted ? new Date() : null])).rows[0].id as string
    sessions.push(id)
    return id
  }
  const exercise = (sessionId: string, name: string, position: number, exerciseId: string | null, deleted = false) =>
    pool.query(`INSERT INTO session_exercises (session_id, exercise_name, exercise_id, position, deleted_at) VALUES ($1, $2, $3, $4, $5)`, [sessionId, name, exerciseId, position, deleted ? new Date() : null])

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    for (const u of [USER, OTHER]) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane') ON CONFLICT (id) DO NOTHING`, [u, `t4835-${u}@example.com`])
    }
    shared = await library('Test press', null)
    sharedTwin = await library('Test press', null)
    custom = await library('Test own lift', USER)
    otherCustom = await library('Test other lift', OTHER)
    program = (await pool.query(`INSERT INTO programs (user_id, name) VALUES ($1, 'Test program') RETURNING id`, [USER])).rows[0].id
    otherProgram = (await pool.query(`INSERT INTO programs (user_id, name) VALUES ($1, 'Other program') RETURNING id`, [OTHER])).rows[0].id
    deletedProgram = (await pool.query(`INSERT INTO programs (user_id, name, deleted_at) VALUES ($1, 'Gone program', now()) RETURNING id`, [USER])).rows[0].id

    const day0 = await session(program, 0)
    const day1 = await session(program, 1)
    await session(program, 2) // a live session with no exercises
    const gone = await session(program, 3, true)
    await exercise(day0, 'Press', 0, shared)
    await exercise(day0, 'Own lift', 1, custom)
    await exercise(day0, 'Free text', 2, null)
    await exercise(day0, 'Removed', 3, shared, true)
    await exercise(day1, 'Press again', 0, sharedTwin)
    await exercise(gone, 'On a removed day', 0, shared)

    const otherDay = await session(otherProgram, 0)
    await exercise(otherDay, 'Other lift', 0, otherCustom)
    await exercise(otherDay, 'Press', 1, shared)
    const goneDay = await session(deletedProgram, 0)
    await exercise(goneDay, 'Press', 0, shared)
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query('DELETE FROM session_exercises WHERE session_id = ANY($1)', [sessions])
    await pool.query('DELETE FROM program_sessions WHERE id = ANY($1)', [sessions])
    await pool.query('DELETE FROM programs WHERE user_id = ANY($1)', [[USER, OTHER]])
    await pool.query('DELETE FROM exercise_library WHERE id = ANY($1)', [libraryIds])
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [[USER, OTHER]])
  })

  it('gives each live session and exercise by position, the library id for a shared exercise and null for a custom or unlinked one', async () => {
    const got = await repo.programExerciseIds(USER, program)
    expect(got).toEqual({
      sessions: [
        { position: 0, exercises: [{ position: 0, exerciseId: shared }, { position: 1, exerciseId: null }, { position: 2, exerciseId: null }] },
        { position: 1, exercises: [{ position: 0, exerciseId: sharedTwin }] },
        { position: 2, exercises: [] },
      ],
    })
    expect(shared).not.toBe(sharedTwin)
  })

  it('never lets a custom exercise id leave, whoever added it', async () => {
    const text = JSON.stringify([await repo.programExerciseIds(USER, program), await repo.programExerciseIds(OTHER, otherProgram)])
    expect(text).not.toContain(custom)
    expect(text).not.toContain(otherCustom)
    expect(await repo.programExerciseIds(OTHER, otherProgram)).toEqual({ sessions: [{ position: 0, exercises: [{ position: 0, exerciseId: null }, { position: 1, exerciseId: shared }] }] })
  })

  it("answers null when the program is another account's, deleted or unknown", async () => {
    expect(await repo.programExerciseIds(USER, otherProgram)).toBeNull()
    expect(await repo.programExerciseIds(OTHER, program)).toBeNull()
    expect(await repo.programExerciseIds(USER, deletedProgram)).toBeNull()
    expect(await repo.programExerciseIds(USER, randomUUID())).toBeNull()
  })
})
