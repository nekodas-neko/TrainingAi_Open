/**
 * #4835 `GET /api/trials/program-exercise-ids`. Made-up accounts and ids only.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const PROGRAM = '11111111-1111-4111-8111-111111111111'
const EX = '22222222-2222-4222-8222-222222222222'
type Answer = { sessions: { position: number; exercises: { position: number; exerciseId: string | null }[] }[] }
const answerBy: Record<string, Record<string, Answer>> = {}
const seen: { user?: string; id?: string; calls: number } = { calls: 0 }
let sessionUser: { id: string } | null = null
let allowed = true
let authThrows = false
let limitThrows = false
let repoThrows = false
let order: string[] = []

vi.mock('@/auth', () => ({ auth: async () => { order.push('auth'); if (authThrows) throw new Error('auth store down'); return sessionUser ? { user: sessionUser } : null } }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => { order.push('limit'); if (limitThrows) throw new Error('limiter down'); return allowed } }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))
vi.mock('@/lib/data', () => {
  const repo = async () => ({
    programExerciseIds: async (user: string, id: string) => {
      if (repoThrows) throw new Error('db down')
      Object.assign(seen, { user, id, calls: seen.calls + 1 })
      return answerBy[user]?.[id] ?? null
    },
  })
  return { getRepository: repo, getRepositoryAsync: repo }
})

import { GET } from '@/app/api/trials/program-exercise-ids/route'

const req = (qs = `?programId=${PROGRAM}`) => new Request(`http://localhost/api/trials/program-exercise-ids${qs}`)

describe('GET /api/trials/program-exercise-ids', () => {
  beforeEach(() => {
    sessionUser = { id: 'acct-a' }
    allowed = true
    authThrows = limitThrows = repoThrows = false
    order = []
    seen.calls = 0
    delete seen.user
    delete seen.id
    for (const k of Object.keys(answerBy)) delete answerBy[k]
  })

  it('answers private, no-store on 200, 400, 401, 404, 429 and 500', async () => {
    answerBy['acct-a'] = { [PROGRAM]: { sessions: [] } }
    sessionUser = null
    const denied = await GET(req())
    expect(denied.status).toBe(401)
    expect(denied.headers.get('Cache-Control')).toBe('private, no-store')
    sessionUser = { id: 'acct-a' }
    allowed = false
    const limited = await GET(req())
    expect(limited.status).toBe(429)
    expect(limited.headers.get('Cache-Control')).toBe('private, no-store')
    allowed = true
    const bad = await GET(req('?programId=x'))
    expect(bad.status).toBe(400)
    expect(bad.headers.get('Cache-Control')).toBe('private, no-store')
    const missing = await GET(req('?programId=33333333-3333-4333-8333-333333333333'))
    expect(missing.status).toBe(404)
    expect(missing.headers.get('Cache-Control')).toBe('private, no-store')
    for (const which of ['auth', 'limiter', 'repo'] as const) {
      authThrows = which === 'auth'
      limitThrows = which === 'limiter'
      repoThrows = which === 'repo'
      const res = await GET(req())
      expect(res.status).toBe(500)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(JSON.stringify(await res.json())).not.toContain('down')
    }
    authThrows = limitThrows = repoThrows = false
    const ok = await GET(req())
    expect(ok.status).toBe(200)
    expect(ok.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('checks the session, then the rate limit, before it reads the query or the database', async () => {
    const res = await GET(req('?programId=x'))
    expect(res.status).toBe(400)
    expect(order).toEqual(['auth', 'limit'])
    expect(seen.calls).toBe(0)
    allowed = false
    expect((await GET(req('?programId=x'))).status).toBe(429)
    expect(seen.calls).toBe(0)
  })

  it('refuses a missing, repeated or unknown parameter, including a user id, and an id that is not a UUID', async () => {
    for (const qs of ['', '?programId=', `?programId=${PROGRAM}&userId=acct-b`, `?programId=${PROGRAM}&programId=${EX}`, `?programId=${PROGRAM}&programId=${PROGRAM}`, '?programId=1%27%20OR%201=1', `?programId=${PROGRAM}x`]) {
      const res = await GET(req(qs))
      expect(res.status, qs).toBe(400)
    }
    expect(seen.calls).toBe(0)
  })

  it('asks for the signed-in account only, and answers 404 when another account owns the program', async () => {
    answerBy['acct-b'] = { [PROGRAM]: { sessions: [{ position: 0, exercises: [{ position: 0, exerciseId: EX }] }] } }
    const res = await GET(req())
    expect(res.status).toBe(404)
    expect(seen.user).toBe('acct-a')
    expect(seen.id).toBe(PROGRAM)
    expect(JSON.stringify(await res.json())).not.toContain(EX)
  })

  it('sends the ids and positions as the database gave them, with a null for a custom exercise', async () => {
    const answer: Answer = { sessions: [{ position: 0, exercises: [{ position: 0, exerciseId: EX }, { position: 1, exerciseId: null }] }, { position: 1, exercises: [] }] }
    answerBy['acct-a'] = { [PROGRAM]: answer }
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(answer)
  })
})
