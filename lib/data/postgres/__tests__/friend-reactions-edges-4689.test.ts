// #4689: two edges of adding a reaction, with a stand-in database (no Postgres needed). The same two
// edges run against a real database, with concurrent requests, in friend-reactions.test.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NotFoundError } from '@trainingai/shared/errors'

const OWNER = '00000000-0000-4000-8000-0000000000b2'
const VIEWER = '00000000-0000-4000-8000-0000000000a1'
const EVENT = '00000000-0000-4000-8000-0000000000c3'

vi.mock('../slices/social', () => ({ getFriendIds: async () => [OWNER] }))
vi.mock('../slices/friend-feed', () => ({
  loadFriendFeed: async () => ({ events: [{ eventKind: 'pr', eventId: EVENT, userId: OWNER }], users: {} }),
}))

const row = { id: 'r-1', event_kind: 'pr', event_id: EVENT, reaction_kind: 'cheer', created_at: '2026-01-02T03:04:05.000Z' }
const body = { eventKind: 'pr', eventId: EVENT, kind: 'cheer' } as const

/** `execute` answers the queued results in order; a queued Error is thrown. */
function fakeDb(...queue: (Record<string, unknown>[] | Error)[]) {
  const execute = vi.fn(async () => {
    const next = queue.shift()
    if (next instanceof Error) throw next
    return { rows: next ?? [] }
  })
  return { db: { execute } as never, execute }
}

describe('addFriendReaction edges (#4689)', () => {
  let warn: ReturnType<typeof vi.spyOn>
  beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}) })
  afterEach(() => warn.mockRestore())

  it('a foreign key violation answers not found and warns once with the constraint, no ids', async () => {
    const { addFriendReaction } = await import('../slices/friend-reactions')
    const fk = Object.assign(new Error('insert failed'), { cause: { code: '23503', constraint: 'friend_reactions_to_user_id_fkey' } })
    const { db } = fakeDb(fk)
    await expect(addFriendReaction(db, VIEWER, body)).rejects.toBeInstanceOf(NotFoundError)
    expect(warn).toHaveBeenCalledTimes(1)
    const line = String(warn.mock.calls[0][0])
    expect(line).toContain('friend_reactions_to_user_id_fkey')
    expect(line).not.toContain(VIEWER)
    expect(line).not.toContain(OWNER)
  })

  it('does not map or warn on any other database error', async () => {
    const { addFriendReaction } = await import('../slices/friend-reactions')
    const { db } = fakeDb(Object.assign(new Error('boom'), { code: '57014' }))
    await expect(addFriendReaction(db, VIEWER, body)).rejects.toThrow('boom')
    expect(warn).not.toHaveBeenCalled()
  })

  it('an empty read after a write that wrote nothing is read once more, and finds the live row', async () => {
    const { addFriendReaction } = await import('../slices/friend-reactions')
    const { db, execute } = fakeDb([], [], [row])
    await expect(addFriendReaction(db, VIEWER, body)).resolves.toMatchObject({ created: false, reaction: { id: 'r-1' } })
    expect(execute).toHaveBeenCalledTimes(3)
  })

  it('two empty reads answer not found, and no more than two are made', async () => {
    const { addFriendReaction } = await import('../slices/friend-reactions')
    const { db, execute } = fakeDb([], [], [], [row])
    await expect(addFriendReaction(db, VIEWER, body)).rejects.toBeInstanceOf(NotFoundError)
    expect(execute).toHaveBeenCalledTimes(3)
  })
})
