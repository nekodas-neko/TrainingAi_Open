// #4685: the owner or the reactor is deleted between the friendship check and the insert, so Postgres
// raises a foreign-key violation (23503). The statement's own guards cannot catch that window, and a
// real race cannot be staged on demand, so the driver error is simulated. It must read as the same
// not-found answer as every other refusal, and not as a fault.
import { describe, it, expect, vi } from 'vitest'
import { NotFoundError } from '@trainingai/shared/errors'

const OWNER = '00000000-0000-4000-8000-0000000fe0a1'
const VIEWER = '00000000-0000-4000-8000-0000000fe0a2'
const EVENT = '00000000-0000-4000-8000-0000000fe0b1'

vi.mock('../slices/social', () => ({ getFriendIds: async () => [OWNER] }))
vi.mock('../slices/friend-feed', () => ({
  loadFriendFeed: async () => ({ events: [{ eventKind: 'pr', eventId: EVENT, userId: OWNER }], users: {} }),
}))

import { addFriendReaction } from '../slices/friend-reactions'

const body = { eventKind: 'pr', eventId: EVENT, kind: 'cheer' } as const
/** The way Drizzle surfaces a driver error: wrapped, the pg error on `cause`. */
const wrapped = (code: string) => Object.assign(new Error('Failed query'), { cause: Object.assign(new Error('pg'), { code }) })

describe('addFriendReaction when an account vanishes mid-insert (#4685)', () => {
  it('answers a foreign-key violation as the usual not-found', async () => {
    const db = { execute: vi.fn().mockRejectedValue(wrapped('23503')) }
    await expect(addFriendReaction(db as never, VIEWER, body)).rejects.toBeInstanceOf(NotFoundError)
  })

  it('still lets any other database error through as a fault', async () => {
    const db = { execute: vi.fn().mockRejectedValue(wrapped('57P01')) }
    await expect(addFriendReaction(db as never, VIEWER, body)).rejects.not.toBeInstanceOf(NotFoundError)
  })
})
