// #4803 — the sender's own pending row carries no id of the account it was sent to.
//
// `maskedForRequester` blanked the target's profile but kept `otherUser.id`, and `addresseeId` held
// the same id. Both are replaced with the friendship's own id; sent and received rows are still told
// apart by comparing them, and a sent request is still cancelled by the friendship id.
//
// Runs only against a real local dev Postgres; skips cleanly in CI without DATABASE_URL.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const SENDER = '00000000-0000-4000-8000-000000480301'
const TARGET = '00000000-0000-4000-8000-000000480302'

describe.skipIf(!canRun)('a sender\'s pending row names no other account (#4803)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    await pool.query(`DELETE FROM friendships WHERE requester_id = ANY($1::uuid[]) OR addressee_id = ANY($1::uuid[])`, [[SENDER, TARGET]])
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone, name, display_name, friend_code, is_active)
       VALUES ($1, 'n4803-sender@example.com', 'x', 'Australia/Brisbane', 'Sender Real', 'Sender', 'N4803SND', true),
              ($2, 'n4803-target@example.com', 'x', 'Australia/Brisbane', 'Target Real', 'Target', 'N4803TGT', true)
       ON CONFLICT (id) DO NOTHING`, [SENDER, TARGET])
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM friendships WHERE requester_id = ANY($1::uuid[]) OR addressee_id = ANY($1::uuid[])`, [[SENDER, TARGET]])
    await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[SENDER, TARGET]])
  })

  it('carries no id of the other account, in the send answer or in the list, and cancel still works', async () => {
    const sent = await repo.sendFriendRequest(SENDER, 'n4803-target@example.com')
    for (const view of [sent, (await repo.listFriendships(SENDER)).find(f => f.id === sent.id)!]) {
      expect(JSON.stringify(view)).not.toContain(TARGET)
      expect(view.otherUser.id).toBe(view.addresseeId) // still reads as "sent"
      expect(view.requesterId).toBe(SENDER)
    }

    // The addressee still sees the sender in full, and the real ids.
    const theirs = (await repo.listFriendships(TARGET)).find(f => f.id === sent.id)!
    expect(theirs.otherUser.id).toBe(SENDER)
    expect(theirs.addresseeId).toBe(TARGET)

    // Cancel goes by the friendship id.
    await repo.removeFriend(sent.id, SENDER)
    expect((await repo.listFriendships(SENDER)).some(f => f.id === sent.id)).toBe(false)
  })

  it('a made-up address makes no row, so there is nothing to carry an id', async () => {
    await expect(repo.sendFriendRequest(SENDER, 'nobody-4803@example.invalid')).rejects.toThrow()
    expect((await repo.listFriendships(SENDER))).toHaveLength(0)
  })
})
