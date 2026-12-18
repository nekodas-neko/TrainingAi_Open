/**
 * #4854: every `/api/trials/*` route refuses a repeated query key with 400 `private, no-store`, after auth and
 * the rate limit. Made-up accounts only.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

let sessionUser: { id: string; timezone?: string } | null = null
let allowed = true
let repoCalls = 0

vi.mock('@/auth', () => ({ auth: async () => (sessionUser ? { user: sessionUser } : null) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => allowed }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))
vi.mock('@/lib/data', () => {
  const repo = async () =>
    new Proxy({}, { get: () => async () => { repoCalls += 1; throw new Error('the repository must not be reached') } })
  return { getRepository: repo, getRepositoryAsync: repo }
})

type Handler = { GET: (req: Request) => Promise<Response> }
const LOAD: Record<string, () => Promise<Handler>> = {
  'eating-window': () => import('@/app/api/trials/eating-window/route'),
  'food-sources': () => import('@/app/api/trials/food-sources/route'),
  'lifting-sessions': () => import('@/app/api/trials/lifting-sessions/route'),
  'nutrient-days': () => import('@/app/api/trials/nutrient-days/route'),
  'meal-sessions': () => import('@/app/api/trials/meal-sessions/route'),
  'meal-sleep': () => import('@/app/api/trials/meal-sleep/route'),
  'pre-session-foods': () => import('@/app/api/trials/pre-session-foods/route'),
  'program-exercise-ids': () => import('@/app/api/trials/program-exercise-ids/route'),
  'program-sessions': () => import('@/app/api/trials/program-sessions/route'),
  'session-time': () => import('@/app/api/trials/session-time/route'),
  'usual-foods': () => import('@/app/api/trials/usual-foods/route'),
}

const ID = '11111111-1111-4111-8111-111111111111'
const ROUTES: [string, string][] = [
  ['eating-window', 'days=7&days=30'],
  ['food-sources', 'days=7&days=30'],
  ['lifting-sessions', 'days=7&days=30'],
  ['nutrient-days', 'days=7&days=30'],
  ['meal-sessions', 'days=7&days=30'],
  ['meal-sleep', 'nights=7&nights=14'],
  ['pre-session-foods', `sessionId=${ID}&sessionId=${ID}`],
  ['program-exercise-ids', `programId=${ID}&programId=${ID}`],
  ['program-sessions', 'days=7&days=30'],
  ['session-time', 'sessions=5&sessions=10'],
  ['usual-foods', 'days=7&days=60'],
]

describe('a repeated query key on /api/trials/*', () => {
  beforeEach(() => {
    sessionUser = { id: 'acct-a' }
    allowed = true
    repoCalls = 0
  })
  for (const [name, qs] of ROUTES) {
    it(`${name}: 400, private no-store, nothing read`, async () => {
      const { GET } = await LOAD[name]()
      const res = await GET(new Request(`http://localhost/api/trials/${name}?${qs}`))
      expect(res.status).toBe(400)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(repoCalls).toBe(0)
    })
    it(`${name}: signed out is 401 and rate-limited is 429 before the query is looked at`, async () => {
      const { GET } = await LOAD[name]()
      const url = `http://localhost/api/trials/${name}?${qs}`
      sessionUser = null
      expect((await GET(new Request(url))).status).toBe(401)
      sessionUser = { id: 'acct-a' }
      allowed = false
      const limited = await GET(new Request(url))
      expect(limited.status).toBe(429)
      expect(limited.headers.get('Cache-Control')).toBe('private, no-store')
    })
  }
})
