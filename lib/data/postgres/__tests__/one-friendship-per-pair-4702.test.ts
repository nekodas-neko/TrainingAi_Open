// #4702: one friendship per pair, whichever way it points. Made-up accounts on a real local Postgres;
// skips without DATABASE_URL.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const A = '00000000-0000-4000-8000-000000004702'
const B = '00000000-0000-4000-8000-000000004703'
const ids = [A, B]

describe.skipIf(!canRun)('one friendship per pair (#4702)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  const rows = async () => (await pool.query('SELECT id, requester_id, addressee_id, status FROM friendships WHERE requester_id = ANY($1::uuid[])', [ids])).rows
  const clear = async () => {
    await pool.query('DELETE FROM friendships WHERE requester_id = ANY($1::uuid[]) OR addressee_id = ANY($1::uuid[])', [ids])
    await pool.query('DELETE FROM friend_request_declines WHERE requester_id = ANY($1::uuid[]) OR recipient_id = ANY($1::uuid[])', [ids])
  }

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone, name, display_name, friend_code, is_active)
       VALUES ($1, 'pair4702-a@example.com', 'x', 'Australia/Brisbane', 'Ann', 'Ann', 'PAIR4702A', true),
              ($2, 'pair4702-b@example.com', 'x', 'Australia/Brisbane', 'Ben', 'Ben', 'PAIR4702B', true)
       ON CONFLICT (id) DO NOTHING`, [A, B])
  })
  beforeEach(clear)
  afterAll(async () => {
    if (!canRun) return
    await clear()
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [ids])
  })

  it('a request to someone who already asked you accepts theirs and writes no second row', async () => {
    const theirs = await repo.sendFriendRequest(B, 'PAIR4702A')
    const mine = await repo.sendFriendRequest(A, 'PAIR4702B')
    expect(mine.id).toBe(theirs.id)
    expect(mine.status).toBe('accepted')
    const all = await rows()
    expect(all).toHaveLength(1)
    expect(all[0].status).toBe('accepted')
    expect(await repo.getFriendIds(A)).toEqual([B])
  })

  it('an accepted pair refuses a new request in both directions', async () => {
    const f = await repo.sendFriendRequest(B, 'PAIR4702A')
    await repo.acceptFriendRequest(f.id, A)
    await expect(repo.sendFriendRequest(A, 'PAIR4702B')).rejects.toMatchObject({ status: 409 })
    await expect(repo.sendFriendRequest(B, 'PAIR4702A')).rejects.toMatchObject({ status: 409 })
    expect(await rows()).toHaveLength(1)
  })

  it('a second request in the same direction is still refused', async () => {
    await repo.sendFriendRequest(A, 'PAIR4702B')
    await expect(repo.sendFriendRequest(A, 'PAIR4702B')).rejects.toMatchObject({ status: 409 })
  })

  it('a decline deletes the row; re-asking waits out the cool-off (#4946), then is allowed', async () => {
    const { REQUEST_COOLDOWN_DAYS } = await import('@/lib/data/postgres/slices/social')
    const t0 = new Date().setHours(12, 0, 0, 0)
    vi.useFakeTimers({ toFake: ['Date'], now: t0 })
    try {
      const f = await repo.sendFriendRequest(A, 'PAIR4702B')
      await repo.declineFriendRequest(f.id, B)
      expect(await rows()).toHaveLength(0)
      await expect(repo.sendFriendRequest(A, 'PAIR4702B')).rejects.toMatchObject({ status: 409 })
      vi.setSystemTime(t0 + (REQUEST_COOLDOWN_DAYS + 1) * 86_400_000)
      const again = await repo.sendFriendRequest(A, 'PAIR4702B')
      expect(again.status).toBe('pending')
    } finally {
      vi.useRealTimers()
    }
  })

  it('remove deletes both rows of an old duplicate pair, so neither side keeps a friend', async () => {
    await pool.query(
      `INSERT INTO friendships (requester_id, addressee_id, status) VALUES ($1, $2, 'accepted'), ($2, $1, 'accepted')`, [A, B])
    expect(await repo.getFriendIds(A)).toContain(B)
    const [one] = await rows()
    await repo.removeFriend(one.id, A)
    expect(await rows()).toHaveLength(0)
    expect(await repo.getFriendIds(A)).toEqual([])
    expect(await repo.getFriendIds(B)).toEqual([])
  })

  it('remove by a person outside the pair deletes nothing', async () => {
    const f = await repo.sendFriendRequest(A, 'PAIR4702B')
    await repo.removeFriend(f.id, '00000000-0000-4000-8000-000000004799')
    expect(await rows()).toHaveLength(1)
  })
})
