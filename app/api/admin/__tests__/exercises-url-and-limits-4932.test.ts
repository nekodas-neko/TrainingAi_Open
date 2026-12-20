import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

// #4932: the admin exercise body takes https media addresses only, and every verb of the route
// (plus the other admin read routes) answers 429 once a user passes the per-minute limit. Mocks only.
const h = vi.hoisted(() => ({
  limiterOk: true,
  adminOk: true,
  upsert: vi.fn(async () => ({ name: 'Test lift' })),
  calls: [] as string[],
}))

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'u-admin', isAdmin: true } })) }))
vi.mock('@/lib/admin', () => ({
  requireAdmin: vi.fn(async () => { h.calls.push('admin'); if (!h.adminOk) throw new Error('nope') }),
  adminErrorResponse: () => new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: vi.fn(() => { h.calls.push('limit'); return h.limiterOk }) }))
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({ upsertExercise: h.upsert, listExerciseLibrary: async () => [], deleteExercise: async () => {} }),
}))
vi.mock('@/lib/data/postgres/client', () => ({
  ensureSchema: async () => {},
  getDb: () => ({
    insert: () => ({ values: () => ({ onConflictDoUpdate: async () => {}, onConflictDoNothing: async () => {} }) }),
    select: () => ({ from: () => Object.assign(Promise.resolve([]), { where: async () => [] }) }),
    delete: () => ({ where: async () => {} }),
  }),
}))
vi.mock('@/lib/data/exercise-muscle-map-cache', () => ({ invalidateExerciseMuscleMap: () => {} }))

const post = (body: unknown) => new NextRequest('http://localhost/api/admin/exercises', {
  method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
})
const base = { name: 'Test lift', equipment: [], muscles: [], exerciseType: 'weighted' as const }

beforeEach(() => {
  h.limiterOk = true
  h.adminOk = true
  h.calls.length = 0
  h.upsert.mockClear()
})

describe('admin exercises media URLs', () => {
  it.each([
    ['http:', 'http://example.com/a.gif'],
    ['javascript:', 'javascript:alert(1)'],
    ['data:', 'data:text/html,hi'],
    ['file:', 'file:///etc/passwd'],
  ])('refuses a %s gifUrl and imageUrl', async (_label, url) => {
    const { POST } = await import('../exercises/route')
    for (const field of ['gifUrl', 'imageUrl']) {
      const res = await POST(post({ ...base, [field]: url }))
      expect(res.status, `${field} ${url}`).toBe(400)
    }
    expect(h.upsert).not.toHaveBeenCalled()
  })

  it('takes an https URL, an empty string and null', async () => {
    const { POST } = await import('../exercises/route')
    for (const v of ['https://example.com/a.gif', '', null]) {
      const res = await POST(post({ ...base, gifUrl: v, imageUrl: v }))
      expect(res.status, String(v)).toBe(201)
    }
  })
})

describe('admin rate limits', () => {
  it('exercises: every verb answers 429 past the limit, after the admin check', async () => {
    h.limiterOk = false
    const mod = await import('../exercises/route')
    const url = 'http://localhost/api/admin/exercises?name=x'
    const calls = [
      mod.GET(),
      mod.POST(post(base)),
      mod.PATCH(new NextRequest(url, { method: 'PATCH', body: '{}' })),
      mod.DELETE(new NextRequest(url, { method: 'DELETE' })),
    ]
    for (const res of await Promise.all(calls)) {
      expect(res.status).toBe(429)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    }
  })

  it('exercises: a non-admin is refused before the limiter is touched', async () => {
    h.adminOk = false
    const { GET } = await import('../exercises/route')
    const res = await GET()
    expect(res.status).toBe(403)
    expect(h.calls).toEqual(['admin'])
  })

  it.each([
    ['errors', '../errors/route'],
    ['pending-count', '../pending-count/route'],
    ['feedback', '../feedback/route'],
  ])('%s answers 429 past the limit', async (_n, mod) => {
    h.limiterOk = false
    const { GET } = await import(mod)
    const res = await GET()
    expect(res.status).toBe(429)
  })

  it('feedback/[id] answers 429 past the limit', async () => {
    h.limiterOk = false
    const { DELETE } = await import('../feedback/[id]/route')
    const res = await DELETE(new NextRequest('http://localhost/x', { method: 'DELETE' }), { params: Promise.resolve({ id: '00000000-0000-4000-8000-000000000001' }) })
    expect(res.status).toBe(429)
  })
})
