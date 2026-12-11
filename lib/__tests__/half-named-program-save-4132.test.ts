// #4132 and #4133: POST /api/workout-templates is the one server route that writes a program or a
// session name (save, activate, rename and the builder all post to it; the Coach does not write
// names). A name with nothing visible in it is a plain 400; a lift with no muscleGroups saves with [];
// a session or lift with no position is a 400 that names it, never a NOT NULL 500.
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
const lift = { exerciseName: 'Cable Row', position: 0 }
const session = (over: object = {}) => ({ name: 'Day One', position: 0, exercises: [lift], ...over })
const prog = (over: object = {}) => ({ program: { name: 'Plan A', sessions: [session()], ...over } })
const BLANK = ['', '   ', 'ㅤ', '⠀', '​']

beforeEach(() => { vi.clearAllMocks() })

describe('a program name with nothing visible (#4132)', () => {
  it.each(BLANK)('refuses %j with a 400 and writes nothing', async n => {
    const res = await post(prog({ name: n }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Give the program a name')
    expect(saveProgram).not.toHaveBeenCalled()
  })
  it('an activate (the stored program posted back) with a real name still saves', async () => {
    const res = await post(prog({ id: 'p-1', isActive: true }))
    expect(res.status).toBe(200)
  })
})

describe('a session name with nothing visible (#4132)', () => {
  it.each(BLANK)('refuses %j with a 400 and writes nothing', async n => {
    const res = await post(prog({ sessions: [session({ name: n })] }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Give the session a name')
    expect(saveProgram).not.toHaveBeenCalled()
  })
  it('refuses a rename of one session to a blank one among real ones', async () => {
    const res = await post(prog({ id: 'p-1', sessions: [session(), session({ name: '​', position: 1 })] }))
    expect(res.status).toBe(400)
    expect(saveProgram).not.toHaveBeenCalled()
  })
  it('real names pass untouched', async () => {
    const res = await post(prog({ name: '💪 Plan', sessions: [session({ name: '벤치 데이' })] }))
    expect(res.status).toBe(200)
    expect(saveProgram.mock.calls[0][1]).toMatchObject({ name: '💪 Plan' })
  })
})

describe('a body missing a column the database needs (#4133)', () => {
  it('a lift with no muscleGroups saves with []', async () => {
    const res = await post({ program: { name: 'X', sessions: [{ name: 'Day', position: 0, exercises: [{ exerciseName: 'Bench Press', position: 0 }] }] } })
    expect(res.status).toBe(200)
    const saved = saveProgram.mock.calls[0][1] as { sessions: Array<{ exercises: Array<{ muscleGroups: string[] }> }> }
    expect(saved.sessions[0].exercises[0].muscleGroups).toEqual([])
  })
  it('a lift that has muscleGroups keeps them', async () => {
    const res = await post(prog({ sessions: [session({ exercises: [{ ...lift, muscleGroups: ['Back'] }] })] }))
    expect(res.status).toBe(200)
    expect((saveProgram.mock.calls[0][1] as any).sessions[0].exercises[0].muscleGroups).toEqual(['Back'])
  })
  it('a session with no position is a 400 that names the position', async () => {
    const res = await post(prog({ sessions: [{ name: 'Day', exercises: [lift] }] }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/position/)
    expect(saveProgram).not.toHaveBeenCalled()
  })
  it('a lift with no position is a 400 that names the position', async () => {
    const res = await post(prog({ sessions: [session({ exercises: [{ exerciseName: 'Cable Row' }] })] }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/position/)
    expect(saveProgram).not.toHaveBeenCalled()
  })
})
