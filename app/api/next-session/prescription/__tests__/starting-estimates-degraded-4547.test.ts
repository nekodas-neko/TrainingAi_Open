// #4547. A lost "typed starting 1RM" read is named on the Next workout card and the workout screen's
// answers (`degraded`: "starting estimates"), and the rest of each answer is kept. A new lift whose
// only basis is its typed estimate has no bar without it; with nothing lost the answer is unchanged
// and has no `degraded` key. Made-up account and numbers; every read is a stub.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { expectPhoneReadsMarked } from '@/lib/__tests__/helpers/phone-schemas'

let failing = new Set<string>()
let estimates: { exerciseName: string; estimated1rm: number }[] = [{ exerciseName: 'Made Up Press', estimated1rm: 100 }]
const exercise = { id: 'ex-1', sessionId: 'sess-1', position: 0, exerciseName: 'Made Up Press', styleId: 'style-1', exerciseRole: 'primary', muscleGroups: [] }
const sess = { id: 'sess-1', programId: 'prog-1', name: 'Push', position: 0, timeBudgetMinutes: 60, exercises: [exercise] }
const prog = { id: 'prog-1', phaseMode: 'manual', sessions: [sess] }
const styles = [{ id: 'style-1', name: 'Standard', sets: [{ pct: 80, reps: 8, restSec: 90, useFor1rm: true }] }]

const answers: Record<string, () => unknown> = {
  getNextSession: () => ({ isRestDay: false, session: sess, reason: '', program: prog }),
  getActiveProgram: () => prog,
  getLastCompletedWorkoutBySession: () => new Map(),
  listProgressionStyles: () => styles,
  listExerciseLibrary: () => [{ name: 'Made Up Press', equipment: ['Barbell'], muscles: [] }],
  getProgramPhaseState: () => ({ phases: [], sessionCounts: new Map() }),
  getLastExerciseLogsBatch: () => new Map(),
  getLastRealOneRmBatch: () => new Map(),
  listPersonalRecords: () => new Map(),
  getExerciseEstimates: () => estimates,
  getDayExerciseNames: () => [],
  listExercisePreferences: () => new Map(),
}
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: '00000000-0000-4000-8000-000000004547', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/data', () => ({
  getRepository: async () => new Proxy({}, {
    get: (_t, method: string) => method === 'then' ? undefined : async () => {
      if (failing.has(method)) throw new Error(`${method} is down`)
      return method in answers ? answers[method]() : []
    },
  }),
}))

beforeEach(() => { failing = new Set(); estimates = [{ exerciseName: 'Made Up Press', estimated1rm: 100 }] })

const card = async () => (await import('../route')).GET()
const screenAll = async () => (await import('@/app/api/workout-data/route')).GET(new NextRequest('http://localhost/api/workout-data?tab=all'))
const screenOne = async () => (await import('@/app/api/workout-data/route')).GET(new NextRequest('http://localhost/api/workout-data?session=sess-1&poll=1'))

describe('Next workout card starting estimates (#4547)', () => {
  it('healthy: the typed estimate gives a bar, no degraded key', async () => {
    const res = await card()
    const body = await res.json()
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect('degraded' in body).toBe(false)
    expect(body.exercises[0].sets[0].weightKg).toBe(80)
  })
  it('lost read: named, the answer otherwise kept (the bar is not stated lower)', async () => {
    failing = new Set(['getExerciseEstimates'])
    const res = await card()
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.degraded).toEqual(['starting estimates'])
    expect(body.sessionName).toBe('Push')
    expect(body.exercises).toHaveLength(1)
  })
  it('no typed estimates at all is not a lost read', async () => {
    estimates = []
    expect('degraded' in await (await card()).json()).toBe(false)
  })
})

describe('workout screen starting estimates (#4547)', () => {
  it('?tab=all: healthy has no degraded key; a lost read is named, answer kept', async () => {
    const healthy = await (await screenAll()).json()
    expect('degraded' in healthy).toBe(false)
    failing = new Set(['getExerciseEstimates'])
    const body = await (await screenAll()).json()
    expect(body.degraded).toEqual(['starting estimates'])
    expect(Object.keys(body.perSession)).toEqual(Object.keys(healthy.perSession))
  })
  it('single session: healthy has no degraded key; a lost read is named, answer kept', async () => {
    const res = await screenOne()
    const healthy = await res.json()
    expect(res.headers.get('Cache-Control')).toMatch(/no-store/)
    expect('degraded' in healthy).toBe(false)
    failing = new Set(['getExerciseEstimates'])
    const body = await (await screenOne()).json()
    expect(body.degraded).toEqual(['starting estimates'])
    expect(body.exercises).toHaveLength(healthy.exercises.length)
  })
  it('no typed estimates is not a lost read on either screen read', async () => {
    estimates = []
    expect('degraded' in await (await screenAll()).json()).toBe(false)
    expect('degraded' in await (await screenOne()).json()).toBe(false)
  })
})

// The phone's own parse (`nextPrescriptionSpec`, `sessionPreparationSchema` in mobile/src/features/workouts/data/models.ts).
// `?tab=all` is read by `buildCatalog`'s hand-written guards, not a zod record: it takes the keys it knows.
describe('the phone reads a marked answer (#4547)', () => {
  it('next-session/prescription: read as the healthy answer is', async () => {
    const healthy = await (await card()).json()
    failing = new Set(['getExerciseEstimates'])
    expect(await expectPhoneReadsMarked('next-prescription', healthy, await (await card()).json())).toBe(true)
  })
  it('workout-data single session: read as the healthy answer is', async () => {
    const healthy = await (await screenOne()).json()
    failing = new Set(['getExerciseEstimates'])
    expect(await expectPhoneReadsMarked('workout-session', healthy, await (await screenOne()).json())).toBe(true)
  })
})
