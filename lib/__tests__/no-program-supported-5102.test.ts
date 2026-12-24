// #5102: a phone offers an empty workout only to a server that keeps one apart. The server says so on
// the answer the no-program card reads.
import { describe, it, expect, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: '00000000-0000-4000-8000-000000005102', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/data', () => ({
  getRepository: async () => new Proxy({}, {
    get: (_t, method: string) => method === 'then' ? undefined : async () => method === 'getActiveProgram' ? null : [],
  }),
}))

describe('the answer with no program (#5102)', () => {
  it('says empty workouts are supported', async () => {
    const { GET } = await import('@/app/api/workout-data/route')
    const body = await (await GET(new NextRequest('http://x/api/workout-data?tab=meta'))).json()
    expect(body).toEqual({ exercises: [], sessions: [], emptyWorkouts: true })
  })
})
