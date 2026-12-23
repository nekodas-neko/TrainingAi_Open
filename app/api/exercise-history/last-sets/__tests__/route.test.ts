// #5035: GET /api/exercise-history/last-sets gives the last set of every lift, and it says what the
// phone would say from its own full data. Made-up lifts and numbers.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { lastSetOf } from '@trainingai/shared/workout/last-set'
import { toAestDay } from '@trainingai/shared/date-utils'

const USER = '00000000-0000-4000-8000-000000050351'
const OTHER = '00000000-0000-4000-8000-000000050352'
const CUSTOM = '00000000-0000-4000-8000-000000050353'
const MERGED = '00000000-0000-4000-8000-000000050354'
const KEPT = '00000000-0000-4000-8000-000000050355'
const TZ = 'Australia/Brisbane'

const auth = vi.hoisted(() => ({ user: '' }))
vi.mock('@/auth', () => ({
  auth: vi.fn(async () => (auth.user ? { user: { id: auth.user, timezone: 'Australia/Brisbane' } } : null)),
}))

const canRun = !!process.env.DATABASE_URL
// The phone's own function, loaded at run time: `mobile/` is its own TypeScript project.
const phone = '../../../../../mobile/src/features/workouts/data/last-sets'

type Row = { name: string; loggedAt: string; weightKg: number; reps: number }

