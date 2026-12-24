// #5102: what logging a set does differently for an empty workout. The database tests cover the stored
// rows; this one runs everywhere. Made-up numbers; the repository is a stub and no model is reachable.
import { describe, it, expect } from 'vitest'
import { logExerciseWithRepo } from '@trainingai/shared/workout/log-exercise-core'
import { LogExercisePayloadSchema } from '@trainingai/shared/workout/log-payload'
import { NO_PROGRAM_PHASE } from '@trainingai/shared/workout/no-program'
import { todayInTz } from '@trainingai/shared/date-utils'

const TZ = 'Australia/Brisbane'
const SESSION = '00000000-0000-4000-8000-000000005102'
const program = { id: 'p', phaseMode: 'ai_dynamic', sessions: [{ id: SESSION, name: 'Workout', exercises: [] }] }

/** Logs one set and returns every repository call it made. `open` is the day's unfinished workouts. */
async function log(extra: Record<string, unknown>, open: { id: string; phaseType?: string }[] = []) {
  const calls: Record<string, unknown[][]> = {}
  const answers: Record<string, unknown> = {
    getActiveProgramWithPhases: null,
    getActiveProgram: program,
    getProgramSessionContext: { phaseMode: 'ai_dynamic', workoutSessionExists: false },
    getDayLog: open.map(ws => ({ ...ws, sessionName: 'Workout', completedAt: null })),
    getExerciseType: 'weighted',
    getSessionPeriodization: null,
    createWorkoutSession: { id: 'new' },
    ensureWorkoutSession: { wasInserted: true },
    logExerciseAndSets: { exerciseLog: { id: 'el' } },
    listBodyMetrics: [],
    upsertPersonalRecordIfBetter: true,
    getPrescriptionBasisBefore: null,
    programSessionIdOwned: true,
  }
  const repo = new Proxy({}, {
    get: (_t, method: string) => method === 'then' ? undefined : async (...args: unknown[]) => {
      (calls[method] ??= []).push(args)
      return answers[method]
    },
  })
  await logExerciseWithRepo(repo as never, 'u', LogExercisePayloadSchema.parse({
    sessionName: 'Workout', sessionId: SESSION, exercise: 'Made Up Press', weights: [60], sets: 1, reps: [8],
    localDate: todayInTz(TZ), ...extra,
  }), TZ)
  return calls
}

describe('logging into an empty workout (#5102)', () => {
  it('reads no program and links the workout to none, marked as its own phase', async () => {
    const calls = await log({ noProgram: true, workoutSessionId: crypto.randomUUID() })
    expect(Object.keys(calls).filter(m => /Program|Periodization/.test(m))).toEqual([])
    const [, , sessionId, , , phaseId, phaseType] = calls.ensureWorkoutSession[0]
    expect([sessionId, phaseId, phaseType]).toEqual([undefined, undefined, NO_PROGRAM_PHASE])
  })

  it('does not join a program workout of the same name that is still open', async () => {
    const calls = await log({ noProgram: true }, [{ id: 'program-ws' }])
    expect(calls.createWorkoutSession).toHaveLength(1)
  })

  it('a program log does not join an open empty workout, nor take its phase from it', async () => {
    const calls = await log({}, [{ id: 'empty-ws', phaseType: NO_PROGRAM_PHASE }])
    expect(calls.createWorkoutSession).toHaveLength(1)
    // The empty row decides nothing about this workout's phase, so the program's state is still read.
    expect(calls.getSessionPeriodization).toHaveLength(1)
  })
})
