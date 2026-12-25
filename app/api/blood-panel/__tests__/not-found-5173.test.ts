// #5173: a save whose account or panel was deleted meanwhile is a 404, not a 500. Made-up values.
import { describe, it, expect, vi } from 'vitest'
import { NotFoundError } from '@trainingai/shared/errors'

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-5173' } }) }))
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({ saveBloodPanel: async () => { throw new NotFoundError('Blood panel') } }),
}))

import { POST } from '../route'

describe('POST /api/blood-panel', () => {
  it('answers 404 when the row is gone', async () => {
    const res = await POST(new Request('http://localhost/api/blood-panel', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ collectedOn: '2026-01-05', analytes: [] }),
    }))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'Not found' })
  })
})
