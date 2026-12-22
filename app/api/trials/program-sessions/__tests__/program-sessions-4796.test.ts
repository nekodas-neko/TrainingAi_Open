/**
 * #4796 `GET /api/trials/program-sessions`. Made-up accounts and ids only.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const TZ = 'Australia/Brisbane'
type Row = { programId: string; programSessionId: string; completedAt: Date }
const rowsBy: Record<string, Row[]> = {}
const seen: { user?: string; from?: Date; calls: number } = { calls: 0 }
let sessionUser: { id: string; timezone?: string } | null = null
let allowed = true
let order: string[] = []

vi.mock('@/auth', () => ({ auth: async () => { order.push('auth'); return sessionUser ? { user: sessionUser } : null } }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => { order.push('limit'); return allowed } }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))
vi.mock('@/lib/data', () => {
  const repo = async () => ({
    listFinishedSessionsByProgram: async (u: string, from: Date) => { seen.user = u; seen.from = from; seen.calls += 1; return rowsBy[u] ?? [] },
  })
  return { getRepository: repo, getRepositoryAsync: repo }
})

import { GET } from '@/app/api/trials/program-sessions/route'

const req = (qs = '') => new Request(`http://localhost/api/trials/program-sessions${qs}`)

describe('GET /api/trials/program-sessions', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-09T02:00:00Z'))
    sessionUser = { id: 'acct-a', timezone: TZ }
    allowed = true
    order = []
    seen.user = undefined; seen.from = undefined; seen.calls = 0
    for (const k of Object.keys(rowsBy)) delete rowsBy[k]
  })

  it('answers private, no-store on 401, 429, 400, 200 and 500', async () => {
    sessionUser = null
    const denied = await GET(req())
    expect(denied.status).toBe(401)
    expect(denied.headers.get('Cache-Control')).toBe('private, no-store')
    sessionUser = { id: 'acct-a', timezone: TZ }
    allowed = false
    const limited = await GET(req())
    expect(limited.status).toBe(429)
    expect(limited.headers.get('Cache-Control')).toBe('private, no-store')
    allowed = true
    const bad = await GET(req('?days=x'))
    expect(bad.status).toBe(400)
    expect(bad.headers.get('Cache-Control')).toBe('private, no-store')
    const ok = await GET(req())
    expect(ok.status).toBe(200)
    expect(ok.headers.get('Cache-Control')).toBe('private, no-store')
    rowsBy['acct-a'] = [{ programId: 'p1', programSessionId: 's1', completedAt: 'not a date' as unknown as Date }]
    const broken = await GET(req())
    expect(broken.status).toBe(500)
    expect(broken.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('checks the rate limit before it parses anything, and reads nothing when limited or malformed', async () => {
    allowed = false
    const res = await GET(req('?days=banana'))
    expect(res.status).toBe(429)
    expect(order).toEqual(['auth', 'limit'])
    expect(seen.calls).toBe(0)
    allowed = true
    expect((await GET(req('?days=banana'))).status).toBe(400)
    expect(seen.calls).toBe(0)
  })

  it('refuses a parameter it does not know (no id of any kind) and bounds days to 7 to 120', async () => {
    for (const qs of ['?userId=acct-b', '?programId=p1', '?user_id=acct-b', '?days=30&userId=acct-b']) {
      expect((await GET(req(qs))).status).toBe(400)
    }
    for (const bad of ['0', '6', '121', '10.5', '-7', '']) expect((await GET(req(`?days=${bad}`))).status).toBe(400)
    expect((await GET(req('?days=7'))).status).toBe(200)
    expect((await GET(req('?days=120'))).status).toBe(200)
    expect(seen.calls).toBe(2)
  })

  it('reads the signed-in account only, from local midnight `days` back', async () => {
    rowsBy['acct-b'] = [{ programId: 'pb', programSessionId: 'sb', completedAt: new Date('2026-12-05T03:00:00Z') }]
    await GET(req('?days=30'))
    expect(seen.user).toBe('acct-a')
    // 2026-12-09 minus 30 days is 2026-11-09, local midnight in Brisbane (UTC+10).
    expect(seen.from?.toISOString()).toBe('2026-11-08T14:00:00.000Z')
    const body = await (await GET(req())).json()
    expect(body).toEqual({ sessions: [] })
  })

  it('gives the local day, the program id and the program session id and nothing else', async () => {
    // 15:30Z on the 5th is 01:30 on the 6th in Brisbane: the local day is what counts.
    rowsBy['acct-a'] = [{ programId: 'p1', programSessionId: 's1', completedAt: new Date('2026-12-05T15:30:00Z') }]
    const body = await (await GET(req())).json()
    expect(body).toEqual({ sessions: [{ date: '2026-12-06', programId: 'p1', programSessionId: 's1' }] })
  })
})
