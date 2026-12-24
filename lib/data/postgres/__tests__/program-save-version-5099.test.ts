// #5099: a program save that says which version it was made from is refused when the server's program
// is newer, changes nothing, and answers with the current one. A client that says none saves as before.
//
// Runs only against a real local dev Postgres — skips cleanly in CI without one.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { NextRequest } from 'next/server'

const USER = '00000000-0000-4000-8000-000000005099'
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: USER, timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

const canRun = !!process.env.DATABASE_URL

describe.skipIf(!canRun)('a program save made from an older version (#5099)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let POST: (req: NextRequest) => Promise<Response>

  const program = async (id: string) => (await repo.listPrograms(USER)).find(p => p.id === id)!
  // The body as the phone sends it: the stored program without the server's bookkeeping.
  const body = async (id: string) => {
    const p = await program(id)
    return {
      id: p.id, name: p.name, isActive: p.isActive, phaseMode: p.phaseMode,
      sessions: p.sessions.map(({ id, name, position, exercises }) => ({
        id, name, position,
        exercises: exercises.map(({ id, exerciseName, position, muscleGroups }) => ({ id, exerciseName, position, muscleGroups })),
      })),
    }
  }
  const post = (payload: Record<string, unknown>) =>
    POST(new Request('http://x/api/workout-templates', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    }) as NextRequest)
  const version = async (id: string) => (await program(id)).updatedAt.toISOString()
  const make = async (name: string, isActive = false) => {
    const res = await post({ program: {
      name, isActive, phaseMode: 'manual',
      sessions: [{ name: 'Upper', position: 0, exercises: [{ exerciseName: 'Bench press', position: 0, muscleGroups: ['chest'] }] }],
    } })
    expect(res.status).toBe(200)
    return (await res.json()).program.id as string
  }
  const later = () => new Promise(r => setTimeout(r, 5))

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    POST = (await import('@/app/api/workout-templates/route')).POST
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane')
       ON CONFLICT (id) DO NOTHING`, [USER, `program-version-${USER}@example.com`])
  })
  afterAll(async () => { await pool.query(`DELETE FROM programs WHERE user_id = $1`, [USER]) })
  beforeEach(async () => { await pool.query(`DELETE FROM programs WHERE user_id = $1`, [USER]) })

  it('takes a save made from the current version, and refuses the next one from that version', async () => {
    const id = await make('Made-up plan')
    const read = await version(id)
    const first = await body(id)
    await later()
    expect((await post({ program: { ...first, name: 'First' }, editedFrom: read })).status).toBe(200)

    const res = await post({ program: { ...first, name: 'Second', sessions: [] }, editedFrom: read })
    expect(res.status).toBe(409)
    const answer = await res.json()
    expect(answer).toMatchObject({ error: 'program_changed', program: { id, name: 'First' } })
    expect(answer.program.updatedAt).toBe(await version(id))
    const stored = await program(id)
    expect(stored.name).toBe('First')
    expect(stored.sessions.map(s => s.exercises.length)).toEqual([1])
  })

  it('takes a save that names no version, as the released apps send it', async () => {
    const id = await make('Made-up plan')
    const old = await body(id)
    await later()
    expect((await post({ program: { ...old, name: 'First' } })).status).toBe(200)
    expect((await post({ program: { ...old, name: 'Second' } })).status).toBe(200)
    expect((await program(id)).name).toBe('Second')
  })

  it('leaves one program active when a new one is made while another is being switched on', async () => {
    const other = await make('Being switched on')
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(`UPDATE programs SET is_active = true, updated_at = clock_timestamp() WHERE id = $1`, [other])
      const made = make('Made meanwhile', true)
      await new Promise(r => setTimeout(r, 300))
      await client.query('COMMIT')
      const id = await made
      expect((await repo.listPrograms(USER)).filter(p => p.isActive).map(p => p.id)).toEqual([id])
    } finally {
      client.release()
    }
  })

  it('lets one of two saves racing from one version land', async () => {
    const id = await make('Made-up plan')
    const read = await version(id)
    const sent = await body(id)
    await later()
    const results = await Promise.all(['First', 'Second'].map(name => post({ program: { ...sent, name }, editedFrom: read })))
    expect(results.map(r => r.status).sort()).toEqual([200, 409])
    const winner = results[0].status === 200 ? 'First' : 'Second'
    expect((await program(id)).name).toBe(winner)
  })

  it('moves the version when another program’s activation switches this one off', async () => {
    const id = await make('Active plan', true)
    const other = await make('Other plan')
    const read = await version(id)
    const sent = await body(id)
    await later()
    expect((await post({ program: { ...(await body(other)), isActive: true } })).status).toBe(200)
    const res = await post({ program: sent, editedFrom: read })
    expect(res.status).toBe(409)
    expect((await program(id)).isActive).toBe(false)
  })

  it('leaves an already inactive program’s version alone', async () => {
    const id = await make('Resting plan')
    const other = await make('Other plan')
    const read = await version(id)
    await later()
    await post({ program: { ...(await body(other)), isActive: true } })
    expect(await version(id)).toBe(read)
  })

  it('moves the version on a phase-settings change, and not when nothing changes', async () => {
    const id = await make('Made-up plan')
    const read = await version(id)
    await later()
    await repo.updateProgramPhaseSettings(id, USER, { phaseMode: 'manual', phaseSetId: null })
    expect(await version(id)).toBe(read)
    await repo.updateProgramPhaseSettings(id, USER, { phaseMode: 'automatic', sessionsPerCycle: 4 })
    expect(await version(id)).not.toBe(read)
  })
})
