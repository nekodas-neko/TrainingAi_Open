// #4597 against a real Postgres. The Workout card's "Last done" for Legs showed Lower's date: the
// per-session `lastTrained` was the newest `lastDate` of the session's exercises, and an exercise's
// last log is the last time that lift was logged in ANY session. Legs and Lower share a squat, so
// Lower's Wednesday became Legs' last day. The session's own date is the last completed workout
// of that program session (what the Training calendar and the AI Periodization card read).
// Made-up sessions and lifts; no model call. Runs only with DATABASE_URL; every row is removed in `afterAll`.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'

const authUser = vi.hoisted(() => ({ current: null as null | { id: string; timezone: string } }))
vi.mock('@/auth', () => ({ auth: async () => (authUser.current ? { user: authUser.current } : null) }))

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const USER = '00000000-0000-4000-8000-000000004597'
const HOUR = 3_600_000
const SQUAT = 'Shared Squat 4597'
const SESSIONS = ['Push', 'Pull', 'Legs', 'Upper', 'Lower'] as const
// Days ago each session was last completed (Legs was last done 8 days ago; Lower 3).
const AGO = { Push: 5, Pull: 6, Legs: 8, Upper: 2, Lower: 3 } as const

describe.skipIf(!canRun)('a session\'s last-trained date is its own, not its lifts\' (#4597)', () => {
  let pool: import('pg').Pool
  let workoutData: typeof import('@/app/api/workout-data/route').GET
  let overview: typeof import('@/app/api/ai-periodization/program-overview/route').GET
  const ids = {} as Record<(typeof SESSIONS)[number], string>
  const libIds: string[] = []

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    ;({ GET: workoutData } = await import('@/app/api/workout-data/route'))
    ;({ GET: overview } = await import('@/app/api/ai-periodization/program-overview/route'))
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,'last-trained-4597@example.com','x',$2)`, [USER, TZ])
    libIds.push((await pool.query(
      `INSERT INTO exercise_library (name, equipment, muscles) VALUES ($1, ARRAY['barbell'], $2::jsonb)
       ON CONFLICT (name) DO UPDATE SET equipment = EXCLUDED.equipment RETURNING id`,
      [SQUAT, JSON.stringify([{ muscle: 'quads', role: 'main' }])])).rows[0].id)
    const program = (await pool.query(
      `INSERT INTO programs (user_id, name, phase_mode, is_active, training_goal, auto_apply_prescriptions, created_at)
       VALUES ($1,'Last trained 4597','ai_dynamic',true,'strength',false, now() - interval '120 days') RETURNING id`, [USER])).rows[0].id
    let position = 0
    for (const name of SESSIONS) {
      ids[name] = (await pool.query(
        `INSERT INTO program_sessions (program_id, name, position, time_budget_minutes) VALUES ($1,$2,$3,60) RETURNING id`,
        [program, `${name} 4597`, position++])).rows[0].id
      // Legs and Lower both train the squat; the others train a lift of their own.
      const lift = name === 'Legs' || name === 'Lower' ? SQUAT : `${name} Lift 4597`
      if (lift !== SQUAT) {
        libIds.push((await pool.query(
          `INSERT INTO exercise_library (name, equipment, muscles) VALUES ($1, ARRAY['cable'], $2::jsonb)
           ON CONFLICT (name) DO UPDATE SET equipment = EXCLUDED.equipment RETURNING id`,
          [lift, JSON.stringify([{ muscle: 'lats', role: 'main' }])])).rows[0].id)
      }
      await pool.query(
        `INSERT INTO session_exercises (session_id, exercise_name, exercise_id, position, exercise_role, muscle_groups)
         VALUES ($1,$2,$3,0,'primary',$4)`,
        [ids[name], lift, libIds[lift === SQUAT ? 0 : libIds.length - 1], [lift === SQUAT ? 'quads' : 'lats']])
      const at = new Date(Date.now() - AGO[name] * 24 * HOUR - 2 * HOUR)
      const ws = (await pool.query(
        `INSERT INTO workout_sessions (user_id, session_id, session_name, started_at, completed_at) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [USER, ids[name], `${name} 4597`, at, new Date(at.getTime() + HOUR)])).rows[0].id
      await pool.query(
        `INSERT INTO exercise_logs (workout_session_id, exercise_name, exercise_id, estimated_1rm, logged_at) VALUES ($1,$2,$3,100,$4)`,
        [ws, lift, libIds[lift === SQUAT ? 0 : libIds.length - 1], at])
    }
  })
  afterAll(async () => {
    await pool?.query(`DELETE FROM users WHERE id = $1`, [USER])
    if (libIds.length > 0) await pool?.query(`DELETE FROM exercise_library WHERE id = ANY($1::uuid[])`, [libIds])
  })

  const dayAgo = (n: number) => shiftDateStr(todayInTz(TZ), -n).replace(/-/g, '/')
  const all = async () => {
    authUser.current = { id: USER, timezone: TZ }
    const url = 'http://localhost/api/workout-data?session=all'
    const res = await workoutData(Object.assign(new Request(url), { nextUrl: new URL(url) }) as never)
    return (await res.json()) as { perSession: Record<string, { lastTrainedDate?: string | null; exercises: Array<{ lastDate: string | null }> }> }
  }

  it('gives each session the date of its own last completed workout', async () => {
    const { perSession } = await all()
    for (const name of SESSIONS) {
      expect(perSession[ids[name]].lastTrainedDate?.replace(/\//g, '-'), name).toBe(dayAgo(AGO[name]).replace(/\//g, '-'))
    }
  })

  it('agrees with the AI Periodization card, which reads the same workouts', async () => {
    const { perSession } = await all()
    const res = await overview()
    const body = (await res.json()) as { sessions: Array<{ sessionId: string; lastTrainedDaysAgo: number | null }> }
    for (const name of SESSIONS) {
      const row = body.sessions.find(s => s.sessionId === ids[name])!
      expect(row.lastTrainedDaysAgo, name).toBe(AGO[name])
      expect(perSession[ids[name]].lastTrainedDate, name).toBeTruthy()
    }
  })

  it('leaves the lift\'s own last date alone (a stored value does not change)', async () => {
    const { perSession } = await all()
    // The squat was last logged by Lower, three days ago, whichever session shows it.
    expect(perSession[ids.Legs].exercises[0].lastDate?.replace(/\//g, '-')).toBe(dayAgo(3).replace(/\//g, '-'))
  })
})
