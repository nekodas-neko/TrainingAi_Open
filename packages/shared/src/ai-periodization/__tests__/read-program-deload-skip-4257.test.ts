/**
 * #4257 review: the program read the cap refresh needs costs queries on every session read, so it is
 * skipped when the stored plan cannot be due. Pure, no model.
 */
import { describe, it, expect, vi } from 'vitest'
import { programDeloadProbe, readProgramDeloadCheck } from '../program-phase'

const TZ = 'Australia/Brisbane'
const repoWith = () => {
  const list = vi.fn(async () => [])
  return { repo: { listSessionPeriodizationForProgram: list, listProgramCompletions: list, listProgramPhases: list } as never, list }
}

describe('readProgramDeloadCheck skips the program read when the stored plan cannot be due', () => {
  it('reads nothing for a type with no plan', async () => {
    const { repo, list } = repoWith()
    expect(await readProgramDeloadCheck(repo, 'u', 'prog', { phase: 'accumulation', prescription: null }, TZ)).toBeNull()
    expect(await readProgramDeloadCheck(repo, 'u', 'prog', { phase: 'deload', prescription: null }, TZ)).toBeNull()
    expect(list).not.toHaveBeenCalled()
  })

  it('reads nothing for a plan with no program-week stamp outside a deload', async () => {
    const { repo, list } = repoWith()
    expect(await readProgramDeloadCheck(repo, 'u', 'prog', { phase: 'intensification', prescription: { programWeeksDoneAtPlan: null } }, TZ)).toBeNull()
    expect(await readProgramDeloadCheck(repo, 'u', 'prog', { phase: 'realisation', prescription: {} }, TZ)).toBeNull()
    expect(list).not.toHaveBeenCalled()
  })

  it('still reads for a stamped plan, a deload with no stamp, and a caller that passes no plan', async () => {
    const { repo, list } = repoWith()
    for (const state of [
      { phase: 'accumulation', prescription: { programWeeksDoneAtPlan: 3 } },
      { phase: 'deload', prescription: {} },
      { phase: 'accumulation' },
    ]) {
      list.mockClear()
      await readProgramDeloadCheck(repo, 'u', 'prog', state, TZ)
      expect(list).toHaveBeenCalled()
    }
  })
})

describe('a plan made in this training week cannot be due before the week turns', () => {
  const now = new Date('2026-11-18T02:00:00Z') // a Wednesday in Brisbane
  const stamped = { programWeeksDoneAtPlan: 3 }
  it('skips the read for a plan made earlier this week, outside a deload', async () => {
    const { repo, list } = repoWith()
    const made = new Date('2026-11-16T03:00:00Z') // the same week's Monday
    expect(await readProgramDeloadCheck(repo, 'u', 'prog', { phase: 'accumulation', prescription: stamped, prescriptionGeneratedAt: made }, TZ, now)).toBeNull()
    expect(list).not.toHaveBeenCalled()
  })
  it('reads for a plan made the week before, and for a deload made this week', async () => {
    const { repo, list } = repoWith()
    await readProgramDeloadCheck(repo, 'u', 'prog', { phase: 'accumulation', prescription: stamped, prescriptionGeneratedAt: new Date('2026-11-12T03:00:00Z') }, TZ, now)
    expect(list).toHaveBeenCalled()
    list.mockClear()
    await readProgramDeloadCheck(repo, 'u', 'prog', { phase: 'deload', prescription: stamped, prescriptionGeneratedAt: new Date('2026-11-16T03:00:00Z') }, TZ, now)
    expect(list).toHaveBeenCalled()
  })
})

describe('the batch read picks a type the program read can act on (#4257 review)', () => {
  const planned = { phase: 'accumulation', prescription: { programWeeksDoneAtPlan: 2 } }
  it('passes over a type still in baseline, so the other types get the refresh', () => {
    const baseline = { phase: 'baseline', prescription: { programWeeksDoneAtPlan: 2 } }
    expect(programDeloadProbe([baseline, planned])).toBe(planned)
  })
  it('passes over a type with no state, no plan or an unstamped plan; a deload is picked unstamped', () => {
    const deload = { phase: 'deload', prescription: {} }
    expect(programDeloadProbe([null, { phase: 'accumulation', prescription: null }, { phase: 'accumulation', prescription: {} }, deload, planned])).toBe(deload)
    expect(programDeloadProbe([null, { phase: 'baseline' }])).toBeUndefined()
  })
})
