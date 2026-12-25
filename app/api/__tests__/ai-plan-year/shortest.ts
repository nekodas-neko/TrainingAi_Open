/**
 * Scripted sequences, step by step through the same real pieces as `sim.ts`. Rows are set directly
 * only to start the program where a sequence begins.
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
import type { PeriodizationPhase } from '@trainingai/shared/types/ai-periodization'
import type { ProgramSession } from '@trainingai/shared/types/program'

interface Program {
  a: ProgramSession
  b: ProgramSession
  onDay: (n: number, hour: number) => void
  warm: (sessionId: string) => Promise<string>
  screen: (sessionId: string) => Promise<string>
  train: (session: ProgramSession, day: number) => Promise<void>
  tap: (sessionId: string, newPhase: PeriodizationPhase) => Promise<number>
  plan: (sessionId?: string) => Promise<{ phase: string; planned: string | null; weeks: number | null }>
  modelCalls: () => number
  /** What the plan card does: the tap with no `force`, and a plan asked for with no body. */
  prescribe: (sessionId: string) => Promise<number>
  status: (sessionId: string) => Promise<string>
  respond: (sessionId: string, action: 'accept' | 'dismiss') => Promise<void>
  /** Holds the stand-in's next answer back; `asked` resolves once the model has been called. */
  holdNextAnswer: () => { asked: Promise<void>; release: () => void }
  userId: string
  /** A lasting rest change for Day A's lift, through the Coach's own apply route. */
  changeLiftPreference: () => Promise<number>
}
/**
 * Two session types on one phase since the first Monday, its training weeks done (Day A in week 1,
 * Day B in week 2). `windows` gives the program a phase set, in weeks per phase; without it the
 * built-in caps hold.
 */
async function onTwoWeeksOf(env: Env, start: PeriodizationPhase, windows: number[] | null, steps: (p: Program) => Promise<void>) {
  const { pool, repo, routes } = env
  const model = makeModel(1)
  model.setMood('calm')
  const userId = crypto.randomUUID()
  env.signInAs(userId)
  let held: { asked: () => void; until: Promise<void> } | null = null
  env.useModel(prompt => {
    const hold = held
    held = null
    if (!hold) return model.answer(prompt)
    hold.asked()
    return hold.until.then(() => model.answer(prompt))
  })
  const holdNextAnswer = () => {
    let asked!: () => void, release!: () => void
    const called = new Promise<void>(resolve => { asked = resolve })
    held = { asked, until: new Promise<void>(resolve => { release = resolve }) }
    return { asked: called, release }
  }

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

    for (const s of [a, b]) await routes.sessionState(req(`/api/ai-periodization/session/${s.id}`), params(s.id))
    await pool.query(
      `UPDATE session_periodization SET phase = $3, phase_started_at = $2, baseline_complete = true WHERE user_id = $1`,
      [userId, new Date(at(0, 5)), start])
    if (windows) {
      const set = await repo.createPhaseSet(userId, 'Made-up windows', windows.map((weeks, i) => ({
        position: i, name: `Block ${i + 1}`, durationCycles: weeks, phaseType: i === 2 ? 'peak' as const : 'normal' as const,
      })))
      await pool.query(`UPDATE programs SET phase_set_id = $2 WHERE id = $1`, [saved.id, set.id])
    }
    await train(a, 1)
    await train(b, 8)

    const tap = async (sessionId: string, newPhase: PeriodizationPhase) => {
      const res = await routes.transition(
        req(`/api/ai-periodization/session/${sessionId}/transition`, { newPhase, force: true }), params(sessionId))
      await drain(env)
      return res.status
    }
    const plan = async (sessionId = a.id) => (await pool.query(
      `SELECT phase, prescription->>'phase' AS planned, (prescription->>'programWeeksDoneAtPlan')::int AS weeks
         FROM session_periodization WHERE user_id = $1 AND program_session_id = $2`, [userId, sessionId])).rows[0]
    const onDay = (n: number, hour: number) => vi.setSystemTime(at(n, hour))

    const prescribe = async (sessionId: string) => {
      const res = await routes.prescribe!(
        new NextRequest(`http://localhost/api/ai-periodization/session/${sessionId}/prescribe`, { method: 'POST' }), params(sessionId))
      return res.status
    }
    const status = async (sessionId: string) => (await pool.query(
      `SELECT prescription_status AS status FROM session_periodization WHERE user_id = $1 AND program_session_id = $2`,
      [userId, sessionId])).rows[0].status as string
    const respond = async (sessionId: string, action: 'accept' | 'dismiss') => {
      await routes.respond(req(`/api/ai-periodization/session/${sessionId}/respond`, { action }), params(sessionId))
      await drain(env)
    }

    const changeLiftPreference = async () => {
      const res = await routes.coachApply!(req('/api/coach/apply', {
        patch: { domain: 'lift_preference', targetId: a.exercises[0].id, changes: [{ id: 'r', field: 'restSec', from: null, to: 90 }] },
        acceptedChangeIds: ['r'],
      }))
      await drain(env)
      return res.status
    }
    await steps({ a, b, onDay, warm, screen, train, tap, plan, modelCalls: () => model.stats.calls, prescribe, status, respond, holdNextAnswer, changeLiftPreference, userId })
  } finally {
    await drain(env)
    await pool.query(`DELETE FROM ai_call_log WHERE user_id = $1`, [userId])
    await pool.query(`DELETE FROM users WHERE id = $1`, [userId])
  }
}

