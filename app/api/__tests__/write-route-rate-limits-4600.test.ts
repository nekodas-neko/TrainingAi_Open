// #4600: every authenticated write route that does real work, and the two heavy friend reads, carries
// the shared per-user limiter. For each one: the limit-th call in a minute is not refused for rate, the
// next is a 429 with the repo's body and `private, no-store`, and a different user is not counted
// against the first. The real limiter runs; the data layer is a stub, so no row is read or written, and
// a handler that fails inside the stub still counts as "not refused for rate".
import { describe, it, expect, vi, beforeEach } from 'vitest'

const state = vi.hoisted(() => ({ user: 'u' }))

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: state.user, timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/data/postgres/client', () => ({
  getDb: () => ({}),
  ensureSchema: async () => {},
  getPool: () => { throw new Error('no database in this test') },
}))
const repoStub = vi.hoisted(() => new Proxy({}, { get: (_t, key) => (key === 'then' ? undefined : async () => []) }))
vi.mock('@/lib/data', () => ({
  getRepository: () => repoStub,
  getRepositoryAsync: async () => repoStub,
}))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))
vi.mock('@/lib/observability/log-error', () => ({ logError: () => {}, logWarn: () => {} }))

import { _resetRateLimitL1 } from '@/lib/rate-limit'

const ID = '00000000-0000-4000-8000-000000460001'
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

// [route, methods, limit per user per minute]
const ROUTES: Array<[string, Method[], number]> = [
  ['activity-logs', ['POST', 'DELETE'], 60],
  ['ai-periodization/baseline/complete', ['POST'], 20],
  ['ai-periodization/session/[sessionId]/respond', ['POST'], 30],
  ['ai-periodization/session/[sessionId]/transition', ['POST'], 30],
  ['ai/health-insight', ['POST'], 10],
  ['body-metadata', ['POST'], 60],
  ['confirm-early-deload', ['POST'], 20],
  ['dexa-scans', ['POST'], 20],
  ['exercise-estimates', ['POST'], 20],
  ['exercises', ['POST'], 30],
  ['fitness-tests', ['POST', 'DELETE'], 60],
  ['friends/[id]', ['PATCH', 'DELETE'], 30],
  ['friends/leaderboard', ['GET'], 30],
  ['profile/[userId]', ['GET'], 60],
  ['injuries/[id]', ['PATCH', 'DELETE'], 30],
  ['measured-rmr', ['POST'], 20],
  ['nutrition-goals/[id]', ['PATCH'], 30],
  ['nutrition-goals/touch-review', ['POST'], 30],
  ['nutrition/dietary-restrictions', ['PUT'], 30],
  // 300: "Save all" on a large meal plan and a recipe import post one food item per ingredient.
  ['nutrition/food-items', ['POST'], 300],
  ['nutrition/food-logs/[id]', ['PATCH', 'DELETE'], 120],
  ['nutrition/meal-plans/[id]/review', ['POST'], 20],
  ['nutrition/meal-plans/[id]', ['PATCH', 'DELETE'], 30],
  ['nutrition/meal-plans/[id]/structure', ['PATCH'], 30],
  ['nutrition/meal-plans', ['POST'], 30],
  ['nutrition/meal-types/[id]', ['PUT', 'DELETE'], 60],
  ['nutrition/meal-types', ['PATCH', 'POST'], 60],
  ['nutrition/plan-meal-answers', ['POST', 'DELETE'], 60],
  ['nutrition/saved-meals/[id]', ['PUT', 'DELETE'], 60],
  ['nutrition/saved-meals', ['POST'], 60],
  ['nutrition/targets', ['PUT'], 30],
  ['phase-sets/[id]', ['PUT', 'DELETE'], 30],
  ['phase-sets/clone', ['POST'], 10],
  ['phase-sets', ['POST'], 30],
  ['progression-styles', ['POST', 'DELETE'], 30],
  ['scale-ble/pending/[id]/confirm', ['POST'], 30],
  ['scale-ble/pending/[id]/dismiss', ['POST'], 30],
  ['supplements/[id]/vials/[vialId]', ['PATCH', 'DELETE'], 60],
  ['supplements/[id]/vials', ['POST'], 60],
  ['supplements/[id]', ['PATCH', 'DELETE'], 60],
  ['supplements', ['POST'], 60],
  ['user/equipped-title', ['PATCH'], 20],
  ['user/goals', ['PATCH'], 30],
  ['user/profile', ['PATCH'], 30],
  ['workout-entry', ['PATCH', 'DELETE'], 120],
  ['workout-review/session/[sessionId]/apply', ['POST'], 20],
  ['workout-sessions', ['DELETE'], 30],
  ['workout-templates', ['POST', 'DELETE'], 60],
]

const params = Promise.resolve({ id: ID, vialId: ID, sessionId: ID, userId: ID })

async function status(handler: (req: Request, ctx: unknown) => Promise<Response>, method: Method): Promise<Response | null> {
  const init: RequestInit = method === 'GET' ? { method } : { method, headers: { 'content-type': 'application/json' }, body: '{}' }
  try {
    return await handler(new Request('http://localhost/api/x?id=' + ID, init), { params })
  } catch {
    return null // failed inside the stubbed data layer: it got past the limiter
  }
}

describe('write-route rate limits (#4600)', () => {
  beforeEach(() => { _resetRateLimitL1(); state.user = 'u' })

  for (const [route, methods, limit] of ROUTES) {
    for (const method of methods) {
      it(`${method} /api/${route}: ${limit} a minute per user, then 429`, async () => {
        const mod = await import(`@/app/api/${route}/route`)
        const handler = mod[method] as (req: Request, ctx: unknown) => Promise<Response>
        state.user = 'user-a'
        for (let i = 0; i < limit; i++) {
          const res = await status(handler, method)
          expect(res?.status ?? 0, `call ${i + 1} of ${limit}`).not.toBe(429)
        }
        const refused = await status(handler, method)
        expect(refused?.status).toBe(429)
        expect(await refused!.json()).toEqual({ error: 'Too many requests' })
        expect(refused!.headers.get('cache-control')).toBe('private, no-store')
        // The counter belongs to the user: someone else still gets through.
        state.user = 'user-b'
        expect((await status(handler, method))?.status ?? 0).not.toBe(429)
      }, 30_000)
    }
  }
})
