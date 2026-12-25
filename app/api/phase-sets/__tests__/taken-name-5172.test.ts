// #5172: a phase-set name already in use is a 409 in words, not a 500. Made-up names.
import { describe, it, expect, vi } from 'vitest'
import { UserFacingError } from '@trainingai/shared/errors'

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-5172' } }) }))
const taken = async () => { throw new UserFacingError('A phase set named "Made-up set" already exists', 409) }
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    progressionStyleIdsOwned: async () => true,
    createPhaseSet: taken,
    createOwnedPhaseSetClone: taken,
    updatePhaseSet: taken,
    listPhaseSets: async () => [{ id: '00000000-0000-4000-8000-000000005172', name: 'Made-up set', phases: [] }],
  }),
}))

import { POST as create } from '../route'
import { POST as clone } from '../clone/route'
import { PUT as rename } from '../[id]/route'

const post = (path: string, body: object) => new Request(`http://localhost${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}) as never

describe('a taken phase-set name', () => {
  it('POST /api/phase-sets answers 409', async () => {
    const res = await create(post('/api/phase-sets', { name: 'Made-up set', phases: [{ name: 'Build', durationCycles: 1, phaseType: 'normal' }] }))
    expect(res.status).toBe(409)
    expect((await res.json()).error).toContain('already exists')
  })

  it('PUT /api/phase-sets/[id] answers 409', async () => {
    const id = '00000000-0000-4000-8000-000000005172'
    const res = await rename(post(`/api/phase-sets/${id}`, { name: 'Made-up set', phases: [{ name: 'Build', durationCycles: 1, phaseType: 'normal' }] }),
      { params: Promise.resolve({ id }) })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toContain('already exists')
  })

  it('POST /api/phase-sets/clone answers 409', async () => {
    const res = await clone(post('/api/phase-sets/clone', { phaseSetId: '00000000-0000-4000-8000-000000005172', programName: 'Made-up program' }))
    expect(res.status).toBe(409)
  })
})