/** Five reads of the workout, and how many times they asked the model. */
async function fiveReads(p: Program) {
  const before = p.modelCalls()
  const screens: string[] = []
  for (let i = 0; i < 5; i++) screens.push(await p.screen(p.a.id))
  return { screens: [...new Set(screens)], modelCalls: p.modelCalls() - before }
}

/**
 * Day A is opened on week 3's Monday and not trained: its plan moves the program into the next
 * phase. Day B trains that week. Day A is opened again on week 4's Monday.
 */
export async function planFromTheMove(env: Env, start: PeriodizationPhase, windows: number[] | null = null) {
  const out: Record<string, unknown> = {}
  await onTwoWeeksOf(env, start, windows, async p => {
    p.onDay(14, 8)
    out.firstWarm = await p.warm(p.a.id)
    out.atTheMove = await p.plan()
    await p.train(p.b, 16)

    p.onDay(21, 6)
    out.nextWarm = await p.warm(p.a.id)
    out.nextScreen = await p.screen(p.a.id)
    out.nextPlan = await p.plan()
    out.reads = await fiveReads(p)
  })
  return out
}

/** The person's own move on week 3's Monday, after both session types had been given a plan. */
export async function planAfterATappedMove(env: Env) {
  const out: Record<string, unknown> = {}
  await onTwoWeeksOf(env, 'accumulation', null, async p => {
    p.onDay(14, 8)
    await p.warm(p.a.id)
    out.before = await p.plan()
    out.tap = await p.tap(p.a.id, 'intensification')
    out.after = await p.plan()
    p.onDay(14, 9)
    await p.warm(p.a.id)
    out.replanned = await p.plan()
  })
  return out
}

