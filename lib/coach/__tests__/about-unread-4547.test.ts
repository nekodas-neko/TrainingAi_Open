// #4547. The Coach's "next weight" line and its "Why this weight?" answer say the typed starting 1RMs
// could not be read, instead of quoting a bar worked out from the record alone (lower). A lift with no
// typed estimate at all is not a lost read and keeps today's ordinary text. Stubbed reads, no database.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { todayInTz } from '@trainingai/shared/date-utils'

const ctx = vi.hoisted(() => ({ storedPlan: null as unknown }))
vi.mock('@/lib/coach/context', async () => ({
  ...(await vi.importActual<object>('@/lib/coach/context')),
  readExerciseContext: vi.fn(async () => ({ storedPlan: ctx.storedPlan, recentLogs: [] })),
}))
import { liftLine, whyThisWeight } from '@/lib/coach/about'
import { staticNextExercise } from '@/lib/coach/domains/lift-preference'

const TZ = 'Australia/Brisbane'
const today = todayInTz(TZ)
const NAME = 'Made Up Press'
const style = { id: 'style-main', name: 'Main', sets: [{ pct: 80, reps: 8, restSec: 120, useFor1rm: true }] }
const session = {
  id: 'sess-1', programId: 'prog-1', name: 'Push', position: 0, timeBudgetMinutes: 60,
  exercises: [{ id: 'ex-p', sessionId: 'sess-1', exerciseName: NAME, styleId: 'style-main', position: 0, exerciseRole: 'primary', muscleGroups: [] }],
}
const target = (phaseMode: string) => ({
  id: 'ex-p', sessionId: 'sess-1', exerciseName: NAME, exerciseId: null, styleId: 'style-main', position: 0, muscleGroups: [],
  exerciseRole: 'primary', sessionName: 'Push', programId: 'prog-1', accessoryPhaseStyled: false, phaseMode,
}) as never

let estimates: 'fail' | { exerciseName: string; estimated1rm: number }[] = []
let record: number | null = 85
const repo = () => ({
  getActiveProgram: async () => ({ id: 'prog-1', userId: 'u', phaseMode: 'manual', trainingGoal: 'strength', sessions: [session] }),
  listProgressionStyles: async () => [style],
  listExerciseLibrary: async () => [{ id: 'lib-1', name: NAME, exerciseType: 'weighted', equipment: ['barbell'], muscles: [] }],
  getProgramPhaseState: async () => ({ phases: [], sessionCounts: new Map() }),
  getLastExerciseLogsBatch: async () => new Map(),
  getLastRealOneRmBatch: async () => new Map(record == null ? [] : [[NAME, { estimated1rm: record, target80: record * 0.8 }]]),
  getExerciseEstimates: async () => { if (estimates === 'fail') throw new Error('estimates are down'); return estimates },
  listPersonalRecords: async () => new Map(),
  listExercisePreferences: async () => new Map(),
  getSessionPeriodization: async () => null,
  listSessionPeriodizationForProgram: async () => [],
  listProgramCompletions: async () => [],
  listUnfinishedLoggedSessions: async () => [],
}) as never
const db = { select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ exerciseType: 'weighted' }] }) }) }) } as never

beforeEach(() => { estimates = []; record = 85; ctx.storedPlan = null })

const aiPlan = (extra: object) => ({ sets: 3, reps: 8, pct: 80, restSec: 120, weightKg: 70, deloaded: false, drivesLoad: true, ...extra })

describe("the AI plan's next weight (#4547)", () => {
  it('lost read: the lift line and the why answer say they could not read it, with no weight', async () => {
    ctx.storedPlan = aiPlan({ weightKg: null, weightUnread: true })
    expect(await liftLine(db, repo(), 'u', target('ai_dynamic'), TZ, today)).toBe(`${NAME} · next weight could not be read just now`)
    expect(await whyThisWeight(db, repo(), 'u', target('ai_dynamic'), TZ, today))
      .toBe(`Could not read your typed starting 1RMs just now, so ${NAME}'s weight cannot be explained. Try again in a moment; the workout screen shows the weight.`)
  })
  it('healthy: the ordinary plan line with its weight', async () => {
    ctx.storedPlan = aiPlan({})
    const line = await liftLine(db, repo(), 'u', target('ai_dynamic'), TZ, today)
    expect(line).toContain('70')
    expect(line).not.toContain('could not be read')
  })
})

describe("the program's next weight (#4547)", () => {
  it('lost read: unread, not a bar from the record alone', async () => {
    estimates = 'fail'; record = null
    expect(await liftLine(db, repo(), 'u', target('manual'), TZ, today)).toBe(`${NAME} · next weight could not be read just now`)
    expect(await whyThisWeight(db, repo(), 'u', target('manual'), TZ, today)).toMatch(/^Could not read your typed starting 1RMs/)
  })
  it('healthy with a typed estimate: the ordinary line with a weight', async () => {
    estimates = [{ exerciseName: NAME, estimated1rm: 100 }]; record = null // a new lift: the typed estimate is its only basis
    const line = await liftLine(db, repo(), 'u', target('manual'), TZ, today)
    expect(line).toMatch(/80/)
    expect(line).not.toContain('could not be read')
  })
  it('no typed estimate at all is not a lost read: today\'s ordinary "No 1RM is recorded" text', async () => {
    estimates = []; record = null
    expect(await liftLine(db, repo(), 'u', target('manual'), TZ, today)).not.toContain('could not be read')
    expect(await whyThisWeight(db, repo(), 'u', target('manual'), TZ, today))
      .toBe(`Your program sets ${NAME} at 1 × 8 next time. No 1RM is recorded for it yet, so there is no weight to work out.`)
  })
})

describe('staticNextExercise says when the estimates were lost (#4547)', () => {
  const read = () => staticNextExercise(repo(), 'u', target('manual'), today, undefined, TZ)
  it('lost read: estimatesLost is true', async () => {
    estimates = 'fail'
    expect((await read())?.estimatesLost).toBe(true)
  })
  it('healthy and empty reads carry no flag at all', async () => {
    estimates = [{ exerciseName: NAME, estimated1rm: 100 }]
    expect(await read()).not.toHaveProperty('estimatesLost')
    estimates = []
    expect(await read()).not.toHaveProperty('estimatesLost')
  })
})
