// #4597 against a real Postgres. The Workout card's "Last done" for Legs showed Lower's date: the
// per-session `lastTrained` was the newest `lastDate` of the session's exercises, and an exercise's
// last log is the last time that lift was logged in ANY session. Legs and Lower share a squat, so
// Lower's Wednesday became Legs' last day. The session's own date is the last completed workout
// of that program session (what the Training calendar and the AI Periodization card read).
// Made-up sessions and lifts; no model call. Runs only with DATABASE_URL; every row is removed in `afterAll`.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { shiftDateStr, todayInTz, dateStrMidnightInTz } from '@trainingai/shared/date-utils'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'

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

// "Today" is the local date and every fixture below is built from it, at local midday, so the file
// reads the same at any clock time (it used to seed `now - N days - 2 h`, which falls on the
// previous local day for the hour after Brisbane midnight).
const TODAY = todayInTz(TZ)
holdClockAtMiddayOf(TODAY, TZ)
const middayOf = (day: string, tz: string) => new Date(dateStrMidnightInTz(day, tz).getTime() + 12 * HOUR)
const dash = (d: string) => d.replace(/\//g, '-')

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
      // Local midday of the day it was done, an hour long.
      const at = middayOf(shiftDateStr(TODAY, -AGO[name]), TZ)
      const ws = (await pool.query(
        `INSERT INTO workout_sessions (user_id, session_id, session_name, started_at, completed_at) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [USER, ids[name], `${name} 4597`, at, new Date(at.getTime() + HOUR)])).rows[0].id
      await pool.query(
        `INSERT INTO exercise_logs (workout_session_id, exercise_name, exercise_id, estimated_1rm, logged_at) VALUES ($1,$2,$3,100,$4)`,
        [ws, lift, libIds[lift === SQUAT ? 0 : libIds.length - 1], at])
    }
    // An older completed workout for Push (12 days ago), and for Pull one started 9 days ago that ran
    // until yesterday: the newest by start is still the one the date comes from (#4608 review round 2).
    const older = middayOf(shiftDateStr(TODAY, -12), TZ)
    await pool.query(`INSERT INTO workout_sessions (user_id, session_id, session_name, started_at, completed_at) VALUES ($1,$2,'Push 4597',$3,$4)`,
      [USER, ids.Push, older, new Date(older.getTime() + HOUR)])
    const longStart = middayOf(shiftDateStr(TODAY, -9), TZ)
    await pool.query(`INSERT INTO workout_sessions (user_id, session_id, session_name, started_at, completed_at) VALUES ($1,$2,'Pull 4597',$3,$4)`,
      [USER, ids.Pull, longStart, middayOf(shiftDateStr(TODAY, -1), TZ)])
  })
  afterAll(async () => {
    await pool?.query(`DELETE FROM users WHERE id = $1`, [USER])
    if (libIds.length > 0) await pool?.query(`DELETE FROM exercise_library WHERE id = ANY($1::uuid[])`, [libIds])
  })

  const dayAgo = (n: number) => dash(shiftDateStr(todayInTz(TZ), -n))
  const all = async () => {
    authUser.current = { id: USER, timezone: TZ }
    const url = 'http://localhost/api/workout-data?session=all'
    const res = await workoutData(Object.assign(new Request(url), { nextUrl: new URL(url) }) as never)
    return (await res.json()) as { perSession: Record<string, { lastTrainedDate?: string | null; exercises: Array<{ lastDate: string | null }> }> }
  }

  it('gives each session the date of its own last completed workout', async () => {
    const { perSession } = await all()
    for (const name of SESSIONS) {
      expect(perSession[ids[name]].lastTrainedDate && dash(perSession[ids[name]].lastTrainedDate!), name).toBe(dayAgo(AGO[name]))
    }
  })

  it('agrees with the AI Periodization card on a plain history', async () => {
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
    expect(perSession[ids.Legs].exercises[0].lastDate && dash(perSession[ids.Legs].exercises[0].lastDate!)).toBe(dayAgo(3))
  })
})

// The edge histories, in three zones. Each zone has its own account and program. Under the held clock
// "today" differs by zone, so every fixture is built from that zone's own today.
const ZONES = ['Australia/Brisbane', 'Pacific/Auckland', 'America/Los_Angeles'] as const
describe.skipIf(!canRun).each(ZONES)('the last-trained edge cases, in %s (#4597)', zone => {
  const tag = ZONES.indexOf(zone)
  const user = `00000000-0000-4000-8000-00000045970${tag}`
  const other = `00000000-0000-4000-8000-00000045971${tag}`
  const today = () => todayInTz(zone)
  const local = (day: string, hhmm: string) => new Date(dateStrMidnightInTz(day, zone).getTime() + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))) * 60_000)
  const NAMES = ['Never', 'DeletedNewest', 'UnfinishedNewest', 'Late', 'Early', 'ThreeUnfinished'] as const
  // [days ago the session was last completed (workout-data), days ago the overview reads]
  const WANT: Record<(typeof NAMES)[number], [number | null, number | null]> = {
    Never: [null, null], DeletedNewest: [4, 4], UnfinishedNewest: [5, 5], Late: [3, 3], Early: [2, 2],
    // The overview reads only the newest three workouts: three unfinished hide the older completed one.
    ThreeUnfinished: [9, null],
  }
  let pool: import('pg').Pool
  let workoutData: typeof import('@/app/api/workout-data/route').GET
  let overview: typeof import('@/app/api/ai-periodization/program-overview/route').GET
  const sid = {} as Record<(typeof NAMES)[number], string>

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    ;({ GET: workoutData } = await import('@/app/api/workout-data/route'))
    ;({ GET: overview } = await import('@/app/api/ai-periodization/program-overview/route'))
    for (const u of [user, other]) {
      await pool.query(`DELETE FROM users WHERE id = $1`, [u])
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [u, `last-trained-4597-${u.slice(-3)}@example.com`, zone])
    }
    const mkProgram = async (u: string, active: boolean, names: readonly string[], title = 'Edges 4597') => {
      const program = (await pool.query(
        `INSERT INTO programs (user_id, name, phase_mode, is_active, training_goal, auto_apply_prescriptions, created_at)
         VALUES ($1,$4,$2,$3,'strength',false, now() - interval '120 days') RETURNING id`, [u, 'ai_dynamic', active, title])).rows[0].id
      const out: Record<string, string> = {}
      let position = 0
      for (const n of names) {
        out[n] = (await pool.query(
          `INSERT INTO program_sessions (program_id, name, position, time_budget_minutes) VALUES ($1,$2,$3,60) RETURNING id`,
          [program, `${n} 4597`, position++])).rows[0].id
        await pool.query(
          `INSERT INTO session_exercises (session_id, exercise_name, position, exercise_role, muscle_groups) VALUES ($1,$2,0,'primary',$3)`,
          [out[n], `${n} Lift 4597`, ['lats']])
      }
      return out
    }
    Object.assign(sid, await mkProgram(user, true, NAMES))
    const elsewhere = await mkProgram(user, false, ['Elsewhere'], 'Other program 4597')
    const stranger = await mkProgram(other, true, ['Stranger'])
    const ws = (programSessionId: string, owner: string, start: Date, done: Date | null, deleted = false) => pool.query(
      `INSERT INTO workout_sessions (user_id, session_id, session_name, started_at, completed_at, deleted_at) VALUES ($1,$2,'w 4597',$3,$4,$5)`,
      [owner, programSessionId, start, done, deleted ? new Date() : null])
    const T = today(); const d = (n: number) => shiftDateStr(T, -n)
    // DeletedNewest: a newer completed workout that was deleted does not count.
    await ws(sid.DeletedNewest, user, local(d(4), '12:00'), local(d(4), '13:00'))
    await ws(sid.DeletedNewest, user, local(d(1), '12:00'), local(d(1), '13:00'), true)
    // UnfinishedNewest: a newer workout never finished does not count.
    await ws(sid.UnfinishedNewest, user, local(d(5), '12:00'), local(d(5), '13:00'))
    await ws(sid.UnfinishedNewest, user, local(d(1), '12:00'), null)
    // Late: finished at 23:59 local; the day is the completion day.
    await ws(sid.Late, user, local(d(3), '23:00'), local(d(3), '23:59'))
    // Early: started 23:50 the evening before, completed 00:01 local: its completion day.
    await ws(sid.Early, user, local(d(3), '23:50'), local(d(2), '00:01'))
    // ThreeUnfinished: three newer unfinished workouts, an older completed one.
    await ws(sid.ThreeUnfinished, user, local(d(9), '12:00'), local(d(9), '13:00'))
    for (const n of [3, 2, 1]) await ws(sid.ThreeUnfinished, user, local(d(n), '12:00'), null)
    // Another program's workout, and another account's workout on this program's "Never" session.
    await ws(elsewhere.Elsewhere, user, local(d(1), '12:00'), local(d(1), '13:00'))
    await ws(sid.Never, other, local(d(1), '12:00'), local(d(1), '13:00'))
    await ws(stranger.Stranger, other, local(d(1), '12:00'), local(d(1), '13:00'))
  })
  afterAll(async () => {
    await pool?.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[user, other]])
  })

  it('the Workout card reads the newest COMPLETED workout of each session, live rows of this account only', async () => {
    authUser.current = { id: user, timezone: zone }
    const url = 'http://localhost/api/workout-data?session=all'
    const res = await workoutData(Object.assign(new Request(url), { nextUrl: new URL(url) }) as never)
    const { perSession } = (await res.json()) as { perSession: Record<string, { lastTrainedDate: string | null }> }
    for (const n of NAMES) {
      const want = WANT[n][0]
      expect(perSession[sid[n]].lastTrainedDate && dash(perSession[sid[n]].lastTrainedDate!), n).toBe(want == null ? null : dash(shiftDateStr(today(), -want)))
    }
  })

  it('the AI Periodization card keeps the answer it had before this change', async () => {
    authUser.current = { id: user, timezone: zone }
    const body = (await (await overview()).json()) as { sessions: Array<{ sessionId: string; lastTrainedDaysAgo: number | null }> }
    for (const n of NAMES) {
      expect(body.sessions.find(s => s.sessionId === sid[n])!.lastTrainedDaysAgo, n).toBe(WANT[n][1])
    }
  })
})
