// #5242: faults that answered 5xx (or, for an assistant tool, 200 with `isError`) and either left no
// row in `error_events` or left one with nobody's name on it.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'
import { NextRequest } from 'next/server'

const USER = '11111111-1111-4111-8111-111111111111'
const TOKEN = 'A'.repeat(43)
const fault = () => new Error(`boom ${TOKEN} made-up question`)
const boom = async () => { throw fault() }

/** Every repository method rejects unless a test puts one here. */
const methods: Record<string, unknown> = {}
const repo = new Proxy(methods, { get: (t, key: string) => (key === 'then' ? undefined : t[key] ?? boom) })

const reported = vi.fn()
const auth = vi.fn(async () => ({ user: { id: USER, isAdmin: true } }))
const limited = vi.fn<(key: string, limit: number, windowMs: number) => boolean>()
const tool = vi.fn(async () => { throw Object.assign(fault(), { code: '57014' }) })

vi.mock('@/lib/observability', () => ({ reportServerError: (...args: unknown[]) => reported(...args) }))
vi.mock('@/lib/observability/log-error', () => ({ logError: () => {}, logWarn: () => {} }))
vi.mock('@trainingai/shared/logger', async (real) => ({ ...await real<object>(), errorLog: () => {} }))
vi.mock('@/auth', () => ({ auth: () => auth() }))
vi.mock('@/lib/data', () => ({ getRepository: async () => repo, getRepositoryAsync: async () => repo }))
vi.mock('@/lib/admin', () => ({ requireAdmin: async () => {}, adminErrorResponse: () => null }))
vi.mock('@/lib/agent-actions/guard', () => ({ authorizeAgentRequest: () => ({ ok: true, ownerUserId: USER }) }))
vi.mock('@/lib/agent-actions/jobs', () => ({
  AgentActionRequest: { safeParse: (data: object) => ({ success: true, data }) },
  agentJobLosesData: () => false,
  runAgentJob: boom,
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: (k: string, l: number, w: number) => limited(k, l, w), rateLimitRetryAfterSeconds: () => 1 }))
vi.mock('@/lib/native-builds/record-sighting', () => ({ recordNativeBuildSighting: async () => {} }))
vi.mock('@/lib/auth/mobile/session', () => ({
  presentedNativeFamily: async () => null,
  rotateNativeSession: async (_t: string, onOwner?: (id: string) => void) => { onOwner?.(USER); throw fault() },
}))
vi.mock('@/lib/data/postgres/client', () => ({
  getDb: () => { throw fault() }, getPool: () => ({}), ensureSchema: async () => {}, runReadOnly: (f: () => unknown) => f(),
}))
vi.mock('@/lib/assistant/tools', () => ({ ASSISTANT_TOOLS: [{ name: 'made_up', area: null, description: 'd', input: {}, run: () => tool() }] }))

const URL_BASE = 'http://localhost'
const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(`${URL_BASE}${path}`, {
    method,
    ...(body === undefined ? { headers } : { body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } }),
  })
const withId = { params: Promise.resolve({ id: USER }) }

beforeEach(() => {
  reported.mockClear()
  auth.mockClear()
  limited.mockReset().mockReturnValue(true)
  for (const k of Object.keys(methods)) delete methods[k]
})

// Read from the source, so a new caller of the wrapper is held to this without being listed.
const routeFiles = (dir: string): string[] => readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap(e =>
  e.isDirectory()
    ? e.name === '__check_fixture__' ? [] : routeFiles(`${dir}/${e.name}`)
    : e.name === 'route.ts' ? [`${dir}/${e.name}`] : [])
