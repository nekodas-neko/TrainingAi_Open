// #4756: a request to a made-up address takes the same steps as one to a real account, so the time
// does not separate them. A fake database records the calls; no timing is measured.
import { describe, it, expect } from 'vitest'
import { sendFriendRequest } from '../slices/social'

const ME = '00000000-0000-4000-8000-000000004756'
const THEM = '00000000-0000-4000-8000-000000004757'

function fakeDb(userRows: Array<Record<string, unknown>>) {
  const log: string[] = []
  const chain = (name: string, result: unknown) => {
    const c: Record<string, unknown> = {}
    for (const m of ['from', 'where', 'limit', 'innerJoin', 'leftJoin']) c[m] = () => c
    c.then = (resolve: (v: unknown) => unknown) => { log.push(name); return Promise.resolve(result).then(resolve) }
    return c
  }
  let selects = 0
  const tx = {
    execute: async () => { log.push('lock'); return { rows: [] } },
    select: () => chain('select', []),
    update: () => { throw new Error('unexpected update') },
    insert: () => ({
      values: () => ({ onConflictDoNothing: () => ({ returning: async () => { log.push('insert'); return [] } }) }),
    }),
  }
  const db = {
    select: () => { selects++; return chain('select-user', userRows) },
    transaction: async (fn: (t: typeof tx) => Promise<unknown>) => { log.push('begin'); return fn(tx) },
  }
  return { db: db as never, log, selects: () => selects }
}

describe('sendFriendRequest takes the same steps whether or not the account exists (#4756)', () => {
  it('locks and reads the pair before refusing a made-up address', async () => {
    const missing = fakeDb([])
    await expect(sendFriendRequest(missing.db, ME, 'nobody@example.com')).rejects.toMatchObject({ name: 'NotFoundError' })
    const present = fakeDb([{ id: THEM, email: 'them@example.com', friendCode: 'ABC123' }])
    // The real account's insert returns no row in this fake, which ends in the "already" refusal;
    // the steps before it are what is compared.
    await expect(sendFriendRequest(present.db, ME, 'them@example.com')).rejects.toBeTruthy()
    const steps = (l: string[]) => l.slice(0, 5)
    expect(steps(missing.log)).toEqual(['select-user', 'begin', 'lock', 'lock', 'select'])
    expect(steps(present.log)).toEqual(steps(missing.log))
  })

  it('still answers asking yourself with its own refusal', async () => {
    const me = fakeDb([{ id: ME, email: 'me@example.com', friendCode: 'ME0001' }])
    await expect(sendFriendRequest(me.db, ME, 'me@example.com')).rejects.toMatchObject({ message: 'Cannot add yourself' })
  })
})
