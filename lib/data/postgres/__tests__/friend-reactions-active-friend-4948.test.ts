// #4948 — the reaction insert re-checks the friendship with the shared `activeFriendship` rule, so a
// friend deactivated between the owner lookup and the insert is refused. Real local Postgres; skips
// where there is no DATABASE_URL (CI's "Tests" job), like its siblings. Made-up accounts only.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { NotFoundError } from '@trainingai/shared/errors'
import { addFriendReaction } from '../slices/friend-reactions'
import { getDb, getPool } from '../client'

const canRun = !!process.env.DATABASE_URL
const VIEWER = '00000000-0000-4000-8000-0000000fe4a1'
const FRIEND = '00000000-0000-4000-8000-0000000fe4a2'
const ALL = [VIEWER, FRIEND]

describe.skipIf(!canRun)('reacting to a friend deactivated mid-request (#4948)', () => {
  let prId: string
  const pool = () => getPool()

  beforeAll(async () => {
    await pool().query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ALL])
    for (const [i, id] of ALL.entries()) {
      await pool().query(`INSERT INTO users (id, email, password_hash, timezone, is_active, display_name, friend_code) VALUES ($1, $2, 'x', 'Australia/Brisbane', true, 'Made-up person', $3)`, [id, `r4948-${i}@example.invalid`, `TST-F48${i}`])
    }
    await pool().query(`INSERT INTO friendships (requester_id, addressee_id, status) VALUES ($1, $2, 'accepted')`, [VIEWER, FRIEND])
    const { rows } = await pool().query(
      `INSERT INTO personal_records (user_id, exercise_name, estimated_1rm, achieved_at) VALUES ($1, 'Made-up lift', 100, now()) RETURNING id`, [FRIEND])
    prId = rows[0].id
  })
  afterAll(async () => {
    await pool().query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ALL])
    await pool().end()
  })

  const body = () => ({ eventKind: 'pr', eventId: prId, kind: 'cheer' }) as const
  const reactionCount = async () =>
    Number((await pool().query(`SELECT count(*)::int AS n FROM friend_reactions WHERE from_user_id = $1`, [VIEWER])).rows[0].n)

  /** A db whose first statement (the owner lookup) runs, then the friend is deactivated before the insert. */
  function racingDb() {
    const real = getDb()
    let calls = 0
    return new Proxy(real, {
      get(target, prop, recv) {
        if (prop !== 'execute') return Reflect.get(target, prop, recv)
        return async (q: never) => {
          const res = await target.execute(q)
          if (++calls === 1) await pool().query(`UPDATE users SET is_active = false WHERE id = $1`, [FRIEND])
          return res
        }
      },
    })
  }

  it('accepts a cheer while both are active', async () => {
    const out = await addFriendReaction(getDb(), VIEWER, body())
    expect(out.created).toBe(true)
    await pool().query(`DELETE FROM friend_reactions WHERE from_user_id = $1`, [VIEWER])
  })

  it('refuses it, and writes nothing, when the friend is deactivated between the lookup and the insert', async () => {
    await expect(addFriendReaction(racingDb() as never, VIEWER, body())).rejects.toBeInstanceOf(NotFoundError)
    expect(await reactionCount()).toBe(0)
    await pool().query(`UPDATE users SET is_active = true WHERE id = $1`, [FRIEND])
  })
})
