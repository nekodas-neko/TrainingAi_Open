// #4329 review: the save replaces an existing program's sessions and their exercises with what it is sent, so
// a body that left either out would tombstone them all. An existing program must state both; a new one may
// leave them out and starts empty.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const saveProgram = vi.fn(async (_u: string, p: Record<string, unknown>) => ({ ...p, id: 'prog-1' }))
const repo = {
  saveProgram,
  phaseSetIdOwned: vi.fn(async () => true), progressionStyleIdsOwned: vi.fn(async () => true),
  listPrograms: vi.fn(async () => []), updateProgramPhaseSettings: vi.fn(), autoRecalibrateCycleAnchor: vi.fn(),
  linkPhaseSetOwnership: vi.fn(), listVolumeTargets: vi.fn(async () => []), replaceVolumeTargets: vi.fn(),
}
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-1' } }) }))
vi.mock('@/lib/data', () => ({ getRepository: async () => repo }))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

import { POST } from '@/app/api/workout-templates/route'

const post = (body: unknown) => POST(new NextRequest('http://localhost/api/workout-templates', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}))
const ID = '00000000-0000-4000-8000-000000004329'

beforeEach(() => { vi.clearAllMocks() })

describe('an existing program is saved with its sessions and exercises (#4329)', () => {
  it('refuses an existing program with no sessions, and writes nothing', async () => {
    const res = await post({ program: { id: ID, name: 'Plan A' } })
    expect(res.status).toBe(400)
    expect(saveProgram).not.toHaveBeenCalled()
  })
  it('refuses an existing program whose session has no exercises, and writes nothing', async () => {
    const res = await post({ program: { id: ID, name: 'Plan A', sessions: [{ name: 'Day One', position: 0 }] } })
    expect(res.status).toBe(400)
    expect(saveProgram).not.toHaveBeenCalled()
  })
  it('an existing program with its sessions stated still saves', async () => {
    const res = await post({ program: { id: ID, name: 'Plan A', sessions: [{ name: 'Day One', position: 0, exercises: [] }] } })
    expect(res.status).toBe(200)
  })
  it('a new program may leave its sessions out', async () => {
    const res = await post({ program: { name: 'Plan B' } })
    expect(res.status).toBe(200)
    expect(saveProgram).toHaveBeenCalledOnce()
  })
})
