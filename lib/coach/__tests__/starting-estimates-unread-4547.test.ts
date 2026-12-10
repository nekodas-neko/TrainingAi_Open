// #4547. The Coach is never made to state, propose or apply a bar built on a lost "typed starting 1RM"
// read. Pure and stubbed: no database, no model. Made-up names and numbers.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const handler = vi.hoisted(() => ({ throwUnread: false }))
vi.mock('@/lib/coach/domains/lift-preference', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/coach/domains/lift-preference')>()
  return {
    ...actual,
    liftPreferenceHandler: () => ({
      transactional: true,
      preview: async () => { throw new actual.StartingEstimatesUnreadable() },
      apply: async () => { if (handler.throwUnread) throw new actual.StartingEstimatesUnreadable(); return { ok: false, reason: 'not_found' } },
    }),
  }
})
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

import { applyCoachPatch, STARTING_ESTIMATES_BUSY_MESSAGE } from '@/lib/coach/apply'
import { readBasisInputs, basisKgOf, StartingEstimatesUnreadable, type BasisReads } from '@/lib/coach/domains/lift-preference'

const NAME = 'Made Up Press'
const reads = (opts: { estimates?: 'fail' | { exerciseName: string; estimated1rm: number }[] } = {}): BasisReads => ({
  getLastRealOneRmBatch: async () => new Map(),
  listPersonalRecords: async () => new Map([[NAME, 85]]),
  getExerciseEstimates: async () => {
    if (opts.estimates === 'fail') throw new Error('estimates are down')
    return opts.estimates ?? [{ exerciseName: NAME, estimated1rm: 100 }]
  },
} as unknown as BasisReads)

describe('the basis of a lift change (#4547)', () => {
  it('healthy: the larger of the typed estimate and the record, as before', async () => {
    expect(basisKgOf(await readBasisInputs(reads(), 'u', NAME), NAME)).toBe(100)
  })
  it('no typed estimates at all is not a lost read: the record still gives the basis', async () => {
    const basis = await readBasisInputs(reads({ estimates: [] }), 'u', NAME)
    expect(basis.estimatesLost).toBe(false)
    expect(basisKgOf(basis, NAME)).toBe(85)
  })
  it('lost read: the basis is refused, not worked out lower from the record', async () => {
    const basis = await readBasisInputs(reads({ estimates: 'fail' }), 'u', NAME)
    expect(basis.estimatesLost).toBe(true)
    expect(() => basisKgOf(basis, NAME)).toThrow(StartingEstimatesUnreadable)
  })
})

describe('apply on a lost starting-estimate read (#4547)', () => {
  beforeEach(() => { handler.throwUnread = false })
  const fakeDb = { transaction: async (cb: (tx: unknown) => unknown) => cb({}) } as never
  const patch = { domain: 'lift_preference', targetId: 'ex-1', changes: [{ id: 'c1', field: 'setsDelta', from: null, to: 1 }] } as never

  it('is refused with the retryable busy answer, in its own words, and nothing is written', async () => {
    handler.throwUnread = true
    const out = await applyCoachPatch(fakeDb, 'u', patch, ['c1'], '2026-12-10', 'Australia/Brisbane')
    expect(out).toEqual({ ok: false, reason: 'busy', detail: STARTING_ESTIMATES_BUSY_MESSAGE })
  })
  it('the apply route answers 409 busy with that sentence', async () => {
    handler.throwUnread = true
    vi.resetModules()
    vi.doMock('@/auth', () => ({ auth: async () => ({ user: { id: 'u', timezone: 'Australia/Brisbane' } }) }))
    vi.doMock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
    vi.doMock('@/lib/data/postgres/client', () => ({ getDb: () => fakeDb, ensureSchema: async () => {} }))
    const { POST } = await import('@/app/api/coach/apply/route')
    const res = await POST(new Request('http://t/api/coach/apply', { method: 'POST', body: JSON.stringify({ patch: { domain: 'lift_preference', targetId: '00000000-0000-4000-8000-000000000001', changes: [{ id: 'c1', field: 'setsDelta', from: null, to: 1 }] }, acceptedChangeIds: ['c1'] }) }))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: STARTING_ESTIMATES_BUSY_MESSAGE, busy: true })
  })
})
