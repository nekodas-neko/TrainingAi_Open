// #4339: the Workouts tab opens with ?tab=meta, ?tab=all and /api/next-session. The program-structure read
// (`?tab=meta`) used a library entry for its equipment alone, yet read every column of the whole exercise
// library, instruction text included. This runs the route for real against a real Postgres and counts what
// the process sends at the driver: a ceiling on the statements, and no read of `instructions` on meta.
// The `all` and single-session reads put `instructions` into the response, so they keep the full read.
// Runs only against a real Postgres (DATABASE_URL). Made-up names and numbers only.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { NextRequest } from 'next/server'

const authUser = { id: '00000000-0000-4000-8000-0000433900a1' }
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: authUser.id, timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@trainingai/shared/ai-periodization/regenerate-in-background', () => ({ regeneratePrescriptionInBackground: () => {} }))
vi.mock('@trainingai/shared/ai-periodization/generate-prescription', () => ({ generatePrescriptionForSession: async () => {} }))

const canRun = !!process.env.DATABASE_URL
const LIFT = 'Meta Cost Press 4339'
/** The most statements one `?tab=meta` read may send for a manual program. Lower it when the read gets cheaper. */
const META_CEILING = 14

describe.skipIf(!canRun)('?tab=meta cost (#4339)', () => {
  let pool: import('pg').Pool
  let pg: typeof import('pg')
  let libId = ''

  beforeAll(async () => {
    pg = await import('pg')
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [authUser.id])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,'meta-4339@example.com','x','Australia/Brisbane')`, [authUser.id])
    libId = (await pool.query(
      `INSERT INTO exercise_library (name, equipment, instructions) VALUES ($1, ARRAY['Barbell'], 'Made-up cue text') ON CONFLICT (name) DO UPDATE SET equipment = EXCLUDED.equipment RETURNING id`, [LIFT])).rows[0].id
    const style = (await pool.query(`INSERT INTO progression_styles (user_id, name) VALUES ($1,'Eights') RETURNING id`, [authUser.id])).rows[0].id
    for (let n = 1; n <= 3; n++) await pool.query(`INSERT INTO style_sets (style_id, set_number, pct, reps, rest_sec) VALUES ($1,$2,75,8,120)`, [style, n])
    const program = (await pool.query(`INSERT INTO programs (user_id, name, phase_mode, is_active, training_goal) VALUES ($1,'Meta','manual',true,'strength') RETURNING id`, [authUser.id])).rows[0].id
    const session = (await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1,'Push',0) RETURNING id`, [program])).rows[0].id
    await pool.query(`INSERT INTO session_exercises (session_id, exercise_name, exercise_id, style_id, position, exercise_role) VALUES ($1,$2,$3,$4,0,'primary')`, [session, LIFT, libId, style])
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM users WHERE id = $1`, [authUser.id])
    await pool.query(`DELETE FROM exercise_library WHERE id = $1`, [libId])
  })

  const meta = async () => (await import('@/app/api/workout-data/route')).GET(new NextRequest('http://localhost/api/workout-data?tab=meta'))

  async function recorded(fn: () => Promise<Response>) {
    const spy = vi.spyOn(pg.Client.prototype, 'query')
    try {
      const res = await fn()
      expect(res.status).toBe(200)
      const body = await res.json()
      await new Promise(r => setTimeout(r, 300))
      const sql = spy.mock.calls.map(c => String((c[0] as { text?: string } | string) && typeof c[0] === 'object' ? (c[0] as { text?: string }).text : c[0]))
      return { body, sql }
    } finally { spy.mockRestore() }
  }

  it('sends no more than its ceiling and never reads the instruction text', async () => {
    await meta() // warms the module and the schema; the one counted is the steady state
    await new Promise(r => setTimeout(r, 300))
    const { body, sql } = await recorded(meta)
    expect(body.program.sessions).toHaveLength(1)
    expect(sql.length).toBeLessThanOrEqual(META_CEILING)
    const library = sql.filter(q => /from "exercise_library"/i.test(q))
    expect(library.length).toBeGreaterThan(0)
    for (const q of library) expect(q).not.toMatch(/"instructions"/)
  })

  it('the all tab still carries the instruction text', async () => {
    const { body } = await recorded(async () => (await import('@/app/api/workout-data/route')).GET(new NextRequest('http://localhost/api/workout-data?tab=all')))
    const exercises = Object.values(body.perSession as Record<string, { exercises: { name: string; instructions?: string }[] }>).flatMap(s => s.exercises)
    expect(exercises.find(e => e.name === LIFT)?.instructions).toBe('Made-up cue text')
  })
})