/** #5219: the plan is made, then the person moves within 30 seconds of it. */
export async function afterAQuickMove(env: Env) {
  const out: Record<string, unknown> = {}
  await onTwoWeeksOf(env, 'accumulation', null, async p => {
    p.onDay(14, 8)
    await p.prescribe(p.a.id)
    await p.prescribe(p.b.id)
    const counted = async (sessionId: string, step: () => Promise<unknown>) => {
      const before = p.modelCalls()
      await step()
      return { modelCalls: p.modelCalls() - before, slot: await p.plan(sessionId) }
    }
    const moveAndPlan = async () => {
      let status = 0
      const after = await counted(p.a.id, async () => {
        status = await p.tap(p.a.id, 'intensification')
        await p.prescribe(p.a.id)
      })
      return { status, ...after }
    }
    out.move = await moveAndPlan()
    out.secondTap = await moveAndPlan()
    out.reopened = await counted(p.a.id, async () => {
      await p.warm(p.a.id)
      await p.screen(p.a.id)
      await p.prescribe(p.a.id)
    })
    out.otherType = await counted(p.b.id, () => p.prescribe(p.b.id))
    out.otherTypeAgain = await counted(p.b.id, () => p.prescribe(p.b.id))
  })
  return out
}

export async function moveWhileAPlanIsBeingMade(env: Env) {
  const out: Record<string, unknown> = {}
  await onTwoWeeksOf(env, 'accumulation', null, async p => {
    p.onDay(14, 8)
    const hold = p.holdNextAnswer()
    const early = p.prescribe(p.a.id)
    await hold.asked
    out.tap = await p.tap(p.a.id, 'intensification')
    const late = p.prescribe(p.a.id)
    // The late call is answered while the first is still held: it did not join it.
    out.late = await Promise.race([late, new Promise(resolve => setTimeout(() => resolve('joined'), 5_000))])
    hold.release()
    out.early = await early
    await late
    out.slot = await p.plan()
    out.modelCalls = p.modelCalls()
  })
  return out
}

/** Both of an open's triggers, the second arriving once the first has moved the program out of its deload. */
export async function secondTriggerDuringADeloadExit(env: Env) {
  const out: Record<string, unknown> = {}
  await onTwoWeeksOf(env, 'deload', null, async p => {
    p.onDay(14, 8)
    const before = p.modelCalls()
    const hold = p.holdNextAnswer()
    const early = p.prescribe(p.a.id)
    await hold.asked
    const late = p.prescribe(p.a.id)
    await new Promise(resolve => setTimeout(resolve, 500))
    hold.release()
    out.early = await early
    out.late = await late
    out.again = await p.prescribe(p.a.id)
    out.slot = await p.plan()
    out.modelCalls = p.modelCalls() - before
  })
  return out
}

/** The plan itself moves the program (the window is up), and is asked for again. */
export async function repeatAfterAPlanMovedThePhase(env: Env) {
  const out: Record<string, unknown> = {}
  await onTwoWeeksOf(env, 'accumulation', [2, 1], async p => {
    p.onDay(14, 8)
    await p.prescribe(p.a.id)
    out.slot = await p.plan()
    const before = p.modelCalls()
    out.repeat = await p.prescribe(p.a.id)
    out.modelCalls = p.modelCalls() - before
  })
  return out
}

/** Each step is taken within 30 seconds of the plan, then a plan is asked for again. */
export async function otherStaleness(env: Env) {
  const out: Record<string, unknown> = {}
  const steps: Record<string, (p: Program) => Promise<unknown>> = {
    accepted: p => p.respond(p.a.id, 'accept'),
    dismissed: p => p.respond(p.a.id, 'dismiss'),
    liftPreference: async p => { out.liftPreferenceApplied = await p.changeLiftPreference() },
    finished: p => p.train(p.a, 14),
    // A change to the session and its undo, or an editor save: the slot is voided, the session reads the same.
    voided: p => env.repo.voidSessionPrescription(p.userId, p.a.id),
  }
  for (const [name, step] of Object.entries(steps)) {
    await onTwoWeeksOf(env, 'accumulation', null, async p => {
      p.onDay(14, 17)
      await p.prescribe(p.a.id)
      await step(p)
      const before = p.modelCalls()
      await p.prescribe(p.a.id)
      out[name] = { modelCalls: p.modelCalls() - before, slot: await p.plan(), status: await p.status(p.a.id) }
    })
  }
  return out
}