describe.skipIf(!canRun)('GET /api/exercise-history/last-sets (#5035)', () => {
  let pool: import('pg').Pool

  async function log(
    user: string,
    name: string,
    at: string,
    sets: [number, number][],
    opts: { unfinished?: boolean; deletedWorkout?: boolean; deletedLog?: boolean } = {},
  ) {
    const { rows: [ws] } = await pool.query(
      `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at, deleted_at)
       VALUES ($1, 'Test day', $2, $3, $4) RETURNING id`,
      [user, at, opts.unfinished ? null : at, opts.deletedWorkout ? at : null],
    )
    const { rows: [el] } = await pool.query(
      `INSERT INTO exercise_logs (workout_session_id, exercise_name, logged_at, deleted_at)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [ws.id, name, at, opts.deletedLog ? at : null],
    )
    for (const [index, [weight, reps]] of sets.entries()) {
      await pool.query(
        `INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps) VALUES ($1, $2, $3, $4)`,
        [el.id, index + 1, weight, reps],
      )
    }
  }

  const clean = async () => {
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = ANY($1::uuid[])`, [[USER, OTHER]])
    await pool.query(`DELETE FROM exercise_library WHERE id = ANY($1::uuid[])`, [[CUSTOM, MERGED, KEPT]])
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    for (const id of [USER, OTHER]) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash) VALUES ($1, $2, 'x') ON CONFLICT (id) DO NOTHING`,
        [id, `t5035-${id}@example.com`],
      )
    }
    await clean()
    await pool.query(`INSERT INTO exercise_library (id, name, created_by) VALUES ($1, 'T5035 My lift', $2)`, [CUSTOM, USER])
    await pool.query(`INSERT INTO exercise_library (id, name) VALUES ($1, 'T5035 Kept')`, [KEPT])
    await pool.query(`INSERT INTO exercise_library (id, name, merged_into) VALUES ($1, 'T5035 Merged away', $2)`, [MERGED, KEPT])

    // Two sessions in one day: the later one, and its final set.
    await log(USER, 'T5035 Press', '2026-03-10T00:00:00Z', [[60, 10], [62.5, 8]])
    await log(USER, 'T5035 Press', '2026-03-10T07:00:00Z', [[65, 6], [67.5, 4]])
    // Bodyweight, with and without added load.
    await log(USER, 'T5035 Pullup', '2026-02-01T02:00:00Z', [[10, 6]])
    await log(USER, 'T5035 Pullup', '2026-03-01T02:00:00Z', [[0, 12], [0, 9]])
    // A pounds lift: kilograms are what is stored.
    await log(USER, 'T5035 Pound row', '2026-03-02T02:00:00Z', [[61.235, 8]])
    await log(USER, 'T5035 My lift', '2026-03-03T02:00:00Z', [[20, 15]])
    await log(USER, 'T5035 Merged away', '2026-01-05T02:00:00Z', [[30, 5]])
    await log(USER, 'T5035 Kept', '2026-01-02T02:00:00Z', [[35, 3]])
    // One minute before midnight in Brisbane.
    await log(USER, 'T5035 Late', '2026-03-04T13:59:00Z', [[40, 7]])
    await log(USER, 'T5035 Unfinished', '2026-03-05T02:00:00Z', [[50, 5]])
    await log(USER, 'T5035 Unfinished', '2026-03-06T02:00:00Z', [[52.5, 5]], { unfinished: true })
    await log(USER, 'T5035 Binned', '2026-03-05T02:00:00Z', [[50, 5]])
    await log(USER, 'T5035 Binned', '2026-03-06T02:00:00Z', [[90, 1]], { deletedWorkout: true })
    await log(USER, 'T5035 Binned', '2026-03-07T02:00:00Z', [[95, 1]], { deletedLog: true })
    // A final set of no reps says nothing: the log before it stands.
    await log(USER, 'T5035 Missed', '2026-03-05T02:00:00Z', [[70, 3]])
    await log(USER, 'T5035 Missed', '2026-03-06T02:00:00Z', [[75, 3], [75, 0]])
    await log(OTHER, 'T5035 Press', '2026-09-01T02:00:00Z', [[200, 1]])
    await log(OTHER, 'T5035 Theirs', '2026-09-01T02:00:00Z', [[200, 1]])

    const { getRepository } = await import('@/lib/data')
    await (await getRepository()).renameExercise(USER, CUSTOM, 'T5035 My renamed lift')
  })

  afterAll(async () => {
    if (!canRun) return
    await clean()
    await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[USER, OTHER]])
  })

  const ask = async (query = '') => {
    const { GET } = await import('../route')
    return GET(new Request(`http://localhost/api/exercise-history/last-sets${query}`))
  }

  it('gives each lift its last set, the caller’s own only, with the fields the row shows', async () => {
    auth.user = USER
    const res = await ask()
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    const { lifts } = (await res.json()) as { lifts: Row[] }
    expect(Object.keys(lifts[0]).sort()).toEqual(
      ['exerciseLogId', 'loggedAt', 'name', 'reps', 'weightKg', 'workoutSessionId'],
    )
    expect(Object.fromEntries(lifts.map((l) => [l.name, [toAestDay(new Date(l.loggedAt), TZ), l.weightKg, l.reps]]))).toEqual({
      'T5035 Press': ['2026-03-10', 67.5, 4],
      'T5035 Pullup': ['2026-03-01', 0, 9],
      'T5035 Pound row': ['2026-03-02', 61.235, 8],
      'T5035 My renamed lift': ['2026-03-03', 20, 15],
      'T5035 Merged away': ['2026-01-05', 30, 5],
      'T5035 Kept': ['2026-01-02', 35, 3],
      'T5035 Late': ['2026-03-04', 40, 7],
      'T5035 Unfinished': ['2026-03-06', 52.5, 5],
      'T5035 Binned': ['2026-03-05', 50, 5],
      'T5035 Missed': ['2026-03-05', 70, 3],
    })
  })

  it('says what the phone says from every lift’s full history', async () => {
    auth.user = USER
    const { lastSets, lastSetLine } = await import(/* @vite-ignore */ phone)
    const { lifts } = (await (await ask()).json()) as { lifts: Row[] }
    const { GET: history } = await import('../../route')
    const { NextRequest } = await import('next/server')
    const histories = await Promise.all(
      [...lifts.map((l) => l.name), 'T5035 My lift', 'T5035 Theirs'].map(async (name) => {
        const url = `http://localhost/api/exercise-history?name=${encodeURIComponent(name)}`
        const body = await (await history(new NextRequest(url))).json()
        return { name, savedAt: Date.now(), current: true, entries: body.entries }
      }),
    )
    const base = {
      journal: [], days: [], operations: [], unsent: false, recordTimes: new Map(),
      program: { lifts: [], savedAt: Date.now(), current: true },
      dayOf: (at: number) => toAestDay(new Date(at), TZ),
      names: histories.map((h) => h.name),
    }
    const fromPhone = lastSets({ ...base, histories })
    const fromServer = lastSets({ ...base, histories: [], server: { rows: lifts, current: true } })
    const shown = (map: Map<string, unknown>) => Object.fromEntries([...map].sort(([a], [b]) => a.localeCompare(b)))
    expect(shown(fromServer)).toEqual(shown(fromPhone))
    // The old name of a renamed lift, and another person's lift, have never been logged.
    expect(fromServer.get('t5035 my lift')).toBeNull()
    expect(fromServer.get('t5035 theirs')).toBeNull()
    const pounds = { exerciseType: 'weighted' as const, weightUnit: 'lb' as const }
    expect(lastSetLine(fromServer.get('t5035 pound row'), undefined, pounds, '2026-03-05'))
      .toBe('Last: 135 lb × 8, 3 days ago')
  })

  it('lets the history answer say what each set was planned for (#5066)', async () => {
    auth.user = USER
    await pool.query(
      `UPDATE set_logs SET planned_reps = 12 WHERE set_number = 1 AND exercise_log_id IN
         (SELECT el.id FROM exercise_logs el JOIN workout_sessions ws ON ws.id = el.workout_session_id
          WHERE ws.user_id = $1 AND el.exercise_name = 'T5035 Pullup')`,
      [USER],
    )
    const { GET: history } = await import('../../route')
    const { NextRequest } = await import('next/server')
    const body = await (await history(new NextRequest('http://localhost/api/exercise-history?name=T5035%20Pullup'))).json()
    expect(body.entries[0].plannedReps).toEqual([12, null])
  })

  it('refuses no session and any parameter', async () => {
    auth.user = ''
    expect((await ask()).status).toBe(401)
    auth.user = USER
    expect((await ask('?name=x')).status).toBe(400)
  })

  it('limits how often one person can ask', async () => {
    auth.user = OTHER
    let status = 200
    for (let i = 0; i < 61 && status === 200; i++) status = (await ask()).status
    expect(status).toBe(429)
  })

  it('shares the phone’s rule for which set of a log is its last', () => {
    expect(lastSetOf([60, 62.5], [10, 8])).toEqual({ weight: 62.5, reps: 8 })
    expect(lastSetOf([75, 75], [3, 0])).toBeNull()
    expect(lastSetOf([], [8])).toEqual({ weight: null, reps: 8 })
  })
})
