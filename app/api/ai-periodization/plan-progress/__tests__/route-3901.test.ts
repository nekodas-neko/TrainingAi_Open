/**
 * #3901: the read-only plan-progress route. Auth, a rate limit, a strict query, the caller's own
 * program only, and `private, no-store`. The repository is a stub: no database, no model.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

type Row = Record<string, unknown>
const A_MONDAY = new Date('2026-06-01T00:00:00+10:00')

const state = { user: 'u-3901' as string | null, allowed: true, program: null as Row | null }
const calls: Array<[string, unknown[]]> = []
const spy = <T>(name: string, value: () => T) => async (...args: unknown[]) => { calls.push([name, args]); return value() }

vi.mock('@/auth', () => ({ auth: async () => (state.user ? { user: { id: state.user, timezone: 'Australia/Brisbane' } } : null) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => state.allowed }))
vi.mock('@/lib/data', () => {
  const repo = async () => ({
    getActiveProgram: spy('getActiveProgram', () => state.program),
    reconcileSessionsInPhase: async () => undefined,
    listSessionPeriodizationForProgram: spy('listSessionPeriodizationForProgram', () => ['upper'].map(id => ({
      programSessionId: id, phase: 'accumulation', phaseStartedAt: A_MONDAY, sessionsInPhase: 0, baselineComplete: true,
      pendingTransition: { newPhase: 'intensification', reasoning: 'x', urgency: 'normal', programPhase: true }, prescription: null, prescriptionStatus: 'none',
    }))),
    listProgramCompletions: async () => [],
    listProgramPhases: spy('listProgramPhases', () => []),
    setProgramPhase: async () => true,
    setProgramPendingTransition: async () => undefined,
    realignProgramPhase: async () => undefined,
    voidSessionPrescription: async () => undefined,
    getSessionReadLogs: spy('getSessionReadLogs', () => []),
    getExerciseEquipment: spy('getExerciseEquipment', () => ({})),
  })
  return { getRepository: repo, getRepositoryAsync: repo }
})

import { GET } from '../route'

const aiProgram = () => ({
  id: 'p-1', phaseMode: 'ai_dynamic', trainingGoal: 'strength',
  sessions: [{ id: 'upper', name: 'Upper', exercises: [
    { id: 'e1', exerciseName: 'Bench', exerciseRole: 'primary' }, { id: 'e2', exerciseName: 'Curl', exerciseRole: 'accessory' },
  ] }],
})
const get = (qs = '') => GET(new Request(`http://localhost/api/ai-periodization/plan-progress${qs}`))

describe('GET /api/ai-periodization/plan-progress', () => {
  beforeEach(() => { state.user = 'u-3901'; state.allowed = true; state.program = aiProgram(); calls.length = 0 })

  it('401s without a session, before reading anything', async () => {
    state.user = null
    const res = await get()
    expect(res.status).toBe(401)
    expect(calls).toEqual([])
  })

  it('429s over the rate limit, before reading anything', async () => {
    state.allowed = false
    expect((await get()).status).toBe(429)
    expect(calls).toEqual([])
  })

  it('400s on a query it does not know, or a value it does not allow', async () => {
    expect((await get('?programId=someone-elses')).status).toBe(400)
    expect((await get('?all=yes')).status).toBe(400)
    expect(calls).toEqual([])
  })

  it('answers null for a user with no AI program', async () => {
    state.program = null
    const none = await get()
    expect(await none.json()).toEqual({ progress: null })
    state.program = { ...aiProgram(), phaseMode: 'manual' }
    expect(await (await get()).json()).toEqual({ progress: null })
  })

  it('returns the reader\'s output, no-store, and scopes every read to the signed-in user', async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    const body = await res.json()
    expect(body.programId).toBe('p-1')
    expect(body.progress.timeline.currentPhase).toBe('accumulation')
    // Primary and secondary by default: the accessory is not in the list.
    expect(body.progress.lifts.map((l: { exerciseName: string }) => l.exerciseName)).toEqual(['Bench'])
    expect(calls.length).toBeGreaterThan(0)
    for (const [name, args] of calls) {
      if (name !== 'getExerciseEquipment') expect(args[0], name).toBe('u-3901')
    }
  })

  it('all=1 adds the accessories', async () => {
    const body = await (await get('?all=1')).json()
    expect(body.progress.lifts.map((l: { exerciseName: string }) => l.exerciseName)).toEqual(['Bench', 'Curl'])
  })
})
