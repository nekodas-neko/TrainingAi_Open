/**
 * #5123 review: an Undo that can never work is answered 409 with no `busy`, the shape the phone closes the row
 * on; one worth another try stays 400. Every reason in the table is asked for. The real route; no database.
 */
import { describe, it, expect, vi } from 'vitest'
import { UNDO_REFUSALS, undoRefused, type UndoInvalid } from '@/lib/coach/domains/types'

const undo = vi.hoisted(() => vi.fn())
vi.mock('@/lib/coach/apply', () => ({ undoCoachChange: undo }))
vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'made-up-user' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/data/postgres/client', () => {
  // The change record, then no workout since it.
  const rows = [[{ appliedAt: new Date(), undoneAt: null }], []]
  let n = 0
  const query = { from: () => query, where: () => query, limit: async () => rows[n++ % 2] }
  return { getDb: () => ({ select: () => query }), ensureSchema: async () => {} }
})

const post = async (id = '00000000-0000-4000-8000-000000512301') => {
  const { POST } = await import('./route')
  return POST(new Request('http://localhost/x', { method: 'POST' }), { params: Promise.resolve({ id }) })
}

describe('the Undo route answers each refusal by whether it can ever pass (#5123)', () => {
  const reasons = Object.keys(UNDO_REFUSALS) as UndoInvalid['refusal'][]
  const PERMANENT = ['programDeleted', 'exerciseGone', 'removalTargetGone', 'removalOverwritten', 'oneShotSpent', 'unreadableChange']

  it.each(reasons)('%s', async refusal => {
    undo.mockResolvedValue(undoRefused(refusal, 'Made-up sentence'))
    const res = await post()
    expect(res.status).toBe(PERMANENT.includes(refusal) ? 409 : 400)
    expect(await res.json()).toEqual({ error: 'Made-up sentence' })
  })

  it('a malformed id stays 400', async () => {
    expect((await post('not-an-id')).status).toBe(400)
  })
})
