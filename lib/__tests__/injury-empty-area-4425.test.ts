/**
 * #4425 item 3: an area that is only whitespace passed `min(1)` before the trim and was stored as an empty
 * name. `POST /api/injuries` and `PATCH /api/injuries/[id]` now refuse it with a 400. Mocks only.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const createInjury = vi.fn(async (_u: string, d: Record<string, unknown>) => ({ id: 'inj-1', ...d }))
// #4426: the route logs through `logActiveInjury`, which stores the area in its normal form.
const logActiveInjury = vi.fn(async (_u: string, d: Record<string, unknown>) => ({ injury: { id: 'inj-1', ...d }, created: true }))
const updateInjury = vi.fn(async (id: string, _u: string, d: Record<string, unknown>) => ({ id, ...d }))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-1', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/data', () => {
  const repo = async () => ({ createInjury, logActiveInjury, updateInjury })
  return { getRepository: repo, getRepositoryAsync: repo }
})

import { POST } from '@/app/api/injuries/route'
import { PATCH } from '@/app/api/injuries/[id]/route'

const ID = '11111111-1111-4111-8111-111111111111'
const req = (method: string, body: unknown) =>
  new Request('http://localhost/api/injuries', { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) as never

beforeEach(() => { createInjury.mockClear(); logActiveInjury.mockClear(); updateInjury.mockClear() })

describe('an empty injury area is refused (#4425)', () => {
  it.each(['   ', '\t', '  　'])('POST refuses %j and stores nothing', async area => {
    const res = await POST(req('POST', { muscleName: area, severity: 'mild' }))
    expect(res.status).toBe(400)
    expect(logActiveInjury).not.toHaveBeenCalled()
  })

  it.each(['   ', ' '])('PATCH refuses %j and writes nothing', async area => {
    const res = await PATCH(req('PATCH', { muscleName: area }), { params: Promise.resolve({ id: ID }) })
    expect(res.status).toBe(400)
    expect(updateInjury).not.toHaveBeenCalled()
  })

  it('an ordinary area, padded, still goes through (the repository stores it trimmed)', async () => {
    const res = await POST(req('POST', { muscleName: '  Left shoulder ', severity: 'mild' }))
    expect(res.status).toBe(201)
    expect(logActiveInjury.mock.calls[0][1]).toMatchObject({ muscleName: '  Left shoulder ' })
  })
})
