/**
 * The shortest sequence for each failure the year runs found, step by step through the same real
 * pieces as `sim.ts`. Rows are set directly only to start the program where the sequence begins.
 */
import { NextRequest } from 'next/server'
import { vi } from 'vitest'
import { dateStrMidnightInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { logExerciseWithRepo } from '@trainingai/shared/workout/log-exercise-core'
import { completeWorkoutWithRepo } from '@trainingai/shared/workout/complete-workout-core'
import { LogExerciseUploadSchema } from '@trainingai/shared/workout/log-payload'
import { CompleteWorkoutPayloadSchema } from '@trainingai/shared/workout/complete-payload'
import { makeModel } from './model'
import { drain, FIRST_DAY, TZ, type Env } from './sim'

export async function deloadPlanFromTheMove(env: Env) {
  const { pool, repo, routes } = env
  const model = makeModel(1)
  model.setMood('calm')
  const userId = crypto.randomUUID()
  env.signInAs(userId)
  env.useModel(model.answer)

  /** `n` days after the first Monday, at `hour`. */
  const at = (n: number, hour: number) => dateStrMidnightInTz(shiftDateStr(FIRST_DAY, n), TZ).getTime() + hour * 3600_000
  const req = (path: string, body?: unknown) => new NextRequest(`http://localhost${path}`,
    body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

  try {
    vi.setSystemTime(at(0, 5))
    await pool.query(
      `INSERT INTO users (id, email, password_hash, is_active, timezone, created_at) VALUES ($1, $2, 'x', true, $3, $4)`,
      [userId, `ai-year-${userId}@example.com`, TZ, new Date()])
    const style = await repo.saveProgressionStyle(userId, {
      id: '', userId, name: 'Made-up 3x8',
      sets: [1, 2, 3].map(setNumber => ({ id: '', styleId: '', setNumber, pct: 72, reps: 8, restSec: 120, useFor1rm: true })),
    })
    const saved = await repo.saveProgram(userId, {
      id: '', userId, name: 'Made-up plan', isActive: true, createdAt: new Date(), updatedAt: new Date(), totalWeeks: 52,
      trainingGoal: 'strength',
      sessions: ['A', 'B'].map((letter, position) => ({
        name: `Day ${letter}`, position, timeBudgetMinutes: 60,
        exercises: [{ exerciseName: `Made-up Lift ${letter}`, position: 0, exerciseRole: 'primary', muscleGroups: ['quads'], styleId: style.id }],
      })),
    } as never)
    await repo.updateProgramPhaseSettings(saved.id, userId, { phaseMode: 'ai_dynamic' })
    const [a, b] = (await repo.getActiveProgram(userId))!.sessions

    const params = (sessionId: string) => ({ params: Promise.resolve({ sessionId }) })
    const warm = async (sessionId: string) => {
      const res = await routes.warm(req(`/api/ai-periodization/session/${sessionId}/warm`, {}), params(sessionId))
      await drain(env)
      return ((await res.json()) as { status: string }).status
    }
    const screen = async (sessionId: string) => {
      const res = await routes.workoutData(req(`/api/workout-data?tab=${sessionId}`))
      await drain(env)
      return ((await res.json()) as { phaseStatus: { phase: { name: string } } }).phaseStatus.phase.name
    }
    const train = async (session: typeof a, day: number) => {
      vi.setSystemTime(at(day, 17))
      const workoutSessionId = crypto.randomUUID()
      await logExerciseWithRepo(repo, userId, LogExerciseUploadSchema.parse({
        sessionName: session.name, sessionId: session.id, workoutSessionId, exerciseLogId: crypto.randomUUID(),
        setLogIds: [crypto.randomUUID()], exercise: session.exercises[0].exerciseName, weights: [70], sets: 1, reps: [8],
        localDate: shiftDateStr(FIRST_DAY, day), workoutStartedAt: Date.now(), editedAt: Date.now(),
      }), TZ)
      await completeWorkoutWithRepo(repo, userId, CompleteWorkoutPayloadSchema.parse({ workoutSessionId, completedAtMs: Date.now() + 3600_000 }))
      await drain(env)
    }

    // Both session types on Peak since the first Monday, with its two training weeks trained.
    for (const s of [a, b]) await routes.sessionState(req(`/api/ai-periodization/session/${s.id}`), params(s.id))
    await pool.query(
      `UPDATE session_periodization SET phase = 'realisation', phase_started_at = $2, baseline_complete = true WHERE user_id = $1`,
      [userId, new Date(at(0, 5))])
    await train(a, 1)
    await train(b, 8)

    // Week 3, Monday: Day A is opened, not trained. Its plan moves the program into the deload.
    vi.setSystemTime(at(14, 8))
    const firstWarm = await warm(a.id)
    const plan = async () => (await pool.query(
      `SELECT phase, prescription->>'phase' AS planned, (prescription->>'programWeeksDoneAtPlan')::int AS weeks
         FROM session_periodization WHERE user_id = $1 AND program_session_id = $2`, [userId, a.id])).rows[0]
    const atTheMove = await plan()
    // The deload week is trained.
    await train(b, 16)

    // Week 4, Monday: the deload has had its one training week.
    vi.setSystemTime(at(21, 6))
    const nextWarm = await warm(a.id)
    return { firstWarm, atTheMove, nextWarm, nextScreen: await screen(a.id), nextPlan: await plan() }
  } finally {
    await drain(env)
    await pool.query(`DELETE FROM ai_call_log WHERE user_id = $1`, [userId])
    await pool.query(`DELETE FROM users WHERE id = $1`, [userId])
  }
}