const WRAPPED = routeFiles('app/api').flatMap(file => {
  const text = readFileSync(join(process.cwd(), file), 'utf8')
  return [...text.matchAll(/export const (GET|POST|PATCH|PUT|DELETE) = .*withFaultAnswers\(["']([^"']+)["']/g)]
    .map(([, method, url]) => [url, method, file] as const)
})

describe('every handler behind withFaultAnswers names the person', () => {
  it('finds them', () => expect(WRAPPED.length).toBeGreaterThanOrEqual(23))

  it.each(WRAPPED)('%s %s', async (url, method, file) => {
    // The first thing after sign-in either counts the request or reads the repository.
    limited.mockImplementation(() => { throw new Error('boom') })
    const route = await import(/* @vite-ignore */ `@/${file.replace(/\.ts$/, '')}`)
    const res: Response = await route[method](send(method, '/x'), withId)
    expect(res.status).toBe(500)
    expect(reported).toHaveBeenCalledExactlyOnceWith(expect.any(Error), { userId: USER, url })
  })
})

const CASES: [string, number, () => Promise<Response>][] = [
  ['/api/auth/native-session/devices', 503, async () => (await import('@/app/api/auth/native-session/devices/route')).GET(send('GET', '/x'))],
  ['/api/auth/native-session/devices/revoke', 503, async () => (await import('@/app/api/auth/native-session/devices/revoke/route')).POST(send('POST', '/x', { id: USER }))],
  ['/api/auth/native-session/refresh', 503, async () => (await import('@/app/api/auth/native-session/refresh/route')).POST(send('POST', '/x', { refreshToken: TOKEN }))],
  ['/api/auth/native-session/revoke', 503, async () => {
    methods.findNativeRefreshTokenByHash = async () => ({ userId: USER, familyId: 'f' })
    return (await import('@/app/api/auth/native-session/revoke/route')).POST(send('POST', '/x', { refreshToken: TOKEN }))
  }],
  ['/api/agent-actions', 500, async () => {
    Object.assign(methods, { getUserById: async () => null, startAgentAction: async () => ({ id: 1 }), finishAgentAction: async () => {} })
    return (await import('@/app/api/agent-actions/route')).POST(send('POST', '/x', { job: 'made-up', targetUserId: USER, params: {}, actor: 'test' }))
  }],
  ['/api/behaviour-days', 500, async () => (await import('@/app/api/behaviour-days/route')).GET(send('GET', '/api/behaviour-days'))],
  ['/api/ai-periodization/baseline/complete', 503, async () => {
    methods.getSessionPeriodization = async () => null
    return (await import('@/app/api/ai-periodization/baseline/complete/route')).POST(send('POST', '/x', { sessionId: USER }))
  }],
  ['/api/nutrition/meal-plans/[id]/structure', 503, async () => {
    Object.assign(methods, { getMealPlan: async () => ({ mealsPerDay: 3, variants: [] }), getNutritionTargets: async () => null })
    return (await import('@/app/api/nutrition/meal-plans/[id]/structure/route')).PATCH(send('PATCH', '/x', { retarget: true }), withId)
  }],
]

describe('a route that answers 5xx on a fault records it under the signed-in person', () => {
  it.each(CASES)('%s', async (url, status, call) => {
    const res = await call()
    expect(res.status).toBe(status)
    expect(reported).toHaveBeenCalledExactlyOnceWith(expect.any(Error), { userId: USER, url })
  })

  it.each(CASES.filter(c => c[0].includes('native-session')))('%s records neither the token nor the error text', async (_u, _s, call) => {
    await call()
    const [err] = reported.mock.calls[0] as [Error]
    expect(`${err.message}\n${err.stack}\n${String(err.cause)}`).not.toMatch(new RegExp(`${TOKEN}|boom`))
  })

  it('records nothing for a refusal', async () => {
    limited.mockReturnValue(false)
    const res = await (await import('@/app/api/auth/native-session/devices/route')).GET(send('GET', '/x'))
    expect(res.status).toBe(429)
    expect(reported).not.toHaveBeenCalled()
  })
})

describe('an assistant tool that fails', () => {
  const callTool = async () => {
    const { buildAssistantServer } = await import('@/lib/assistant/server')
    const server = buildAssistantServer({ userId: USER, tz: 'UTC', today: '2026-01-05', areas: new Set() } as never, 'key-1')
    const registered = (server as unknown as { _registeredTools: Record<string, { handler: (a: unknown, e: unknown) => Promise<{ isError?: boolean }> }> })._registeredTools
    vi.spyOn(console, 'info').mockImplementation(() => {})
    return registered.made_up.handler({ question: 'made-up question' }, {})
  }

  it('records the error class and database code alone', async () => {
    expect((await callTool()).isError).toBe(true)
    expect(reported).toHaveBeenCalledExactlyOnceWith(expect.any(Error), { userId: USER, url: '/api/mcp' })
    const [err] = reported.mock.calls[0] as [Error]
    expect(err.message).toBe('mcp tool failed: Error 57014')
    expect(`${err.stack}\n${String(err.cause)}`).not.toMatch(new RegExp(`${TOKEN}|made-up question`))
  })
})

it('GET /api/coach/threads is rate limited', async () => {
  limited.mockReturnValue(false)
  const res = await (await import('@/app/api/coach/threads/route')).GET(send('GET', '/api/coach/threads'))
  expect(res.status).toBe(429)
  expect(reported).not.toHaveBeenCalled()
})

it('a failed workout-data read signs the person in once', async () => {
  const res = await (await import('@/app/api/workout-data/route')).GET(send('GET', '/api/workout-data'))
  expect(res.status).toBe(500)
  expect(auth).toHaveBeenCalledTimes(1)
  expect(reported).toHaveBeenCalledWith(expect.anything(), { userId: USER, url: '/api/workout-data' })
})
