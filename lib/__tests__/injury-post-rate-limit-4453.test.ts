/** #4453: `POST /api/injuries` opens a transaction and takes an advisory lock per call, so it is rate limited like its sibling log writes. Mocks only. */
import { describe, it, expect, vi } from 'vitest'

const logActiveInjury = vi.fn(async (_u: string, d: Record<string, unknown>) => ({ injury: { id: 'inj-1', ...d }, created: true }))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-rate', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/data', () => {
  const repo = async () => ({ logActiveInjury })
  return { getRepository: repo, getRepositoryAsync: repo }
})
import { POST } from '@/app/api/injuries/route'

const post = () => POST(new Request('http://localhost/api/injuries', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ muscleName: 'Knee', severity: 'mild' }),
}) as never)

describe('POST /api/injuries is rate limited (#4453)', () => {
  it('answers 429 from the 61st call in a minute, and writes nothing for it', async () => {
    for (let i = 0; i < 60; i++) expect((await post()).status).toBe(201)
    expect((await post()).status).toBe(429)
    expect(logActiveInjury).toHaveBeenCalledTimes(60)
  })
})
