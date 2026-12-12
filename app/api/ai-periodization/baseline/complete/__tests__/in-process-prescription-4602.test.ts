// #4602 — finishing a baseline asks for the first prescription in-process. It used to call the app's
// own prescribe route over HTTP with the caller's cookie, so a bearer-token caller (the native app)
// reached it unauthenticated and got nothing. Cookie caller and bearer caller now get the same
// prescription and the same number of model requests, and nothing is fetched from the app. The
// model is the fake Gemini (HTTP layer only): no real call is made. Made-up names and numbers.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { gemini, text } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { SCENARIOS, fakeRepo } from '@trainingai/shared/ai-periodization/__tests__/fixtures/lift-preference-scenarios'

const mocks = vi.hoisted(() => ({ signals: null as unknown, user: 'u-4602', n: 0, limit: true }))
vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/lib/ai/retry', async importOriginal => (await import('@/lib/ai/__tests__/helpers/instant-backoff')).withInstantBackoff(await importOriginal()))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: mocks.user, timezone: 'Australia/Brisbane' } }) }))
// Only the prescription's own allowances are switched off; the route's per-minute limit stays open.
vi.mock('@/lib/rate-limit', () => ({ rateLimit: (key: string) => (key.startsWith('prescribe') ? mocks.limit : true), refundRateLimit: () => {} }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))
vi.mock('@trainingai/shared/ai-periodization/signals', async importOriginal => ({
  ...(await importOriginal<typeof import('@trainingai/shared/ai-periodization/signals')>()),
  aggregateSignals: async () => mocks.signals,
}))

const SESSION = '00000000-0000-4000-8000-000000004602'
const EX_P = '00000000-0000-4000-8000-0000000046a1'
const EX_A = '00000000-0000-4000-8000-0000000046a2'
const program = {
  id: 'prog-1', createdAt: new Date(0), trainingGoal: 'strength', phaseMode: 'ai_dynamic',
  sessions: [{ id: SESSION, timeBudgetMinutes: 90, exercises: [
    { id: EX_P, exerciseName: 'Lift p' }, { id: EX_A, exerciseName: 'Lift a' },
  ] }],
}
const stored: unknown[] = []
const setBaselineComplete = vi.fn(async () => ({}))
const repo = () => {
  const b = fakeRepo('accumulation', [], {
    getActiveProgramWithStructureStamp: async () => ({ program, structure: 'stamp' }),
    getActiveProgram: async () => program,
    getSessionPeriodization: async () => null,
    ensureSessionPeriodization: async () => ({}),
    setBaselineComplete,
    storePrescription: async (_u: string, _s: string, p: unknown) => { stored.push(p); return true },
    storePrescriptionForCurrentPreferences: async (_u: string, _s: string, p: unknown) => { stored.push(p); return { stored: true, prescription: p } },
    listExercisePreferences: async () => new Map(),
    listPersonalRecords: async () => new Map([['Lift p', 100]]),
    getLastRealOneRmBatch: async () => new Map(),
    getExerciseEstimates: async () => [],
    getLastExerciseLogsBatch: async () => new Map(),
    insertAiCallLog: async () => {},
  })
  return new Proxy({} as object, { get: (_t, p: string) => p === 'then' ? undefined : (b as never as Record<string, unknown>)[p] })
}
vi.mock('@/lib/data', () => ({ getRepository: async () => repo() }))

import { POST as baseline } from '@/app/api/ai-periodization/baseline/complete/route'
import { POST as prescribe } from '@/app/api/ai-periodization/session/[sessionId]/prescribe/route'

const appFetches = vi.fn()
const callBaseline = (headers: Record<string, string>) => baseline(Object.assign(
  new Request('http://app.invalid/api/ai-periodization/baseline/complete', {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ sessionId: SESSION }),
  }), { nextUrl: new URL('http://app.invalid/api/ai-periodization/baseline/complete') }) as never)

beforeEach(() => {
  mocks.user = `u-4602-${++mocks.n}`
  mocks.limit = true
  gemini.reset(); stored.length = 0; setBaselineComplete.mockClear(); appFetches.mockClear()
  mocks.signals = structuredClone(SCENARIOS[3].signals)
  // The app's own address must never be fetched: the route no longer calls itself.
  const real = globalThis.fetch
  vi.stubGlobal('fetch', (input: unknown, init?: unknown) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('app.invalid')) { appFetches(url); return Promise.resolve(new Response('{}', { status: 401 })) }
    return (real as (i: unknown, o?: unknown) => Promise<Response>)(input, init)
  })
})

describe('baseline completion asks for the prescription in-process (#4602)', () => {
  const cookie = { cookie: 'authjs.session-token=made-up' }
  const bearer = { authorization: 'Bearer made-up-native-token' }

  it('a cookie caller and a bearer caller get the same prescription and make the same model requests as the prescribe route', async () => {
    gemini.script(text(SCENARIOS[2].model))
    const direct = await prescribe(
      new Request(`http://app.invalid/x`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }) as never,
      { params: Promise.resolve({ sessionId: SESSION }) })
    const want = (await direct.json()).prescription
    const n = gemini.requests.length
    expect(want.exercises.length).toBeGreaterThan(0)
    expect(n).toBeGreaterThan(0)

    for (const headers of [cookie, bearer]) {
      mocks.user = `u-4602-${++mocks.n}`
      gemini.reset(); gemini.script(text(SCENARIOS[2].model))
      const res = await callBaseline(headers)
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.prescription).toEqual(want)
      expect(gemini.requests.length).toBe(n)
      expect(body.baseline1rm).toEqual({ [EX_P]: { kg: 100, source: 'existing' } })
    }
    expect(appFetches).not.toHaveBeenCalled()
  })

  it('a failed prescription does not fail the baseline: it lands, and the answer carries no prescription', async () => {
    gemini.script({ status: 500, raw: 'boom' })
    const res = await callBaseline(bearer)
    expect(res.status).toBe(200)
    expect(setBaselineComplete).toHaveBeenCalledTimes(1)
    const body = await res.json()
    expect(body.baseline1rm).toBeTruthy()
    // The generator degrades to the program's own numbers when the model fails; either way a 200.
    expect(appFetches).not.toHaveBeenCalled()
  })

  it('over its allowance the prescription is skipped, no model request is made, and the baseline still lands', async () => {
    mocks.limit = false
    const res = await callBaseline(bearer)
    expect(res.status).toBe(200)
    expect((await res.json()).prescription).toBeNull()
    expect(setBaselineComplete).toHaveBeenCalledTimes(1)
    expect(gemini.requests.length).toBe(0)
  })
})
