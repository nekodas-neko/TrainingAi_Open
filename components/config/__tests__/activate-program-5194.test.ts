import { describe, it, expect, vi } from 'vitest'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/cache-groups', () => ({ invalidateProgramStructure: vi.fn() }))

import type { Program } from '@trainingai/shared/types/program'
import { activateProgramOptimistically } from '../activate-program'

describe('a failed "Set as active" (#5194)', () => {
  it('puts back what was switched on, so the Active mark does not fall to the oldest program', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    let programs = [{ id: 'old', isActive: false }, { id: 'on', isActive: true }, { id: 'next', isActive: false }] as unknown as Program[]
    await activateProgramOptimistically(programs[2], {
      programs, setBusy: () => {}, reload: () => {},
      setPrograms: update => { programs = typeof update === 'function' ? update(programs) : update },
    })
    expect(programs.map(p => p.isActive)).toEqual([false, true, false])
    vi.unstubAllGlobals()
  })
})
