// #5202: a workout that uploads after its program was deleted, or after another one was switched on, takes
// its phase and early week from its own program. Needs DATABASE_URL. Made-up names and numbers.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const USER = '00000000-0000-4000-8000-000000520201'
const id = (n: number) => `00000000-0000-4000-8000-0000005202${String(n).padStart(2, '0')}`
const OWN = id(10), OWN_SESSION = id(11), OWN_SET = id(12), OWN_PHASE = id(13)
const NOW = id(20), NOW_SESSION = id(21), NOW_SET = id(22), NOW_PHASE = id(23)
const today = todayInTz(TZ)
const yesterday = shiftDateStr(today, -1)

describe.skipIf(!canRun)('a late upload takes its phase from its own program (#5202)', () => {
  let pool: import('pg').Pool
  let log: typeof import('@trainingai/shared/workout/log-exercise').logExerciseFromPayload

  async function program(pid: string, sid: string, set: string, phase: string, name: string, type: string, active: boolean) {
    await pool.query(`INSERT INTO phase_sets (id, user_id, name) VALUES ($1, $2, $3)`, [set, USER, `${name} phases`])
    await pool.query(
      `INSERT INTO program_phases (id, phase_set_id, position, name, duration_cycles, phase_type)
       VALUES ($1, $2, 0, $3, 8, $4)`, [phase, set, `${name} phase`, type])
    await pool.query(
      `INSERT INTO programs (id, user_id, name, is_active, phase_mode, phase_set_id, started_at)
       VALUES ($1, $2, $3, $4, 'automatic', $5, now() - interval '30 days')`, [pid, USER, name, active, set])
    await pool.query(`INSERT INTO program_sessions (id, program_id, name, position) VALUES ($1, $2, $3, 0)`, [sid, pid, `${name} Push`])
  }

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    log = (await import('@trainingai/shared/workout/log-exercise')).logExerciseFromPayload
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone, is_active) VALUES ($1, $2, 'x', $3, true)`,
      [USER, `late-5202-${USER}@example.com`, TZ])
    await program(OWN, OWN_SESSION, OWN_SET, OWN_PHASE, 'First Block', 'normal', false)
    await program(NOW, NOW_SESSION, NOW_SET, NOW_PHASE, 'Second Block', 'peak', true)
  })

  afterAll(async () => {
    if (canRun) await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  beforeEach(async () => {
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = $1`, [USER])
    await pool.query(`UPDATE programs SET deleted_at = NULL, early_deload_week_start = NULL WHERE user_id = $1`, [USER])
  })

  async function upload(sessionId: string, sessionName: string) {
    await log(USER, {
      sessionName, sessionId, exercise: 'Incline Bench Press', weights: [50], sets: 1, reps: [5],
      localDate: yesterday, workoutStartedAt: new Date(`${yesterday}T12:00:00+10:00`).getTime(),
    } as never, TZ)
    const { rows } = await pool.query(
      `SELECT is_early_deload AS early, phase_type AS type, phase_id AS phase FROM workout_sessions WHERE user_id = $1`, [USER])
    return rows[0]
  }
  const earlyWeek = (pid: string) =>
    pool.query(`UPDATE programs SET early_deload_week_start = $2 WHERE id = $1`, [pid, shiftDateStr(today, -3)])

  it('a program no longer active still gives its own phase and early week', async () => {
    await earlyWeek(OWN)
    expect(await upload(OWN_SESSION, 'First Block Push')).toEqual({ early: true, type: 'normal', phase: OWN_PHASE })
  })

  it('a deleted program still gives its own phase, and not the active one’s early week', async () => {
    await pool.query(`UPDATE programs SET deleted_at = now() WHERE id = $1`, [OWN])
    await earlyWeek(NOW)
    expect(await upload(OWN_SESSION, 'First Block Push')).toEqual({ early: false, type: 'normal', phase: OWN_PHASE })
  })

  it('a workout of the active program is stored as before', async () => {
    await earlyWeek(NOW)
    expect(await upload(NOW_SESSION, 'Second Block Push')).toEqual({ early: true, type: 'peak', phase: NOW_PHASE })
  })
})
