/**
 * Made-up programs, phases and workouts for the #5196 tests. Every id is fresh per call, and deleting the
 * user removes everything under it.
 */
import { randomUUID } from 'node:crypto'
import { dateStrMidnightInTz, shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'

export const TZ = 'Australia/Brisbane'
export const TODAY = todayInTz(TZ)

/** Midday, `daysAgo` local days back. */
export const noon = (daysAgo: number) =>
  new Date(dateStrMidnightInTz(shiftDateStr(TODAY, -daysAgo), TZ).getTime() + 12 * 3_600_000)

export function fixture(pool: import('pg').Pool, userId: string) {
  const one = async (text: string, values: unknown[]) => (await pool.query(text, values)).rows[0].id as string
  return {
    async user() {
      await pool.query(`DELETE FROM users WHERE id = $1`, [userId])
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [userId, `f5196-${userId}@example.com`, TZ])
    },
    async phaseSet(phases: [name: string, type: string, cycles: number][]) {
      const set = await one(`INSERT INTO phase_sets (user_id, name) VALUES ($1,$2) RETURNING id`, [userId, `Set ${randomUUID().slice(0, 8)}`])
      for (const [position, [name, type, cycles]] of phases.entries()) {
        await pool.query(`INSERT INTO program_phases (phase_set_id, position, name, duration_cycles, phase_type) VALUES ($1,$2,$3,$4,$5)`,
          [set, position, name, cycles, type])
      }
      return set
    },
    async program(o: { name?: string; mode?: string; set?: string | null; sessions?: string[]; active?: boolean; perCycle?: number | null } = {}) {
      const names = o.sessions ?? ['Push', 'Pull']
      const id = await one(
        `INSERT INTO programs (user_id, name, is_active, phase_mode, phase_set_id, sessions_per_cycle, started_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [userId, o.name ?? 'Block', o.active ?? true, o.mode ?? 'automatic', o.set ?? null,
          o.perCycle === undefined ? names.length : o.perCycle, shiftDateStr(TODAY, -60)])
      const sessions: string[] = []
      for (const [position, name] of names.entries()) {
        const session = await one(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1,$2,$3) RETURNING id`, [id, name, position])
        await pool.query(`INSERT INTO session_exercises (session_id, exercise_name, position, exercise_role) VALUES ($1,$2,0,'primary')`, [session, `${name} lift`])
        sessions.push(session)
      }
      return { id, sessions }
    },
    /** A finished workout with one set, `daysAgo` days back. */
    async workout(sessionId: string | null, name: string, daysAgo: number) {
      const at = noon(daysAgo)
      const ws = await one(
        `INSERT INTO workout_sessions (user_id, session_id, session_name, started_at, completed_at) VALUES ($1,$2,$3,$4,$4) RETURNING id`,
        [userId, sessionId, name, at])
      const log = await one(`INSERT INTO exercise_logs (workout_session_id, exercise_name, logged_at, updated_at, estimated_1rm) VALUES ($1,$2,$3,$3,50) RETURNING id`, [ws, `${name} lift`, at])
      await pool.query(`INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps) VALUES ($1,1,40,8)`, [log])
      return ws
    },
  }
}
